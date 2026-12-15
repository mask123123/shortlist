import test from 'node:test'
import assert from 'node:assert/strict'
import { boundedBody, UpstreamGate } from '../src/upstream.ts'

const signal = () => new AbortController().signal

test('FIFO waiters, bounded queue, release exactly once', async () => {
  const gate = new UpstreamGate(1, 2)
  const release = await gate.acquire(signal())
  const order = []
  const first = gate.acquire(signal()).then((done) => {
    order.push(1)
    return done
  })
  const second = gate.acquire(signal()).then((done) => {
    order.push(2)
    return done
  })
  assert.equal(await gate.acquire(signal()), null)
  release()
  release()
  const releaseFirst = await first
  assert.deepEqual(order, [1])
  releaseFirst()
  const releaseSecond = await second
  assert.deepEqual(order, [1, 2])
  releaseSecond()
})

test('queued abort does not consume a slot and pre-cancelled arrivals never run', async () => {
  const gate = new UpstreamGate(1, 1)
  const release = await gate.acquire(signal())
  const controller = new AbortController()
  const pending = gate.acquire(controller.signal)
  controller.abort()
  assert.equal(await pending, null)
  const waiting = gate.acquire(signal())
  release()
  const done = await waiting
  done()
  assert.equal(await gate.acquire(controller.signal), null)
  const next = await gate.acquire(signal())
  next()
})

test('expired requests leave no waiter and cannot be forwarded later', async () => {
  const gate = new UpstreamGate(1, 1, 8)
  const release = await gate.acquire(signal())
  assert.equal(await gate.acquire(signal()), null)
  release()
  const next = await gate.acquire(signal())
  next()
})

test('a wave of 1000 tasks executes once each with a cap of 48', async () => {
  const gate = new UpstreamGate()
  const seen = new Set()
  let active = 0
  let peak = 0
  await Promise.all(
    Array.from({ length: 1000 }, async (_, id) => {
      const done = await gate.acquire(signal())
      assert.ok(done)
      peak = Math.max(peak, ++active)
      await new Promise((r) => setImmediate(r))
      seen.add(id)
      active--
      done()
    }),
  )
  assert.equal(peak, 48)
  assert.equal(seen.size, 1000)
})

test('body reads preserve exact bytes at the limit and reject large streams without a length header', async () => {
  const input = () =>
    new ReadableStream({
      start(c) {
        c.enqueue(Uint8Array.of(0, 1))
        c.enqueue(Uint8Array.of(2, 3))
        c.close()
      },
    })
  assert.deepEqual(await boundedBody(input(), 4), Uint8Array.of(0, 1, 2, 3))
  assert.equal(await boundedBody(input(), 3), 413)
})

test('a stalled upload is cancelled and its partial content cannot be sent', async () => {
  let cancelled = false
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(Uint8Array.of(42))
    },
    cancel() {
      cancelled = true
    },
  })
  assert.equal(await boundedBody(stream, 4, 12), 408)
  assert.equal(cancelled, true)
  assert.equal(stream.locked, false)
})

test('only a single Railway edge IP is signed, independently of other visitor headers', async () => {
  const { createHmac } = await import('node:crypto')
  const { authProxyHeaders } = await import('../src/upstream.ts')
  const key = 'w'.repeat(64)
  const request = new Headers({
    'x-forwarded-for': '192.0.2.8',
    'x-shortlist-client-ip': '192.0.2.9',
    'x-shortlist-ip-signature': 'fake',
  })
  assert.equal(authProxyHeaders(request, key), null)
  for (const ip of ['invalid', '192.0.2.1, 192.0.2.2', 'fe80::1%eth0']) {
    request.set('x-real-ip', ip)
    assert.equal(authProxyHeaders(request, key), null)
  }
  for (const ip of ['192.0.2.1', '2001:db8::1']) {
    request.set('x-real-ip', ip)
    assert.deepEqual(authProxyHeaders(request, key), {
      'x-shortlist-client-ip': ip,
      'x-shortlist-ip-signature': createHmac('sha256', key).update(ip).digest('hex'),
    })
  }
})

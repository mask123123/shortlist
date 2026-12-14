'use client'
import { t as tr, locale, isEnglish } from './i18n'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ChevronDown, Download, FileKey2, LockKeyhole, RotateCcw } from 'lucide-react'
import type { Shared } from './ui'
import { localOriginals, message, restoreOriginals, type Material } from './client'
import { batchLimit, pack, unpack } from './archive'
import './backup.css'

type Inspection = Awaited<ReturnType<typeof unpack>>
const sizeLabel = (bytes: number) =>
  bytes >= 1024 * 1024 ? (bytes / (1024 * 1024)).toFixed(1) + ' MB' : Math.ceil(bytes / 1024) + ' KB'
function humanError(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'AbortError') return ''
    if (error.name === 'QuotaExceededError') return tr('本机存储空间不足。请释放空间后重试。')
    return tr('无法访问本机存储或完成加密，请检查浏览器设置与剩余空间。')
  }
  return message(error)
}

export default function Backup({ data }: Shared) {
  const [open, show] = useState(false)
  return (
    <div className="sl-backup">
      <button type="button" className="row" aria-expanded={open} onClick={() => show(!open)}>
        <LockKeyhole size={17} />
        {tr('本机加密备份与恢复')} <ChevronDown size={16} />
      </button>
      {open && <Panel key={data.user.id} user={data.user} files={data.files} />}
    </div>
  )
}

function Panel({ user, files }: Pick<Shared['data'], 'user' | 'files'>) {
  const [restore, switchMode] = useState(false)
  const [busy, pending] = useState('')
  const [problem, fail] = useState('')
  const [result, tell] = useState('')
  const [originals, setOriginals] = useState<Map<string, Blob>>()
  const [skip, omit] = useState<Set<number>>(new Set())
  const [archive, choose] = useState<File>()
  const [preview, inspect] = useState<Inspection>()
  const alive = useRef(true)
  const fileInput = useRef<HTMLInputElement>(null)
  const password = useRef<HTMLInputElement>(null)
  const repeat = useRef<HTMLInputElement>(null)
  useEffect(() => {
    alive.current = true
    let current = true
    if (!window.crypto?.subtle) fail(tr('请在 HTTPS 或本机回环地址使用支持加密的浏览器。'))
    else
      void localOriginals(user, files)
        .then((items) => {
          if (current) setOriginals(items)
        })
        .catch((error) => {
          if (current) fail(humanError(error))
        })
    return () => {
      current = false
      alive.current = false
    }
  }, [user, files])
  function progress(text: string) {
    if (!alive.current) throw new DOMException('Closed', 'AbortError')
    pending(text)
  }
  function reset() {
    fail('')
    tell('')
    inspect(undefined)
    choose(undefined)
    if (password.current) password.current.value = ''
    if (repeat.current) repeat.current.value = ''
    if (fileInput.current) fileInput.current.value = ''
  }
  function mode(value: boolean) {
    if (restore !== value) {
      reset()
      switchMode(value)
    }
  }
  const has = (doc: Material) => originals?.get(doc.sha256)?.size === doc.size && !!doc.size
  const ready = files.filter(has)
  const selected = ready.filter((d) => !skip.has(d.id))
  const bytes = Array.from(new Map(selected.map((d) => [d.sha256, d.size])).values()).reduce(
    (sum, n) => sum + n,
    0,
  )
  const missing = preview ? [...preview.files.keys()].filter((sha) => !originals?.has(sha)).length : 0

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || !originals) return
    fail('')
    tell('')
    try {
      if (restore && preview) {
        progress(tr('正在写入本机…'))
        const added = await restoreOriginals(user, preview.files)
        reset()
        tell(tr('已恢复') + ' ' + added + ' ' + tr('份原件到本机，账号中的材料版本保持不变。'))
        setOriginals(await localOriginals(user, files))
        return
      }
      const secret = password.current?.value || ''
      if (!secret.trim()) throw new Error(tr('请输入备份密码。'))
      if (restore) {
        if (!archive) throw new Error(tr('请先选择备份文件。'))
        progress(tr('正在验证备份…'))
        inspect(await unpack(user, files, archive, secret, progress))
      } else {
        if (secret.trim().length < 12) throw new Error(tr('请设置至少 12 位的独立备份密码。'))
        if (secret !== repeat.current?.value) throw new Error(tr('两次输入的备份密码不一致。'))
        progress(tr('正在创建加密备份…'))
        const blob = await pack(user, selected, originals, secret, progress)
        if (!alive.current) return
        const link = document.createElement('a')
        link.href = URL.createObjectURL(blob)
        link.download = 'shortlist-' + new Date().toISOString().slice(0, 10) + '.slbak'
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 60000)
        tell(
          tr('已生成') +
            ' ' +
            selected.length +
            ' ' +
            tr('个版本的加密备份。请确认下载完成并妥善保存密码。'),
        )
      }
    } catch (error) {
      fail(humanError(error))
    } finally {
      if (password.current) password.current.value = ''
      if (repeat.current) repeat.current.value = ''
      pending('')
    }
  }

  return (
    <div className="sl-backup-panel">
      <p>
        {tr(
          '账号同步材料名称、版本、文件大小和 SHA-256 指纹。原件只在本机。换设备后登录同一账号，等待材料清单同步，再用备份包恢复。',
        )}{' '}
      </p>
      <div className="row wrap">
        <button
          type="button"
          className="secondary"
          disabled={!!busy}
          aria-pressed={!restore}
          onClick={() => mode(false)}
        >
          <Download />
          {tr('创建备份')}{' '}
        </button>
        <button
          type="button"
          className="secondary"
          disabled={!!busy}
          aria-pressed={restore}
          onClick={() => mode(true)}
        >
          <RotateCcw />
          {tr('恢复原件')}{' '}
        </button>
      </div>
      <form onSubmit={submit} autoComplete="off">
        <fieldset disabled={!!busy || !originals}>
          {restore ? (
            <>
              <label className="block-label">
                {tr('选择备份包')}{' '}
                <input
                  ref={fileInput}
                  type="file"
                  accept=".slbak"
                  onChange={(event) => {
                    const value = event.target.files?.[0]
                    fail('')
                    tell('')
                    inspect(undefined)
                    choose(value)
                  }}
                />
              </label>
              {preview ? (
                <div>
                  <strong>
                    {tr('已核验')} {preview.matches.length} {tr('个版本 · 可恢复')} {missing}{' '}
                    {tr('份原件')}{' '}
                  </strong>
                  <p>
                    {tr('备份时间')} {new Date(preview.created).toLocaleString(locale())}
                    {tr('。已在本机的原件将保留，不会重复写入。')}{' '}
                  </p>
                  {!!preview.skipped && (
                    <p className="warning">
                      {preview.skipped} {tr('个版本与账号清单不符，已跳过。')}
                    </p>
                  )}
                  <div className="sl-backup-list">
                    {preview.matches.map((d) => (
                      <div className="row" key={d.id}>
                        <span>
                          v{d.version} · {d.filename}
                        </span>
                        <small>{originals?.has(d.sha256) ? tr('本机已有') : tr('待恢复')}</small>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <small>
                  {tr(
                    '解密并核对账号、版本和文件指纹后，可确认写入本机。恢复不会在账号中新增或修改材料。',
                  )}{' '}
                </small>
              )}
            </>
          ) : (
            <>
              {originals && (
                <div className="row between wrap">
                  <strong>
                    {tr('已选')} {selected.length} / {files.length} {tr('个版本 ·')} {sizeLabel(bytes)}
                  </strong>
                  {!!ready.length && (
                    <button
                      className="link"
                      type="button"
                      onClick={() =>
                        omit(new Set(selected.length === ready.length ? ready.map((d) => d.id) : []))
                      }
                    >
                      {selected.length === ready.length ? tr('取消全选') : tr('全选本机版本')}
                    </button>
                  )}
                </div>
              )}
              {!!files.length && (
                <div className="sl-backup-list">
                  {files.map((d) => (
                    <label key={d.id} className="row">
                      <input
                        type="checkbox"
                        disabled={!has(d)}
                        checked={has(d) && !skip.has(d.id)}
                        onChange={(event) => {
                          const next = new Set(skip)
                          if (event.target.checked) next.delete(d.id)
                          else next.add(d.id)
                          omit(next)
                          tell('')
                          fail('')
                        }}
                      />
                      <span>
                        v{d.version} · {d.filename}
                      </span>
                      <small>{has(d) ? sizeLabel(d.size) : tr('本机缺失')}</small>
                    </label>
                  ))}
                </div>
              )}
              {originals && !ready.length && (
                <small>{tr('本机暂无可备份的原件。请先导入材料，或从备份恢复。')}</small>
              )}
              {originals && ready.length < files.length && (
                <small className="warning">
                  {tr('有')} {files.length - ready.length}{' '}
                  {tr('个版本在本机缺失，请在保存原件的设备上另行备份。')}{' '}
                </small>
              )}
              {bytes > batchLimit && (
                <small className="warning">{tr('单包最多 256 MB，请减少勾选的版本并分批备份。')}</small>
              )}
            </>
          )}
          {!preview && (
            <div className="sl-backup-fields">
              <label className="block-label">
                {tr('备份密码')}{' '}
                <input
                  ref={password}
                  type="password"
                  autoComplete="new-password"
                  maxLength={256}
                  required
                  placeholder={restore ? tr('输入创建时的密码') : tr('至少 12 位，请勿使用账号密码')}
                />
              </label>
              {!restore && (
                <label className="block-label">
                  {tr('确认备份密码')}{' '}
                  <input
                    ref={repeat}
                    type="password"
                    autoComplete="new-password"
                    maxLength={256}
                    required
                    placeholder={tr('再次输入')}
                  />
                </label>
              )}
            </div>
          )}
          {!restore && (
            <small>
              {tr(
                '请单独保管密码，遗失后无法找回。下载的 .slbak 加密包可另存网盘，或用 Shortlist GitHub 命令行工具备份到自己的私有仓库。换设备后下载原包，在「恢复原件」中选择它。此页不会上传文件。',
              )}{' '}
            </small>
          )}
          <div className="row wrap">
            <button
              type="submit"
              className="primary"
              disabled={
                restore ? !archive || (!!preview && !missing) : !selected.length || bytes > batchLimit
              }
            >
              <FileKey2 />
              {restore ? (preview ? tr('确认恢复到本机') : tr('解密并核验')) : tr('下载加密备份')}
            </button>
            {preview && (
              <button type="button" className="link" onClick={reset}>
                {tr('清除预览')}{' '}
              </button>
            )}
          </div>
        </fieldset>
      </form>
      {(busy || result) && <p role="status">{busy || result}</p>}
      {problem && (
        <p className="error" role="alert">
          {problem}
        </p>
      )}
      <small>{tr('AES-256-GCM · PBKDF2-SHA-256 · 备份和恢复仅在本机运行')}</small>
    </div>
  )
}

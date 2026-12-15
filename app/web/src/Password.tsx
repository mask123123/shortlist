'use client'
import { t as tr } from './i18n'

import { useState } from 'react'
import { KeyRound } from 'lucide-react'
import { api, message } from './client'
import { Dialog } from './ui'

export function Password({ onSuccess }: { onSuccess: () => void }) {
  const [open, show] = useState(false),
    [error, fail] = useState(''),
    [busy, lock] = useState(false)
  return (
    <>
      <button
        className="secondary"
        onClick={() => {
          show(true)
          fail('')
        }}
      >
        <KeyRound />
        {tr('修改密码')}{' '}
      </button>
      {open && (
        <Dialog title={tr('修改密码')} onClose={() => show(false)}>
          <p>{tr('保存后将退出其他设备并撤销所有 Codex 授权。本机的材料备份密码保持不变。')}</p>
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              const form = new FormData(e.currentTarget)
              const replacement = String(form.get('replacement'))
              if (form.get('confirm') !== replacement) {
                fail(tr('两次输入的密码不一致'))
                return
              }
              lock(true)
              fail('')
              try {
                await api('/auth/password', 'POST', { current: form.get('current'), replacement })
                show(false)
                onSuccess()
              } catch (err) {
                fail(message(err))
              } finally {
                lock(false)
              }
            }}
          >
            <label>
              {tr('当前密码')}{' '}
              <input
                required
                maxLength={128}
                name="current"
                type="password"
                autoComplete="current-password"
              />
            </label>
            <label>
              {tr('新密码')}{' '}
              <input
                required
                minLength={12}
                maxLength={128}
                name="replacement"
                placeholder={tr('至少 12 个字符')}
                type="password"
                autoComplete="new-password"
              />
            </label>
            <label>
              {tr('再次输入新密码')}{' '}
              <input
                required
                minLength={12}
                maxLength={128}
                name="confirm"
                type="password"
                autoComplete="new-password"
              />
            </label>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <button type="submit" className="primary" disabled={busy}>
              {tr('保存新密码')}{' '}
            </button>
          </form>
        </Dialog>
      )}
    </>
  )
}

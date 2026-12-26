import { useState, type FormEvent, type ReactNode } from 'react'
import { Plus, WarningCircle, type Icon as PhosphorIcon, type IconWeight } from '@phosphor-icons/react'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './ui/dialog'
import { Select } from './ui/select'

export { Select }

export function IconButton({ icon: Icon, label, onClick, className, disabled, weight = 'regular' }: {
  icon: PhosphorIcon; label: string; onClick: () => void; className?: string; disabled?: boolean; weight?: IconWeight
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className={className}
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
    >
      <Icon aria-hidden="true" size={16} weight={weight} />
    </Button>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}</label>
}

export function Notice({ children }: { children: ReactNode }) {
  return <div className="notice" role="status"><WarningCircle aria-hidden="true" size={16} weight="regular" />{children}</div>
}

export function Empty({ icon: Icon, title, children, action, onAction }: {
  icon: PhosphorIcon; title: string; children?: ReactNode; action?: string; onAction?: () => void
}) {
  return (
    <div className="empty">
      <Icon aria-hidden="true" size={20} weight="regular" className="text-ink-muted" />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action && (
        <Button type="button" variant="primary" size="md" className="mt-2" onClick={onAction}>
          <Plus aria-hidden="true" size={16} weight="regular" />{action}
        </Button>
      )}
    </div>
  )
}

export function Modal({ title, description, close, children, wide = false }: {
  title: string; description: string; close: () => void; children: ReactNode; wide?: boolean
}) {
  const [initiator] = useState(() => document.activeElement)
  return (
    <Dialog open onOpenChange={open => { if (!open) close() }}>
      <DialogContent
        onCloseAutoFocus={event => {
          if (initiator instanceof HTMLElement && initiator.isConnected) {
            event.preventDefault()
            initiator.focus()
          }
        }}
        className={wide ? 'app-dialog wide-dialog' : 'app-dialog'}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

export function SaveForm({ children, action = 'Save', close, onSave, destructive }: {
  children?: ReactNode; action?: string; close: () => void; onSave: (data: FormData) => Promise<unknown>; destructive?: boolean
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    setPending(true)
    setError('')
    try {
      await onSave(new FormData(event.currentTarget))
      close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Your changes could not be saved.')
      setPending(false)
    }
  }
  return (
    <form className="save-form" onSubmit={submit} autoComplete="off">
      {children}
      {error && <Notice>{error}</Notice>}
      <div className="modal-actions">
        <Button type="button" variant="secondary" onClick={close} disabled={pending}>Cancel</Button>
        <Button type="submit" variant={destructive ? 'danger' : 'primary'} disabled={pending}>
          {pending ? 'Saving…' : action}
        </Button>
      </div>
    </form>
  )
}

export const formText = (data: FormData, name: string) => String(data.get(name) ?? '').trim()
export function requiredText(data: FormData, name: string, label: string) {
  const value = formText(data, name)
  if (!value) throw new Error(`Enter ${label}.`)
  return value
}

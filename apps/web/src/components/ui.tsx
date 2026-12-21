import { tidyLocalPhone } from '@arna/validation'
import { useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'

export function Button({
  variant = 'primary',
  className = '',
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' }) {
  const styles = {
    primary: 'bg-brand text-brand-on hover:bg-brand-hover',
    secondary: 'bg-surface text-slate-900 ring-1 ring-slate-300 hover:bg-slate-50',
    danger: 'bg-red-600 text-white hover:bg-red-500',
  }[variant]
  return (
    <button
      {...p}
      className={`inline-flex items-center justify-center rounded-lg px-3.5 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${styles} ${className}`}
    />
  )
}

export function Field({
  label,
  error,
  hint,
  id,
  ...p
}: InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string }) {
  const auto = useId()
  const inputId = id ?? auto
  const noteId = `${inputId}-note`
  return (
    <div className="text-sm">
      <label htmlFor={inputId} className="font-medium text-slate-700">{label}</label>
      <input
        {...p}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? noteId : undefined}
        className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-soft"
      />
      {error ? (
        <span id={noteId} role="alert" className="mt-1 block text-xs text-red-600">{error}</span>
      ) : hint ? (
        <span id={noteId} className="mt-1 block text-xs text-slate-500">{hint}</span>
      ) : null}
    </div>
  )
}

/** A phone field with a fixed "+91" in front: people type just the 10 digits; a pasted +91 / 0 / 91 is tidied on leaving the box. */
export function PhoneField({
  label = 'Phone number', value, onChange, hint, error, id, ...p
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { label?: string; value: string; onChange: (v: string) => void; hint?: string; error?: string }) {
  const auto = useId()
  const inputId = id ?? auto
  const noteId = `${inputId}-note`
  return (
    <div className="text-sm">
      <label htmlFor={inputId} className="font-medium text-slate-700">{label}</label>
      <div className="mt-1 flex rounded-md border border-slate-300 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand-soft">
        <span aria-hidden="true" className="flex items-center rounded-l-md border-r border-slate-300 bg-slate-50 px-3 text-slate-600">+91</span>
        <input
          {...p}
          id={inputId}
          type="tel"
          inputMode="tel"
          autoComplete={p.autoComplete ?? 'username'}
          placeholder="98765 43210"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onBlur={() => onChange(tidyLocalPhone(value))}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? noteId : undefined}
          className="block w-full rounded-r-md px-3 py-2 text-slate-900 focus:outline-none"
        />
      </div>
      {error ? <span id={noteId} role="alert" className="mt-1 block text-xs text-red-600">{error}</span>
        : hint ? <span id={noteId} className="mt-1 block text-xs text-slate-500">{hint}</span> : null}
    </div>
  )
}

export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={`rounded-lg border border-slate-200 bg-surface p-5 shadow-sm ${className}`}>{children}</div>
)

export const PageHeader = ({ title, actions }: { title: string; actions?: ReactNode }) => (
  <div className="mb-5 flex items-center justify-between gap-3">
    <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
    <div className="flex gap-2">{actions}</div>
  </div>
)

export const ErrorBanner = ({ message }: { message?: string | null }) =>
  message ? (
    <div role="alert" className="mb-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{message}</div>
  ) : null

export const Loading = ({ label = 'Loading…' }: { label?: string }) => (
  <p role="status" className="py-8 text-center text-sm text-slate-500">{label}</p>
)

export const Empty = ({ title, hint }: { title: string; hint?: string }) => (
  <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center">
    <p className="font-medium text-slate-700">{title}</p>
    {hint && <p className="mt-1 text-sm text-slate-500">{hint}</p>}
  </div>
)

export const Badge = ({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' }) => {
  const t = {
    slate: 'bg-slate-100 text-slate-700',
    green: 'bg-green-100 text-green-800',
    red: 'bg-red-100 text-red-800',
    amber: 'bg-amber-100 text-amber-800',
    blue: 'bg-brand-soft text-brand-ink',
  }[tone]
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${t}`}>{children}</span>
}

/** Password input with a show/hide toggle. */
export function PasswordField({ label, error, hint, id, ...p }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: string; error?: string; hint?: string }) {
  const auto = useId()
  const inputId = id ?? auto
  const [shown, setShown] = useState(false)
  return (
    <div className="text-sm">
      <label htmlFor={inputId} className="font-medium text-slate-700">{label}</label>
      <div className="relative mt-1">
        <input {...p} id={inputId} type={shown ? 'text' : 'password'} aria-invalid={error ? true : undefined}
          className="block w-full rounded-md border border-slate-300 py-2 pl-3 pr-16 text-slate-900 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-soft" />
        <button type="button" onClick={() => setShown((v) => !v)} aria-pressed={shown}
          className="absolute inset-y-0 right-0 px-3 text-xs font-medium text-slate-600 hover:text-slate-900">
          {shown ? 'Hide' : 'Show'}<span className="sr-only"> {label.toLowerCase()}</span>
        </button>
      </div>
      {error ? <span role="alert" className="mt-1 block text-xs text-red-600">{error}</span> : hint ? <span className="mt-1 block text-xs text-slate-500">{hint}</span> : null}
    </div>
  )
}

import { tidyLocalPhone } from '@arna/validation'
import { useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'

/* The shared parts every page is built from. Structure comes from hairlines and spacing, not from shadows:
   one card style, one control height (36px), one radius per role. Gold is kept for the action a person is
   most likely to want next, so it still means something when it appears. */

const CONTROL = 'h-9 rounded-lg text-sm'

export function Button({
  variant = 'primary',
  className = '',
  ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'ghost' }) {
  const styles = {
    primary: 'bg-brand text-brand-on hover:bg-brand-hover',
    secondary: 'bg-surface text-slate-700 ring-1 ring-slate-300 hover:bg-slate-100 hover:text-slate-900',
    danger: 'bg-red-50 text-red-700 ring-1 ring-red-300 hover:bg-red-100',
    ghost: 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
  }[variant]
  return (
    <button
      {...p}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap px-3.5 font-medium disabled:cursor-not-allowed disabled:opacity-45 ${CONTROL} ${styles} ${className}`}
    />
  )
}

const INPUT = `block w-full border border-slate-300 bg-surface px-3 text-slate-900 placeholder:text-slate-500 disabled:bg-slate-100 disabled:text-slate-500 ${CONTROL}`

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
      <label htmlFor={inputId} className="mb-1.5 block text-xs font-medium text-slate-600">{label}</label>
      <input
        {...p}
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? noteId : undefined}
        className={`${INPUT} ${error ? 'border-red-300' : ''}`}
      />
      {error ? (
        <span id={noteId} role="alert" className="mt-1.5 block text-xs text-red-700">{error}</span>
      ) : hint ? (
        <span id={noteId} className="mt-1.5 block text-xs text-slate-500">{hint}</span>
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
      <label htmlFor={inputId} className="mb-1.5 block text-xs font-medium text-slate-600">{label}</label>
      <div className={`flex overflow-hidden border border-slate-300 bg-surface ${error ? 'border-red-300' : ''} ${CONTROL}`}>
        <span aria-hidden="true" className="flex items-center border-r border-slate-300 bg-surface-sunk px-3 text-sm text-slate-600">+91</span>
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
          className="block w-full bg-surface px-3 text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none"
        />
      </div>
      {error ? <span id={noteId} role="alert" className="mt-1.5 block text-xs text-red-700">{error}</span>
        : hint ? <span id={noteId} className="mt-1.5 block text-xs text-slate-500">{hint}</span> : null}
    </div>
  )
}

/* data-card is a stable handle for tests, so restyling never breaks them. */
/** A dropdown that matches the text fields, instead of the browser's own grey box. */
export function Select({
  label, hint, id, className = '', children, ...p
}: React.SelectHTMLAttributes<HTMLSelectElement> & { label?: string; hint?: string }) {
  const auto = useId()
  const selectId = id ?? auto
  const field = (
    <select {...p} id={selectId} className={`${INPUT} cursor-pointer ${className}`}>
      {children}
    </select>
  )
  if (!label) return field
  return (
    <div className="text-sm">
      <label htmlFor={selectId} className="mb-1.5 block text-xs font-medium text-slate-600">{label}</label>
      {field}
      {hint && <span className="mt-1.5 block text-xs text-slate-500">{hint}</span>}
    </div>
  )
}

/** One that scrolls sideways takes keyboard focus so it can be scrolled (WCAG 2.1.1). */
export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div data-card tabIndex={className.includes('overflow-x-auto') ? 0 : undefined} className={`rounded-xl border border-slate-200 bg-surface p-5 ${className}`}>{children}</div> // NOSONAR: focus is needed to scroll it by keyboard
)

/** A card's own heading row: a name on the left, the actions for that card on the right. */
export const CardTitle = ({ children, actions }: { children: ReactNode; actions?: ReactNode }) => (
  <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
    <h2 className="text-sm font-semibold text-slate-900">{children}</h2>
    {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
  </div>
)

export const PageHeader = ({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) => (
  <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
    <div className="min-w-0">
      <h1 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h1>
      {description ? <p className="mt-1 max-w-prose text-sm text-slate-500">{description}</p> : null}
    </div>
    <div className="flex flex-wrap gap-2">{actions}</div>
  </div>
)

/** One row of choices that swap what is below them. Reads as one control, not a row of loose buttons. */
export function SegmentedTabs<T extends string>({
  value, onChange, options, label,
}: { value: T; onChange: (v: T) => void; options: readonly (readonly [T, string])[]; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="mb-5 inline-flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-surface-sunk p-1">
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={value === key}
          onClick={() => onChange(key)}
          className={`rounded-md px-3 py-1.5 text-sm font-medium ${
            value === key ? 'bg-surface text-slate-900 ring-1 ring-slate-200' : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  )
}

export const ErrorBanner = ({ message }: { message?: string | null }) =>
  message ? (
    <div role="alert" className="mb-4 rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{message}</div>
  ) : null

export const Loading = ({ label = 'Loading…' }: { label?: string }) => (
  <p role="status" className="py-10 text-center text-sm text-slate-500">{label}</p>
)

/** A column heading with a plain line under it that says what the numbers below mean. */
export const Th = ({ label, help, className = '' }: { label: string; help?: string; className?: string }) => (
  <th scope="col" className={`px-3 py-2 align-top ${className}`}>
    {label}
    {help && <span aria-hidden className="mt-0.5 block text-[11px] font-normal leading-snug text-slate-500">{help}</span>}
  </th>
)

export const Empty = ({ title, hint }: { title: string; hint?: string }) => (
  <div className="rounded-xl border border-dashed border-slate-300 px-6 py-12 text-center">
    <p className="text-sm font-medium text-slate-700">{title}</p>
    {hint && <p className="mx-auto mt-1.5 max-w-sm text-sm text-slate-500">{hint}</p>}
  </div>
)

export const Badge = ({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' }) => {
  const t = {
    slate: 'bg-slate-100 text-slate-600 ring-slate-200',
    green: 'bg-green-50 text-green-800 ring-green-300/50',
    red: 'bg-red-50 text-red-800 ring-red-300/50',
    amber: 'bg-amber-50 text-amber-800 ring-amber-300/50',
    blue: 'bg-brand-soft text-brand-ink ring-brand/35',
  }[tone]
  return <span className={`inline-flex items-center whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${t}`}>{children}</span>
}

/** One figure on a dashboard: what it counts, the number, and what the number means. */
export const Stat = ({ label, value, note, tone = 'plain' }: { label: string; value: ReactNode; note?: string; tone?: 'plain' | 'good' | 'warn' | 'bad' }) => {
  const t = {
    plain: { box: 'border-slate-200 bg-surface', value: 'text-slate-900' },
    good: { box: 'border-green-300/60 bg-green-50', value: 'text-green-800' },
    warn: { box: 'border-amber-300/60 bg-amber-50', value: 'text-amber-800' },
    bad: { box: 'border-red-300/60 bg-red-50', value: 'text-red-800' },
  }[tone]
  return (
    <div className={`flex min-w-0 flex-col rounded-xl border p-4 ${t.box}`}>
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <span data-stat className={`mt-1.5 text-2xl font-semibold tracking-tight ${t.value}`}>{value}</span>
      {note && <span className="mt-auto pt-1.5 text-xs text-slate-500">{note}</span>}
    </div>
  )
}

/** Password input with a show/hide toggle. */
export function PasswordField({ label, error, hint, id, ...p }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { label: string; error?: string; hint?: string }) {
  const auto = useId()
  const inputId = id ?? auto
  const [shown, setShown] = useState(false)
  return (
    <div className="text-sm">
      <label htmlFor={inputId} className="mb-1.5 block text-xs font-medium text-slate-600">{label}</label>
      <div className="relative">
        <input {...p} id={inputId} type={shown ? 'text' : 'password'} aria-invalid={error ? true : undefined}
          className={`${INPUT} pr-16 ${error ? 'border-red-300' : ''}`} />
        <button type="button" onClick={() => setShown((v) => !v)} aria-pressed={shown}
          className="absolute inset-y-0 right-0 px-3 text-xs font-medium text-slate-600 hover:text-slate-900">
          {shown ? 'Hide' : 'Show'}<span className="sr-only"> {label.toLowerCase()}</span>
        </button>
      </div>
      {error ? <span role="alert" className="mt-1.5 block text-xs text-red-700">{error}</span> : hint ? <span className="mt-1.5 block text-xs text-slate-500">{hint}</span> : null}
    </div>
  )
}

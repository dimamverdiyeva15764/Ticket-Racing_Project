import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { isApiError } from '../../api/client'
import type { Role } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { Icon, type IconName } from '../../components/Icon'
import { NotSupported, Spinner } from '../../components/StateViews'
import { useToast } from '../../components/Toast'
import { describeError } from '../../lib/errors'
import { useDocumentTitle } from '../../lib/hooks'
import { AuthLayout, safeNext } from './AuthLayout'

const USERNAME_PATTERN = /^[a-z0-9_]{3,32}$/
const PASSWORD_MIN = 8
const PASSWORD_MAX = 128

const ROLES: { value: Role; title: string; body: string; icon: IconName }[] = [
  { value: 'buyer', title: 'Buy tickets', body: 'Book seats and manage your bookings.', icon: 'ticket' },
  { value: 'organizer', title: 'Organize events', body: 'Publish events and follow sales.', icon: 'briefcase' },
]

interface FieldErrors {
  username?: string
  password?: string
  confirm?: string
}

function validate(username: string, password: string, confirm: string): FieldErrors {
  const errors: FieldErrors = {}
  if (!USERNAME_PATTERN.test(username)) {
    errors.username = '3–32 characters: lowercase letters, numbers or underscores.'
  }
  if (password.length < PASSWORD_MIN) errors.password = `Use at least ${PASSWORD_MIN} characters.`
  else if (password.length > PASSWORD_MAX) errors.password = `Use at most ${PASSWORD_MAX} characters.`
  if (confirm !== password) errors.confirm = 'Passwords do not match.'
  return errors
}

export function RegisterPage() {
  useDocumentTitle('Create account')
  const { register } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [role, setRole] = useState<Role>('buyer')
  const [submitted, setSubmitted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const [takenUsername, setTakenUsername] = useState<string | null>(null)

  const errors = validate(username, password, confirm)
  if (takenUsername !== null && takenUsername === username) {
    errors.username = 'That username is already taken. Try another one.'
  }
  const show = (field: keyof FieldErrors) => (submitted ? errors[field] : undefined)

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setSubmitted(true)
    if (Object.keys(errors).length > 0 || submitting) return
    setSubmitting(true)
    setServerError(null)
    try {
      const session = await register(username, password, role)
      toast.success('Account created', `Welcome to TicketRace, ${session.username}!`)
      navigate(next ?? (session.role === 'organizer' ? '/organizer' : '/events'), { replace: true })
    } catch (err) {
      if (isApiError(err, 'USERNAME_TAKEN')) setTakenUsername(username)
      else setServerError(describeError(err))
      setSubmitting(false)
    }
  }

  const describedBy = (field: keyof FieldErrors, hintId?: string) =>
    show(field) ? `register-${field}-error` : hintId

  return (
    <AuthLayout title="Create your account" subtitle="It takes less than a minute.">
      {serverError && (
        <p className="notice notice--danger auth__notice" role="alert">
          <Icon name="alert-circle" /> {serverError}
        </p>
      )}
      <form className="auth__form" onSubmit={onSubmit} noValidate>
        <fieldset className="role-picker">
          <legend className="field__label">I want to</legend>
          <div className="role-picker__options">
            {ROLES.map((r) => (
              <label key={r.value} className="role-option">
                <input
                  type="radio"
                  name="role"
                  value={r.value}
                  checked={role === r.value}
                  onChange={() => setRole(r.value)}
                />
                <span className="role-option__icon">
                  <Icon name={r.icon} />
                </span>
                <span className="role-option__title">{r.title}</span>
                <span className="role-option__body">{r.body}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="field">
          <label className="field__label" htmlFor="register-username">
            Username
          </label>
          <input
            id="register-username"
            className="input"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={32}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            aria-invalid={!!show('username') || undefined}
            aria-describedby={describedBy('username', 'register-username-hint')}
            required
          />
          {show('username') ? (
            <p className="field__error" id="register-username-error">
              {show('username')}
            </p>
          ) : null}
          {!show('username') && (
            <p className="field__hint" id="register-username-hint">
              Lowercase letters, numbers and underscores, 3–32 characters.
            </p>
          )}
        </div>

        <div className="field">
          <label className="field__label" htmlFor="register-password">
            Password
          </label>
          <input
            id="register-password"
            className="input"
            type="password"
            autoComplete="new-password"
            maxLength={PASSWORD_MAX}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={!!show('password') || undefined}
            aria-describedby={describedBy('password', 'register-password-hint')}
            required
          />
          {show('password') ? (
            <p className="field__error" id="register-password-error">
              {show('password')}
            </p>
          ) : null}
          {!show('password') && (
            <p className="field__hint" id="register-password-hint">
              At least {PASSWORD_MIN} characters.
            </p>
          )}
        </div>

        <div className="field">
          <label className="field__label" htmlFor="register-confirm">
            Confirm password
          </label>
          <input
            id="register-confirm"
            className="input"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            aria-invalid={!!show('confirm') || undefined}
            aria-describedby={describedBy('confirm')}
            required
          />
          {show('confirm') ? (
            <p className="field__error" id="register-confirm-error">
              {show('confirm')}
            </p>
          ) : null}
        </div>

        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={submitting}>
          {submitting ? <Spinner size="sm" label="Creating account" /> : null}
          {submitting ? 'Creating account…' : 'Create account'}
        </button>
      </form>
      <NotSupported title="Two account types only">
        TicketRace has buyer and organizer accounts. There is no admin role.
      </NotSupported>
      <p className="auth__switch">
        Already have an account?{' '}
        <Link to={next ? `/login?next=${encodeURIComponent(next)}` : '/login'}>Sign in</Link>
      </p>
    </AuthLayout>
  )
}

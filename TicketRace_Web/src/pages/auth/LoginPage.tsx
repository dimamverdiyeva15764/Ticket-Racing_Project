import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { isApiError } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { Icon } from '../../components/Icon'
import { Spinner } from '../../components/StateViews'
import { useToast } from '../../components/Toast'
import { describeError } from '../../lib/errors'
import { useDocumentTitle } from '../../lib/hooks'
import { AuthLayout, safeNext } from './AuthLayout'

export function LoginPage() {
  useDocumentTitle('Sign in')
  const { login } = useAuth()
  const toast = useToast()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const expired = params.get('reason') === 'expired'

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)

  const usernameMissing = touched && username.trim() === ''
  const passwordMissing = touched && password === ''

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (!username.trim() || !password || submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const session = await login(username.trim(), password)
      toast.success(`Welcome back, ${session.username}`)
      navigate(next ?? (session.role === 'organizer' ? '/organizer' : '/events'), { replace: true })
    } catch (err) {
      setError(isApiError(err, 'INVALID_CREDENTIALS') ? 'Wrong username or password.' : describeError(err))
      setSubmitting(false)
    }
  }

  return (
    <AuthLayout title="Sign in" subtitle="Welcome back. Sign in to book seats or manage your events.">
      {expired && (
        <p className="notice notice--warning auth__notice">
          <Icon name="clock" /> Your session expired. Please sign in again to continue.
        </p>
      )}
      {error && (
        <p className="notice notice--danger auth__notice" role="alert">
          <Icon name="alert-circle" /> {error}
        </p>
      )}
      <form className="auth__form" onSubmit={onSubmit} noValidate>
        <div className="field">
          <label className="field__label" htmlFor="login-username">
            Username
          </label>
          <input
            id="login-username"
            className="input"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            aria-invalid={usernameMissing || undefined}
            aria-describedby={usernameMissing ? 'login-username-error' : undefined}
            required
          />
          {usernameMissing && (
            <p className="field__error" id="login-username-error">
              Enter your username.
            </p>
          )}
        </div>
        <div className="field">
          <label className="field__label" htmlFor="login-password">
            Password
          </label>
          <input
            id="login-password"
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={passwordMissing || undefined}
            aria-describedby={passwordMissing ? 'login-password-error' : undefined}
            required
          />
          {passwordMissing && (
            <p className="field__error" id="login-password-error">
              Enter your password.
            </p>
          )}
        </div>
        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={submitting}>
          {submitting ? <Spinner size="sm" label="Signing in" /> : null}
          {submitting ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="auth__switch">
        New to TicketRace?{' '}
        <Link to={next ? `/register?next=${encodeURIComponent(next)}` : '/register'}>Create an account</Link>
      </p>
    </AuthLayout>
  )
}

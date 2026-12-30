import { useState } from 'react'
import { Activity, ArrowRight, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck, Sparkles } from 'lucide-react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'

function friendlyError(error) {
  const message = String(error?.message || '')
  if (/invalid login credentials/i.test(message)) return 'That email and password do not match. Check them and try again.'
  if (/already registered|user already exists/i.test(message)) return 'An account with this email already exists. Try signing in instead.'
  if (/password.*(short|characters)|weak password/i.test(message)) return 'Choose a stronger password with at least 8 characters.'
  if (/rate limit|too many requests/i.test(message)) return 'There have been several attempts. Wait a little and try again.'
  return message || 'We could not complete that request. Please try again.'
}

function SetupMessage() {
  return <div className="auth-setup-message" role="status"><div className="auth-setup-icon"><LockKeyhole size={20}/></div><div><b>Connect your Supabase project to continue</b><p>Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> to <code>.env.development.local</code>, then restart Vite. The publishable key is intended for browser use; never add a secret or service-role key here.</p></div></div>
}

export default function AuthPage({ mode = 'login' }) {
  const isLogin = mode === 'login'
  const navigate = useNavigate()
  const location = useLocation()
  const { configured, loading: authLoading, user, signIn, signUp } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmation, setShowConfirmation] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  if (authLoading) return <main className="auth-loading"><span className="auth-spinner"/>Restoring your FITTRACK session…</main>
  if (configured && user) return <Navigate to={location.state?.from?.pathname || '/'} replace/>

  async function submit(event) {
    event.preventDefault()
    setError('')
    setNotice('')
    const cleanEmail = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Enter a valid email address.')
      return
    }
    if (!password) {
      setError('Enter your password.')
      return
    }
    if (!isLogin && password.length < 8) {
      setError('Your password must be at least 8 characters long.')
      return
    }
    if (!isLogin && password !== confirmation) {
      setError('The passwords do not match.')
      return
    }
    setBusy(true)
    try {
      if (isLogin) {
        await signIn(cleanEmail, password)
        navigate(location.state?.from?.pathname || '/', { replace: true })
      } else {
        const data = await signUp(cleanEmail, password)
        if (data.session) navigate(location.state?.from?.pathname || '/', { replace: true })
        else setNotice(location.state?.from?.pathname === '/invite'
          ? 'Your account is created. Keep this FITTRACK invitation tab open and open the email confirmation link in another tab. The one-time invitation token stays in this tab’s memory only. After confirmation, return here to continue.'
          : 'Your account is created. Check your inbox for the confirmation link, then return here to sign in.')
      }
    } catch (submitError) {
      setError(friendlyError(submitError))
    } finally {
      setBusy(false)
    }
  }

  return <main className="auth-screen">
    <section className="auth-showcase"><div className="auth-brand"><span className="auth-brand-mark"><Activity size={20}/></span><span>FIT<span className="lime">TRACK</span></span></div><div className="auth-showcase-copy"><span className="auth-kicker"><span className="live-dot"/> YOUR SPACE, BUILT AROUND YOU</span><h1>Show up for<br/><span className="lime">your next chapter.</span></h1><p>Your training, progress and daily rhythm are waiting in one place.</p></div><div className="auth-showcase-footer"><span><ShieldCheck size={15}/> Private account access</span><span><Sparkles size={15}/> Keep your pace</span></div><div className="auth-orbit auth-orbit-one"/><div className="auth-orbit auth-orbit-two"/></section>
    <section className="auth-panel-wrap"><div className="auth-panel"><div className="auth-mobile-brand"><span className="auth-brand-mark"><Activity size={19}/></span><span>FIT<span className="lime">TRACK</span></span></div><div className="auth-eyebrow">{isLogin ? 'WELCOME BACK' : 'START YOUR ACCOUNT'}</div><h2>{isLogin ? <>Sign in to <span className="lime">FITTRACK.</span></> : <>Create your <span className="lime">FITTRACK</span> account.</>}</h2><p className="auth-subtitle">{isLogin ? 'Pick up where you left off.' : 'A private space for your fitness journey.'}</p>
      {!configured ? <SetupMessage/> : <form className="auth-form" onSubmit={submit} noValidate>
        <label>Email address<div className="auth-input-wrap"><Mail size={16}/><input autoComplete="email" type="email" inputMode="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" required/></div></label>
        <label>Password<div className="auth-input-wrap"><LockKeyhole size={16}/><input autoComplete={isLogin ? 'current-password' : 'new-password'} type={showPassword ? 'text' : 'password'} value={password} onChange={event => setPassword(event.target.value)} placeholder="At least 8 characters" required/><button className="auth-visibility" type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={16}/> : <Eye size={16}/>}</button></div></label>
        {!isLogin && <label>Confirm password<div className="auth-input-wrap"><LockKeyhole size={16}/><input autoComplete="new-password" type={showConfirmation ? 'text' : 'password'} value={confirmation} onChange={event => setConfirmation(event.target.value)} placeholder="Enter your password again" required/><button className="auth-visibility" type="button" onClick={() => setShowConfirmation(value => !value)} aria-label={showConfirmation ? 'Hide confirmation password' : 'Show confirmation password'}>{showConfirmation ? <EyeOff size={16}/> : <Eye size={16}/>}</button></div></label>}
        {error && <div className="auth-feedback auth-error" role="alert">{error}</div>}{notice && <div className="auth-feedback auth-notice" role="status">{notice}</div>}
        <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : isLogin ? 'Sign in' : 'Create account'}{!busy && <ArrowRight size={16}/>}</button>
      </form>}
      {configured && <p className="auth-switch">{isLogin ? 'New to FITTRACK?' : 'Already have an account?'} <Link to={isLogin ? '/register' : '/login'} state={location.state}>{isLogin ? 'Create an account' : 'Sign in'}</Link></p>}
      <p className="auth-local-note">Your existing on-device fitness data stays in this browser.</p>
    </div></section>
  </main>
}

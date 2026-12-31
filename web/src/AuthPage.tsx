import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, LoaderCircle, Mail } from 'lucide-react'
import Logo from './Logo'
import { accountApi } from './account-api'
import './Account.css'

export default function AuthPage() {
  const [email, setEmail] = useState('')
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'verifying' | 'error'>('idle')
  const [message, setMessage] = useState('')
  const [developmentToken, setDevelopmentToken] = useState<string | null>(null)
  const verificationStarted = useRef(false)

  const verify = async (token: string) => {
    setStatus('verifying')
    setMessage('Opening your private screening room…')
    try {
      await accountApi.verify(token)
      const params = new URLSearchParams(window.location.search)
      const requestedNext = params.get('next')
      let next: string | null = null
      if (requestedNext) {
        const destination = new URL(requestedNext, window.location.origin)
        if (destination.origin === window.location.origin) {
          next = `${destination.pathname}${destination.search}${destination.hash}`
        }
      }
      const plan = ['renew19.99', 'burst59.99'].includes(params.get('plan') ?? '') ? `?plan=${params.get('plan')}` : ''
      window.location.replace(next ?? `/dashboard/${plan}`)
    } catch (error) {
      setStatus('error')
      setMessage(error instanceof Error ? error.message : 'This link could not be verified.')
    }
  }

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('token')
    if (!token || verificationStarted.current) return
    verificationStarted.current = true
    const timer = window.setTimeout(() => { void verify(token) }, 0)
    return () => window.clearTimeout(timer)
  }, [])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setStatus('sending')
    setMessage('')
    setDevelopmentToken(null)
    try {
      const result = await accountApi.requestMagicLink(email)
      setStatus('sent')
      setMessage('If the account can be created, a one-time sign-in link is on its way. It expires in 15 minutes.')
      setDevelopmentToken(result.developmentVerifyToken ?? null)
    } catch (error) {
      setStatus('error')
      setMessage(error instanceof Error ? error.message : 'The sign-in link could not be created.')
    }
  }

  return (
    <main className="auth-page">
      <header className="account-topbar auth-topbar">
        <a href="/" aria-label="LIVE BEYOND home"><Logo /></a>
        <a className="account-back" href="/"><ArrowLeft aria-hidden="true" />Back to the film</a>
      </header>
      <div className="auth-layout">
        <section className="auth-poster" aria-label="The Gilded Age">
          <p className="account-eyebrow">YOUR PRIVATE SCREENING ROOM</p>
          <h1>Twenty-six lives.<br /><em>Your way in.</em></h1>
          <p>Choose a core character from <cite>The Gilded Age</cite>, authorize your portrait, and shape an original branch of the 1873 story.</p>
          <div className="auth-poster-index"><span>26</span><small>CORE<br />CHARACTERS</small><span>182</span><small>DECISION<br />POINTS</small></div>
        </section>
        <section className="auth-form-wrap" aria-labelledby="sign-in-title">
          <div className="auth-form-heading"><Mail aria-hidden="true" /><p>PASSWORDLESS ACCESS</p></div>
          <h2 id="sign-in-title">Sign in with a private link.</h2>
          <p>No password to remember. We will email a single-use link that keeps your session in an HttpOnly cookie.</p>
          <form onSubmit={submit} className="magic-form">
            <label htmlFor="email">Email address</label>
            <input id="email" name="email" type="email" autoComplete="email" required placeholder="you@example.com" value={email} onChange={(event) => setEmail(event.target.value)} disabled={status === 'sending' || status === 'verifying'} />
            <button className="account-primary" type="submit" disabled={status === 'sending' || status === 'verifying'}>
              {status === 'sending' || status === 'verifying' ? <LoaderCircle className="spin" aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
              {status === 'verifying' ? 'Verifying link' : 'Email my sign-in link'}
            </button>
          </form>
          {message && <div className={`auth-message ${status === 'error' ? 'is-error' : ''}`} role="status">{status === 'sent' && <Check aria-hidden="true" />}<p>{message}</p></div>}
          {developmentToken && <div className="development-access">
            <p>LOCAL TEST ADAPTER · no email was sent</p>
            <button type="button" onClick={() => void verify(developmentToken)}>Continue with development link<ArrowRight aria-hidden="true" /></button>
          </div>}
          <p className="auth-legal">By continuing, you agree to the <a href="/terms/">Terms of Use</a> and acknowledge the <a href="/privacy/">Privacy Policy</a>.</p>
        </section>
      </div>
    </main>
  )
}

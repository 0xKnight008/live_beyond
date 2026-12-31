import { useEffect, useState } from 'react'
import { AlertCircle, ArrowLeft, Film, LoaderCircle, ShieldCheck } from 'lucide-react'
import Logo from './Logo'
import { accountApi, ApiError, type Episode } from './account-api'
import './Account.css'

function playbackError(caught: unknown): string {
  const message = caught instanceof Error ? caught.message : ''
  if (message.includes('撤回') || message.includes('删除')) {
    return 'Playback was stopped when the portrait authorization was revoked or the delivery was deleted.'
  }
  if (message.includes('观看窗口')) return 'The 90-day viewing window for this episode has ended.'
  if (message.includes('权益')) return 'Your current plan does not include playback for this episode.'
  if (caught instanceof ApiError && caught.status === 404) return 'This episode is not available in the current account.'
  return message || 'The signed playback URL could not be created.'
}

export default function WatchPage() {
  const [episode, setEpisode] = useState<Episode | null>(null)
  const [signedUrl, setSignedUrl] = useState('')
  const [expiresAt, setExpiresAt] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    const jobId = new URLSearchParams(window.location.search).get('job')
    if (!jobId) {
      setError('No episode was selected. Return to your screening room and choose an episode.')
      return
    }
    const load = async () => {
      try {
        const [dashboard, playback] = await Promise.all([accountApi.dashboard(), accountApi.playback(jobId)])
        const current = dashboard.episodes.find((item) => item.jobId === jobId)
        if (!current) throw new Error('This episode does not belong to the current account.')
        setEpisode(current)
        setSignedUrl(playback.signedUrl)
        setExpiresAt(playback.viewExpiresAt)
      } catch (caught) {
        if (caught instanceof ApiError && caught.status === 401) {
          window.location.replace(`/login/?next=${encodeURIComponent(`/watch/?job=${jobId}`)}`)
          return
        }
        setError(playbackError(caught))
      }
    }
    void load()
  }, [])

  const testDelivery = signedUrl.includes('stream.example.com')
  return (
    <main className="watch-page">
      <header className="account-topbar watch-topbar"><a href="/" aria-label="LIVE BEYOND home"><Logo /></a><a className="account-back" href="/dashboard/"><ArrowLeft aria-hidden="true" />Screening room</a></header>
      <section className="watch-stage" aria-label="Episode player">
        {!signedUrl && !error && <div className="watch-loading"><LoaderCircle className="spin" aria-hidden="true" /><p>Checking your viewing entitlement…</p></div>}
        {error && <div className="watch-error"><AlertCircle aria-hidden="true" /><h1>Playback unavailable</h1><p>{error}</p><a className="account-primary" href="/dashboard/">Return to episodes</a></div>}
        {signedUrl && !testDelivery && <iframe className="stream-player" src={signedUrl} title={episode?.title ?? 'LIVE BEYOND episode'} allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture" allowFullScreen referrerPolicy="no-referrer" />}
        {signedUrl && testDelivery && <div className="test-delivery"><Film aria-hidden="true" /><p className="account-eyebrow">LOCAL TEST DELIVERY</p><h1>Signed playback issued.</h1><p>The entitlement, ownership, delivery-window and short-lived URL checks passed. No real Cloudflare video exists in this test environment.</p><span>{signedUrl}</span></div>}
      </section>
      {episode && <section className="watch-meta"><div><p className="account-eyebrow">NOW SCREENING</p><h1>{episode.title}</h1><p>{episode.characterName} · {episode.resolution}</p></div><div><ShieldCheck aria-hidden="true" /><p>AI-generated adaptation<br />{expiresAt && `Viewing window ends ${new Date(expiresAt).toLocaleDateString('en-US')}`}</p></div></section>}
    </main>
  )
}

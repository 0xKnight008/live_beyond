import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertCircle, ArrowRight, ArrowUpRight, Check, ChevronRight, CreditCard, Film, LoaderCircle, LogOut, Play, Search, ShieldCheck, Sparkles, UserRound, X } from 'lucide-react'
import Logo from './Logo'
import PortraitScanner from './PortraitScanner'
import { accountApi, ApiError, type CoreCharacter, type DashboardData } from './account-api'
import './Account.css'

type Tab = 'overview' | 'characters' | 'episodes' | 'plan'

const statusLabel: Record<string, string> = {
  QUOTA_HELD: 'Preparing', QUEUED: 'Queued', STORYBOARDING: 'Storyboarding', ASSET_CHECK: 'Checking authorization',
  GENERATING: 'Generating', COMPOSING: 'Composing', QC: 'Quality review', READY: 'Ready for delivery',
  NOTIFYING: 'Delivering', DELIVERED: 'Ready to watch', FAILED: 'Needs attention', CANCELLED: 'Cancelled',
  MANUAL_REVIEW: 'Manual review', CONSENT_EXPIRED: 'Authorization expired', PENDING: 'Pending',
}

function CharacterStill({ character, eager = false }: { character: CoreCharacter; eager?: boolean }) {
  return <div className="character-still">
    <img src={character.stillUrl} alt={`2D adaptation still of ${character.name}`} loading={eager ? 'eager' : 'lazy'} width="512" height="768" />
    <div className="still-grain" aria-hidden="true" />
    <span>{character.characterId.slice(0, 2).toUpperCase()} / 1873</span>
  </div>
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null)
  const [tab, setTab] = useState<Tab>(() => new URLSearchParams(window.location.search).has('plan') ? 'plan' : 'overview')
  const [loading, setLoading] = useState(true)
  const [action, setAction] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('all')
  const [portraitReady, setPortraitReady] = useState(false)
  const [pendingConsent, setPendingConsent] = useState<{ consentId: string; authUrl: string } | null>(null)

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    try {
      setData(await accountApi.dashboard())
      setError('')
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) {
        window.location.replace('/login/')
        return
      }
      setError(caught instanceof Error ? caught.message : 'Your screening room could not be loaded.')
    } finally {
      if (!quiet) setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const hasActiveJobs = Boolean(data?.episodes.some((episode) => !['DELIVERED', 'FAILED', 'CANCELLED'].includes(episode.status)))
  useEffect(() => {
    if (!hasActiveJobs) return
    const timer = window.setInterval(() => void load(true), 2500)
    return () => window.clearInterval(timer)
  }, [hasActiveJobs, load])

  const selected = data?.characters.find((character) => character.characterId === data.selection?.characterId) ?? null
  const selectedConsent = data?.consents.find((consent) => consent.characterId === selected?.characterId && consent.status === 'ACTIVE') ?? null
  const groups = useMemo(() => [...new Set(data?.characters.map((character) => character.group) ?? [])], [data])
  const visibleCharacters = useMemo(() => data?.characters.filter((character) => {
    const matchesGroup = group === 'all' || character.group === group
    const search = query.trim().toLowerCase()
    return matchesGroup && (!search || `${character.name} ${character.nameZh} ${character.logline}`.toLowerCase().includes(search))
  }) ?? [], [data, group, query])

  const run = async (name: string, operation: () => Promise<void>) => {
    setAction(name)
    setError('')
    setNotice('')
    try { await operation() } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The action could not be completed.')
    } finally { setAction('') }
  }

  const choose = (characterId: string) => run(`character:${characterId}`, async () => {
    await accountApi.selectCharacter(characterId)
    setPendingConsent(null)
    setPortraitReady(false)
    await load(true)
    setNotice('Character selected. Complete the local portrait precheck to continue.')
  })

  const authorize = () => {
    if (!selected) return
    return run('authorize', async () => {
      const consent = await accountApi.startConsent(selected.characterId)
      if (consent.authUrl.includes('upstream.example')) {
        setPendingConsent(consent)
        setNotice('Local test authorization created. No portrait file was uploaded.')
      } else {
        window.location.assign(consent.authUrl)
      }
    })
  }

  const completeAuthorization = () => {
    if (!pendingConsent) return
    return run('complete-authorization', async () => {
      await accountApi.completeConsent(pendingConsent.consentId)
      setPendingConsent(null)
      await load(true)
      setNotice('Portrait authorization is active. Your first episode is ready to produce.')
    })
  }

  const produce = () => run('produce', async () => {
    await accountApi.startEpisode()
    await load(true)
    setTab('episodes')
    setNotice('Production entered the queue. This page will refresh as the film moves toward delivery.')
  })

  const checkout = (planCode: 'renew19.99' | 'burst59.99') => run(`checkout:${planCode}`, async () => {
    const result = await accountApi.checkout(planCode)
    window.location.assign(result.url)
  })

  const portal = () => run('portal', async () => {
    const result = await accountApi.portal()
    window.location.assign(result.url)
  })

  const revoke = () => {
    if (!selectedConsent || !window.confirm('Revoke this portrait authorization and stop related signed playback?')) return
    return run('revoke', async () => {
      await accountApi.revokeConsent(selectedConsent.consentId)
      await load(true)
      setNotice('Authorization revoked. Related signed playback has been stopped.')
    })
  }

  if (loading && !data) return <main className="account-loading"><Logo /><LoaderCircle className="spin" aria-hidden="true" /><p>Opening your screening room…</p></main>
  if (!data) return <main className="account-loading"><AlertCircle aria-hidden="true" /><h1>Screening room unavailable</h1><p>{error}</p><button className="account-primary" onClick={() => void load()}>Try again</button></main>

  const steps = [Boolean(selected), Boolean(selectedConsent), data.episodes.length > 0]
  return (
    <div className="dashboard-shell">
      <header className="account-topbar dashboard-topbar">
        <a href="/" aria-label="LIVE BEYOND home"><Logo /></a>
        <nav aria-label="Account navigation">
          {(['overview', 'characters', 'episodes', 'plan'] as Tab[]).map((item) => <button key={item} className={tab === item ? 'is-active' : ''} onClick={() => setTab(item)}>{item === 'plan' ? 'Plan & settings' : item}</button>)}
        </nav>
        <div className="account-user"><span>{data.user.email}</span><button className="icon-button" aria-label="Sign out" onClick={() => void run('logout', async () => { await accountApi.logout(); window.location.replace('/login/') })}><LogOut aria-hidden="true" /></button></div>
      </header>

      <main className="dashboard-main">
        <div className="dashboard-masthead">
          <div><p className="account-eyebrow">LIVE BEYOND / PRIVATE SCREENING ROOM</p><h1>{tab === 'overview' ? 'Your story, in production.' : tab === 'characters' ? 'The Gilded Age character library.' : tab === 'episodes' ? 'Your episodes.' : 'Plan & settings.'}</h1></div>
          <div className="edition-stamp"><span>FIRST EDITION</span><strong>1873</strong><small>26 CHARACTERS · 182 DECISIONS</small></div>
        </div>

        {(error || notice) && <div className={`account-banner ${error ? 'is-error' : ''}`} role="status">{error ? <AlertCircle aria-hidden="true" /> : <Check aria-hidden="true" />}<p>{error || notice}</p><button className="icon-button" aria-label="Dismiss message" onClick={() => { setError(''); setNotice('') }}><X aria-hidden="true" /></button></div>}

        {tab === 'overview' && <>
          <section className="overview-grid">
            <div className="overview-lead">
              {selected ? <><CharacterStill character={selected} eager /><div className="overview-character"><p className="account-eyebrow">YOUR SELECTED CHARACTER</p><h2>{selected.name}</h2><p>{selected.logline}</p><button className="text-button" onClick={() => setTab('characters')}>Change character<ArrowRight aria-hidden="true" /></button></div></> : <div className="empty-character"><UserRound aria-hidden="true" /><p className="account-eyebrow">STEP 01 / CHARACTER</p><h2>Whose life will you enter?</h2><p>Choose any of the 26 source-derived characters. Each has seven original and alternate-branch decisions.</p><button className="account-primary" onClick={() => setTab('characters')}>Open character library<ArrowRight aria-hidden="true" /></button></div>}
            </div>
            <aside className="production-sidebar">
              <p className="account-eyebrow">FIRST EPISODE / {data.freeEpisodeAvailable ? 'AVAILABLE' : 'USED'}</p>
              <h2>{data.freeEpisodeAvailable ? 'Your first chapter is on us.' : 'Continue your story.'}</h2>
              <ol className="setup-progress">{['Choose a core character', 'Authorize a portrait', 'Produce your episode'].map((label, index) => <li key={label} className={steps[index] ? 'is-complete' : ''}><span>{steps[index] ? <Check aria-hidden="true" /> : `0${index + 1}`}</span>{label}</li>)}</ol>
              <dl className="account-facts"><div><dt>Story</dt><dd>The Gilded Age</dd></div><div><dt>Format</dt><dd>720p · approx. 120 sec</dd></div><div><dt>Viewing</dt><dd>90 days from delivery</dd></div></dl>
              <button className="account-primary" disabled={!selected || !selectedConsent || action === 'produce'} onClick={() => void produce()}>{action === 'produce' ? <LoaderCircle className="spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}{data.freeEpisodeAvailable ? 'Produce my free episode' : 'Produce next episode'}</button>
              {!selectedConsent && <button className="text-button" onClick={() => setTab('characters')}>Complete portrait authorization<ChevronRight aria-hidden="true" /></button>}
            </aside>
          </section>
          <section className="overview-episodes"><div className="section-line-heading"><h2>Latest episode</h2><button className="text-button" onClick={() => setTab('episodes')}>View all<ArrowRight aria-hidden="true" /></button></div>
            {data.episodes[0] ? <EpisodeRow episode={data.episodes[0]} /> : <div className="empty-inline"><Film aria-hidden="true" /><p>No episodes yet. Your completed production and 90-day viewing window will appear here.</p></div>}
          </section>
        </>}

        {tab === 'characters' && <div className="characters-layout">
          <section className="character-catalog" aria-label="Core characters">
            <div className="catalog-tools"><label className="search-field"><Search aria-hidden="true" /><span className="visually-hidden">Search characters</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search 26 characters" /></label><label><span className="visually-hidden">Filter story line</span><select value={group} onChange={(event) => setGroup(event.target.value)}><option value="all">All six story lines</option>{groups.map((item) => <option key={item} value={item}>{item}</option>)}</select></label><span>{visibleCharacters.length} / 26</span></div>
            <div className="character-grid">{visibleCharacters.map((character, index) => {
              const isSelected = character.characterId === selected?.characterId
              const isWorking = action === `character:${character.characterId}`
              return <article className={`character-card ${isSelected ? 'is-selected' : ''}`} key={character.characterId}>
                <CharacterStill character={character} eager={index < 4} />
                <div className="character-card-copy"><p>{character.group}</p><h2>{character.name}</h2><span>{character.nameZh}</span><p>{character.logline}</p><button type="button" disabled={isWorking || isSelected} onClick={() => void choose(character.characterId)}>{isWorking ? <LoaderCircle className="spin" aria-hidden="true" /> : isSelected ? <Check aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}{isSelected ? 'Selected' : 'Choose character'}</button></div>
              </article>
            })}</div>
            {visibleCharacters.length === 0 && <div className="empty-inline"><Search aria-hidden="true" /><p>No characters match this search.</p><button className="text-button" onClick={() => { setQuery(''); setGroup('all') }}>Clear filters</button></div>}
          </section>
          <aside className="portrait-panel">
            {selected ? <><div className="portrait-selected"><span>SELECTED / {selected.entryNodeId}</span><h2>{selected.name}</h2><p>{selected.visualNote}</p></div>
              {selectedConsent ? <div className="consent-active"><ShieldCheck aria-hidden="true" /><h3>Portrait authorization active</h3><p>Private asset reference confirmed. Original portrait files are not stored by the application.</p><button className="account-primary" onClick={() => void produce()} disabled={action === 'produce'}><Sparkles aria-hidden="true" />Produce episode</button><button className="text-button danger-text" disabled={action === 'revoke'} onClick={() => void revoke()}>Revoke authorization</button></div> : <>
                <PortraitScanner key={selected.characterId} onReadyChange={setPortraitReady} />
                {!pendingConsent ? <button className="account-primary portrait-authorize" disabled={!portraitReady || action === 'authorize'} onClick={() => void authorize()}>{action === 'authorize' ? <LoaderCircle className="spin" aria-hidden="true" /> : <ShieldCheck aria-hidden="true" />}Authorize private portrait asset</button> : <button className="account-primary portrait-authorize" disabled={action === 'complete-authorization'} onClick={() => void completeAuthorization()}><Check aria-hidden="true" />Complete development authorization</button>}
              </>}
            </> : <div className="empty-character"><UserRound aria-hidden="true" /><h2>Select a character first.</h2><p>The portrait authorization will be bound to that character and your account.</p></div>}
          </aside>
        </div>}

        {tab === 'episodes' && <section className="episodes-section">
          <div className="section-line-heading"><p>{data.episodes.length} production{data.episodes.length === 1 ? '' : 's'} · polling active jobs</p><button className="account-primary" disabled={!selected || !selectedConsent || action === 'produce'} onClick={() => void produce()}><Sparkles aria-hidden="true" />New episode</button></div>
          {data.episodes.length ? <div className="episode-list">{data.episodes.map((episode) => <EpisodeRow key={episode.jobId} episode={episode} />)}</div> : <div className="empty-episodes"><Film aria-hidden="true" /><h2>The screen is waiting.</h2><p>Select a character and authorize a portrait before starting your first production.</p><button className="account-primary" onClick={() => setTab('characters')}>Set up my first episode<ArrowRight aria-hidden="true" /></button></div>}
        </section>}

        {tab === 'plan' && <div className="plan-layout">
          <section className="plan-section"><p className="account-eyebrow">CURRENT MEMBERSHIP</p><h2>{data.subscription ? `${data.subscription.planCode} · ${data.subscription.status}` : data.freeEpisodeAvailable ? 'Free first episode' : 'Free episode used'}</h2><p>{data.quota ? `${data.quota.available} of ${data.quota.total} episode credits available this cycle.` : 'No paid episode credits in the current cycle.'}</p>{data.subscription && <button className="text-button" disabled={action === 'portal'} onClick={() => void portal()}><CreditCard aria-hidden="true" />Manage billing in Stripe Customer Portal<ArrowUpRight aria-hidden="true" /></button>}
            <div className="dashboard-plans"><article><span>RENEW</span><h3>$19.99 <small>/ month</small></h3><p>One personalized 1080p episode per month.</p><button className="account-primary" disabled={action === 'checkout:renew19.99'} onClick={() => void checkout('renew19.99')}>Choose Renew<ArrowUpRight aria-hidden="true" /></button></article><article><span>BURST</span><h3>$59.99 <small>/ month</small></h3><p>Three personalized 1080p episodes per month.</p><button className="account-primary" disabled={action === 'checkout:burst59.99'} onClick={() => void checkout('burst59.99')}>Choose Burst<ArrowUpRight aria-hidden="true" /></button></article></div>
            <p className="hosted-note"><ShieldCheck aria-hidden="true" />Payment details are entered only on Stripe-hosted pages, never on LIVE BEYOND.</p>
          </section>
          <aside className="settings-section"><p className="account-eyebrow">ACCOUNT</p><dl className="account-facts"><div><dt>Email</dt><dd>{data.user.email}</dd></div><div><dt>Verification</dt><dd>{data.user.emailVerified ? 'Verified' : 'Pending'}</dd></div><div><dt>Session</dt><dd>HttpOnly · Secure on HTTPS</dd></div></dl><button className="text-button" onClick={() => void run('logout', async () => { await accountApi.logout(); window.location.replace('/login/') })}><LogOut aria-hidden="true" />Sign out on this device</button></aside>
        </div>}
      </main>
      <footer className="dashboard-footer"><span>THE GILDED AGE · PUBLIC-DOMAIN SOURCE ADAPTATION</span><span>No HBO series characters or costume designs.</span><a href="/privacy/">Privacy</a></footer>
    </div>
  )
}

function EpisodeRow({ episode }: { episode: DashboardData['episodes'][number] }) {
  const active = !['DELIVERED', 'FAILED', 'CANCELLED'].includes(episode.status)
  return <article className="episode-row">
    <div className="episode-poster">{episode.stillUrl ? <img src={episode.stillUrl} alt="" width="512" height="768" /> : <Film aria-hidden="true" />}<span>{episode.isFreeTrial ? 'FREE FIRST EPISODE' : 'NEW CHAPTER'}</span></div>
    <div className="episode-copy"><p className="account-eyebrow">{episode.characterName ?? 'THE GILDED AGE'}</p><h2>{episode.title}</h2><p>{episode.resolution} · {new Date(episode.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</p>{episode.viewExpiresAt && <p>Watch until {new Date(episode.viewExpiresAt).toLocaleDateString('en-US')}</p>}</div>
    <div className="episode-action"><span className={`status-chip ${active ? 'is-active' : ''}`}>{active && <LoaderCircle className="spin" aria-hidden="true" />}{statusLabel[episode.status] ?? episode.status}</span>{episode.playbackReady && episode.watchUrl ? <a className="account-primary" href={episode.watchUrl}><Play aria-hidden="true" />Watch episode</a> : <span className="episode-waiting">{active ? 'Production → delivery → playback' : 'Playback unavailable'}</span>}</div>
  </article>
}

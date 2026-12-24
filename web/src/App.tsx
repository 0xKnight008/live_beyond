import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUpRight, Check, ChevronDown, Menu, Play, RotateCcw, ShieldCheck, X } from 'lucide-react'
import { BRAND, content, type Locale } from './content'
import Logo from './Logo'
import { legalPath } from './legal'
import './App.css'

const sceneIds = ['hero', 'story', 'experience', 'how', 'rights', 'pricing', 'start']
const languageLinks: { locale: Locale; label: string; short: string }[] = [
  { locale: 'en-US', label: 'English (US)', short: 'EN' },
  { locale: 'zh-CN', label: '简体中文', short: '中文' },
  { locale: 'es-US', label: 'Español (US)', short: 'ES' },
]

function PopImage({ name, alt, eager = false }: { name: 'platform' | 'passenger' | 'silhouette'; alt: string; eager?: boolean }) {
  return (
    <picture>
      <source media="(max-width: 767px)" srcSet={`/media/${name}-768.webp`} />
      <source media="(min-width: 1600px)" srcSet={name === 'platform' ? '/media/platform-1920.webp' : `/media/${name}-1280.webp`} />
      <img
        src={`/media/${name}-1280.webp`}
        alt={alt}
        width={name === 'silhouette' ? 768 : 1280}
        height={name === 'silhouette' ? 960 : 854}
        loading={eager ? 'eager' : 'lazy'}
        fetchPriority={eager ? 'high' : 'auto'}
        decoding={eager ? 'sync' : 'async'}
      />
    </picture>
  )
}

function CustomCursor() {
  const dotRef = useRef<HTMLDivElement>(null)
  const ringRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const finePointer = window.matchMedia('(pointer: fine)')
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (!finePointer.matches || reducedMotion.matches) return

    let targetX = -40
    let targetY = -40
    let ringX = -40
    let ringY = -40
    let frame = 0
    const root = document.documentElement
    root.classList.add('has-custom-cursor')

    const onMove = (event: PointerEvent) => {
      targetX = event.clientX
      targetY = event.clientY
      if (dotRef.current) dotRef.current.style.transform = `translate3d(${targetX}px, ${targetY}px, 0)`
      const interactive = (event.target as HTMLElement).closest('a, button, summary, [role="button"]')
      ringRef.current?.classList.toggle('is-active', Boolean(interactive))
    }
    const animate = () => {
      ringX += (targetX - ringX) * 0.16
      ringY += (targetY - ringY) * 0.16
      if (ringRef.current) ringRef.current.style.transform = `translate3d(${ringX}px, ${ringY}px, 0)`
      frame = requestAnimationFrame(animate)
    }
    window.addEventListener('pointermove', onMove, { passive: true })
    frame = requestAnimationFrame(animate)
    return () => {
      root.classList.remove('has-custom-cursor')
      window.removeEventListener('pointermove', onMove)
      cancelAnimationFrame(frame)
    }
  }, [])

  return <><div ref={dotRef} className="cursor-dot" aria-hidden="true" /><div ref={ringRef} className="cursor-ring" aria-hidden="true" /></>
}

function Marquee() {
  const group = (hidden: boolean) => (
    <div className="marquee-group" aria-hidden={hidden || undefined}>
      <span>{BRAND.slogan}</span><b>+</b><span>{BRAND.domain}</span><b>+</b><span>YOUR FACE. YOUR CHOICES. YOUR FILM.</span><b>+</b>
    </div>
  )
  return <div className="marquee" aria-label={`${BRAND.slogan} ${BRAND.domain}`}><div className="marquee-track">{group(false)}{group(true)}</div></div>
}

function HeroArt({ imageAlt, reality }: { imageAlt: string; reality: string }) {
  return (
    <div className="hero-art">
      <div className="art-color-field" aria-hidden="true" />
      <div className="art-dots" aria-hidden="true" />
      <div className="pop-frame hero-frame">
        <PopImage name="passenger" alt={imageAlt} eager />
        <div className="image-screen" aria-hidden="true" />
        <span className="frame-index">SUBJECT / 001</span>
      </div>
      <div className="pop-burst" aria-hidden="true"><span>PLAY<br />FREE!</span></div>
      <div className="speech-bubble"><p>{reality}</p><ArrowDown aria-hidden="true" /></div>
      <span className="registration-mark mark-one" aria-hidden="true">+</span>
      <span className="registration-mark mark-two" aria-hidden="true">+</span>
    </div>
  )
}

export default function App({ locale = 'en-US' }: { locale?: Locale }) {
  const c = content[locale]
  const [menuOpen, setMenuOpen] = useState(false)
  const [choiceId, setChoiceId] = useState<string | null>(null)
  const [openFaq, setOpenFaq] = useState<number | null>(null)
  const [selectedPlan, setSelectedPlan] = useState(c.pricing.plans[0].name)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const choice = c.demo.choices.find((item) => item.id === choiceId)

  useEffect(() => {
    if (!menuOpen) return
    document.body.style.overflow = 'hidden'
    document.getElementById('mobile-menu-close')?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false)
        menuButtonRef.current?.focus()
        return
      }
      if (event.key === 'Tab') {
        const menu = document.getElementById('mobile-menu')
        const focusable = Array.from(menu?.querySelectorAll<HTMLElement>('a[href], button:not([disabled])') ?? [])
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last?.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first?.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = ''
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  const closeMenu = () => {
    setMenuOpen(false)
    menuButtonRef.current?.focus()
  }
  const playScene = () => setChoiceId(null)

  return (
    <>
      <a className="skip-link" href="#main-content">Skip to content</a>
      <CustomCursor />
      <header className="site-header">
        <a className="wordmark brand-link" href={c.path} aria-label="LIVE BEYOND home"><Logo /></a>
        <nav className="desktop-nav" aria-label="Primary navigation">
          <a href="#story"><span>[1.]</span>{c.nav.story}</a><a href="#experience"><span>[2.]</span>{c.nav.experience}</a><a href="#how"><span>[3.]</span>{c.nav.how}</a><a href="#pricing"><span>[4.]</span>{c.nav.pricing}</a>
        </nav>
        <div className="header-actions">
          <nav className="language-nav" aria-label="Language selector">
            {languageLinks.map((item) => <a key={item.locale} className={item.locale === locale ? 'is-current' : ''} href={content[item.locale].path} lang={content[item.locale].htmlLang} aria-current={item.locale === locale ? 'page' : undefined} aria-label={item.label}>{item.short}</a>)}
          </nav>
          <a className="header-cta" href="#start">{c.nav.start}<ArrowUpRight aria-hidden="true" /></a>
          <button ref={menuButtonRef} className="menu-toggle" type="button" aria-label={c.menu.open} aria-expanded={menuOpen} aria-controls="mobile-menu" onClick={() => setMenuOpen(true)}><Menu aria-hidden="true" /></button>
        </div>
      </header>

      {menuOpen && <div id="mobile-menu" className="mobile-menu" role="dialog" aria-modal="true" aria-label={c.menu.open}>
        <button id="mobile-menu-close" className="menu-close" type="button" aria-label={c.menu.close} onClick={closeMenu}><X aria-hidden="true" /></button>
        <p className="menu-poster-label">LIVE BEYOND / MENU</p>
        <nav aria-label="Mobile navigation">
          {[c.nav.story, c.nav.experience, c.nav.how, c.nav.pricing, c.nav.faq].map((label, index) => <a key={label} href={`#${['story', 'experience', 'how', 'pricing', 'faq'][index]}`} onClick={closeMenu}><span>0{index + 1}</span>{label}<ArrowRight aria-hidden="true" /></a>)}
        </nav>
        <div className="mobile-languages">{languageLinks.map((item) => <a key={item.locale} href={content[item.locale].path} lang={content[item.locale].htmlLang}>{item.label}</a>)}</div>
      </div>}

      <nav className="scene-pagination" aria-label="Scene navigation">{sceneIds.map((id, index) => <a key={id} href={`#${id}`} aria-label={c.menu.scenes[index]}><span>0{index + 1}</span></a>)}</nav>

      <main id="main-content">
        <section id="hero" className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <p className="kicker hero-kicker">{c.hero.kicker}</p>
            <h1 id="hero-title"><span>LIVE</span><span>BEYOND</span></h1>
            <p className="hero-slogan">{BRAND.slogan}</p>
            <p className="hero-synopsis">{c.hero.synopsis}</p>
            <div className="hero-actions"><a className="pop-button" href="#experience">{c.hero.cta}<ArrowUpRight aria-hidden="true" /></a><a className="text-link" href="#story">{c.hero.secondary}<ArrowDown aria-hidden="true" /></a></div>
          </div>
          <HeroArt imageAlt={c.hero.imageAlt} reality={BRAND.reality} />
          <div className="hero-meta">{c.hero.meta.map((item) => <span key={item}>{item}</span>)}</div>
        </section>
        <Marquee />

        <section id="story" className="story-section" aria-labelledby="story-title">
          <span className="story-number" aria-hidden="true">01</span>
          <div className="story-copy">
            <p className="kicker">{c.story.chapter}</p>
            <h2 id="story-title">{c.story.title}</h2>
            <p className="section-body">{c.story.body}</p>
            <blockquote>{c.story.quote}</blockquote>
            <ul className="story-details">{c.story.details.map((item) => <li key={item}>{item}</li>)}</ul>
          </div>
          <div className="story-art">
            <div className="pop-frame story-frame"><PopImage name="platform" alt={c.story.imageAlt} /><div className="image-screen" aria-hidden="true" /></div>
            <span className="vertical-note" aria-hidden="true">REALITY / OPTIONAL</span>
            <div className="story-caption"><b>11:47</b><span>PM</span></div>
          </div>
        </section>

        <section id="experience" className="experience-section" aria-labelledby="experience-title">
          <div className="section-heading split-heading"><div><p className="kicker">{c.demo.chapter}</p><h2 id="experience-title">{c.demo.title}</h2></div><p>{c.demo.body}</p></div>
          <div className={`branch-player ${choice ? 'has-result' : ''}`}>
            <div className="player-topline"><span>{c.demo.sceneLabel}</span><span className="live-indicator">LIVE STORY ENGINE</span></div>
            <div className="player-stage">
              <div className="stage-image" aria-hidden="true"><PopImage name="platform" alt="" /><div className="image-screen" /></div>
              <div className="stage-cross" aria-hidden="true">+</div>
              <p className="scene-prompt">{c.demo.prompt}</p>
            </div>
            <div className="choice-workspace">
              <p className="kicker">{choice ? c.demo.snapshotLabel : c.demo.chooseLabel}</p>
              {!choice ? <div className="choice-list">{c.demo.choices.map((item, index) => <button key={item.id} type="button" onClick={() => setChoiceId(item.id)}><span>0{index + 1}</span><strong>{item.label}</strong><ArrowRight aria-hidden="true" /></button>)}</div> : <div className="story-result" role="status"><p className="result-fact">{choice.fact}</p><h3>{choice.resultTitle}</h3><p>{choice.resultBody}</p><button className="replay-button" type="button" onClick={playScene}><RotateCcw aria-hidden="true" />{c.demo.reset}</button></div>}
            </div>
          </div>
        </section>

        <section id="how" className="process-section" aria-labelledby="how-title">
          <div className="section-heading process-heading"><p className="kicker">{c.how.chapter}</p><h2 id="how-title">{c.how.title}</h2><span className="process-side-note" aria-hidden="true">INPUT → STORY → FILM</span></div>
          <ol className="process-list">{c.how.steps.map((step, index) => <li key={step.title}><span className="process-number">0{index + 1}</span><h3>{step.title}</h3><p>{step.body}</p><ArrowUpRight aria-hidden="true" /></li>)}</ol>
        </section>

        <section id="rights" className="rights-section" aria-labelledby="rights-title">
          <div className="rights-art">
            <div className="pop-frame rights-frame"><PopImage name="silhouette" alt={c.consent.imageAlt} /><div className="image-screen" aria-hidden="true" /></div>
            <span className="rights-stamp">CONSENT<br />FIRST</span>
          </div>
          <div className="rights-copy"><p className="kicker">{c.consent.chapter}</p><h2 id="rights-title">{c.consent.title}</h2><p className="section-body">{c.consent.body}</p><ul>{c.consent.points.map((point) => <li key={point}><Check aria-hidden="true" />{point}</li>)}</ul><p className="disclosure"><ShieldCheck aria-hidden="true" />{c.consent.disclosure}</p></div>
        </section>

        <section id="pricing" className="pricing-section" aria-labelledby="pricing-title">
          <div className="section-heading split-heading"><div><p className="kicker">{c.pricing.chapter}</p><h2 id="pricing-title">{c.pricing.title}</h2></div><p>{c.pricing.body}</p></div>
          <div className="plan-list">{c.pricing.plans.map((plan, index) => <article className={`plan-row plan-${index + 1} ${selectedPlan === plan.name ? 'is-selected' : ''}`} key={plan.name}><span className="plan-index">0{index + 1}</span><div className="plan-name"><h3>{plan.name}</h3><p>{plan.description}</p></div><div className="plan-price"><strong>{plan.price}</strong><span>{plan.period}</span></div><ul>{plan.features.map((feature) => <li key={feature}>{feature}</li>)}</ul><a href="#start" onClick={() => setSelectedPlan(plan.name)} aria-label={`${plan.cta}: ${plan.name}`}>{plan.cta}<ArrowUpRight aria-hidden="true" /></a></article>)}</div>
          <p className="pricing-note">{c.pricing.note}</p>
        </section>

        <section id="faq" className="faq-section" aria-labelledby="faq-title">
          <div className="section-heading"><p className="kicker">{c.faq.chapter}</p><h2 id="faq-title">{c.faq.title}</h2><span className="faq-mark" aria-hidden="true">?</span></div>
          <div className="faq-list">{c.faq.items.map((item, index) => { const isOpen = openFaq === index; return <div className={`faq-item ${isOpen ? 'is-open' : ''}`} key={item.q}><h3><button type="button" aria-expanded={isOpen} aria-controls={`faq-answer-${index}`} onClick={() => setOpenFaq(isOpen ? null : index)}><span className="faq-number">0{index + 1}</span><span>{item.q}</span><ChevronDown aria-hidden="true" /></button></h3><div id={`faq-answer-${index}`} className="faq-answer" hidden={!isOpen}><p>{item.a}</p></div></div> })}</div>
        </section>

        <section id="start" className="final-scene" aria-labelledby="start-title">
          <div className="final-outline" aria-hidden="true">BEYOND</div>
          <div className="final-content"><p className="kicker">{c.final.kicker}</p><p className="final-slogan">{BRAND.slogan}</p><h2 id="start-title">{c.final.title}</h2><p>{c.final.body}</p><p className="selected-plan">{c.final.planLabel} <strong>{selectedPlan}</strong></p><a className="pop-button final-button" href="#experience" onClick={playScene}><Play aria-hidden="true" />{c.final.cta}</a><p className="final-note">{c.final.note}</p></div>
        </section>
      </main>

      <footer className="site-footer"><a className="wordmark footer-wordmark brand-link" href={c.path} aria-label="LIVE BEYOND home"><Logo /></a><p>{c.footer.tagline}</p><a className="footer-domain" href={c.path}>{BRAND.domain}<ArrowUpRight aria-hidden="true" /></a><div className="footer-links"><a href={legalPath(locale, 'terms')}>{c.footer.terms}</a><a href={legalPath(locale, 'privacy')}>{c.footer.privacy}</a><a href="https://github.com/0xKnight008/live_beyond" target="_blank" rel="noreferrer">{c.footer.github}<ArrowUpRight aria-hidden="true" /></a><a href="/credits.txt" target="_blank" rel="noreferrer">{c.footer.credits}</a></div><p className="footer-legal">{c.footer.legal} · {new Date().getFullYear()}</p></footer>
    </>
  )
}

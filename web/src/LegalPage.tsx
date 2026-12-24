import { ArrowLeft, ArrowUpRight } from 'lucide-react'
import type { ReactNode } from 'react'
import Logo from './Logo'
import { content, type Locale } from './content'
import { legalContent, legalPath, legalUi, type LegalKind } from './legal'
import './Legal.css'

const languages: { locale: Locale; label: string; short: string }[] = [
  { locale: 'en-US', label: 'English (US)', short: 'EN' },
  { locale: 'zh-CN', label: '简体中文', short: '中文' },
  { locale: 'es-US', label: 'Español (US)', short: 'ES' },
]

function withContactLinks(text: string): ReactNode {
  return text.split(/(legal@livebeyond\.io|privacy@livebeyond\.io)/g).map((part, index) => {
    if (part === 'legal@livebeyond.io' || part === 'privacy@livebeyond.io') {
      return <a className="legal-email" href={`mailto:${part}`} key={`${part}-${index}`}>{part}<ArrowUpRight aria-hidden="true" /></a>
    }
    return <span key={index}>{part}</span>
  })
}

export default function LegalPage({ locale, kind }: { locale: Locale; kind: LegalKind }) {
  const doc = legalContent[locale][kind]
  const ui = legalUi[locale]
  const home = content[locale]

  return (
    <div className={`legal-page legal-${kind}`}>
      <a className="skip-link" href="#legal-content">Skip to content</a>
      <header className="legal-header">
        <a className="legal-brand" href={home.path} aria-label="LIVE BEYOND home"><Logo /></a>
        <div className="legal-header-actions">
          <nav className="legal-languages" aria-label="Language selector">
            {languages.map((item) => <a key={item.locale} href={legalPath(item.locale, kind)} lang={content[item.locale].htmlLang} className={item.locale === locale ? 'is-current' : ''} aria-current={item.locale === locale ? 'page' : undefined} aria-label={item.label}>{item.short}</a>)}
          </nav>
          <a className="legal-back" href={home.path}><ArrowLeft aria-hidden="true" />{ui.backHome}</a>
        </div>
      </header>

      <main id="legal-content">
        <section className="legal-hero" aria-labelledby="legal-title">
          <div className="legal-hero-inner">
            <p className="legal-kicker">{ui.legalLabel}</p>
            <h1 id="legal-title">{doc.title}</h1>
            <p className="legal-description">{doc.description}</p>
            <p className="legal-effective">{ui.effectiveLabel}: <strong>{doc.effective}</strong></p>
          </div>
          <div className="legal-hero-mark" aria-hidden="true"><Logo iconOnly /></div>
        </section>

        <div className="legal-layout">
          <aside className="legal-toc">
            <p>{ui.contents}</p>
            <ol>{doc.sections.map((section, index) => <li key={section.title}><a href={`#legal-section-${index + 1}`}><span>{String(index + 1).padStart(2, '0')}</span>{section.title}</a></li>)}</ol>
          </aside>
          <article className="legal-article">
            <p className="legal-intro">{withContactLinks(doc.intro)}</p>
            {doc.sections.map((section, index) => (
              <section id={`legal-section-${index + 1}`} className="legal-section" key={section.title} aria-labelledby={`legal-heading-${index + 1}`}>
                <p className="legal-section-number">{String(index + 1).padStart(2, '0')}</p>
                <h2 id={`legal-heading-${index + 1}`}>{section.title}</h2>
                {section.paragraphs.map((paragraph) => <p key={paragraph}>{withContactLinks(paragraph)}</p>)}
                {section.bullets && <ul>{section.bullets.map((bullet) => <li key={bullet}>{withContactLinks(bullet)}</li>)}</ul>}
              </section>
            ))}
          </article>
        </div>
      </main>

      <footer className="legal-footer">
        <a className="legal-footer-brand" href={home.path}><Logo monochrome /></a>
        <nav aria-label="Legal navigation">
          <a href={legalPath(locale, 'terms')} aria-current={kind === 'terms' ? 'page' : undefined}>{legalContent[locale].terms.title}</a>
          <a href={legalPath(locale, 'privacy')} aria-current={kind === 'privacy' ? 'page' : undefined}>{legalContent[locale].privacy.title}</a>
          <a href={home.path}>{ui.backHome}<ArrowUpRight aria-hidden="true" /></a>
        </nav>
        <p>{home.footer.legal} · {new Date().getFullYear()}</p>
      </footer>
    </div>
  )
}

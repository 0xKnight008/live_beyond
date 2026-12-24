import React from 'react'
import { renderToString } from 'react-dom/server'
import { createServer } from 'vite'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const vite = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
const locales = ['en-US', 'zh-CN', 'es-US']
const escapeHtml = (value) => value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])

try {
  const { default: App } = await vite.ssrLoadModule('/src/App.tsx')
  const { default: LegalPage } = await vite.ssrLoadModule('/src/LegalPage.tsx')
  const { content, SITE_URL } = await vite.ssrLoadModule('/src/content.ts')
  const { legalContent, legalPath } = await vite.ssrLoadModule('/src/legal.ts')

  const pages = locales.flatMap((locale) => {
    const c = content[locale]
    return [
      { kind: 'home', locale, path: c.path, title: c.meta.title, description: c.meta.description, ogLocale: c.ogLocale, ogImage: c.ogImage },
      ...['terms', 'privacy'].map((kind) => {
        const doc = legalContent[locale][kind]
        return { kind, locale, path: legalPath(locale, kind), title: `${doc.title} | LIVE BEYOND`, description: doc.description, ogLocale: c.ogLocale, ogImage: c.ogImage }
      }),
    ]
  })

  for (const page of pages) {
    const outputFile = path.join(root, 'dist', page.path, 'index.html')
    let html = await readFile(outputFile, 'utf8')
    const canonical = `${SITE_URL}${page.path}`
    const c = content[page.locale]
    let structuredData

    if (page.kind === 'home') {
      structuredData = {
        '@context': 'https://schema.org',
        '@graph': [
          {
            '@type': 'WebApplication',
            '@id': `${SITE_URL}/#application`,
            name: 'LIVE BEYOND',
            url: canonical,
            applicationCategory: 'EntertainmentApplication',
            operatingSystem: 'Web',
            inLanguage: locales,
            description: page.description,
            offers: c.pricing.plans.map((plan) => ({
              '@type': 'Offer', name: plan.name, price: plan.price.replace('$', ''), priceCurrency: 'USD', url: `${canonical}#pricing`,
            })),
          },
          {
            '@type': 'FAQPage',
            '@id': `${canonical}#faq`,
            mainEntity: c.faq.items.map((item) => ({
              '@type': 'Question', name: item.q, acceptedAnswer: { '@type': 'Answer', text: item.a },
            })),
          },
        ],
      }
    } else {
      structuredData = {
        '@context': 'https://schema.org',
        '@type': 'WebPage',
        '@id': canonical,
        name: page.title,
        url: canonical,
        description: page.description,
        inLanguage: c.htmlLang,
        dateModified: '2026-12-24',
        isPartOf: { '@type': 'WebSite', name: 'LIVE BEYOND', url: `${SITE_URL}/` },
      }
    }

    const element = page.kind === 'home'
      ? React.createElement(App, { locale: page.locale })
      : React.createElement(LegalPage, { locale: page.locale, kind: page.kind })
    const renderedApp = renderToString(element)
    const localizedUrl = (locale) => `${SITE_URL}${page.kind === 'home' ? content[locale].path : legalPath(locale, page.kind)}`
    const replacements = {
      __LANG__: c.htmlLang,
      __TITLE__: escapeHtml(page.title),
      __DESCRIPTION__: escapeHtml(page.description),
      __CANONICAL__: canonical,
      __OG_LOCALE__: page.ogLocale,
      __OG_IMAGE__: `${SITE_URL}${page.ogImage}`,
      __EN_URL__: localizedUrl('en-US'),
      __ZH_URL__: localizedUrl('zh-CN'),
      __ES_URL__: localizedUrl('es-US'),
      __JSON_LD__: JSON.stringify(structuredData).replace(/</g, '\\u003c'),
    }
    for (const [key, value] of Object.entries(replacements)) html = html.replaceAll(key, value)
    html = html.replace('<div id="root"></div>', `<div id="root">${renderedApp}</div>`)

    const alternateLocales = Object.values(content).filter((item) => item.htmlLang !== c.htmlLang)
    const alternateMeta = alternateLocales.map((item) => `<meta property="og:locale:alternate" content="${item.ogLocale}" />`).join('\n    ')
    html = html.replace(`<meta property="og:locale" content="${c.ogLocale}" />`, `<meta property="og:locale" content="${c.ogLocale}" />\n    ${alternateMeta}`)
    await writeFile(outputFile, html)
    console.log(`prerendered ${page.path}`)
  }

  const urlEntries = pages.map((page) => {
    const localizedUrl = (locale) => `${SITE_URL}${page.kind === 'home' ? content[locale].path : legalPath(locale, page.kind)}`
    const links = locales.map((locale) => `<xhtml:link rel="alternate" hreflang="${content[locale].htmlLang}" href="${localizedUrl(locale)}" />`).join('')
    return `  <url><loc>${canonicalFor(page)}</loc>${links}<xhtml:link rel="alternate" hreflang="x-default" href="${localizedUrl('en-US')}" /></url>`
  })
  function canonicalFor(page) {
    return `${SITE_URL}${page.path}`
  }
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urlEntries.join('\n')}\n</urlset>\n`
  await writeFile(path.join(root, 'dist/sitemap.xml'), sitemap)
  await writeFile(path.join(root, 'dist/robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`)
} finally {
  await vite.close()
}

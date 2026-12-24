# LIVE BEYOND Website

The public LIVE BEYOND landing page and legal website, built with React 19, TypeScript, and Vite. The default locale is `en-US`, with localized Chinese (`zh-CN`) and Spanish (`es-US`) versions.

## Local development

Requirements: Node.js 20 or later and npm.

```bash
npm ci
npm run dev
```

Vite prints the local development URL. The site is a static frontend and does not require the backend for local preview.

## Production build

```bash
npm ci
npm run lint
npm run build
npm run preview
```

The production output is written to `dist/`. The build runs TypeScript validation, bundles all HTML entry points, prerenders route content, writes locale-specific metadata, and generates `sitemap.xml`.

## Routes

| Locale | Home | Terms of Use | Privacy Policy |
|---|---|---|---|
| English (`en-US`, default) | `/` | `/terms/` | `/privacy/` |
| Chinese (`zh-CN`) | `/zh-cn/` | `/zh-cn/terms/` | `/zh-cn/privacy/` |
| Spanish (`es-US`) | `/es-us/` | `/es-us/terms/` | `/es-us/privacy/` |

Every route has prerendered content, a canonical URL, `hreflang` alternates, Open Graph metadata, and structured data. `public/robots.txt` allows crawling and points to the generated sitemap.

## Implementation notes

- `src/App.tsx`: interactive Pop Art landing page.
- `src/LegalPage.tsx` and `src/legal.ts`: localized legal pages and content.
- `src/Logo.tsx`: reusable Classic Pop Break The Frame logo without an arrow.
- `scripts/prerender.mjs`: static HTML, SEO metadata, structured data, and sitemap generation.
- `public/credits.txt`: stock imagery and font attribution.

Deploy `dist/` to a static host that serves directory `index.html` files directly. No application secrets are required by this package.

The legal copy reflects the current consent-gated production and delivery model. Before production launch, confirm that `legal@livebeyond.io` and `privacy@livebeyond.io` are operational and obtain legal review for the launch jurisdictions.

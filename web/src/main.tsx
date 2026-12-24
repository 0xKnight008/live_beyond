import { StrictMode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import '@fontsource/antonio/400.css'
import '@fontsource/antonio/600.css'
import '@fontsource/antonio/700.css'
import '@fontsource/azeret-mono/400.css'
import '@fontsource/azeret-mono/600.css'
import './index.css'
import App from './App.tsx'
import LegalPage from './LegalPage.tsx'
import { localeFromPath } from './content'
import { legalKindFromPath } from './legal'

const locale = localeFromPath(window.location.pathname)
const legalKind = legalKindFromPath(window.location.pathname)
const app = <StrictMode>{legalKind ? <LegalPage locale={locale} kind={legalKind} /> : <App locale={locale} />}</StrictMode>
const root = document.getElementById('root')!

if (root.hasChildNodes()) {
  hydrateRoot(root, app)
} else {
  createRoot(root).render(app)
}

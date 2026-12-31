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
import AuthPage from './AuthPage'
import DashboardPage from './DashboardPage'
import WatchPage from './WatchPage'

const pathname = window.location.pathname
const locale = localeFromPath(pathname)
const legalKind = legalKindFromPath(pathname)
const page = legalKind
  ? <LegalPage locale={locale} kind={legalKind} />
  : pathname.startsWith('/login/')
    ? <AuthPage />
    : pathname.startsWith('/dashboard/')
      ? <DashboardPage />
      : pathname.startsWith('/watch/')
        ? <WatchPage />
        : <App locale={locale} />
const app = <StrictMode>{page}</StrictMode>
const root = document.getElementById('root')!

if (root.hasChildNodes()) {
  hydrateRoot(root, app)
} else {
  createRoot(root).render(app)
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js')
  })
}

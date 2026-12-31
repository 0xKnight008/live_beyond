const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.DEV ? '/api' : 'https://api.livebeyond.io')).replace(/\/$/, '')

export interface User {
  userId: string
  email: string
  emailVerified: boolean
  locale: string
}

export interface CoreCharacter {
  characterId: string
  name: string
  nameZh: string
  group: string
  groupZh: string
  role: string
  logline: string
  entryNodeId: string
  stillUrl: string
  visualNote: string
}

export interface CharacterSelection {
  userId: string
  scriptId: string
  characterId: string
  updatedAt: string
}

export interface Episode {
  jobId: string
  title: string
  characterId: string | null
  characterName: string | null
  stillUrl: string | null
  status: string
  isFreeTrial: boolean
  resolution: string
  createdAt: string
  updatedAt: string
  playbackReady: boolean
  deliveryId: string | null
  viewExpiresAt: string | null
  watchUrl: string | null
}

export interface DashboardData {
  user: User
  selection: CharacterSelection | null
  characters: CoreCharacter[]
  subscription: { status: string; planCode: string; cycleEnd: string } | null
  quota: { available: number; total: number; used: number; held: number } | null
  freeEpisodeAvailable: boolean
  consents: { consentId: string; characterId: string; status: string; expiresAt?: string }[]
  episodes: Episode[]
}

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...init.headers },
  })
  const body = await response.json().catch(() => ({})) as { message?: string }
  if (!response.ok) throw new ApiError(body.message ?? `Request failed (${response.status}).`, response.status)
  return body as T
}

export const accountApi = {
  requestMagicLink: (email: string) => request<{ accepted: boolean; developmentVerifyToken?: string }>('/auth/magic-link', {
    method: 'POST', body: JSON.stringify({ email, locale: 'en-US' }),
  }),
  verify: (token: string) => request<{ user: User }>('/auth/verify', {
    method: 'POST', body: JSON.stringify({ token }),
  }),
  logout: () => request<{ signedOut: boolean }>('/auth/logout', { method: 'POST', body: '{}' }),
  dashboard: () => request<DashboardData>('/me/dashboard'),
  selectCharacter: (characterId: string) => request<{ selection: CharacterSelection }>('/me/character', {
    method: 'PUT', body: JSON.stringify({ characterId }),
  }),
  startConsent: (characterId: string) => request<{ consentId: string; authUrl: string }>('/me/portrait-consents', {
    method: 'POST', body: JSON.stringify({ characterId }),
  }),
  completeConsent: (consentId: string) => request<{ consentId: string; status: string }>(`/me/portrait-consents/${consentId}/complete`, {
    method: 'POST', body: JSON.stringify({ assetId: crypto.randomUUID(), authorization: 'local-test-adapter' }),
  }),
  revokeConsent: (consentId: string) => request<{ status: string }>(`/me/portrait-consents/${consentId}/revoke`, {
    method: 'POST', body: '{}',
  }),
  startEpisode: () => request<{ jobId: string; status: string }>('/me/episodes', {
    method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID() }, body: '{}',
  }),
  playback: (jobId: string) => request<{ signedUrl: string; expiresAt: string; viewExpiresAt: string }>(`/me/episodes/${encodeURIComponent(jobId)}/playback`),
  checkout: (planCode: 'renew19.99' | 'burst59.99') => request<{ url: string }>('/me/billing/checkout', {
    method: 'POST', body: JSON.stringify({ planCode }),
  }),
  portal: () => request<{ url: string }>('/me/billing/portal', { method: 'POST', body: '{}' }),
}

/**
 * Ghost Admin API + webhook helpers. Web-standard APIs only (fetch, WebCrypto),
 * so they run unchanged in Cloudflare Workers and Node 20+.
 */
import { transformLexical, type TransformResult } from './lexical'
import type { ColorCodeThemes } from './theme'

const enc = new TextEncoder()

const hexToBytes = (hex: string): Uint8Array<ArrayBuffer> => new Uint8Array(hex.match(/../g)!.map(b => parseInt(b, 16)))
const bytesToHex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
const b64url = (data: string | ArrayBuffer) => {
  const bytes = typeof data === 'string' ? enc.encode(data) : new Uint8Array(data)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
}

const hmac = async (key: Uint8Array<ArrayBuffer>, data: string) => {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return crypto.subtle.sign('HMAC', k, enc.encode(data))
}

/** Short-lived Admin API token from an "id:secret" Admin API key (HS256, aud /admin/). */
export async function adminToken(adminApiKey: string): Promise<string> {
  const [id, secret] = adminApiKey.split(':')
  if (!id || !secret) throw new Error('Ghost Admin API key must look like "id:secret"')
  const now = Math.floor(Date.now() / 1000)
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: id }))
  const payload = b64url(JSON.stringify({ iat: now, exp: now + 5 * 60, aud: '/admin/' }))
  const sig = b64url(await hmac(hexToBytes(secret), `${header}.${payload}`))
  return `${header}.${payload}.${sig}`
}

/**
 * Check `X-Ghost-Signature: sha256=<hex>, t=<ms>`, where hex is
 * HMAC-SHA256(secret, rawBody + t). Rejects stale timestamps (default 5 min).
 */
export async function verifyWebhookSignature(
  rawBody: string,
  header: string | null,
  secret: string,
  maxAgeMs = 5 * 60 * 1000,
): Promise<boolean> {
  if (!header) return false
  const sig = header.match(/sha256=([0-9a-f]{64})/i)?.[1]?.toLowerCase()
  const ts = header.match(/t=(\d+)/)?.[1]
  if (!sig || !ts) return false
  if (Math.abs(Date.now() - Number(ts)) > maxAgeMs) return false
  const expected = bytesToHex(await hmac(enc.encode(secret), `${rawBody}${ts}`))
  // Constant-time compare.
  let diff = expected.length ^ sig.length
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ (sig.charCodeAt(i) || 0)
  return diff === 0
}

export type Resource = 'posts' | 'pages'

export interface GhostClientOptions {
  /** Site URL, e.g. https://example.com (no trailing /ghost). */
  url: string
  adminApiKey: string
}

async function api<T>(opts: GhostClientOptions, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${opts.url.replace(/\/$/, '')}/ghost/api/admin/${path}`, {
    ...init,
    headers: {
      Authorization: `Ghost ${await adminToken(opts.adminApiKey)}`,
      'Content-Type': 'application/json',
      'Accept-Version': 'v6.0',
      ...init.headers,
    },
  })
  if (!res.ok) throw new Error(`Ghost ${init.method ?? 'GET'} ${path} → ${res.status}: ${await res.text()}`)
  return res.json() as Promise<T>
}

interface GhostDoc {
  id: string
  slug: string
  updated_at: string
  lexical: string | null
}

/**
 * Fetch one post/page, rewrite its code cards, and save it if anything changed.
 * The save sends the `updated_at` just read, so a concurrent edit makes Ghost
 * reject it (409) instead of silently losing that edit.
 */
export async function highlightGhostDoc(
  opts: GhostClientOptions,
  resource: Resource,
  id: string,
  themes: ColorCodeThemes,
): Promise<TransformResult & { slug: string }> {
  const got = await api<Record<Resource, GhostDoc[]>>(opts, `${resource}/${id}/?formats=lexical`)
  const doc = got[resource][0]
  if (!doc.lexical) {
    return {
      lexical: '',
      converted: 0,
      rethemed: 0,
      reverted: 0,
      skippedRestricted: 0,
      legacy: [],
      changed: false,
      slug: doc.slug,
    }
  }
  // Hand-pasted embeds are left to a reviewed CLI run (see its --dry-run list).
  const result = await transformLexical(doc.lexical, themes, { legacy: false })
  if (result.changed) {
    await api(opts, `${resource}/${id}/`, {
      method: 'PUT',
      body: JSON.stringify({ [resource]: [{ lexical: result.lexical, updated_at: doc.updated_at }] }),
    })
  }
  return { ...result, slug: doc.slug }
}

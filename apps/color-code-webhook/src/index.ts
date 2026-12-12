import { createThemes, highlightGhostDoc, verifyWebhookSignature, type Resource } from '@royalfig/color-code'

interface Env {
  GHOST_URL: string
  BASE_COLOR: string
  PALETTE_KIND: string
  PALETTE_STYLE: string
  GHOST_ADMIN_API_KEY: string
  WEBHOOK_SECRET: string
}

/**
 * Ghost webhook receiver. Register it for:
 *   post.published, post.published.edited, page.published, page.published.edited
 *
 * On each event it re-reads the post through the Admin API, converts code cards
 * to highlighted HTML cards (and re-themes earlier ones), and saves only if
 * something changed. Its own save fires post.published.edited again; that run
 * finds nothing to change, so there is no loop.
 *
 * Ghost gives up on a webhook after 2s, so the work runs in waitUntil and the
 * request is acknowledged immediately.
 */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method !== 'POST') return new Response('color-code webhook: POST only', { status: 405 })
    if (!env.WEBHOOK_SECRET || !env.GHOST_ADMIN_API_KEY) {
      return new Response('Worker is missing WEBHOOK_SECRET or GHOST_ADMIN_API_KEY', { status: 500 })
    }

    const raw = await request.text()
    if (!(await verifyWebhookSignature(raw, request.headers.get('x-ghost-signature'), env.WEBHOOK_SECRET))) {
      return new Response('Bad signature', { status: 401 })
    }

    let payload: Record<string, { current?: { id?: string } }>
    try {
      payload = JSON.parse(raw)
    } catch {
      return new Response('Bad JSON', { status: 400 })
    }

    const resource: Resource | null = payload.post ? 'posts' : payload.page ? 'pages' : null
    const id = resource && payload[resource === 'posts' ? 'post' : 'page']?.current?.id
    if (!resource || !id) return new Response('Not a post/page event; ignored', { status: 202 })

    const themes = createThemes({
      baseColor: env.BASE_COLOR,
      paletteKind: env.PALETTE_KIND as never,
      paletteStyle: env.PALETTE_STYLE as never,
    })

    ctx.waitUntil(
      highlightGhostDoc({ url: env.GHOST_URL, adminApiKey: env.GHOST_ADMIN_API_KEY }, resource, id, themes).then(
        r =>
          console.log(`${resource}/${r.slug}: converted ${r.converted}, re-themed ${r.rethemed}, saved ${r.changed}`),
        err => console.error(`${resource}/${id}: ${err instanceof Error ? err.message : err}`),
      ),
    )
    return new Response('Accepted', { status: 202 })
  },
} satisfies ExportedHandler<Env>

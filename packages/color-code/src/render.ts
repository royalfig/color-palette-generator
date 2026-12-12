import { createHighlighterCore, type HighlighterCore, type ThemeRegistration } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { LANG_LOADERS, resolveLang } from './languages'
import type { ColorCodeThemes } from './theme'

/**
 * Markup contract (shared with the theme's stylesheet and copy-button script):
 *
 *   <div class="cc-code" data-cc="1" data-lang="js" style="…light frame…; --cc-dark-*: …">
 *     <div class="cc-code-header" style="…">js</div>
 *     <pre class="shiki …" style="background-color:…;--shiki-dark-bg:…;color:…;--shiki-dark:…"><code>…</code></pre>
 *   </div>
 *   [<figcaption class="cc-code-caption">…</figcaption>]  (inside a <figure> when captioned)
 *
 * Light colors are inline literals, so the block renders correctly anywhere,
 * email included. Dark colors ride along as custom properties; the site's
 * stylesheet (color-code.css) swaps to them for dark mode. No font-family or
 * font-size is set: the host theme owns typography. No copy button in the
 * markup either: the host theme injects one into .cc-code-header on the web,
 * so email never shows a dead button.
 *
 * `data-cc="1"` marks a block this package made. Its source is recoverable from
 * the <pre> text, so reruns can re-theme it and --revert can restore the card.
 */
export const MARKER_ATTR = 'data-cc'
export const MARKUP_VERSION = '1'

let highlighterPromise: Promise<HighlighterCore> | undefined
const langPromises = new Map<string, Promise<void>>()
const loadedThemes = new Set<string>()

function getHighlighter() {
  highlighterPromise ??= createHighlighterCore({ themes: [], langs: [], engine: createJavaScriptRegexEngine() })
  return highlighterPromise
}

async function ensureLang(h: HighlighterCore, lang: string) {
  const loader = LANG_LOADERS[lang]
  if (!loader) return
  let p = langPromises.get(lang)
  if (!p) {
    p = h.loadLanguage(loader()).then(() => undefined)
    langPromises.set(lang, p)
  }
  await p
}

/** FNV-1a: short, stable id for a theme's contents. */
function hash(s: string) {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(36)
}

/**
 * Register a theme under a name derived from its contents. The name shows up in
 * the <pre> class list, so it must be the same on every run for identical
 * settings (that is what lets a rerun detect "nothing changed").
 */
async function ensureTheme(h: HighlighterCore, theme: ThemeRegistration, scheme: 'light' | 'dark') {
  const name = `cc-${scheme}-${hash(JSON.stringify(theme))}`
  if (!loadedThemes.has(name)) {
    await h.loadTheme({ ...theme, name })
    loadedThemes.add(name)
  }
  return name
}

export const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface RenderInput {
  code: string
  /** Language as written on the code card (kept verbatim for the label and revert). */
  language?: string
  /** Optional caption HTML from the Ghost code card. */
  caption?: string
}

/** Highlight one code block into the self-contained hybrid markup. */
export async function renderCodeBlock(input: RenderInput, themes: ColorCodeThemes): Promise<string> {
  const h = await getHighlighter()
  const lang = resolveLang(input.language)
  await ensureLang(h, lang)
  const light = await ensureTheme(h, themes.light as ThemeRegistration, 'light')
  const dark = await ensureTheme(h, themes.dark as ThemeRegistration, 'dark')

  const shikiHtml = h.codeToHtml(input.code, {
    lang,
    themes: { light, dark },
    defaultColor: 'light',
  })

  const { light: fl, dark: fd } = themes.frame
  const label = escapeHtml(input.language?.trim() || 'text')

  const container =
    `border:1px solid ${fl.outline};border-radius:8px;overflow:hidden;background:${fl.bg};` +
    `--cc-dark-outline:${fd.outline};--cc-dark-bg:${fd.bg};--cc-dark-fg:${fd.fg};`
  const header =
    `padding:8px 12px;background:${fl.bg};border-bottom:1px solid ${fl.outline};color:${fl.fg};` +
    `font-weight:600;letter-spacing:.05em;text-transform:uppercase;`
  const pre = `margin:0;padding:16px;overflow-x:auto;white-space:pre;`

  const preHtml = shikiHtml.replace(/(<pre\b[^>]*\bstyle=")/, `$1${pre}`)

  const block =
    `<div class="cc-code" ${MARKER_ATTR}="${MARKUP_VERSION}" data-lang="${escapeHtml(input.language ?? '')}" style="${container}">` +
    `<div class="cc-code-header" style="${header}">${label}</div>` +
    preHtml +
    `</div>`

  return input.caption
    ? `<figure class="cc-code-figure">${block}<figcaption class="cc-code-caption">${input.caption}</figcaption></figure>`
    : block
}

const decodeEntities = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')

/**
 * Recover the source of a block made by renderCodeBlock. Returns null for any
 * HTML that is not exactly one such block (hand-written embeds, legacy pasted
 * snippets), which callers then leave untouched.
 */
export function parseCodeBlock(html: string): Required<RenderInput> | null {
  const trimmed = html.trim()
  const open = trimmed.match(
    /^(?:<figure class="cc-code-figure">)?<div class="cc-code" data-cc="\d+" data-lang="([^"]*)"/,
  )
  if (!open) return null
  const code = trimmed.match(/<pre\b[^>]*><code>([\s\S]*)<\/code><\/pre><\/div>/)
  if (!code) return null
  const caption = trimmed.match(/<figcaption class="cc-code-caption">([\s\S]*)<\/figcaption><\/figure>$/)
  // Shiki emits one <span class="line"> per line joined by "\n"; strip the tags.
  const text = decodeEntities(code[1].replace(/<[^>]+>/g, ''))
  return { code: text, language: decodeEntities(open[1]), caption: caption?.[1] ?? '' }
}

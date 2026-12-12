import { createHighlighterCore, type HighlighterCore, type ThemeRegistration } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import { LANG_LOADERS, resolveLang } from './languages'
import type { ColorCodeThemes } from './theme'

/**
 * Markup contract (shared with the host site's stylesheet and copy-button script):
 *
 *   <div class="cc-code" data-cc="2" data-lang="js" style="color-scheme:…; …frame…">
 *     <div class="cc-code-header" style="…">js</div>
 *     <pre class="shiki" style="…"><code><span class="line"><span style="color:#D;color:light-dark(#L,#D)">…</span></span>…</code></pre>
 *   </div>
 *   [<figcaption class="cc-code-caption">…</figcaption>]  (inside a <figure> when captioned)
 *
 * Every color is written twice: a plain dark value, then light-dark(light, dark).
 * Clients that don't understand light-dark() (most email, old browsers,
 * sanitizers) keep the plain dark one, so dark is the default. Browsers resolve
 * light-dark() from the block's color-scheme, which is
 * `var(--cc-scheme, light dark)`: it follows the OS unless the host sets
 * --cc-scheme, e.g. `[data-mode="dark"] { --cc-scheme: dark }`.
 *
 * Typography uses the same pattern: plain default, then var(--cc-…, default),
 * so a host can restyle it without !important:
 *   --cc-font-family  --cc-font-size  --cc-line-height  --cc-label-size
 *
 * No copy button in the markup: the host injects one into .cc-code-header on
 * the web, so email never shows a dead button.
 *
 * `data-cc` marks a block this package made (the number is the markup version).
 * Its source is recoverable from the <pre> text, so reruns can re-theme it and
 * --revert can restore the card.
 */
export const MARKER_ATTR = 'data-cc'
export const MARKUP_VERSION = '2'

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
 * Register a theme under a name derived from its contents, so a settings change
 * registers fresh colors while identical settings reuse the loaded theme.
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

const MONO = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace'

/** `prop:dark;prop:light-dark(light,dark)`, the dark-first color pair. */
const ld = (prop: string, light: string, dark: string) => `${prop}:${dark};${prop}:light-dark(${light},${dark});`

/** `prop:fallback;prop:var(--name,fallback)`, a host-overridable default. */
const tunable = (prop: string, name: string, fallback: string) =>
  `${prop}:${fallback};${prop}:var(${name},${fallback});`

/**
 * Rewrite one Shiki style attribute (from defaultColor 'light-dark()') into the
 * compact dark-first form: drop the --shiki-* variables, add plain dark
 * fallbacks, and turn font-style/weight/decoration into real properties.
 */
function compactStyle(style: string): string {
  const decl = new Map<string, string>()
  for (const part of style.split(';')) {
    const i = part.indexOf(':')
    if (i > 0) decl.set(part.slice(0, i).trim(), part.slice(i + 1).trim())
  }
  let out = ''
  for (const prop of ['color', 'background-color']) {
    const m = decl.get(prop)?.match(/^light-dark\(\s*([^,]+?)\s*,\s*([^)]+?)\s*\)$/)
    if (m) out += ld(prop, m[1], m[2])
    else if (decl.has(prop)) out += `${prop}:${decl.get(prop)};`
  }
  // Shiki only exposes these as variables; light and dark themes share them.
  for (const [prop, key] of [
    ['font-style', 'font-style'],
    ['font-weight', 'font-weight'],
    ['text-decoration', 'text-decoration'],
  ]) {
    const v = decl.get(`--shiki-dark-${key}`) ?? decl.get(`--shiki-light-${key}`)
    if (v) out += `${prop}:${v};`
  }
  return out.replace(/;$/, '')
}

/** Highlight one code block into the self-contained, dark-first markup. */
export async function renderCodeBlock(input: RenderInput, themes: ColorCodeThemes): Promise<string> {
  const h = await getHighlighter()
  const lang = resolveLang(input.language)
  await ensureLang(h, lang)
  const light = await ensureTheme(h, themes.light as ThemeRegistration, 'light')
  const dark = await ensureTheme(h, themes.dark as ThemeRegistration, 'dark')

  const shikiHtml = h
    .codeToHtml(input.code, { lang, themes: { light, dark }, defaultColor: 'light-dark()' })
    .replace(/ style="([^"]*)"/g, (_, style: string) => ` style="${compactStyle(style)}"`)

  const { light: fl, dark: fd } = themes.frame
  const label = escapeHtml(input.language?.trim() || 'text')

  const container =
    tunable('color-scheme', '--cc-scheme', 'light dark') +
    `border:1px solid ${fd.outline};border-color:light-dark(${fl.outline},${fd.outline});` +
    `border-radius:8px;overflow:hidden;` +
    ld('background-color', fl.bg, fd.bg) +
    tunable('font-family', '--cc-font-family', MONO)
  const header =
    `padding:8px 12px;border-bottom:1px solid ${fd.outline};border-bottom-color:light-dark(${fl.outline},${fd.outline});` +
    ld('color', fl.fg, fd.fg) +
    tunable('font-size', '--cc-label-size', '12px') +
    `font-weight:600;letter-spacing:.05em;text-transform:uppercase;`
  const pre =
    `margin:0;padding:16px;overflow-x:auto;white-space:pre;` +
    tunable('font-size', '--cc-font-size', '13px') +
    tunable('line-height', '--cc-line-height', '1.5')

  // Shiki's pre: keep only its compacted colors, prefixed with our layout; drop
  // the theme-name classes and tabindex noise in favour of a stable class list.
  const preHtml = shikiHtml.replace(
    /^<pre\b[^>]*\bstyle="([^"]*)"[^>]*>/,
    (_, style: string) => `<pre class="shiki" style="${pre}${style}" tabindex="0">`,
  )

  const block =
    `<div class="cc-code" ${MARKER_ATTR}="${MARKUP_VERSION}" data-lang="${escapeHtml(input.language ?? '')}" style="${container}">` +
    `<div class="cc-code-header" style="${header}">${label}</div>` +
    preHtml +
    `</div>`

  return input.caption
    ? `<figure class="cc-code-figure">${block}<figcaption class="cc-code-caption">${input.caption}</figcaption></figure>`
    : block
}

/** A numeric character reference's character, or the reference unchanged if it isn't a valid code point. */
const fromRef = (ref: string, cp: number) => (cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ref)

const decodeEntities = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (ref, hex) => fromRef(ref, parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (ref, dec) => fromRef(ref, parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')

/** Everything up to (not including) the next `end`: keeps a match inside one block. */
const until = (end: string) => `((?:(?!${end})[\\s\\S])*)`

const BLOCK =
  '<div class="cc-code" data-cc="\\d+" data-lang="([^"]*)"[^>]*>' +
  '<div class="cc-code-header"[^>]*>[^<]*</div>' +
  `<pre\\b[^>]*><code>${until('</code>')}</code></pre></div>`
const BARE_BLOCK = new RegExp(`^${BLOCK}$`)
const CAPTIONED_BLOCK = new RegExp(
  `^<figure class="cc-code-figure">${BLOCK}<figcaption class="cc-code-caption">${until('</figcaption>')}</figcaption></figure>$`,
)

/**
 * Recover the source of a block made by renderCodeBlock. The card must be
 * exactly one block, optionally captioned: anything else in it (a note after
 * the block, a second block) returns null, so the card is left untouched
 * rather than rewritten without that content.
 */
export function parseCodeBlock(html: string): Required<RenderInput> | null {
  const trimmed = html.trim()
  const bare = trimmed.match(BARE_BLOCK)
  const captioned = bare ? null : trimmed.match(CAPTIONED_BLOCK)
  const m = bare ?? captioned
  if (!m) return null
  // Shiki emits one <span class="line"> per line joined by "\n"; strip the tags.
  return {
    code: decodeEntities(m[2].replace(/<[^>]+>/g, '')),
    language: decodeEntities(m[1]),
    caption: captioned?.[3] ?? '',
  }
}

/** Text of a Shiki <pre>: tags stripped, entities decoded. */
const preText = (inner: string) => decodeEntities(inner.replace(/<[^>]+>/g, ''))

/**
 * One hand-pasted single-scheme embed from the ColorCode Pro UI (before
 * data-cc existed): `<div class="cc-code" data-lang="…" style="…">`, an
 * unclassed header div with the language label, then Shiki's <pre>.
 */
function parseLegacySingle(html: string): Required<RenderInput> | null {
  const m = html.match(
    /^<div class="cc-code"(?: data-lang="([^"]*)")?[^>]*>\s*<div\b[^>]*>([^<]*)<\/div>\s*<pre\b[^>]*><code>((?:(?!<\/code>)[\s\S])*)<\/code><\/pre>\s*<\/div>$/,
  )
  if (!m || /\bdata-cc=/.test(html.slice(0, html.indexOf('>')))) return null
  const label = preText(m[2]).trim()
  const language = decodeEntities(m[1] ?? '').trim() || label
  return { code: preText(m[3]), language, caption: '' }
}

/**
 * Recover the source of a hand-pasted embed with no data-cc: one ColorCode Pro
 * single-scheme block, a dual snippet (a .cc-light and a .cc-dark copy of the
 * same code in one card, or .fs-light/.fs-dark), or an older s-code/fs-code
 * embed. Returns null for anything else, and for a
 * dual snippet whose two copies disagree, which is left untouched.
 */
export function parseLegacyCodeBlock(html: string): Required<RenderInput> | null {
  const trimmed = html.trim()
  const dual = trimmed.match(
    /^<div class="cc-light">\s*([\s\S]*?<\/pre>\s*<\/div>)\s*<\/div>\s*<div class="cc-dark">\s*([\s\S]*<\/pre>\s*<\/div>)\s*<\/div>$/,
  )
  if (dual) {
    const light = parseLegacySingle(dual[1])
    const dark = parseLegacySingle(dual[2])
    if (!light || !dark || light.code !== dark.code) return null
    return light
  }
  const fsDual = trimmed.match(
    /^<div class="fs-light">\s*([\s\S]*?<\/pre>\s*<\/div>)\s*<\/div>\s*<div class="fs-dark">\s*([\s\S]*<\/pre>\s*<\/div>)\s*<\/div>$/,
  )
  if (fsDual) {
    const light = parseNavEmbed(fsDual[1])
    const dark = parseNavEmbed(fsDual[2])
    if (!light || !dark || light.code !== dark.code) return null
    return light
  }
  return parseLegacySingle(trimmed) ?? parseNavEmbed(trimmed)
}

/**
 * An older embed from the site's previous highlighter: `<div class="s-code">`
 * (or `fs-code`), a `-code-nav` header with the language in a <span> and a copy
 * button, then Shiki's <pre>.
 */
function parseNavEmbed(html: string): Required<RenderInput> | null {
  const m = html.match(
    /^<div class="(f?s)-code">\s*<div class="\1-code-nav">\s*<span>([^<]*)<\/span>\s*<button\b[^>]*>(?:(?!<\/button>)[\s\S])*<\/button>\s*<\/div>\s*<pre\b[^>]*><code>((?:(?!<\/code>)[\s\S])*)<\/code><\/pre>\s*<\/div>$/,
  )
  if (!m) return null
  return { code: preText(m[3]), language: preText(m[2]).trim(), caption: '' }
}

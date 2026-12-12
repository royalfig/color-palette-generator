import { parseCodeBlock, parseLegacyCodeBlock, renderCodeBlock } from './render'
import type { ColorCodeThemes } from './theme'

/** Minimal Lexical node shape: Ghost cards are flat objects with a `type`. */
interface LexicalNode {
  type?: string
  children?: LexicalNode[]
  [key: string]: unknown
}

interface CodeBlockNode extends LexicalNode {
  type: 'codeblock'
  code: string
  language?: string
  caption?: string
}

interface HtmlNode extends LexicalNode {
  type: 'html'
  html: string
}

/** What Ghost's editor gives a new HTML card: shown everywhere, to everyone. */
const DEFAULT_VISIBILITY = {
  web: { nonMember: true, memberSegment: 'status:free,status:-free' },
  email: { memberSegment: 'status:free,status:-free' },
}

export interface TransformResult {
  /** The rewritten Lexical JSON string (identical to the input when nothing changed). */
  lexical: string
  /** Code cards turned into highlighted HTML cards. */
  converted: number
  /** Existing color-code HTML cards whose output changed (new colors or markup). */
  rethemed: number
  /** Color-code HTML cards turned back into code cards (revert mode). */
  reverted: number
  /**
   * Revert mode: cards left as HTML because they have restricted visibility
   * (members or email only), which a code card can't carry.
   */
  skippedRestricted: number
  /**
   * Hand-pasted ColorCode Pro embeds (no data-cc) found and converted, or
   * reverted. Listed separately so they can be checked by eye.
   */
  legacy: { language: string; firstLine: string }[]
  changed: boolean
}

export interface TransformOptions {
  /** Turn color-code HTML cards back into plain Ghost code cards. */
  revert?: boolean
  /**
   * Also convert (or revert) hand-pasted ColorCode Pro embeds. Default true.
   * The webhook passes false: those are converted only by a reviewed CLI run.
   */
  legacy?: boolean
}

/** Key-order-independent JSON, for comparing visibility settings. */
const canonical = (v: unknown): string =>
  v && typeof v === 'object'
    ? Array.isArray(v)
      ? `[${v.map(canonical).join(',')}]`
      : `{${Object.keys(v)
          .sort()
          .map(k => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
          .join(',')}}`
    : JSON.stringify(v)

/** True when an HTML card is shown to everyone, on the web and in email. */
const isPublic = (card: LexicalNode) => !card.visibility || canonical(card.visibility) === canonical(DEFAULT_VISIBILITY)

function walk(node: LexicalNode, visit: (n: LexicalNode, parent: LexicalNode[], i: number) => void) {
  const kids = node.children
  if (!Array.isArray(kids)) return
  kids.forEach((child, i) => {
    visit(child, kids, i)
    walk(kids[i], visit)
  })
}

/**
 * Rewrite every code card in a Ghost post's Lexical document.
 *
 * Forward (default): `codeblock` cards become HTML cards holding the hybrid
 * highlighted markup; existing color-code HTML cards are re-rendered from their
 * recovered source, so a palette change re-themes old posts. Idempotent: a
 * second run with the same settings reports `changed: false`, which is what
 * keeps the webhook from looping on its own edits.
 *
 * Hand-pasted ColorCode Pro embeds (no data-cc, including old dual light/dark
 * snippets) are recovered the same way and re-rendered, or reverted.
 *
 * Revert: color-code HTML cards become `codeblock` cards again.
 */
export async function transformLexical(
  lexical: string,
  themes: ColorCodeThemes | null,
  options: TransformOptions = {},
): Promise<TransformResult> {
  const doc = JSON.parse(lexical) as { root: LexicalNode }
  if (!options.revert && !themes) throw new Error('color-code: themes are required unless reverting')

  const jobs: Promise<void>[] = []
  let converted = 0
  let rethemed = 0
  let reverted = 0
  let skippedRestricted = 0
  const useLegacy = options.legacy ?? true
  const legacy: TransformResult['legacy'] = []
  const noteLegacy = (p: { language: string; code: string }) =>
    legacy.push({
      language: p.language,
      firstLine:
        p.code
          .split('\n')
          .find(l => l.trim())
          ?.trim() ?? '',
    })

  walk(doc.root, (node, siblings, i) => {
    if (options.revert) {
      if (node.type !== 'html') return
      const html = (node as HtmlNode).html
      let parsed = parseCodeBlock(html)
      let isLegacy = false
      if (!parsed && useLegacy) {
        parsed = parseLegacyCodeBlock(html)
        isLegacy = true
      }
      if (!parsed) return
      if (!isPublic(node)) {
        skippedRestricted++
        return
      }
      if (isLegacy) noteLegacy(parsed)
      const card: CodeBlockNode = {
        type: 'codeblock',
        version: 1,
        code: parsed.code,
        language: parsed.language,
        caption: parsed.caption,
      }
      siblings[i] = card
      reverted++
      return
    }

    if (node.type === 'codeblock') {
      const card = node as CodeBlockNode
      jobs.push(
        renderCodeBlock({ code: card.code ?? '', language: card.language, caption: card.caption }, themes!).then(
          html => {
            const replacement: HtmlNode = { type: 'html', version: 1, html, visibility: DEFAULT_VISIBILITY }
            siblings[i] = replacement
            converted++
          },
        ),
      )
    } else if (node.type === 'html') {
      const card = node as HtmlNode
      const parsed = parseCodeBlock(card.html)
      if (!parsed) {
        // A hand-pasted embed from the UI: re-render it as a marked block.
        const old = useLegacy ? parseLegacyCodeBlock(card.html) : null
        if (!old) return
        noteLegacy(old)
        jobs.push(
          renderCodeBlock(old, themes!).then(html => {
            siblings[i] = { ...card, html }
          }),
        )
        return
      }
      jobs.push(
        renderCodeBlock(parsed, themes!).then(html => {
          if (html === card.html) return
          siblings[i] = { ...card, html }
          rethemed++
        }),
      )
    }
  })

  await Promise.all(jobs)
  const changed = converted + rethemed + reverted + (options.revert ? 0 : legacy.length) > 0
  return {
    lexical: changed ? JSON.stringify(doc) : lexical,
    converted,
    rethemed,
    reverted,
    skippedRestricted,
    legacy,
    changed,
  }
}

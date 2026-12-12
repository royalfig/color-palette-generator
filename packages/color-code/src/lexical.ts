import { parseCodeBlock, renderCodeBlock } from './render'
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
  changed: boolean
}

export interface TransformOptions {
  /** Turn color-code HTML cards back into plain Ghost code cards. */
  revert?: boolean
}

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

  walk(doc.root, (node, siblings, i) => {
    if (options.revert) {
      if (node.type !== 'html') return
      const parsed = parseCodeBlock((node as HtmlNode).html)
      if (!parsed) return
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
      if (!parsed) return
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
  const changed = converted + rethemed + reverted > 0
  return { lexical: changed ? JSON.stringify(doc) : lexical, converted, rethemed, reverted, changed }
}

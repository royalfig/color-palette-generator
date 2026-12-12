#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { transformLexical } from './lexical'
import { renderCodeBlock } from './render'
import { createThemes, validateConfig, type ColorCodeConfig } from './theme'

const HELP = `color-code — ColorCode Pro highlighting from the command line

Usage:
  color-code render [file|-] --lang <lang>     Highlight code, print the HTML block
  color-code lexical [file|-] [--revert]       Rewrite a Ghost Lexical JSON document
  color-code ghost [options]                   Rewrite posts on a Ghost site via \`ghst\`
  color-code css                               Print the site stylesheet (dark mode, copy button)

Theme settings (flags win over the config file):
  --color <css-color>     Base color, e.g. "#3b82f6"
  --kind <kind>           ana | tas | tri | tet | com | spl
  --style <style>         square | triangle | circle | diamond
  --config <path>         JSON file with { baseColor, paletteKind, paletteStyle }
                          (default: ./color-code.config.json if present)

ghost options:
  --slug <slug>           Only this post (repeatable). Default: every post
  --pages                 Work on pages instead of posts
  --filter <nql>          Extra NQL filter, e.g. "status:published"
  --site <alias>          ghst site alias (default: ghst's active site)
  --revert                Turn color-code HTML cards back into code cards
  --dry-run               Report what would change; write nothing

Examples:
  color-code ghost --dry-run
  color-code ghost --slug my-post --color "#e85d75" --kind tri --style circle
  ghst --json post get --slug my-post --formats lexical --jq .posts[0].lexical -r | color-code lexical -
`

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    color: { type: 'string' },
    kind: { type: 'string' },
    style: { type: 'string' },
    config: { type: 'string' },
    lang: { type: 'string' },
    caption: { type: 'string' },
    slug: { type: 'string', multiple: true },
    pages: { type: 'boolean' },
    filter: { type: 'string' },
    site: { type: 'string' },
    revert: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
})

function loadConfig(): ColorCodeConfig {
  const path = values.config ?? (existsSync('color-code.config.json') ? 'color-code.config.json' : undefined)
  const file: Partial<ColorCodeConfig> = path ? JSON.parse(readFileSync(resolve(path), 'utf8')) : {}
  return validateConfig({
    baseColor: values.color ?? file.baseColor,
    paletteKind: (values.kind ?? file.paletteKind) as ColorCodeConfig['paletteKind'],
    paletteStyle: (values.style ?? file.paletteStyle) as ColorCodeConfig['paletteStyle'],
  })
}

async function readInput(arg: string | undefined) {
  if (!arg || arg === '-') {
    const chunks: Buffer[] = []
    for await (const c of process.stdin) chunks.push(c as Buffer)
    return Buffer.concat(chunks).toString('utf8')
  }
  return readFile(arg, 'utf8')
}

/**
 * Run ghst and return its stdout. Output goes to a temp file, not a pipe:
 * ghst exits before a large piped write drains, truncating big JSON (e.g.
 * every post's Lexical). File writes are synchronous, so nothing is lost.
 */
async function ghst(args: string[], tmp: string) {
  const base = ['--json', ...(values.site ? ['--site', values.site] : [])]
  const out = join(tmp, `ghst-${process.hrtime.bigint()}.json`)
  const fd = openSync(out, 'w')
  try {
    await new Promise<void>((ok, fail) => {
      const child = spawn('ghst', [...base, ...args], { stdio: ['ignore', fd, 'inherit'] })
      child.on('error', fail)
      child.on('exit', code =>
        code === 0 ? ok() : fail(new Error(`ghst ${args.slice(0, 2).join(' ')} exited ${code}`)),
      )
    })
  } finally {
    closeSync(fd)
  }
  return readFile(out, 'utf8')
}

interface GhostDoc {
  id: string
  slug: string
  lexical: string | null
  updated_at: string
}

async function ghostCommand() {
  const kind = values.pages ? 'page' : 'post'
  const key = values.pages ? 'pages' : 'posts'
  const themes = values.revert ? null : createThemes(loadConfig())
  const dry = values['dry-run']

  const filters = [values.filter, values.slug?.length ? `slug:[${values.slug.join(',')}]` : undefined].filter(Boolean)
  const listArgs = [kind, 'list', '--limit', 'all', '--formats', 'lexical', '--fields', 'id,slug,lexical,updated_at']
  // With several parts, parenthesize each: NQL's AND (+) binds tighter than OR
  // (,), so an ungrouped "a,b+slug:[x]" would mean a OR (b AND slug). A lone
  // part stays bare: Ghost ignores a filter that is one parenthesized group
  // and returns every post.
  if (filters.length) listArgs.push('--filter', filters.length > 1 ? filters.map(f => `(${f})`).join('+') : filters[0]!)
  const tmp = await mkdtemp(join(tmpdir(), 'color-code-'))
  let touched = 0
  const stale: string[] = []
  let restricted = 0
  const legacyFound: string[] = []
  try {
    const docs = (JSON.parse(await ghst(listArgs, tmp)) as Record<string, GhostDoc[]>)[key] ?? []
    // Never write outside an explicit --slug list, whatever the filter matched.
    if (values.slug?.length) {
      const extra = docs.filter(d => !values.slug!.includes(d.slug)).map(d => d.slug)
      if (extra.length) {
        throw new Error(
          `Filter matched ${key} outside --slug (${extra.slice(0, 5).join(', ')}${extra.length > 5 ? ', …' : ''}); nothing written.`,
        )
      }
    }
    for (const doc of docs) {
      if (!doc.lexical) continue
      const r = await transformLexical(doc.lexical, themes, { revert: values.revert })
      if (r.skippedRestricted) {
        restricted += r.skippedRestricted
        console.error(`${doc.slug}: ${r.skippedRestricted} members/email-only card(s) left as HTML`)
      }
      if (!r.changed) continue
      touched++
      const what = values.revert
        ? `${r.reverted} reverted`
        : `${r.converted} converted, ${r.rethemed} re-themed, ${r.legacy.length} pasted embed(s)`
      console.error(`${dry ? '[dry-run] ' : ''}${doc.slug}: ${what}`)
      for (const l of r.legacy) legacyFound.push(`  ${doc.slug} [${l.language || 'text'}] ${l.firstLine.slice(0, 70)}`)
      if (dry) continue
      // Save with the updated_at we read, so Ghost rejects the write (409) if
      // the post was edited after the list call instead of overwriting the edit.
      const file = join(tmp, `${doc.id}.json`)
      await writeFile(file, JSON.stringify({ [key]: [{ lexical: r.lexical, updated_at: doc.updated_at }] }))
      try {
        await ghst(['api', `/${key}/${doc.id}/`, '-X', 'PUT', '--input', file], tmp)
      } catch {
        touched--
        stale.push(doc.slug)
        console.error(`${doc.slug}: not saved (edited during the run, or the save failed); rerun to retry`)
      }
    }
    console.error(`${touched} of ${docs.length} ${key} ${dry ? 'would change' : 'updated'}.`)
    if (stale.length) console.error(`Not saved: ${stale.join(', ')}`)
    if (restricted)
      console.error(`${restricted} members/email-only card(s) kept as HTML (code cards can't be restricted).`)
    if (legacyFound.length) {
      console.error(
        `\nHand-pasted ColorCode Pro embeds ${dry ? 'to check' : values.revert ? 'reverted' : 'converted'} (${legacyFound.length}):`,
      )
      for (const line of legacyFound) console.error(line)
    }
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

async function main() {
  const [cmd, arg] = positionals
  if (values.help || !cmd) return void process.stdout.write(HELP)

  switch (cmd) {
    case 'render': {
      const code = await readInput(arg)
      const html = await renderCodeBlock(
        { code, language: values.lang, caption: values.caption },
        createThemes(loadConfig()),
      )
      process.stdout.write(html + '\n')
      return
    }
    case 'lexical': {
      const themes = values.revert ? null : createThemes(loadConfig())
      const r = await transformLexical(await readInput(arg), themes, { revert: values.revert })
      console.error(
        `converted ${r.converted}, re-themed ${r.rethemed}, reverted ${r.reverted}, pasted embeds ${r.legacy.length}`,
      )
      process.stdout.write(r.lexical + '\n')
      return
    }
    case 'ghost':
      return ghostCommand()
    case 'css': {
      const here = dirname(fileURLToPath(import.meta.url))
      process.stdout.write(await readFile(join(here, '..', 'color-code.css'), 'utf8'))
      return
    }
    default:
      throw new Error(`Unknown command "${cmd}". Run color-code --help.`)
  }
}

main().catch(err => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})

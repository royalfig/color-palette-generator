import type { LanguageInput } from 'shiki'

/**
 * Grammars the renderer can load, keyed by canonical Shiki id. Same set as the
 * ColorCode Pro UI (apps/color-code-pro/src/lib/languages.ts). Each is a dynamic
 * import, so a bundler (Vite, wrangler) only fetches/initializes what is used.
 */
export const LANG_LOADERS: Record<string, () => LanguageInput> = {
  typescript: () => import('@shikijs/langs/typescript'),
  tsx: () => import('@shikijs/langs/tsx'),
  javascript: () => import('@shikijs/langs/javascript'),
  jsx: () => import('@shikijs/langs/jsx'),
  python: () => import('@shikijs/langs/python'),
  go: () => import('@shikijs/langs/go'),
  rust: () => import('@shikijs/langs/rust'),
  java: () => import('@shikijs/langs/java'),
  c: () => import('@shikijs/langs/c'),
  cpp: () => import('@shikijs/langs/cpp'),
  csharp: () => import('@shikijs/langs/csharp'),
  ruby: () => import('@shikijs/langs/ruby'),
  php: () => import('@shikijs/langs/php'),
  kotlin: () => import('@shikijs/langs/kotlin'),
  swift: () => import('@shikijs/langs/swift'),
  sql: () => import('@shikijs/langs/sql'),
  html: () => import('@shikijs/langs/html'),
  css: () => import('@shikijs/langs/css'),
  scss: () => import('@shikijs/langs/scss'),
  vue: () => import('@shikijs/langs/vue'),
  svelte: () => import('@shikijs/langs/svelte'),
  astro: () => import('@shikijs/langs/astro'),
  markdown: () => import('@shikijs/langs/markdown'),
  graphql: () => import('@shikijs/langs/graphql'),
  json: () => import('@shikijs/langs/json'),
  yaml: () => import('@shikijs/langs/yaml'),
  toml: () => import('@shikijs/langs/toml'),
  xml: () => import('@shikijs/langs/xml'),
  bash: () => import('@shikijs/langs/bash'),
  docker: () => import('@shikijs/langs/docker'),
  diff: () => import('@shikijs/langs/diff'),
  handlebars: () => import('@shikijs/langs/handlebars'),
}

/** Common names people type into Ghost's code card language field. */
const ALIASES: Record<string, string> = {
  ts: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  node: 'javascript',
  py: 'python',
  golang: 'go',
  rs: 'rust',
  'c++': 'cpp',
  cs: 'csharp',
  'c#': 'csharp',
  rb: 'ruby',
  kt: 'kotlin',
  htm: 'html',
  md: 'markdown',
  gql: 'graphql',
  yml: 'yaml',
  sh: 'bash',
  shell: 'bash',
  shellscript: 'bash',
  zsh: 'bash',
  console: 'bash',
  dockerfile: 'docker',
  svg: 'xml',
  hbs: 'handlebars',
  jsonc: 'json',
  json5: 'json',
  patch: 'diff',
}

/** Canonical grammar id for a code-card language, or 'text' when unsupported. */
export function resolveLang(lang: string | undefined | null): string {
  const key = (lang ?? '').trim().toLowerCase()
  if (!key) return 'text'
  if (key in LANG_LOADERS) return key
  return ALIASES[key] ?? 'text'
}

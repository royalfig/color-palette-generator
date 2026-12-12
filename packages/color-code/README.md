# @royalfig/color-code

ColorCode Pro highlighting without the UI. It takes the same three settings (base color, harmony, shape) and produces
the same themes, as one HTML block per code card that works in light and dark. Use it from the CLI for bulk runs with
`ghst`, or from the Ghost webhook Worker in `apps/color-code-webhook`.

## Settings

`color-code.config.json` in the working directory, or `--color/--kind/--style` flags:

```json
{ "baseColor": "#e85d75", "paletteKind": "tri", "paletteStyle": "circle" }
```

## CLI (bootstrap with ghst)

Uses `ghst`'s active site and stored credentials (`--site <alias>` to pick another).

```bash
color-code ghost --dry-run                 # what would change, every post
color-code ghost                           # convert code cards on every post
color-code ghost --slug my-post            # one post
color-code ghost --pages                   # pages instead of posts
color-code ghost --revert                  # back to plain Ghost code cards
color-code render snippet.ts --lang ts     # one block to stdout
color-code lexical post.json [--revert]    # rewrite a Lexical document, stdin/stdout ok
color-code css                             # the site stylesheet
```

## What it does to a post

- Each Ghost **code card** becomes an **HTML card** holding the highlighted block. The language and caption are kept.
- Earlier blocks made this way (`data-cc="1"`) are re-rendered from their own source, so changing the settings and
  rerunning re-themes every post.
- Each post is saved with the `updated_at` that was read, so a post edited during a run is skipped (and reported), not
  overwritten.
- Running again with the same settings changes nothing. That is what keeps the webhook from looping.
- `--revert` turns the blocks back into code cards, with the code unchanged. Cards restricted to members or email are
  kept as HTML, because a code card can't carry that restriction.
- Snippets pasted in by hand from the ColorCode Pro UI before `data-cc` existed are converted too, including old dual
  light/dark snippets, which become one block. Their code comes from the `<pre>` text and their language from
  `data-lang` (or the header label). `--dry-run` lists them separately so you can check them first, and `--revert` turns
  them into code cards. The webhook leaves them alone; only the CLI converts them. A dual snippet whose light and dark
  copies differ is left alone. Older `s-code`/`fs-code` embeds from the site's previous highlighter (language in the
  `-code-nav` header) are handled the same way.

## Markup

```html
<div class="cc-code" data-cc="2" data-lang="js" style="color-scheme:light dark;color-scheme:var(--cc-scheme,light dark);…">
  <div class="cc-code-header" style="…">js</div>
  <pre class="shiki" style="…"><code><span class="line"><span style="color:#FF6D85;color:light-dark(#C70448,#FF6D85)">const</span>…</code></pre>
</div>
```

Blocks need no CSS. Every color is written twice: a plain dark value, then `light-dark(light, dark)`.

- **Browsers** (2024+) pick light or dark from the block's `color-scheme`, which follows the OS by default.
- **Email clients, older browsers and strict sanitizers** keep the plain dark value, so dark is the default.

A host site can adjust a block with these inherited variables (no `!important` needed):

| Variable           | Default                      |
| ------------------ | ---------------------------- |
| `--cc-scheme`      | `light dark` (follow the OS) |
| `--cc-font-family` | `ui-monospace, …, monospace` |
| `--cc-font-size`   | `13px`                       |
| `--cc-line-height` | `1.5`                        |
| `--cc-label-size`  | `12px` (the language label)  |

```css
/* a site whose dark-mode toggle sets html[data-mode] */
[data-mode='light'] {
  --cc-scheme: light;
}
[data-mode='dark'] {
  --cc-scheme: dark;
}
@media print {
  :root {
    --cc-scheme: light;
  }
}
```

The markup has no copy button, so email never shows a dead one. On the web, a site script adds one to `.cc-code-header`.
The optional `color-code.css` styles that button.

## Library

```ts
import { createThemes, renderCodeBlock, transformLexical } from '@royalfig/color-code'
const themes = createThemes({ baseColor: '#e85d75', paletteKind: 'tri', paletteStyle: 'circle' })
const html = await renderCodeBlock({ code, language: 'ts' }, themes)
```

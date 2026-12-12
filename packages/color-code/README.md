# @royalfig/color-code

ColorCode Pro highlighting without the UI. It takes the same three settings (base color, harmony, shape) and produces
the same themes, as one dual light/dark HTML block per code card. Use it from the CLI for bulk runs with `ghst`, or from
the Ghost webhook Worker in `apps/color-code-webhook`.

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
- Running again with the same settings changes nothing. That is what keeps the webhook from looping.
- `--revert` turns the blocks back into code cards, with the code unchanged.
- Hand-pasted snippets from the UI (no `data-cc`) are left alone.

## Markup

```html
<div class="cc-code" data-cc="1" data-lang="js" style="…light frame…;--cc-dark-bg:…;--cc-dark-outline:…;--cc-dark-fg:…">
  <div class="cc-code-header" style="…">js</div>
  <pre class="shiki …" style="background-color:…;--shiki-dark-bg:…;color:…;--shiki-dark:…"><code>…</code></pre>
</div>
```

The light colors are inline, so email gets a correct light block. The dark colors are custom properties, and
`color-code.css` switches to them on `html[data-mode="dark"]`, or by OS preference while `data-mode` is unset. The block
sets no font-family or font-size, and it has no copy button: the site script adds one to `.cc-code-header`.

## Library

```ts
import { createThemes, renderCodeBlock, transformLexical } from '@royalfig/color-code'
const themes = createThemes({ baseColor: '#e85d75', paletteKind: 'tri', paletteStyle: 'circle' })
const html = await renderCodeBlock({ code, language: 'ts' }, themes)
```

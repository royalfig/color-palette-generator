import { Editor } from '@/components/Editor/Editor'

import { LangSelect, PaletteKindSelect } from '@/components/Select/Select'
import { Separator } from '@/components/Separator/Separator'
import { SettingsMenu } from '@/components/Settings/SettingsMenu'
import { ThemeDownload } from '@/components/ThemeDownload/ThemeDownload'

import { LINE_COL, SHAPES, THEME_MODES } from '@/lib/const'
import { LANG_PLACEHOLDER, LANG_PRETTIER } from '@/lib/languages'
import { canFormat, formatCode } from '@/lib/prettier'
import { CopyIcon, MagicWandIcon, CheckIcon } from '@phosphor-icons/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import ColorPicker from '@/components/ColorPicker/ColorPicker'
import type { ThemeRegistration } from 'shiki'
import { useTheme } from '../../hooks/useTheme'
import { highlightCode } from '../../lib/shiki'
import { Button, ButtonGroup, IconButton } from '../Button/Button'
import './Container.css'
import { createThemes, renderCodeBlock } from '@royalfig/color-code'

export function Container() {
  const { theme, setTheme, paletteKind, setPaletteKind, paletteStyle, setPaletteStyle, activeTheme, baseColor, mode } =
    useTheme()

  const [lang, setLang] = useState(() => localStorage.getItem('lang') || 'typescript')

  const [copyButtonIconToUse, setCopyButtonIconToUse] = useState(<CopyIcon size={14} />)

  useEffect(() => {
    localStorage.setItem('lang', lang)
  }, [lang])
  const [renderedHtml, setRenderedHtml] = useState<string | null>(null)
  const savedCode = useRef<Record<string, string>>({ ...LANG_PLACEHOLDER })
  const textRef = useRef<HTMLTextAreaElement>(null)
  const highlightSerial = useRef(0)

  const handleLangChange = useCallback(
    (newLang: string) => {
      if (textRef.current) {
        // Persist the current language's edits, then load the target
        // language's own code (its prior edit, or the stock sample).
        savedCode.current[lang] = textRef.current.value
        textRef.current.value = savedCode.current[newLang] ?? LANG_PLACEHOLDER[newLang] ?? ''
      }
      setLang(newLang)
    },
    [lang],
  )

  const editorBg = activeTheme.colors['editor.background']
  const formatSupported = canFormat(LANG_PRETTIER[lang])

  // The theme control is a single button that cycles dual → light → dark,
  // showing the current mode's icon.
  const currentMode = THEME_MODES.find(m => m.value === theme) ?? THEME_MODES[0]
  const ModeIcon = currentMode.Icon
  const cycleTheme = () => {
    const i = THEME_MODES.findIndex(m => m.value === theme)
    setTheme(THEME_MODES[(i + 1) % THEME_MODES.length].value)
  }

  const doHighlight = useCallback(
    async (code: string) => {
      const serial = ++highlightSerial.current
      const html = await highlightCode(code, lang, activeTheme as ThemeRegistration)
      if (html && serial === highlightSerial.current) setRenderedHtml(html)
    },
    [lang, activeTheme],
  )

  useEffect(() => {
    const code = textRef.current?.value || ''
    if (!code) return
    doHighlight(code)
  }, [doHighlight])

  const handleChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      savedCode.current[lang] = e.target.value
      doHighlight(e.target.value)
    },
    [lang, doHighlight],
  )

  const handleFormat = useCallback(async () => {
    const parser = LANG_PRETTIER[lang]
    if (!canFormat(parser) || !textRef.current?.value) return
    try {
      const formatted = await formatCode(textRef.current.value, parser)
      textRef.current.value = formatted
      savedCode.current[lang] = formatted
      await doHighlight(formatted)
    } catch (err) {
      console.error(err)
    }
  }, [lang, doHighlight])

  // One dark-first snippet for every scheme: plain dark colors (what email and
  // sanitizers keep) followed by light-dark() pairs browsers resolve from the
  // reader's color scheme. Same markup the CLI and Ghost webhook produce.
  const copy = useCallback(async () => {
    const code = textRef.current?.value
    if (!code) return

    const snippet = await renderCodeBlock(
      { code, language: lang },
      createThemes({ baseColor, paletteKind, paletteStyle }),
    )

    await navigator.clipboard.writeText(snippet)
    setCopyButtonIconToUse(<CheckIcon size={14} />)
    setTimeout(() => {
      setCopyButtonIconToUse(<CopyIcon size={14} />)
    }, 2000)
  }, [lang, baseColor, paletteKind, paletteStyle])

  return (
    <div className="cc-card">
      {/* Header */}
      <div className="cc-header">
        <div className="cc-header-left">
          {/* Color picker */}
          <ColorPicker />
        </div>

        <div className="cc-header-right">
          {/* Palette kind */}
          <PaletteKindSelect paletteKind={paletteKind} setPaletteKind={setPaletteKind} />

          <Separator />

          <ButtonGroup label="Palette shape">
            {SHAPES.map(({ value, Icon }) => (
              <IconButton
                key={value}
                variant="ghost"
                aria-pressed={paletteStyle === value}
                aria-label={value}
                onClick={() => setPaletteStyle(value)}
                className={paletteStyle === value ? 'cc-btn-active' : ''}
              >
                <Icon size={14} />
              </IconButton>
            ))}
          </ButtonGroup>

          <Separator />

          <IconButton variant="ghost" aria-label={`Theme: ${currentMode.label} — click to cycle`} onClick={cycleTheme}>
            <ModeIcon size={14} weight={currentMode.value === 'dual' ? 'fill' : 'regular'} />
          </IconButton>

          <Separator />

          <SettingsMenu />
        </div>
      </div>

      <Editor
        editorBg={editorBg}
        renderedHtml={renderedHtml}
        textRef={textRef}
        onChange={handleChange}
        lineCol={LINE_COL}
        defaultValue={LANG_PLACEHOLDER[lang]}
      />

      {/* Footer */}
      <div className="cc-footer">
        <div className="cc-footer-left">
          {/* Lang selector */}
          <LangSelect handleLangChange={handleLangChange} lang={lang} />

          {formatSupported && (
            <>
              <Separator />

              <IconButton variant="ghost" aria-label="Format" onClick={handleFormat}>
                <MagicWandIcon size={14} />
              </IconButton>
            </>
          )}
        </div>

        <div className="cc-footer-right">
          {mode === 'snippet' ? (
            <Button variant="primary" icon={copyButtonIconToUse} aria-label="Copy embed snippet" onClick={copy}>
              Copy Snippet
            </Button>
          ) : (
            <ThemeDownload />
          )}
        </div>
      </div>
    </div>
  )
}

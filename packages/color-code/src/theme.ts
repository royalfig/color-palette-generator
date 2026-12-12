import {
  createPalettes,
  generateCodeThemePair,
  type BaseColorData,
  type CodeThemeOutput,
  type PaletteKinds,
  type PaletteStyle,
} from '@royalfig/color-palette-pro'

/** The same three inputs the ColorCode Pro UI exposes. */
export interface ColorCodeConfig {
  /** Base color, any CSS color string colorjs.io parses (e.g. "#3b82f6"). */
  baseColor: string
  /** Harmony: ana | tas | tri | tet | com | spl. */
  paletteKind: PaletteKinds
  /** Shape: square | triangle | circle | diamond (increasing chroma). */
  paletteStyle: PaletteStyle
}

export const PALETTE_KINDS = ['ana', 'tas', 'tri', 'tet', 'com', 'spl'] as const
export const PALETTE_STYLES = ['square', 'triangle', 'circle', 'diamond'] as const

/** Colors for the block's frame (border, header bar, label) in one scheme. */
export interface FrameColors {
  fg: string
  outline: string
  bg: string
}

export interface ColorCodeThemes {
  light: CodeThemeOutput
  dark: CodeThemeOutput
  frame: { light: FrameColors; dark: FrameColors }
}

/** Throws on a config the UI could not have produced. */
export function validateConfig(config: Partial<ColorCodeConfig>): ColorCodeConfig {
  const { baseColor, paletteKind, paletteStyle } = config
  if (!baseColor || typeof baseColor !== 'string') throw new Error('color-code: baseColor is required')
  if (!PALETTE_KINDS.includes(paletteKind as never)) {
    throw new Error(`color-code: paletteKind must be one of ${PALETTE_KINDS.join(', ')} (got ${paletteKind})`)
  }
  if (!PALETTE_STYLES.includes(paletteStyle as never)) {
    throw new Error(`color-code: paletteStyle must be one of ${PALETTE_STYLES.join(', ')} (got ${paletteStyle})`)
  }
  return { baseColor, paletteKind: paletteKind as PaletteKinds, paletteStyle: paletteStyle as PaletteStyle }
}

/**
 * Derive the light/dark Shiki themes and frame colors exactly as the UI's
 * ThemeProvider does (apps/color-code-pro/src/context/themeProvider.tsx), so a
 * block rendered here matches one copied from the app with the same settings.
 */
export function createThemes(config: ColorCodeConfig): ColorCodeThemes {
  const { baseColor, paletteKind, paletteStyle } = validateConfig(config)
  const colorSpace = { space: 'oklch', format: 'hex' } as const

  const palette = createPalettes({ color: baseColor, palette: paletteKind, style: paletteStyle, colorSpace })
  const base = palette.find(c => c.isBase)
  if (!base) throw new Error('color-code: palette has no base color')
  const pair = generateCodeThemePair({ baseColor: base.color, palette, paletteKind, paletteStyle })

  const frame = (isDarkMode: boolean): FrameColors => {
    const ui = createPalettes({
      color: baseColor,
      palette: paletteKind,
      style: paletteStyle,
      colorSpace,
      isUiMode: true,
      isDarkMode,
    })
    const pick = (code: string) => ui.find((x: BaseColorData) => x.code === code)?.string
    const fg = pick('on-surface-variant')
    const outline = pick('outline-variant')
    const bg = pick('container')
    if (!fg || !outline || !bg) throw new Error('color-code: missing UI frame color')
    return { fg, outline, bg }
  }

  return { light: pair.light, dark: pair.dark, frame: { light: frame(false), dark: frame(true) } }
}

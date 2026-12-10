// Theme: copy Logseq's own CSS variables into the plugin iframe so the panel
// matches the active theme, and derive canvas colours from them.

const HOST_CSS_VARIABLES = [
  '--ls-primary-background-color',
  '--ls-secondary-background-color',
  '--ls-tertiary-background-color',
  '--ls-primary-text-color',
  '--ls-secondary-text-color',
  '--ls-border-color',
  '--ls-link-text-color',
  '--ls-font-family',
]

export interface Palette {
  background: string
  text: string
  /** Links and secondary text. */
  muted: string
  border: string
  rootNode: string
  highlight: string
  node: string
  fontFamily: string
  isDark: boolean
}

export async function syncHostTheme(): Promise<void> {
  const documentRoot = document.documentElement
  try {
    const userConfigs = await logseq.App.getUserConfigs()
    documentRoot.dataset.theme = userConfigs.preferredThemeMode === 'dark' ? 'dark' : 'light'
  } catch {
    /* keep previous mode */
  }
  try {
    const resolvedValues = await logseq.UI.resolveThemeCssPropsVals(HOST_CSS_VARIABLES)
    for (const hostVariable of HOST_CSS_VARIABLES) {
      const pluginVariable = hostVariable.replace('--ls-', '--host-')
      const value = resolvedValues?.[hostVariable]?.trim()
      if (value) documentRoot.style.setProperty(pluginVariable, value)
      else documentRoot.style.removeProperty(pluginVariable)
    }
  } catch {
    /* fall back to the defaults in style.css */
  }
}

export function readPalette(): Palette {
  const computedStyle = getComputedStyle(document.documentElement)
  const readVariable = (name: string) => computedStyle.getPropertyValue(name).trim()
  return {
    background: readVariable('--bg'),
    text: readVariable('--text'),
    muted: readVariable('--muted'),
    border: readVariable('--border'),
    rootNode: readVariable('--root'),
    highlight: readVariable('--highlight'),
    node: readVariable('--node'),
    fontFamily: readVariable('--font') || 'sans-serif',
    isDark: document.documentElement.dataset.theme === 'dark',
  }
}

/** A 2D context used only to let the browser parse and normalise CSS colours. */
const colourParser = document.createElement('canvas').getContext('2d')!
const rgbaCache = new Map<string, string>()

/** Any CSS colour → rgba() string with the given alpha (memoised; called per node per frame). */
export function withAlpha(colour: string, alpha: number): string {
  const cacheKey = `${colour}|${alpha}`
  let rgba = rgbaCache.get(cacheKey)
  if (rgba === undefined) {
    rgba = toRgba(colour, alpha)
    rgbaCache.set(cacheKey, rgba)
  }
  return rgba
}

function toRgba(colour: string, alpha: number): string {
  colourParser.fillStyle = '#000'
  colourParser.fillStyle = colour
  const normalised = colourParser.fillStyle // #rrggbb or rgba(r, g, b, a)
  if (normalised.startsWith('#')) {
    const red = parseInt(normalised.slice(1, 3), 16)
    const green = parseInt(normalised.slice(3, 5), 16)
    const blue = parseInt(normalised.slice(5, 7), 16)
    return `rgba(${red}, ${green}, ${blue}, ${alpha})`
  }
  const channelsMatch = normalised.match(/rgba?\(([^)]+)\)/)
  if (!channelsMatch) return colour
  const [red, green, blue, existingAlpha = '1'] = channelsMatch[1].split(',').map((channel) => channel.trim())
  return `rgba(${red}, ${green}, ${blue}, ${Number(existingAlpha) * alpha})`
}

import { useMemo } from 'react'
import { create } from 'zustand'
import { BRAND } from './brand'

export type Mode = 'light' | 'dark'
const KEY = `${BRAND.storage}-theme`

function initialMode(): Mode {
  try {
    const s = localStorage.getItem(KEY)
    if (s === 'light' || s === 'dark') return s
  } catch { /* storage unavailable */ }
  return 'light'
}

function apply(mode: Mode) {
  document.documentElement.dataset.theme = mode
  try { localStorage.setItem(KEY, mode) } catch { /* ignore */ }
}

interface ThemeState { mode: Mode; set: (m: Mode) => void; toggle: () => void }
const first = initialMode()
document.documentElement.dataset.theme = first   // before first paint, so there is no flash

export const useTheme = create<ThemeState>((set, get) => ({
  mode: first,
  // the DOM attribute flips first so tokens read during the next render are already the new theme's
  set: (mode) => { apply(mode); set({ mode }) },
  toggle: () => get().set(get().mode === 'light' ? 'dark' : 'light'),
}))

export interface Tokens {
  mode: Mode
  ground: string; panel: string; sunken: string
  ink: string; ink2: string; ink3: string; line: string; line2: string
  brand: string; brandSoft: string; signal: string
  good: string; warn: string; bad: string
  goodText: string; warnText: string; badText: string
  cat: string[]
}

function css(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

export function readTokens(mode: Mode): Tokens {
  return {
    mode,
    ground: css('--ground'), panel: css('--panel'), sunken: css('--sunken'),
    ink: css('--ink'), ink2: css('--ink-2'), ink3: css('--ink-3'), line: css('--line'), line2: css('--line-2'),
    brand: css('--brand'), brandSoft: css('--brand-soft'), signal: css('--signal'),
    good: css('--good-mark'), warn: css('--warn-mark'), bad: css('--bad-mark'),
    goodText: css('--good'), warnText: css('--warn'), badText: css('--bad'),
    cat: [1, 2, 3, 4, 5, 6, 7, 8].map((i) => css(`--c${i}`)),
  }
}

/** Resolved theme colours for canvas charts (CSS variables cannot be used inside canvas). */
export function useTokens(): Tokens {
  const mode = useTheme((s) => s.mode)
  return useMemo(() => readTokens(mode), [mode])
}

/** One-hue sequential ramp (low to high) for magnitude. Steps from the validated blue ramp; dark mode starts near the surface. */
export function seq(t: Tokens): string[] {
  return t.mode === 'light'
    ? ['#e8f1fd', '#b6d5f8', '#6aabf1', '#2370cd', '#0e3d7e']
    : ['#14284a', '#1b4f8a', '#2370cd', '#519ced', '#b6d5f8']
}
/** Diverging ramp: blue (up) and red (down) with a neutral midpoint, per the system's polarity rule. */
export function div(t: Tokens): string[] {
  return t.mode === 'light'
    ? ['#b0262a', '#ec7e7f', '#efefef', '#6aabf1', '#1757ac']
    : ['#eb6263', '#8a3b44', '#2a3a52', '#2370cd', '#84b9f3']
}

/** Technical-drawing hatch used for forecast zones: 45 degree lines, drawn at device resolution. */
export function hatch(color: string, alpha = 0.55, size = 8) {
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const c = document.createElement('canvas')
  c.width = c.height = Math.round(size * dpr)
  const g = c.getContext('2d')!
  g.scale(dpr, dpr)
  g.strokeStyle = color; g.globalAlpha = alpha; g.lineWidth = 1
  g.beginPath()
  g.moveTo(0, size); g.lineTo(size, 0)
  g.moveTo(-size / 2, size / 2); g.lineTo(size / 2, -size / 2)
  g.moveTo(size / 2, size * 1.5); g.lineTo(size * 1.5, size / 2)
  g.stroke()
  return { image: c, repeat: 'repeat' as const, scaleX: 1 / dpr, scaleY: 1 / dpr }
}

/* Entity colours: slot order is fixed (never cycled, never ranked), so a colour always means the same family/region/channel. */
function slotMap(names: string[]): Record<string, number> {
  return Object.fromEntries(names.map((n, i) => [n, i]))
}
const FAMILY_SLOT = slotMap(['Brake & Safety Systems', 'Chassis & Structural', 'Electrical Assemblies', 'Hydraulic Systems', 'Powertrain Components', 'Precision Machined Parts', 'Thermal Management'])
const REGION_SLOT = slotMap(['North America', 'Europe', 'Asia Pacific', 'India', 'Latin America', 'Middle East & Africa'])
const CHANNEL_SLOT = slotMap(['Direct OEM', 'Tier-1 Distributor', 'Aftermarket', 'Export'])

export type EntityKind = 'family' | 'region' | 'channel'
const SLOTS: Record<EntityKind, Record<string, number>> = { family: FAMILY_SLOT, region: REGION_SLOT, channel: CHANNEL_SLOT }

/** Resolved hex for charts. */
export function entityColor(t: Tokens, kind: EntityKind, name: string): string {
  return t.cat[SLOTS[kind][name] ?? 7] ?? t.ink3
}
/** CSS variable reference for HTML elements (follows the theme automatically). */
export function entityVar(kind: EntityKind, name: string): string {
  return `var(--c${(SLOTS[kind][name] ?? 7) + 1})`
}

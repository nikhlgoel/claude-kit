import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Draft } from '../types'

// Click the "Themes" button above the prompt (or type /backdrop) to open the Themes pane:
// preview cards for every preset, a custom builder with a live preview, and "Remove theme".
// /backdrop <preset> | custom k=v ... | glass blur=.. opacity=.. | off  still work for typing.

type Spec = {
  mode: 'light' | 'dark'
  bg: string
  accent: string
  accent2: string
  pattern: 'none' | 'dots' | 'grid' | 'lines' | 'stars' | 'scribbles' | 'waves' | 'flowers' | 'leaves' | 'engraving' | 'topo' | 'hex' | 'constellation' | 'bubbles' | 'mandala'
  text: string
  blur: number
  opacity: number
  seed: number
  brightness: number   // 0.4 to 1.8, 1 = as chosen
  contrast: number     // 0.5 to 1.8
  saturation: number   // 0 to 2
  intensity: number    // 0.3 to 3: how strongly the pattern is drawn
  vignette: number     // 0 to 1: darkened (or lightened) edges
  density: number      // 0.5 to 3: how many flowers, leaves, stars, bubbles
  motion: 'still' | 'drift' | 'zoom' | 'sway'   // a very slow movement of the background; only the whole-window layer draws it
  image: string        // full path of a picture on this PC used as the background ('' = none); only the whole-window layer draws it
  native: boolean      // Claude's own look (no backdrop), in the chosen mode
  motionSpeed: 'slow' | 'calm' | 'lively'
  fit: 'fill' | 'fit' | 'stretch' | 'tile' | 'center'   // how a picture of your own sits in the window, like the Windows wallpaper modes
}
type Saved = Spec & { name?: string }

const PANE = 'themes'
const PRESETS: Record<string, Partial<Spec>> = {
  aurora:   { mode: 'dark',  bg: '#0b1220', accent: '#4fd1c5', accent2: '#6366f1', pattern: 'none' },
  midnight: { mode: 'dark',  bg: '#0f1117', accent: '#7aa2f7', accent2: '#bb9af7', pattern: 'stars' },
  graphite: { mode: 'dark',  bg: '#1b1b1d', accent: '#d97757', accent2: '#8b8b92', pattern: 'dots' },
  forest:   { mode: 'dark',  bg: '#0f1a14', accent: '#7bd389', accent2: '#2f855a', pattern: 'waves' },
  ocean:    { mode: 'dark',  bg: '#08202b', accent: '#38bdf8', accent2: '#0ea5a4', pattern: 'waves' },
  sunset:   { mode: 'dark',  bg: '#1d1020', accent: '#fb7185', accent2: '#f59e0b', pattern: 'none' },
  dracula:  { mode: 'dark',  bg: '#282a36', accent: '#bd93f9', accent2: '#ff79c6', pattern: 'grid' },
  noir:     { mode: 'dark',  bg: '#000000', accent: '#ffffff', accent2: '#9ca3af', pattern: 'lines' },
  sand:     { mode: 'light', bg: '#f6f1e7', accent: '#b45309', accent2: '#d6a35c', pattern: 'dots' },
  paper:    { mode: 'light', bg: '#fbfbfa', accent: '#2563eb', accent2: '#93c5fd', pattern: 'lines' },
  rose:     { mode: 'light', bg: '#fff1f3', accent: '#e11d48', accent2: '#f9a8d4', pattern: 'scribbles' },
  mint:     { mode: 'light', bg: '#effaf4', accent: '#059669', accent2: '#6ee7b7', pattern: 'waves' },
  bloom:    { mode: 'light', bg: '#fff4f6', accent: '#e8648a', accent2: '#f7b267', pattern: 'flowers', intensity: 1.3 },
  garden:   { mode: 'dark',  bg: '#0c1a12', accent: '#6fcf8e', accent2: '#c9e265', pattern: 'leaves', vignette: 0.45 },
  engraved: { mode: 'light', bg: '#f3ecdc', accent: '#6b4a2b', accent2: '#a58660', pattern: 'engraving', intensity: 1.4 },
  atlas:    { mode: 'dark',  bg: '#0d1620', accent: '#5eead4', accent2: '#60a5fa', pattern: 'topo', intensity: 1.3, vignette: 0.4 },
  nebula:   { mode: 'dark',  bg: '#0a0a1c', accent: '#a78bfa', accent2: '#f472b6', pattern: 'constellation', vignette: 0.5 },
  honey:    { mode: 'dark',  bg: '#1a1408', accent: '#fbbf24', accent2: '#f59e0b', pattern: 'hex' },
  lotus:    { mode: 'dark',  bg: '#190f1e', accent: '#f0abfc', accent2: '#fda4af', pattern: 'mandala', vignette: 0.4 },
  lagoon:   { mode: 'dark',  bg: '#06222e', accent: '#67e8f9', accent2: '#a78bfa', pattern: 'bubbles', vignette: 0.3 },
  blueprint:{ mode: 'dark',  bg: '#0a2540', accent: '#7dd3fc', accent2: '#fbbf24', pattern: 'grid' },
  tumble:   { mode: 'light', bg: '#f2efe8', accent: '#7c3aed', accent2: '#f59e0b', pattern: 'hex' },
}
const DEFAULTS: Spec = { mode: 'dark', bg: '#1b1b1d', accent: '#d97757', accent2: '#8b8b92', pattern: 'none', text: '', blur: 14, opacity: 0.55, seed: 7, brightness: 1, contrast: 1, saturation: 1, intensity: 1.35, vignette: 0, density: 1, motion: 'drift', image: '', native: false, motionSpeed: 'calm', fit: 'fill' }
const LIVE_ONLY: (keyof Spec)[] = ['motion', 'image', 'native', 'motionSpeed', 'fit']   // not part of the drawn scene, so they never change its fingerprint
const PATTERNS = ['none', 'dots', 'grid', 'lines', 'stars', 'scribbles', 'waves', 'flowers', 'leaves', 'engraving', 'topo', 'hex', 'constellation', 'bubbles', 'mandala']
const HEX = /^#[0-9a-fA-F]{6}$/
const MOTIONS = ['still', 'drift', 'zoom', 'sway'] as const
const MOTION_LABEL: Record<string, string> = { still: 'Still', drift: 'Drift', zoom: 'Zoom', sway: 'Sway' }
const SPEEDS = ['slow', 'calm', 'lively'] as const
const SPEED_LABEL: Record<string, string> = { slow: 'Slow', calm: 'Calm', lively: 'Lively' }
const FITS = ['fill', 'fit', 'stretch', 'tile', 'center'] as const
const FIT_LABEL: Record<string, string> = { fill: 'Fill (cover the window)', fit: 'Fit (show the whole picture)', stretch: 'Stretch', tile: 'Tile', center: 'Center (original size)' }
const FIT_HINT: Record<string, string> = { fill: 'Covers the whole window; the edges of the picture may be cropped.', fit: 'The whole picture is visible; the theme color fills the rest.', stretch: 'Fills the window exactly, even if the picture is squeezed.', tile: 'Repeats the picture at its own size.', center: 'The picture at its own size in the middle.' }
type Named = { name: string; hex: string }
const BG_COLORS: Named[] = [
  { name: 'Black', hex: '#0a0a0a' }, { name: 'Charcoal', hex: '#1b1b1d' }, { name: 'Slate', hex: '#1e2733' }, { name: 'Midnight', hex: '#0f1117' }, { name: 'Navy', hex: '#0a2540' },
  { name: 'Deep ocean', hex: '#06222e' }, { name: 'Forest', hex: '#0f2418' }, { name: 'Plum', hex: '#24102e' }, { name: 'Wine', hex: '#2e0f1a' }, { name: 'Espresso', hex: '#241a14' },
  { name: 'Snow', hex: '#fafafa' }, { name: 'Paper', hex: '#f2efe8' }, { name: 'Cream', hex: '#f3ecdc' }, { name: 'Sand', hex: '#f2e6d0' }, { name: 'Blush', hex: '#fbeaf0' },
  { name: 'Mint', hex: '#e8f6ee' }, { name: 'Sky', hex: '#e6f1fb' }, { name: 'Lavender', hex: '#eeeaf9' },
]
const ACCENT_COLORS: Named[] = [
  { name: 'Claude orange', hex: '#d97757' }, { name: 'Coral', hex: '#ff6b6b' }, { name: 'Red', hex: '#ef4444' }, { name: 'Rose', hex: '#fb7185' }, { name: 'Pink', hex: '#f472b6' },
  { name: 'Magenta', hex: '#d946ef' }, { name: 'Purple', hex: '#7c3aed' }, { name: 'Violet', hex: '#a78bfa' }, { name: 'Indigo', hex: '#6366f1' }, { name: 'Blue', hex: '#3b82f6' },
  { name: 'Sky blue', hex: '#7dd3fc' }, { name: 'Cyan', hex: '#67e8f9' }, { name: 'Teal', hex: '#2dd4bf' }, { name: 'Emerald', hex: '#10b981' }, { name: 'Green', hex: '#4ade80' },
  { name: 'Lime', hex: '#a3e635' }, { name: 'Lemon', hex: '#fde047' }, { name: 'Amber', hex: '#fbbf24' }, { name: 'Tangerine', hex: '#fb923c' }, { name: 'Brown', hex: '#92400e' },
  { name: 'Silver', hex: '#cbd5e1' }, { name: 'Gray', hex: '#8b8b92' },
]
// each ready-made theme starts with the movement that suits its pattern; it can be changed (or set to Still) in the editor
const PATTERN_MOTION: Record<string, Spec['motion']> = { none: 'drift', waves: 'drift', topo: 'drift', lines: 'drift', bubbles: 'drift', stars: 'zoom', constellation: 'zoom', mandala: 'zoom', flowers: 'sway', leaves: 'sway', scribbles: 'sway', dots: 'still', grid: 'still', hex: 'still', engraving: 'still' }
const specOf = (n: string): Spec => ({ ...DEFAULTS, motion: PATTERN_MOTION[(PRESETS[n] as Partial<Spec>).pattern ?? 'none'] ?? 'drift', ...PRESETS[n] }) as Spec
// Claude's own dark and light looks, kept as the last cards so the theme layer can be switched off without removing anything
const NATIVE: Record<string, { label: string; mode: 'light' | 'dark'; bg: string }> = {
  'claude-dark': { label: 'Claude dark', mode: 'dark', bg: '#262624' },
  'claude-light': { label: 'Claude light', mode: 'light', bg: '#faf9f5' },
}
const nativeSpec = (n: string): Spec => ({ ...DEFAULTS, mode: NATIVE[n]!.mode, bg: NATIVE[n]!.bg, native: true, motion: 'still', image: '', pattern: 'none' }) as Spec
const IMG_RE = /[.](png|jpe?g|webp|avif|gif|bmp)$/i
const MAX_IMG = 30 * 1024 * 1024
const baseName = (p: string) => p.split(/[\\/]/).pop() || p
const joinPath = (dir: string, name: string) => dir.replace(/[\\/]+$/, '') + (dir.includes('/') && !dir.includes('\\') ? '/' : '\\') + name
const kb = (n: number) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB')
const DRAFT0: Draft = { bg: '', accent: '', accent2: '', mode: 'dark', pattern: '', text: '', blur: '', opacity: '', seed: '', brightness: '', contrast: '', saturation: '', intensity: '', vignette: '', density: '' }
// numeric controls: key, label, allowed range, the choices the picker offers
const NUMS = [
  { key: 'brightness', label: 'Brightness', min: 0.4, max: 1.8, opts: ['0.6', '0.8', '1', '1.2', '1.5'] },
  { key: 'contrast', label: 'Contrast', min: 0.5, max: 1.8, opts: ['0.6', '0.8', '1', '1.25', '1.5'] },
  { key: 'saturation', label: 'Color strength (saturation)', min: 0, max: 2, opts: ['0', '0.5', '1', '1.5', '2'] },
  { key: 'intensity', label: 'Pattern strength', min: 0.3, max: 3, opts: ['0.5', '1', '1.5', '2', '3'] },
  { key: 'vignette', label: 'Edge shading (vignette)', min: 0, max: 1, opts: ['0', '0.25', '0.5', '0.75', '1'] },
  { key: 'density', label: 'Pattern amount (density)', min: 0.5, max: 3, opts: ['0.5', '1', '1.5', '2', '3'] },
] as const

const BLUR_OPTS = ['0', '8', '14', '24', '40', '64'] as const
const OPACITY_OPTS = ['0.3', '0.45', '0.55', '0.7', '0.85'] as const
// the values a click-bar steps through (the panel has no draggable slider, so each tick of the bar is one of these)
const STEPS: Record<string, number[]> = {
  brightness: [0.4, 0.6, 0.8, 0.9, 1, 1.1, 1.2, 1.35, 1.5, 1.8],
  contrast: [0.5, 0.7, 0.85, 1, 1.1, 1.2, 1.3, 1.45, 1.6, 1.8],
  saturation: [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2],
  intensity: [0.3, 0.5, 0.75, 1, 1.35, 1.75, 2.25, 3],
  vignette: [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1],
  density: [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3],
  blur: [0, 6, 12, 18, 24, 32, 40, 52, 64],
  opacity: [0, 0.2, 0.35, 0.5, 0.6, 0.7, 0.8, 0.9, 1],
}
const nearest = (list: number[], v: number) => list.reduce((best, x, i) => (Math.abs(x - v) < Math.abs((list[best] as number) - v) ? i : best), 0)
const pickAtom = atom({ plugin: 'backdrop-themes', key: 'pick' } as const, { dir: '', page: 0, msg: '' }, { shape: 'pick-1' })
const draftAtom = atom({ plugin: 'backdrop-themes', key: 'draft' } as const, DRAFT0, { shape: 'draft-2' })
const viewAtom = atom({ plugin: 'backdrop-themes', key: 'view' } as const, 'gallery', { shape: 'view-1' })
const pageAtom = atom({ plugin: 'backdrop-themes', key: 'page' } as const, 0, { shape: 'page-1' })
const filterAtom = atom({ plugin: 'backdrop-themes', key: 'filter' } as const, 'all', { shape: 'filter-1' })
const revAtom = atom({ plugin: 'backdrop-themes', key: 'rev' } as const, 0, { shape: 'rev-1' })

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c] as string))
const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)
const W = 1600, H = 900

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
// brightness / contrast / saturation applied to a color in code, so it works whatever the app does with SVG filters
function adj(hex: string, s: Spec): string {
  const v = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)), l = 0.299 * (v[0] ?? 0) + 0.587 * (v[1] ?? 0) + 0.114 * (v[2] ?? 0)
  return '#' + v.map(c => { let x = l + (c - l) * s.saturation; x = (x - 128) * s.contrast + 128; x *= s.brightness; return clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0') }).join('')
}
// pattern strength: every opacity inside the pattern is multiplied, then kept at 1 or below
const scaleOp = (svg: string, k: number) => k === 1 ? svg : svg.replace(/-opacity="([\d.]+)"/g, (_m, v) => `-opacity="${clamp(Number(v) * k, 0, 1).toFixed(2)}"`)
const f1 = (n: number) => n.toFixed(1), f0 = (n: number) => n.toFixed(0)

// ---- scene generators (shared helpers, base layer, patterns) -----------------------------------------------------------------------------------
type P = [number, number]
type Ctx = { s: Spec; r: () => number; ink: string; dark: boolean; n: (b: number) => number; L: number; a: string; b: string; c3: string }
const TAU = Math.PI * 2
const pt = (v: number) => String(Math.round(v * 10) / 10)
const mixHex = (a: string, b: string, t: number): string => {
  const pa = [1, 3, 5].map(i => parseInt(a.slice(i, i + 2), 16)), pb = [1, 3, 5].map(i => parseInt(b.slice(i, i + 2), 16))
  return '#' + pa.map((v, i) => clamp(Math.round(v + ((pb[i] as number) - v) * t), 0, 255).toString(16).padStart(2, '0')).join('')
}
const poly = (pts: P[], close = false) => 'M' + pts.map(p => pt(p[0]) + ' ' + pt(p[1])).join('L') + (close ? 'Z' : '')
// smooth curve through points (Catmull-Rom converted to cubic Beziers)
function curve(pts: P[], close = false): string {
  const n = pts.length; if (n < 2) return ''
  const g = (i: number): P => (close ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))]) as P
  let d = 'M' + pt((pts[0] as P)[0]) + ' ' + pt((pts[0] as P)[1])
  const segs = close ? n : n - 1
  for (let i = 0; i < segs; i++) {
    const p0 = g(i - 1), p1 = g(i), p2 = g(i + 1), p3 = g(i + 2)
    d += 'C' + pt(p1[0] + (p2[0] - p0[0]) / 6) + ' ' + pt(p1[1] + (p2[1] - p0[1]) / 6) + ' ' + pt(p2[0] - (p3[0] - p1[0]) / 6) + ' ' + pt(p2[1] - (p3[1] - p1[1]) / 6) + ' ' + pt(p2[0]) + ' ' + pt(p2[1])
  }
  return d + (close ? 'Z' : '')
}
const rg = (r: () => number, lo: number, hi: number) => lo + r() * (hi - lo)
const pick = <T,>(r: () => number, list: T[]): T => list[Math.floor(r() * list.length) % list.length] as T
const op = (v: number) => v.toFixed(2)
const star4 = (cx: number, cy: number, R: number, rot = 0) => {   // a four-point sparkle
  const q = R * 0.16, c = Math.cos(rot), s = Math.sin(rot), p = (x: number, y: number) => pt(cx + x * c - y * s) + ' ' + pt(cy + x * s + y * c)
  return 'M' + p(0, -R) + 'L' + p(q, -q) + 'L' + p(R, 0) + 'L' + p(q, q) + 'L' + p(0, R) + 'L' + p(-q, q) + 'L' + p(-R, 0) + 'L' + p(-q, -q) + 'Z'
}

// ---- base: layered glows, soft light rays and film grain (never scaled by pattern strength) --------------------------------------------------
function baseLayer(x: Ctx): string {
  const { s, r, a, b, c3, dark, L } = x
  const gl = dark ? 0.7 : 0.46
  let o = `<rect width="${W}" height="${H}" fill="${s.bg}"/>`
  o += `<defs><radialGradient id="ka"><stop offset="0" stop-color="${a}" stop-opacity="${gl}"/><stop offset="1" stop-color="${a}" stop-opacity="0"/></radialGradient>` +
    `<radialGradient id="kb"><stop offset="0" stop-color="${b}" stop-opacity="${gl - 0.05}"/><stop offset="1" stop-color="${b}" stop-opacity="0"/></radialGradient>` +
    `<radialGradient id="kc"><stop offset="0" stop-color="${c3}" stop-opacity="${gl - 0.15}"/><stop offset="1" stop-color="${c3}" stop-opacity="0"/></radialGradient>` +
    `<linearGradient id="kr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="${dark ? 0.05 : 0.16}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
    `<filter id="krb" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="26"/></filter><filter id="kg" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="${s.seed % 997}"/><feColorMatrix type="matrix" values="0 0 0 0 ${dark ? 1 : 0}  0 0 0 0 ${dark ? 1 : 0}  0 0 0 0 ${dark ? 1 : 0}  0 0 0 1.1 -0.4"/></filter></defs>`
  o += `<ellipse cx="${pt(200 + r() * 200)}" cy="${pt(r() * 120)}" rx="780" ry="460" fill="url(#ka)"/>`
  o += `<ellipse cx="${pt(1400 - r() * 200)}" cy="${pt(700 + r() * 120)}" rx="760" ry="440" fill="url(#kb)"/>`
  o += `<ellipse cx="${pt(500 + r() * 600)}" cy="${pt(380 + r() * 200)}" rx="${pt(420 + r() * 160)}" ry="${pt(240 + r() * 120)}" fill="url(#kc)"/>`
  o += `<ellipse cx="${pt(1100 + r() * 300)}" cy="${pt(80 + r() * 160)}" rx="260" ry="160" fill="url(#kb)"/>`
  if (L === 1) { o += '<g filter="url(#krb)">'; for (let i = 0; i < 3; i++) { const x0 = -100 + i * 260 + r() * 120; o += `<polygon points="${pt(x0)},0 ${pt(x0 + 90 + r() * 60)},0 ${pt(x0 + 900)},${H} ${pt(x0 + 640)},${H}" fill="url(#kr)"/>` } o += '</g>' }
  return o
}
const grain = (x: Ctx) => x.L === 1 ? `<rect width="${W}" height="${H}" filter="url(#kg)" opacity="${x.dark ? 0.1 : 0.09}"/>` : ''

// ---- none: aurora ribbons ------------------------------------------------------------------------------------------------------------------------
function pNone(x: Ctx): string {
  const { r, a, b, ink, L, n } = x
  let o = `<defs><filter id="kb1" x="-10%" y="-60%" width="120%" height="220%"><feGaussianBlur stdDeviation="${L === 1 ? 26 : 14}"/></filter><linearGradient id="kau" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${a}" stop-opacity="0"/><stop offset="0.3" stop-color="${a}" stop-opacity="0.75"/><stop offset="0.65" stop-color="${b}" stop-opacity="0.7"/><stop offset="1" stop-color="${b}" stop-opacity="0"/></linearGradient></defs><g filter="url(#kb1)">`
  const bands = Math.max(3, Math.round(6 / L))
  for (let i = 0; i < bands; i++) {
    const y0 = 90 + i * (700 / bands) + r() * 50, amp = 40 + r() * 70, ph = r() * TAU, fr = 0.8 + r() * 1.2, th = 40 + r() * 70
    const top: P[] = [], bot: P[] = []
    for (let k = 0; k <= 22; k++) { const t = k / 22, xx = -60 + t * (W + 120), yy = y0 + Math.sin(t * fr * TAU + ph) * amp + Math.sin(t * 2.7 * TAU + ph * 1.3) * amp * 0.4; top.push([xx, yy]); bot.push([xx, yy + th + Math.sin(t * 3.1 * TAU + ph) * th * 0.5]) }
    o += `<path d="${curve(top)}L${poly(bot.reverse()).slice(1)}Z" fill="url(#kau)" fill-opacity="${op(0.3 + r() * 0.3)}"/>`
  }
  o += '</g>'
  for (let i = 0; i < n(70); i++) o += `<circle cx="${pt(r() * W)}" cy="${pt(r() * H)}" r="${pt(0.5 + r() * 1.2)}" fill="${ink}" fill-opacity="${op(0.15 + r() * 0.5)}"/>`
  for (let i = 0; i < n(7); i++) o += `<path d="${star4(r() * W, r() * H, 8 + r() * 14, 0)}" fill="${ink}" fill-opacity="${op(0.3 + r() * 0.3)}"/>`
  return o
}

// ---- dots: halftone with moire ------------------------------------------------------------------------------------------------------------------
function pDots(x: Ctx): string {
  const { r, ink, a, b } = x
  const fx = rg(r, 900, 1400), fy = rg(r, 450, 800), gx = rg(r, 100, 500), gy = rg(r, 80, 350)
  let o = `<defs><pattern id="kd1" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="9" cy="9" r="1.2" fill="${ink}" fill-opacity="0.2"/></pattern>` +
    `<pattern id="kd2" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="9" cy="9" r="2.6" fill="${a}" fill-opacity="0.5"/></pattern>` +
    `<pattern id="kd3" width="36" height="36" patternUnits="userSpaceOnUse" patternTransform="rotate(12)"><circle cx="18" cy="18" r="4.6" fill="${b}" fill-opacity="0.38"/></pattern>` +
    `<pattern id="kd4" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="4.5" cy="4.5" r="0.7" fill="${ink}" fill-opacity="0.16"/></pattern>` +
    `<radialGradient id="km1" gradientUnits="userSpaceOnUse" cx="${pt(fx)}" cy="${pt(fy)}" r="620"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient>` +
    `<radialGradient id="km2" gradientUnits="userSpaceOnUse" cx="${pt(gx)}" cy="${pt(gy)}" r="520"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient>` +
    `<mask id="kmk1" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#km1)"/></mask>` +
    `<mask id="kmk2" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#km2)"/></mask></defs>`
  o += `<rect width="${W}" height="${H}" fill="url(#kd4)"/><rect width="${W}" height="${H}" fill="url(#kd1)"/>`
  o += `<rect width="${W}" height="${H}" fill="url(#kd2)" mask="url(#kmk1)"/><rect width="${W}" height="${H}" fill="url(#kd3)" mask="url(#kmk2)"/>`
  // ripple rings spreading from the two focus points
  for (let i = 1; i <= 7; i++) o += `<circle cx="${pt(fx)}" cy="${pt(fy)}" r="${i * 86}" fill="none" stroke="${a}" stroke-opacity="${op(0.22 - i * 0.025)}" stroke-width="1"/>`
  for (let i = 1; i <= 5; i++) o += `<circle cx="${pt(gx)}" cy="${pt(gy)}" r="${i * 74}" fill="none" stroke="${b}" stroke-opacity="${op(0.2 - i * 0.03)}" stroke-width="1" stroke-dasharray="${2 + i} ${6 + i * 2}"/>`
  return o
}

// ---- grid: technical blueprint --------------------------------------------------------------------------------------------------------------------
function pGrid(x: Ctx): string {
  const { r, ink, a, b, L } = x
  let o = `<defs><pattern id="kg1" width="16" height="16" patternUnits="userSpaceOnUse"><path d="M16 0H0V16" fill="none" stroke="${ink}" stroke-opacity="0.045" stroke-width="1"/></pattern>` +
    `<pattern id="kg2" width="80" height="80" patternUnits="userSpaceOnUse"><path d="M80 0H0V80" fill="none" stroke="${ink}" stroke-opacity="0.1" stroke-width="1"/></pattern>` +
    `<pattern id="kg3" width="320" height="320" patternUnits="userSpaceOnUse"><path d="M320 0H0V320" fill="none" stroke="${a}" stroke-opacity="0.22" stroke-width="1.4"/><path d="M-6 0H6M0 -6V6" stroke="${a}" stroke-opacity="0.5"/></pattern>` +
    `<pattern id="kt1" width="8" height="14" patternUnits="userSpaceOnUse"><path d="M0.5 0V${6}M4.5 0V3" stroke="${ink}" stroke-opacity="0.3"/></pattern></defs>`
  o += `<rect width="${W}" height="${H}" fill="url(#kg1)"/><rect width="${W}" height="${H}" fill="url(#kg2)"/><rect width="${W}" height="${H}" fill="url(#kg3)"/>`
  o += `<rect x="0" y="0" width="${W}" height="14" fill="url(#kt1)"/><rect x="0" y="${H - 14}" width="${W}" height="14" fill="url(#kt1)"/>`
  // construction geometry: a big circle with inscribed polygons, diagonals and arcs
  const cx = rg(r, 950, 1250), cy = rg(r, 360, 540), R = rg(r, 260, 330)
  o += `<g fill="none" stroke="${b}" stroke-width="1.2">`
  o += `<circle cx="${pt(cx)}" cy="${pt(cy)}" r="${pt(R)}" stroke-opacity="0.5"/><circle cx="${pt(cx)}" cy="${pt(cy)}" r="${pt(R * 0.62)}" stroke-opacity="0.35" stroke-dasharray="7 5"/><circle cx="${pt(cx)}" cy="${pt(cy)}" r="${pt(R * 1.18)}" stroke-opacity="0.25" stroke-dasharray="2 6"/>`
  for (const sides of [3, 6, 8]) { const pts: P[] = []; const rot = r() * 0.4; for (let i = 0; i < sides; i++) pts.push([cx + Math.cos(rot + i / sides * TAU - Math.PI / 2) * R, cy + Math.sin(rot + i / sides * TAU - Math.PI / 2) * R]); o += `<path d="${poly(pts, true)}" stroke-opacity="0.4"/>` }
  o += `<path d="M${pt(cx - R * 1.35)} ${pt(cy)}H${pt(cx + R * 1.35)}M${pt(cx)} ${pt(cy - R * 1.35)}V${pt(cy + R * 1.35)}" stroke-opacity="0.45" stroke-dasharray="14 4 2 4"/>`
  o += `<path d="M${pt(cx - R)} ${pt(cy - R * 0.4)}L${pt(cx + R * 0.4)} ${pt(cy + R)}" stroke-opacity="0.3"/>`
  const gx = rg(r, 140, 420), gy = rg(r, 420, 700), gr = rg(r, 120, 190)
  o += `<circle cx="${pt(gx)}" cy="${pt(gy)}" r="${pt(gr)}" stroke="${a}" stroke-opacity="0.45"/><circle cx="${pt(gx)}" cy="${pt(gy)}" r="${pt(gr * 0.5)}" stroke="${a}" stroke-opacity="0.3"/>`
  for (let i = 0; i < 12; i++) o += `<path d="M${pt(gx)} ${pt(gy)}L${pt(gx + Math.cos(i / 12 * TAU) * gr * 1.15)} ${pt(gy + Math.sin(i / 12 * TAU) * gr * 1.15)}" stroke="${a}" stroke-opacity="0.2"/>`
  o += `</g>`
  // registration crosses at the major intersections, dimension lines and small annotations
  for (let gx2 = 320; gx2 < W; gx2 += 320) for (let gy2 = 320; gy2 < H; gy2 += 320) o += `<circle cx="${gx2}" cy="${gy2}" r="5" fill="none" stroke="${a}" stroke-opacity="0.6"/>`
  const lab = (tx: number, ty: number, t: string, rot = 0) => `<text x="${pt(tx)}" y="${pt(ty)}" transform="rotate(${rot} ${pt(tx)} ${pt(ty)})" font-family="Consolas, Menlo, monospace" font-size="11" fill="${ink}" fill-opacity="0.4">${t}</text>`
  if (L === 1) {
    o += `<g stroke="${ink}" stroke-opacity="0.35" stroke-width="1" fill="none"><path d="M${pt(cx - R)} ${pt(cy + R + 46)}H${pt(cx + R)}M${pt(cx - R)} ${pt(cy + R + 38)}V${pt(cy + R + 54)}M${pt(cx + R)} ${pt(cy + R + 38)}V${pt(cy + R + 54)}"/><path d="M${pt(cx + R + 52)} ${pt(cy - R)}V${pt(cy + R)}M${pt(cx + R + 44)} ${pt(cy - R)}H${pt(cx + R + 60)}M${pt(cx + R + 44)} ${pt(cy + R)}H${pt(cx + R + 60)}"/></g>`
    o += lab(cx - 24, cy + R + 40, 'R ' + Math.round(R)) + lab(cx + R + 40, cy, 'D ' + Math.round(R * 2), 90) + lab(gx - 18, gy + gr + 22, 'DETAIL A') + lab(24, 40, 'SCALE 1:20') + lab(W - 190, H - 28, 'REV 04   SHEET 1/1')
    o += `<g fill="none" stroke="${ink}" stroke-opacity="0.3"><rect x="${W - 260}" y="${H - 96}" width="236" height="66"/><path d="M${W - 260} ${H - 74}H${W - 24}M${W - 260} ${H - 52}H${W - 24}M${W - 150} ${H - 96}V${H - 30}"/></g>`
    for (let i = 0; i < 26; i++) { const px = r() * (W - 80) + 40, py = r() * (H - 80) + 40; o += `<path d="M${pt(px - 7)} ${pt(py)}H${pt(px + 7)}M${pt(px)} ${pt(py - 7)}V${pt(py + 7)}" stroke="${ink}" stroke-opacity="0.18"/>` }
  }
  return o
}

// ---- lines: ridge field (stacked relief lines that hide each other) ----------------------------------------------------------------------------
function pLines(x: Ctx): string {
  const { r, a, b, s, L } = x
  const N = Math.round(40 / L), M = Math.round(96 / L), peaks: [number, number, number, number][] = []
  for (let i = 0; i < 5; i++) peaks.push([rg(r, 150, 1450), rg(r, 0.2, 1), rg(r, 90, 260), rg(r, 70, 190)])
  const ph = r() * TAU
  let o = '', y0 = 130
  for (let i = 0; i < N; i++) {
    const yb = y0 + i * ((H - y0 - 20) / N), t = i / N, pts: P[] = []
    for (let k = 0; k <= M; k++) {
      const xx = -20 + k / M * (W + 40); let h = 0
      for (const p of peaks) { const dx = (xx - p[0]) / p[2], dy = (yb - 480) / 330; h += p[3] * Math.exp(-(dx * dx + dy * dy * 0.6)) * (0.55 + 0.45 * Math.sin(ph + t * 6 + p[1] * 9)) }
      h += Math.sin(xx / 53 + i * 0.7) * 3.2 + Math.sin(xx / 21 + i * 1.9 + ph) * 1.6
      pts.push([xx, yb - h])
    }
    const d = poly(pts), col = mixHex(a, b, t)
    o += `<path d="${d}L${W + 20} ${H + 10}L-20 ${H + 10}Z" fill="${s.bg}" fill-opacity="0.86"/><path d="${d}" fill="none" stroke="${col}" stroke-opacity="${op(0.34 + 0.4 * (1 - Math.abs(t - 0.5) * 1.3))}" stroke-width="${pt(1 + t * 0.9)}"/>`
  }
  return o
}

// ---- stars: deep starfield with a nebula band, galaxies and sparkles ----------------------------------------------------------------------------
function starTint(x: Ctx): string { return mixHex(x.ink, pick(x.r, [x.a, x.b, x.c3]), 0.28 + x.r() * 0.3) }
function pStars(x: Ctx): string {
  const { r, ink, a, b, c3, n, L } = x
  const ang = rg(r, -0.5, -0.15), ca = Math.cos(ang), sa = Math.sin(ang)
  const band = (px: number, py: number) => { const u = (px - W / 2) * ca + (py - H / 2) * sa, v = -(px - W / 2) * sa + (py - H / 2) * ca; return Math.exp(-(v * v) / (2 * 120 * 120)) }
  let o = `<defs><filter id="kb2" x="-30%" y="-60%" width="160%" height="220%"><feGaussianBlur stdDeviation="${L === 1 ? 34 : 18}"/></filter><radialGradient id="khg"><stop offset="0" stop-color="#fff" stop-opacity="0.9"/><stop offset="0.25" stop-color="#fff" stop-opacity="0.25"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient><linearGradient id="ksh" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity="0.9"/></linearGradient></defs>`
  o += `<g filter="url(#kb2)" transform="rotate(${pt(ang * 57.3)} ${W / 2} ${H / 2})"><ellipse cx="${W / 2}" cy="${H / 2}" rx="1100" ry="130" fill="${a}" fill-opacity="0.32"/><ellipse cx="${W / 2 + 140}" cy="${H / 2 - 20}" rx="800" ry="70" fill="${c3}" fill-opacity="0.2"/><ellipse cx="${W / 2 - 220}" cy="${H / 2 + 24}" rx="560" ry="46" fill="${b}" fill-opacity="0.22"/></g>`
  const tiny = n(420)
  for (let i = 0, got = 0; got < tiny && i < tiny * 6; i++) { const px = r() * W, py = r() * H; if (r() > 0.28 + 0.72 * band(px, py)) continue; got++; o += `<circle cx="${pt(px)}" cy="${pt(py)}" r="${pt(0.45 + r() * 0.8)}" fill="${starTint(x)}" fill-opacity="${op(0.2 + r() * 0.6)}"/>` }
  for (let i = 0; i < n(64); i++) { const px = r() * W, py = r() * H, rr = 1 + r() * 1.5; o += `<circle cx="${pt(px)}" cy="${pt(py)}" r="${pt(rr * 4.5)}" fill="url(#khg)" fill-opacity="0.35"/><circle cx="${pt(px)}" cy="${pt(py)}" r="${pt(rr)}" fill="${starTint(x)}" fill-opacity="0.9"/>` }
  for (let i = 0; i < n(13); i++) { const px = rg(r, 40, W - 40), py = rg(r, 40, H - 40), R = 14 + r() * 26, c = starTint(x); o += `<circle cx="${pt(px)}" cy="${pt(py)}" r="${pt(R * 1.7)}" fill="url(#khg)" fill-opacity="0.3"/><path d="${star4(px, py, R, r() * 0.3)}" fill="${c}" fill-opacity="0.85"/><path d="${star4(px, py, R * 0.55, Math.PI / 4)}" fill="${ink}" fill-opacity="0.5"/>` }
  for (let i = 0; i < Math.max(2, Math.round(5 / L)); i++) {
    const gx = rg(r, 100, W - 100), gy = rg(r, 90, H - 90), rx = rg(r, 36, 70), ry = rx * rg(r, 0.3, 0.55), rot = r() * 180, col = pick(r, [a, b, c3])
    o += `<g transform="translate(${pt(gx)} ${pt(gy)}) rotate(${pt(rot)})"><ellipse rx="${pt(rx * 1.7)}" ry="${pt(ry * 1.7)}" fill="${col}" fill-opacity="0.12"/><ellipse rx="${pt(rx)}" ry="${pt(ry)}" fill="${col}" fill-opacity="0.2"/><ellipse rx="${pt(rx * 0.35)}" ry="${pt(ry * 0.4)}" fill="${ink}" fill-opacity="0.5"/>`
    for (let arm = 0; arm < 2; arm++) { const pts: P[] = []; for (let k = 0; k <= 14; k++) { const t = k / 14, th = arm * Math.PI + t * 4.2; pts.push([Math.cos(th) * rx * (0.2 + t * 1.15), Math.sin(th) * ry * (0.2 + t * 1.15)]) } o += `<path d="${curve(pts)}" fill="none" stroke="${ink}" stroke-opacity="0.3" stroke-width="1.2"/>` }
    o += '</g>'
  }
  for (let i = 0; i < 2; i++) { const sx = rg(r, 200, W - 300), sy = rg(r, 60, H / 2), len = rg(r, 130, 260), an = rg(r, 0.25, 0.6); o += `<g transform="translate(${pt(sx)} ${pt(sy)}) rotate(${pt(an * 57.3)})"><rect x="${-len}" y="-1" width="${pt(len)}" height="2" fill="url(#ksh)" fill-opacity="0.7"/><circle r="2.6" fill="#fff" fill-opacity="0.95"/></g>` }
  return o
}

// ---- scribbles: silk ribbons (bundles of fine strands that twist and flow) ----------------------------------------------------------------------
function pScribbles(x: Ctx): string {
  const { r, a, b, c3, ink, n, L } = x
  let o = ''
  const ribbons = Math.max(3, Math.round(n(7) / L))
  for (let i = 0; i < ribbons; i++) {
    const cp: P[] = [], nc = 7; const y0 = rg(r, 80, H - 80), drift = rg(r, -260, 260)
    for (let k = 0; k < nc; k++) cp.push([-80 + k / (nc - 1) * (W + 160), clamp(y0 + drift * (k / (nc - 1) - 0.5) + rg(r, -150, 150), 20, H - 20)])
    const strands = Math.round(rg(r, 8, 12) / (L === 1 ? 1 : 2)), col = pick(r, [a, b, c3]), col2 = pick(r, [b, a, ink]), tw = rg(r, 1.2, 3.2), ph = r() * TAU, w0 = rg(r, 20, 54)
    const steps = Math.round(28 / L), base: P[] = [], nrm: P[] = []
    const cl = curve(cp); void cl
    for (let k = 0; k <= steps; k++) { const t = k / steps * (nc - 1), i0 = Math.min(nc - 2, Math.floor(t)), u = t - i0, p0 = cp[Math.max(0, i0 - 1)] as P, p1 = cp[i0] as P, p2 = cp[i0 + 1] as P, p3 = cp[Math.min(nc - 1, i0 + 2)] as P
      const px = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * u + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * u * u + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * u * u * u)
      const py = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * u + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * u * u + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * u * u * u)
      base.push([px, py]) }
    for (let k = 0; k <= steps; k++) { const a0 = base[Math.max(0, k - 1)] as P, a1 = base[Math.min(steps, k + 1)] as P, dx = a1[0] - a0[0], dy = a1[1] - a0[1], l = Math.hypot(dx, dy) || 1; nrm.push([-dy / l, dx / l]) }
    for (let sI = 0; sI < strands; sI++) {
      const off = (sI / (strands - 1) - 0.5) * 2, pts: P[] = []
      for (let k = 0; k <= steps; k++) { const t = k / steps, wv = w0 * (0.35 + 0.65 * Math.abs(Math.sin(t * tw * Math.PI + ph))) * (1 + 0.35 * Math.sin(t * 9 + ph)), bp = base[k] as P, nv = nrm[k] as P; pts.push([bp[0] + nv[0] * off * wv, bp[1] + nv[1] * off * wv]) }
      o += `<path d="${curve(pts)}" fill="none" stroke="${sI % 3 === 0 ? col2 : col}" stroke-opacity="${op(0.12 + 0.34 * (1 - Math.abs(off)))}" stroke-width="${pt(0.8 + (1 - Math.abs(off)) * 0.9)}" stroke-linecap="round"/>`
    }
    for (let k = 0; k < n(22); k++) { const bp = base[Math.floor(r() * steps)] as P; o += `<circle cx="${pt(bp[0] + rg(r, -60, 60))}" cy="${pt(bp[1] + rg(r, -60, 60))}" r="${pt(0.7 + r() * 1.7)}" fill="${col}" fill-opacity="${op(0.2 + r() * 0.4)}"/>` }
  }
  return o
}

// ---- waves: layered swells, foam, sun glints and a seigaiha (overlapping scale) texture ---------------------------------------------------------------
function pWaves(x: Ctx): string {
  const { r, a, b, c3, ink, L, n } = x
  let o = `<defs><pattern id="ksg" width="92" height="46" patternUnits="userSpaceOnUse"><g fill="none" stroke="${a}" stroke-width="1.3">`
  for (const [cx, cy] of [[0, 46], [92, 46], [46, 23], [0, 0], [92, 0], [46, -23], [46, 69]] as P[]) for (let k = 1; k <= 4; k++) o += `<circle cx="${cx}" cy="${cy}" r="${k * 10 + 6}" stroke-opacity="${op(0.9 - k * 0.15)}"/>`
  o += `</g></pattern><linearGradient id="kwm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.35"/><stop offset="1" stop-color="#fff" stop-opacity="1"/></linearGradient><mask id="kwk" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect y="${H * 0.3}" width="${W}" height="${H * 0.7}" fill="url(#kwm)"/></mask></defs>`
  o += `<rect width="${W}" height="${H}" fill="url(#ksg)" mask="url(#kwk)"/>`
  const layers = Math.round(13 / (L === 1 ? 1 : 2.4))
  for (let i = 0; i < layers; i++) {
    const t = i / layers, yb = 150 + t * 700, amp = 16 + t * 58, fr = 1.0 + t * 2.2, ph = r() * TAU, pts: P[] = []
    for (let k = 0; k <= 48; k++) { const u = k / 48, xx = -30 + u * (W + 60); pts.push([xx, yb + Math.sin(u * fr * TAU + ph) * amp + Math.sin(u * fr * 2.3 * TAU + ph * 1.7) * amp * 0.34 + Math.sin(u * 17 + i) * 2.2]) }
    const d = curve(pts), col = mixHex(a, b, t)
    o += `<path d="${d}L${W + 30} ${H + 10}L-30 ${H + 10}Z" fill="${col}" fill-opacity="${op(0.07 + t * 0.07)}"/><path d="${d}" fill="none" stroke="${col}" stroke-opacity="${op(0.5 + t * 0.4)}" stroke-width="${pt(1.5 + t * 2.2)}" stroke-linecap="round"/>`
    const crest = pts.map((p, k) => [p[0], p[1] + 8 + Math.sin(k * 1.3) * 2.5] as P)
    o += `<path d="${curve(crest)}" fill="none" stroke="${ink}" stroke-opacity="0.22" stroke-width="1" stroke-dasharray="${4 + (i % 4)} ${6 + (i % 5)}"/>`
    if (i % 2 === 1) { const under = pts.map((p, k) => [p[0], p[1] + 20 + Math.sin(k * 0.8 + i) * 4] as P); o += `<path d="${curve(under)}" fill="none" stroke="${c3}" stroke-opacity="0.2" stroke-width="0.9"/>` }
    // foam on the crests
    for (let k = 0; k < Math.round(7 / L); k++) { const p = pts[Math.floor(r() * pts.length)] as P; o += `<path d="M${pt(p[0] - 14)} ${pt(p[1] + 1)}q7 -9 14 0q7 -9 14 0" fill="none" stroke="${ink}" stroke-opacity="${op(0.2 + t * 0.25)}" stroke-width="1.1" stroke-linecap="round"/>` }
  }
  for (let i = 0; i < n(70); i++) { const px = r() * W, py = rg(r, 160, H), len = rg(r, 6, 40); o += `<path d="M${pt(px)} ${pt(py)}h${pt(len)}" stroke="${ink}" stroke-opacity="${op(0.12 + r() * 0.3)}" stroke-width="${pt(1 + r())}" stroke-linecap="round"/>` }
  for (let i = 0; i < n(80); i++) { const px = r() * W, py = rg(r, 180, H); o += `<circle cx="${pt(px)}" cy="${pt(py)}" r="${pt(0.8 + r() * 2)}" fill="${ink}" fill-opacity="${op(0.12 + r() * 0.35)}"/>` }
  return o
}

// ---- botanical motifs: flowers, leaves, ferns and berries are defined once and placed many times ---------------------------------------------------
const useAt = (id: string, px: number, py: number, rot: number, k: number, color: string) => `<use href="#${id}" transform="translate(${pt(px)} ${pt(py)}) rotate(${pt(rot)}) scale(${op(k)})" color="${color}"/>`
function botanyDefs(): string {
  let d = '<defs>'
  // daisy: 18 slender veined petals + a dotted heart
  d += '<g id="f1a" fill="currentColor" stroke="currentColor">'
  for (let i = 0; i < 18; i++) d += `<ellipse cx="0" cy="-40" rx="7.5" ry="28" transform="rotate(${i * 20})" fill-opacity="0.14" stroke-opacity="0.5" stroke-width="1"/><path d="M0 -17V-62" transform="rotate(${i * 20})" fill="none" stroke-opacity="0.28"/>`
  d += '</g><g id="f1b" fill="currentColor" stroke="currentColor"><circle r="14" fill-opacity="0.5" stroke-opacity="0.8"/><circle r="9" fill-opacity="0.3" stroke="none"/>'
  for (let i = 0; i < 16; i++) d += `<circle cx="${pt(Math.cos(i / 16 * TAU) * 19)}" cy="${pt(Math.sin(i / 16 * TAU) * 19)}" r="1.5" fill-opacity="0.8" stroke="none"/>`
  for (let i = 0; i < 9; i++) d += `<circle cx="${pt(Math.cos(i * 2.4) * (2 + i * 0.9))}" cy="${pt(Math.sin(i * 2.4) * (2 + i * 0.9))}" r="1" fill-opacity="0.9" stroke="none"/>`
  d += '</g>'
  // rose: five rings of overlapping petals, outer to inner
  d += '<g id="f2a" fill="currentColor" stroke="currentColor" stroke-width="1">'
  for (const [cnt, R] of [[8, 60], [7, 47], [6, 36], [5, 26], [4, 16]] as P[]) for (let i = 0; i < cnt; i++) d += `<path d="M0 0C${-R * 0.34} ${-R * 0.1} ${-R * 0.42} ${-R * 0.78} 0 ${-R}C${R * 0.42} ${-R * 0.78} ${R * 0.34} ${-R * 0.1} 0 0Z" transform="rotate(${pt(i / cnt * 360 + R)})" fill-opacity="0.1" stroke-opacity="0.42"/>`
  d += '</g><g id="f2b" fill="none" stroke="currentColor" stroke-opacity="0.7"><path d="M0 0C4 -2 6 3 1 5C-5 6 -7 -3 0 -7C9 -10 12 3 5 10"/><circle r="2" fill="currentColor" stroke="none"/></g>'
  // lily: two tiers of pointed, veined petals and six stamens
  d += '<g id="f3a" fill="currentColor" stroke="currentColor" stroke-width="1">'
  for (let i = 0; i < 6; i++) d += `<path d="M0 0C-19 -22 -21 -62 0 -96C21 -62 19 -22 0 0Z" transform="rotate(${i * 60})" fill-opacity="0.1" stroke-opacity="0.45"/><path d="M0 -6V-84M0 -30L-7 -46M0 -30L7 -46M0 -52L-6 -66M0 -52L6 -66" transform="rotate(${i * 60})" fill="none" stroke-opacity="0.3"/>`
  for (let i = 0; i < 6; i++) d += `<path d="M0 0C-12 -14 -13 -40 0 -62C13 -40 12 -14 0 0Z" transform="rotate(${i * 60 + 30})" fill-opacity="0.14" stroke-opacity="0.5"/>`
  d += '</g><g id="f3b" fill="currentColor" stroke="currentColor" stroke-opacity="0.7">'
  for (let i = 0; i < 6; i++) d += `<path d="M0 0L${pt(Math.cos(i / 6 * TAU) * 24)} ${pt(Math.sin(i / 6 * TAU) * 24)}" fill="none"/><ellipse cx="${pt(Math.cos(i / 6 * TAU) * 27)}" cy="${pt(Math.sin(i / 6 * TAU) * 27)}" rx="2.2" ry="4" transform="rotate(${pt(i * 60 + 90)} ${pt(Math.cos(i / 6 * TAU) * 27)} ${pt(Math.sin(i / 6 * TAU) * 27)})" fill-opacity="0.8" stroke="none"/>`
  d += '</g>'
  // cherry blossom: five notched petals with a stamen crown
  d += '<g id="f4a" fill="currentColor" stroke="currentColor" stroke-width="1">'
  for (let i = 0; i < 5; i++) d += `<path d="M0 0C-24 -14 -30 -46 -11 -56L0 -47L11 -56C30 -46 24 -14 0 0Z" transform="rotate(${i * 72})" fill-opacity="0.13" stroke-opacity="0.5"/><path d="M0 -8V-40M0 -24L-6 -34M0 -24L6 -34" transform="rotate(${i * 72})" fill="none" stroke-opacity="0.25"/>`
  d += '</g><g id="f4b" fill="currentColor" stroke="currentColor" stroke-opacity="0.7">'
  for (let i = 0; i < 14; i++) { const an = i / 14 * TAU, rr = 15 + (i % 3) * 3; d += `<path d="M0 0L${pt(Math.cos(an) * rr)} ${pt(Math.sin(an) * rr)}" fill="none"/><circle cx="${pt(Math.cos(an) * (rr + 2))}" cy="${pt(Math.sin(an) * (rr + 2))}" r="1.6" fill-opacity="0.85" stroke="none"/>` }
  d += '<circle r="4" fill-opacity="0.5" stroke="none"/></g>'
  // leaves: ovate with side veins, lanceolate, and a pinnate fern frond
  d += '<g id="l1" fill="currentColor" stroke="currentColor"><path d="M0 0C-22 -14 -26 -54 0 -98C26 -54 22 -14 0 0Z" fill-opacity="0.13" stroke-opacity="0.45" stroke-width="1.1"/><path d="M0 -3V-90" fill="none" stroke-opacity="0.45"/>'
  for (let k = 1; k <= 6; k++) d += `<path d="M0 ${-k * 13}L${-(20 - k * 2.2)} ${-k * 13 - 12}M0 ${-k * 13}L${20 - k * 2.2} ${-k * 13 - 12}" fill="none" stroke-opacity="0.3"/>`
  d += '</g><g id="l2" fill="currentColor" stroke="currentColor"><path d="M0 0C-9 -24 -10 -70 0 -116C10 -70 9 -24 0 0Z" fill-opacity="0.12" stroke-opacity="0.45" stroke-width="1.1"/><path d="M0 -3V-108" fill="none" stroke-opacity="0.4"/>'
  for (let k = 1; k <= 7; k++) d += `<path d="M0 ${-k * 14}L-6 ${-k * 14 - 9}M0 ${-k * 14}L6 ${-k * 14 - 9}" fill="none" stroke-opacity="0.25"/>`
  d += '</g><g id="fern" fill="currentColor" stroke="currentColor"><path d="M0 0C14 -70 -6 -140 26 -210" fill="none" stroke-opacity="0.55" stroke-width="1.4"/>'
  for (let k = 1; k <= 22; k++) {
    const t = k / 23, mt = 1 - t, qx = 3 * mt * mt * t * 14 + 3 * mt * t * t * -6 + t * t * t * 26, qy = 3 * mt * mt * t * -70 + 3 * mt * t * t * -140 + t * t * t * -210
    const tx = 3 * mt * mt * 14 + 6 * mt * t * (-6 - 14) + 3 * t * t * (26 + 6), ty = 3 * mt * mt * -70 + 6 * mt * t * (-140 + 70) + 3 * t * t * (-210 + 140), an = Math.atan2(ty, tx) * 57.3 + 90, len = 46 * (1 - t * 0.78)
    for (const side of [-1, 1]) d += `<path d="M0 0C${side * len * 0.35} ${-len * 0.25} ${side * len * 0.55} ${-len * 0.4} ${side * len} ${-len * 0.55}" transform="translate(${pt(qx)} ${pt(qy)}) rotate(${pt(an)})" fill="none" stroke-opacity="0.4"/><ellipse cx="${side * len * 0.6}" cy="${-len * 0.3}" rx="${pt(len * 0.36)}" ry="${pt(len * 0.12)}" transform="translate(${pt(qx)} ${pt(qy)}) rotate(${pt(an)}) rotate(${side * -25} ${side * len * 0.6} ${-len * 0.3})" fill-opacity="0.13" stroke-opacity="0.3"/>`
  }
  d += '</g><g id="berry" fill="currentColor" stroke="currentColor"><circle r="9" fill-opacity="0.22" stroke-opacity="0.55"/><circle cx="-3" cy="-3.5" r="2.6" fill="#fff" fill-opacity="0.5" stroke="none"/></g>'
  return d + '</defs>'
}
// a stem with leaves in pairs and curling tendrils
function vine(x: Ctx, pts: P[], col: string, leafIds: string[], leafScale: number, spacing: number): string {
  const { r, L } = x
  let o = `<path d="${curve(pts)}" fill="none" stroke="${col}" stroke-opacity="0.42" stroke-width="1.7" stroke-linecap="round"/>`
  let acc = 0
  for (let i = 1; i < pts.length; i++) {
    const a0 = pts[i - 1] as P, a1 = pts[i] as P, dx = a1[0] - a0[0], dy = a1[1] - a0[1], len = Math.hypot(dx, dy), ang = Math.atan2(dy, dx) * 57.3
    for (let t = spacing - acc; t < len; t += spacing) {
      const px = a0[0] + dx * (t / len), py = a0[1] + dy * (t / len), side = (Math.round(t / spacing) + i) % 2 ? 1 : -1
      o += useAt(pick(r, leafIds), px, py, ang + 90 + side * rg(r, 38, 62), leafScale * rg(r, 0.7, 1.15), col)
      if (r() < 0.22 && L === 1) { const sp: P[] = []; for (let k = 0; k < 9; k++) { const tt = k / 8, rr = 18 * (1 - tt * 0.82), th = tt * 9; sp.push([Math.cos(th + ang / 57.3) * rr * side, Math.sin(th + ang / 57.3) * rr]) } o += `<path d="${curve(sp)}" transform="translate(${pt(px)} ${pt(py)})" fill="none" stroke="${col}" stroke-opacity="0.38"/>` }
    }
    acc = (acc + len) % spacing
  }
  return o
}
const randomStem = (r: () => number, side: number): P[] => {
  const pts: P[] = [], x0 = side < 0 ? -40 : rg(r, 100, W - 100), y0 = side < 0 ? rg(r, 100, H - 100) : H + 40, an = side < 0 ? rg(r, -0.5, 0.5) : -Math.PI / 2 + rg(r, -0.7, 0.7)
  let px = x0, py = y0, a = an
  for (let i = 0; i < 8; i++) { pts.push([px, py]); a += rg(r, -0.55, 0.55); px += Math.cos(a) * rg(r, 90, 150); py += Math.sin(a) * rg(r, 90, 150) }
  return pts
}
function pFlowers(x: Ctx): string {
  const { r, a, b, c3, L, n } = x
  let o = botanyDefs()
  const cols = [a, b, c3]
  for (let i = 0; i < Math.max(2, Math.round(n(6) / L)); i++) o += vine(x, randomStem(r, i % 2 ? -1 : 1), pick(r, cols), ['l1', 'l2'], rg(r, 0.34, 0.5), 76)
  const kinds: [string, string][] = [['f1a', 'f1b'], ['f2a', 'f2b'], ['f3a', 'f3b'], ['f4a', 'f4b']]
  for (let i = 0; i < n(26); i++) {
    const k = pick(r, kinds), c1 = pick(r, cols), c2 = pick(r, cols.filter(c => c !== c1)), px = r() * W, py = r() * H, sc = rg(r, 0.42, 1.5) / (L === 1 ? 1 : 1.2), rot = r() * 360
    o += useAt(k[0], px, py, rot, sc, c1) + useAt(k[1], px, py, rot, sc, c2)
  }
  for (let i = 0; i < n(34); i++) o += `<circle cx="${pt(r() * W)}" cy="${pt(r() * H)}" r="${pt(1 + r() * 2.4)}" fill="${pick(r, cols)}" fill-opacity="${op(0.2 + r() * 0.4)}"/>`
  for (let i = 0; i < n(26); i++) o += useAt(pick(r, ['l1', 'l2']), r() * W, r() * H, r() * 360, rg(r, 0.18, 0.34), pick(r, cols))
  return o
}
function pLeaves(x: Ctx): string {
  const { r, a, b, c3, ink, L, n } = x
  let o = botanyDefs()
  const cols = [a, b, c3].map(c => mixHex(c, ink, 0.4))   // lighter greens/teals so the foliage reads against the glow
  for (let i = 0; i < Math.max(2, Math.round(n(5) / L)); i++) { const edge = r() < 0.5; o += useAt('fern', edge ? rg(r, 0, W) : r() < 0.5 ? -10 : W + 10, edge ? (r() < 0.5 ? H + 10 : -10) : rg(r, 0, H), edge ? rg(r, -25, 25) + (r() < 0.5 ? 0 : 180) : (r() < 0.5 ? 70 : -70) + rg(r, -20, 20), rg(r, 1.7, 2.9), pick(r, cols)) }
  for (let i = 0; i < Math.max(2, Math.round(n(9) / L)); i++) o += vine(x, randomStem(r, i % 2 ? -1 : 1), pick(r, cols), ['l1', 'l2', 'l2'], rg(r, 0.55, 0.95), 74)
  for (let i = 0; i < n(12); i++) { const px = r() * W, py = r() * H, c = pick(r, cols), cnt = 3 + Math.floor(r() * 3); for (let k = 0; k < cnt; k++) o += useAt('berry', px + rg(r, -20, 20), py + rg(r, -20, 20), 0, rg(r, 0.8, 1.5), c) }
  for (let i = 0; i < n(40); i++) o += useAt(pick(r, ['l1', 'l2']), r() * W, r() * H, r() * 360, rg(r, 0.3, 0.55), pick(r, cols))
  return o
}

// ---- engraving: banknote guilloche -------------------------------------------------------------------------------------------------------------------
function rosette(cx: number, cy: number, R: number, k: number, layers: number, c: string, opv: number, pts: number, phase = 0.5): string {
  let o = ''
  for (let m = 0; m < layers; m++) {
    const q: P[] = []
    for (let i = 0; i <= pts; i++) { const t = i / pts * TAU, rad = R * (0.6 + 0.3 * Math.sin(k * t + m * phase)); q.push([cx + rad * Math.cos(t), cy + rad * Math.sin(t)]) }
    o += `<path d="${poly(q, true)}" fill="none" stroke="${c}" stroke-opacity="${op(opv)}" stroke-width="0.9"/>`
  }
  for (const f of [0.99, 0.9, 0.3, 0.2]) o += `<circle cx="${cx}" cy="${cy}" r="${pt(R * f)}" fill="none" stroke="${c}" stroke-opacity="${op(opv * 1.5)}" stroke-width="${f > 0.95 ? 1.4 : 0.8}"${f < 0.95 && f > 0.5 ? ' stroke-dasharray="1.5 4"' : ''}/>`
  return o
}
function pEngraving(x: Ctx): string {
  const { r, a, b, ink, L, dark } = x
  const E = dark ? 1.25 : 1.9   // the fine lines need more weight on paper-like light themes
  const pts = L === 1 ? 150 : 48
  let o = `<defs><pattern id="ke1" width="10" height="4" patternUnits="userSpaceOnUse"><path d="M0 2H10" stroke="${a}" stroke-opacity="${op(0.07 * E)}" stroke-width="0.7"/></pattern><linearGradient id="ke2" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.9"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><mask id="kek" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#ke2)"/></mask><path id="kbp" d="M72 52H${W - 72}V${H - 52}H72Z"/></defs>`
  o += `<rect x="60" y="60" width="${W - 120}" height="${H - 120}" fill="url(#ke1)" mask="url(#kek)"/>`
  for (const [ins, w, opv] of [[24, 2.4, 0.3], [38, 1, 0.22], [54, 1.4, 0.18]] as [number, number, number][]) o += `<rect x="${ins}" y="${ins}" width="${W - ins * 2}" height="${H - ins * 2}" rx="${ins * 0.4}" fill="none" stroke="${a}" stroke-opacity="${op(opv * E)}" stroke-width="${w}"/>`
  o += `<rect x="45" y="45" width="${W - 90}" height="${H - 90}" rx="16" fill="none" stroke="${b}" stroke-opacity="0.3" stroke-width="4" stroke-dasharray="0.1 9" stroke-linecap="round"/>`
  if (L === 1) o += `<text font-family="Georgia, serif" font-size="8" letter-spacing="3.2" fill="${ink}" fill-opacity="0.3"><textPath href="#kbp">${'CLAUDE * FINE ENGRAVING * '.repeat(14)}</textPath></text>`
  // the two big rosettes (each is two counter-phased guilloches) and the small one, corner rosettes on the border
  o += rosette(230, 215, 190, 14, 7, a, 0.2 * E, pts) + rosette(230, 215, 150, 19, 5, b, 0.17 * E, pts, 0.8)
  o += rosette(W - 250, H - 230, 250, 18, 8, b, 0.2 * E, pts) + rosette(W - 250, H - 230, 190, 23, 6, a, 0.17 * E, pts, 0.7)
  o += rosette(W - 150, 150, 100, 11, 5, a, 0.17 * E, pts)
  for (const [cx, cy] of [[78, H - 78], [W - 78, 78]] as P[]) o += rosette(cx, cy, 52, 9, 4, a, 0.2 * E, Math.round(pts / 2))
  for (let i = 0; i < (L === 1 ? 90 : 0); i++) { const an = i / 90 * TAU; o += `<path d="M${pt(W - 250 + Math.cos(an) * 262)} ${pt(H - 230 + Math.sin(an) * 262)}L${pt(W - 250 + Math.cos(an) * 280)} ${pt(H - 230 + Math.sin(an) * 280)}" stroke="${b}" stroke-opacity="0.2"/>` }
  // interlaced wave ribbons across the top and bottom
  for (const yy of [92, H - 92]) for (let sI = 0; sI < 5; sI++) {
    const q: P[] = []; for (let i = 0; i <= (L === 1 ? 150 : 70); i++) { const t = i / (L === 1 ? 150 : 70), xx = 100 + t * (W - 200); q.push([xx, yy + Math.sin(t * 46 + sI * 0.6) * 15 * Math.sin(t * 3.14159) + (sI - 2) * 2.2]) }
    o += `<path d="${poly(q)}" fill="none" stroke="${sI % 2 ? a : b}" stroke-opacity="${op((0.16 + sI * 0.03) * E)}" stroke-width="0.9"/>`
  }
  for (let i = 0; i < (L === 1 ? 140 : 0); i++) { const an = i / 140 * TAU; o += `<path d="M${pt(W - 250 + Math.cos(an) * 20)} ${pt(H - 230 + Math.sin(an) * 20)}L${pt(W - 250 + Math.cos(an) * 56)} ${pt(H - 230 + Math.sin(an) * 56)}" stroke="${a}" stroke-opacity="0.12"/>` }
  return o
}

// ---- topo: contour map (marching squares over a smooth height field) ----------------------------------------------------------------------------
function pTopo(x: Ctx): string {
  const { r, a, b, ink, L, n } = x
  const gw = Math.round(72 / L), gh = Math.round(40 / L), cw = W / gw, ch = H / gh
  const bumps = Array.from({ length: 18 }, (_v, i) => [rg(r, -100, W + 100), rg(r, -100, H + 100), i < 6 ? rg(r, 200, 380) : rg(r, 70, 200), (i < 6 ? rg(r, 0.7, 1.5) : rg(r, 0.25, 0.7)) * (r() < 0.22 ? -0.7 : 1)] as number[])
  const p1 = r() * TAU, p2 = r() * TAU
  const fld: number[][] = []; let mn = 1e9, mx = -1e9
  for (let j = 0; j <= gh; j++) { const row: number[] = []; for (let i = 0; i <= gw; i++) { const px = i * cw, py = j * ch; let v = 0; for (const q of bumps) { const dx = px - (q[0] as number), dy = py - (q[1] as number); v += (q[3] as number) * Math.exp(-(dx * dx + dy * dy) / (2 * (q[2] as number) ** 2)) } v += 0.1 * Math.sin(px / 140 + p1) * Math.cos(py / 120 + p2) + 0.05 * Math.sin((px + py) / 57); row.push(v); mn = Math.min(mn, v); mx = Math.max(mx, v) } fld.push(row) }
  const K = Math.round(34 / (L === 1 ? 1 : 1.6)), labels: string[] = []
  let o = ''
  for (let k = 0; k < K; k++) {
    const lv = mn + (k + 0.5) / K * (mx - mn); let d = ''; const idx = k % 5 === 0, segs: [number, number, number, number][] = []
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const tl = (fld[j] as number[])[i] as number, tr = (fld[j] as number[])[i + 1] as number, br = (fld[j + 1] as number[])[i + 1] as number, bl = (fld[j + 1] as number[])[i] as number
      const m = (tl > lv ? 8 : 0) | (tr > lv ? 4 : 0) | (br > lv ? 2 : 0) | (bl > lv ? 1 : 0); if (m === 0 || m === 15) continue
      const x0 = i * cw, y0 = j * ch, T = (): P => [x0 + (lv - tl) / (tr - tl) * cw, y0], R = (): P => [x0 + cw, y0 + (lv - tr) / (br - tr) * ch], B = (): P => [x0 + (lv - bl) / (br - bl) * cw, y0 + ch], Lf = (): P => [x0, y0 + (lv - tl) / (bl - tl) * ch]
      const pairs: [P, P][] = m === 1 || m === 14 ? [[Lf(), B()]] : m === 2 || m === 13 ? [[B(), R()]] : m === 3 || m === 12 ? [[Lf(), R()]] : m === 4 || m === 11 ? [[T(), R()]] : m === 6 || m === 9 ? [[T(), B()]] : m === 7 || m === 8 ? [[T(), Lf()]] : m === 5 ? [[T(), Lf()], [B(), R()]] : [[T(), R()], [Lf(), B()]]
      for (const [p, q] of pairs) { d += `M${pt(p[0])} ${pt(p[1])}L${pt(q[0])} ${pt(q[1])}`; segs.push([p[0], p[1], q[0], q[1]]) }
    }
    o += `<path d="${d}" fill="none" stroke="${idx ? a : b}" stroke-opacity="${idx ? 0.7 : 0.4}" stroke-width="${idx ? 1.8 : 0.9}" stroke-linecap="round"/>`
    if (idx && L === 1) for (let q = 12; q < segs.length; q += Math.max(40, Math.round(segs.length / 3))) { const sg = segs[q] as [number, number, number, number], mx2 = (sg[0] + sg[2]) / 2, my2 = (sg[1] + sg[3]) / 2, an = Math.atan2(sg[3] - sg[1], sg[2] - sg[0]) * 57.3; labels.push(`<text x="${pt(mx2)}" y="${pt(my2)}" transform="rotate(${pt(an)} ${pt(mx2)} ${pt(my2)})" font-family="Consolas, Menlo, monospace" font-size="10" fill="${ink}" fill-opacity="0.45" text-anchor="middle" paint-order="stroke" stroke="${x.s.bg}" stroke-width="4" stroke-opacity="0.6">${600 + k * 25}</text>`) }
  }
  o += labels.join('')
  // a river that wanders across the map, widening toward the edge
  const rv: P[] = []; let rx = rg(r, 300, 1300), ry = -20; for (let i = 0; i < 9; i++) { rv.push([rx, ry]); rx += rg(r, -120, 120) + (i % 2 ? 60 : -40); ry += H / 8.4 }
  o += `<path d="${curve(rv)}" fill="none" stroke="${b}" stroke-opacity="0.12" stroke-width="9" stroke-linecap="round"/><path d="${curve(rv)}" fill="none" stroke="${b}" stroke-opacity="0.3" stroke-width="3.5" stroke-linecap="round"/><path d="${curve(rv)}" fill="none" stroke="#fff" stroke-opacity="0.2" stroke-width="1" stroke-linecap="round"/>`
  for (let i = 0; i < n(18); i++) { const px = r() * W, py = r() * H; o += `<circle cx="${pt(px)}" cy="${pt(py)}" r="2.4" fill="${a}" fill-opacity="0.7"/><path d="M${pt(px - 6)} ${pt(py)}H${pt(px + 6)}M${pt(px)} ${pt(py - 6)}V${pt(py + 6)}" stroke="${a}" stroke-opacity="0.35"/>` }
  if (L === 1) {
    for (let gx = 0; gx <= W; gx += 40) o += `<path d="M${gx} 0V${gx % 200 === 0 ? 14 : 7}M${gx} ${H}V${H - (gx % 200 === 0 ? 14 : 7)}" stroke="${ink}" stroke-opacity="0.28"/>`
    for (let gy = 0; gy <= H; gy += 40) o += `<path d="M0 ${gy}H${gy % 200 === 0 ? 14 : 7}M${W} ${gy}H${W - (gy % 200 === 0 ? 14 : 7)}" stroke="${ink}" stroke-opacity="0.28"/>`
    const cx = 90, cy = H - 100; o += `<g fill="none" stroke="${ink}" stroke-opacity="0.4"><circle cx="${cx}" cy="${cy}" r="36"/><circle cx="${cx}" cy="${cy}" r="28" stroke-dasharray="2 3"/><path d="M${cx} ${cy - 52}L${cx + 8} ${cy}L${cx} ${cy + 52}L${cx - 8} ${cy}Z" fill="${ink}" fill-opacity="0.12"/><path d="M${cx - 52} ${cy}L${cx} ${cy - 8}L${cx + 52} ${cy}L${cx} ${cy + 8}Z"/></g><text x="${cx - 4}" y="${cy - 58}" font-family="Consolas, monospace" font-size="12" fill="${ink}" fill-opacity="0.5">N</text>`
  }
  return o
}

// ---- hex: tumbling blocks (isometric cubes) ----------------------------------------------------------------------------------------------------------
function pHex(x: Ctx): string {
  const { r, a, b, ink, L, n } = x
  const R = 40, w = R * Math.sqrt(3), hh = (cx: number, cy: number, ft: number, fl: number, fr: number, st: number, ca: string) => {
    const T: P = [cx, cy - R], UR: P = [cx + w / 2, cy - R / 2], LR: P = [cx + w / 2, cy + R / 2], Bt: P = [cx, cy + R], LL: P = [cx - w / 2, cy + R / 2], UL: P = [cx - w / 2, cy - R / 2], C: P = [cx, cy]
    return `<path d="${poly([UL, T, UR, C], true)}" fill="${ca}" fill-opacity="${ft}" stroke="${ink}" stroke-opacity="${st}"/><path d="${poly([UL, C, Bt, LL], true)}" fill="${ca}" fill-opacity="${fl}" stroke="${ink}" stroke-opacity="${st}"/><path d="${poly([C, UR, LR, Bt], true)}" fill="${ca}" fill-opacity="${fr}" stroke="${ink}" stroke-opacity="${st}"/>`
  }
  let o = `<defs><pattern id="kh1" width="${pt(w)}" height="${3 * R}" patternUnits="userSpaceOnUse"><g stroke-width="1">`
  for (const [cx, cy] of [[0, 0], [w, 0], [w / 2, 1.5 * R], [0, 3 * R], [w, 3 * R]] as P[]) o += hh(cx, cy, 0.1, 0.035, 0.0, 0.13, ink)
  o += `</g></pattern><radialGradient id="khm" gradientUnits="userSpaceOnUse" cx="${pt(rg(r, 500, 1100))}" cy="${pt(rg(r, 300, 600))}" r="900"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0.25"/></radialGradient><mask id="khk" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect width="${W}" height="${H}" fill="url(#khm)"/></mask></defs>`
  o += `<rect width="${W}" height="${H}" fill="url(#kh1)" mask="url(#khk)"/>`
  const cols = Math.ceil(W / w) + 1, rows = Math.ceil(H / (1.5 * R)) + 1
  for (let i = 0; i < n(46); i++) { const j = Math.floor(r() * rows), ii = Math.floor(r() * cols), cx = ii * w + (j % 2) * (w / 2), cy = j * 1.5 * R, c = pick(r, [a, b]); o += hh(cx, cy, 0.42, 0.24, 0.12, 0.2, c) }
  for (let i = 0; i < n(12); i++) { const j = Math.floor(r() * rows), ii = Math.floor(r() * cols), cx = ii * w + (j % 2) * (w / 2), cy = j * 1.5 * R; o += `<circle cx="${pt(cx)}" cy="${pt(cy)}" r="${pt(R * 1.5)}" fill="none" stroke="${pick(r, [a, b])}" stroke-opacity="0.2" stroke-dasharray="3 5"/>` }
  void L
  return o
}

// ---- constellation: nebula clouds, drawn constellations, a ringed planet and a comet ----------------------------------------------------------
function pConstellation(x: Ctx): string {
  const { r, a, b, c3, ink, L, n } = x
  let o = `<defs><filter id="kb3" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="${L === 1 ? 46 : 22}"/></filter><radialGradient id="khg"><stop offset="0" stop-color="#fff" stop-opacity="0.9"/><stop offset="0.3" stop-color="#fff" stop-opacity="0.25"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient><radialGradient id="kpl" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stop-color="#fff" stop-opacity="0.85"/><stop offset="0.45" stop-color="${a}" stop-opacity="0.8"/><stop offset="1" stop-color="${b}" stop-opacity="0.95"/></radialGradient><linearGradient id="ksh" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity="0.9"/></linearGradient></defs>`
  o += '<g filter="url(#kb3)">'
  for (let i = 0; i < Math.max(3, Math.round(6 / L)); i++) o += `<ellipse cx="${pt(r() * W)}" cy="${pt(r() * H)}" rx="${pt(rg(r, 180, 420))}" ry="${pt(rg(r, 90, 220))}" transform="rotate(${pt(r() * 180)} ${W / 2} ${H / 2})" fill="${pick(r, [a, b, c3])}" fill-opacity="${op(0.3 + r() * 0.2)}"/>`
  o += '</g>'
  for (let i = 0; i < n(520); i++) o += `<circle cx="${pt(r() * W)}" cy="${pt(r() * H)}" r="${pt(0.4 + r() * 0.8)}" fill="${ink}" fill-opacity="${op(0.15 + r() * 0.55)}"/>`
  const greek = ['a', 'b', 'g', 'd', 'e', 'z', 'h', 'q']
  const groups = Math.max(3, Math.round(6 / L))
  for (let gI = 0; gI < groups; gI++) {
    const cx = rg(r, 140, W - 140), cy = rg(r, 100, H - 100), m = 6 + Math.floor(r() * 5), st: P[] = []
    let px = cx, py = cy; for (let i = 0; i < m; i++) { st.push([px, py]); px += rg(r, -90, 90); py += rg(r, -70, 70) }
    const col = pick(r, [a, b, c3])
    o += `<path d="${poly(st)}" fill="none" stroke="${col}" stroke-opacity="0.45" stroke-width="1.1"/>`
    if (m > 7) o += `<path d="${poly([st[1] as P, st[m - 2] as P])}" fill="none" stroke="${col}" stroke-opacity="0.25" stroke-dasharray="3 4"/>`
    st.forEach((p, i) => { const R = 2 + r() * 2.8; o += `<circle cx="${pt(p[0])}" cy="${pt(p[1])}" r="${pt(R * 4.5)}" fill="url(#khg)" fill-opacity="0.3"/><circle cx="${pt(p[0])}" cy="${pt(p[1])}" r="${pt(R)}" fill="${ink}" fill-opacity="0.9"/>`; if (R > 3.2) o += `<circle cx="${pt(p[0])}" cy="${pt(p[1])}" r="${pt(R + 6)}" fill="none" stroke="${col}" stroke-opacity="0.45"/>`; if (L === 1 && i < greek.length) o += `<text x="${pt(p[0] + 9)}" y="${pt(p[1] - 8)}" font-family="Georgia, serif" font-style="italic" font-size="11" fill="${ink}" fill-opacity="0.4">${greek[i]}</text>` })
  }
  const px = rg(r, W - 330, W - 190), py = rg(r, H - 260, H - 170)
  o += `<g transform="translate(${pt(px)} ${pt(py)})"><circle r="52" fill="url(#kpl)" fill-opacity="0.85"/>`
  for (const [rx, ry, opv] of [[88, 24, 0.5], [112, 31, 0.35], [140, 39, 0.22]] as [number, number, number][]) o += `<ellipse rx="${rx}" ry="${ry}" transform="rotate(-18)" fill="none" stroke="${ink}" stroke-opacity="${opv}" stroke-width="${opv > 0.4 ? 2.2 : 1}"/>`
  o += `<ellipse rx="140" ry="39" transform="rotate(-18)" fill="none" stroke="${a}" stroke-opacity="0.3" stroke-dasharray="1 6"/><circle cx="108" cy="-22" r="6" fill="${ink}" fill-opacity="0.8"/><path d="M-52 -4C-20 8 20 8 52 -4M-50 12C-18 24 18 24 50 12" stroke="${ink}" stroke-opacity="0.15" fill="none"/></g>`
  for (let i = 0; i < n(10); i++) o += `<path d="${star4(r() * W, r() * H, 7 + r() * 13, 0)}" fill="${ink}" fill-opacity="${op(0.3 + r() * 0.4)}"/>`
  const sx = rg(r, 150, 700), sy = rg(r, 60, 280); o += `<g transform="translate(${pt(sx)} ${pt(sy)}) rotate(24)"><rect x="-240" y="-1.5" width="240" height="3" fill="url(#ksh)" fill-opacity="0.75"/><circle r="3.4" fill="#fff"/><circle r="11" fill="url(#khg)" fill-opacity="0.6"/></g>`
  return o
}

// ---- bubbles: iridescent soap bubbles (one rich bubble, placed many times) ---------------------------------------------------------------------------
function pBubbles(x: Ctx): string {
  const { r, a, b, c3, ink, L, n } = x
  let o = `<defs><radialGradient id="kbf" cx="0.5" cy="0.5" r="0.5"><stop offset="0.55" stop-color="#fff" stop-opacity="0"/><stop offset="0.82" stop-color="${a}" stop-opacity="0.2"/><stop offset="1" stop-color="${b}" stop-opacity="0.55"/></radialGradient>` +
    `<linearGradient id="kbr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}" stop-opacity="0.95"/><stop offset="0.35" stop-color="#fff" stop-opacity="0.7"/><stop offset="0.65" stop-color="${c3}" stop-opacity="0.8"/><stop offset="1" stop-color="${b}" stop-opacity="0.95"/></linearGradient>` +
    `<linearGradient id="kbr2" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${b}" stop-opacity="0.6"/><stop offset="0.5" stop-color="#fff" stop-opacity="0.4"/><stop offset="1" stop-color="${a}" stop-opacity="0.6"/></linearGradient>` +
    `<g id="bub"><circle r="100" fill="url(#kbf)"/><circle r="100" fill="none" stroke="url(#kbr)" stroke-width="2.6" stroke-opacity="0.65"/><circle r="91" fill="none" stroke="url(#kbr2)" stroke-width="3" stroke-opacity="0.35"/><circle r="82" fill="none" stroke="${c3}" stroke-width="1" stroke-opacity="0.2"/>` +
    `<path d="M-72 -30A78 78 0 0 1 -24 -72" fill="none" stroke="#fff" stroke-opacity="0.75" stroke-width="5.5" stroke-linecap="round"/><path d="M-84 -6A86 86 0 0 1 -78 -22" fill="none" stroke="#fff" stroke-opacity="0.55" stroke-width="3.5" stroke-linecap="round"/><path d="M60 68A84 84 0 0 0 82 36" fill="none" stroke="${ink}" stroke-opacity="0.18" stroke-width="7" stroke-linecap="round"/>` +
    `<ellipse cx="-40" cy="-46" rx="24" ry="11" transform="rotate(-38 -40 -46)" fill="#fff" fill-opacity="0.5"/><circle cx="52" cy="52" r="5.5" fill="#fff" fill-opacity="0.4"/><circle cx="64" cy="40" r="2.4" fill="#fff" fill-opacity="0.5"/></g></defs>`
  const place = (px: number, py: number, R: number) => `<use href="#bub" transform="translate(${pt(px)} ${pt(py)}) scale(${op(R / 100)})"/>`
  const clusters = Math.max(4, Math.round(n(9) / L))
  for (let i = 0; i < clusters; i++) {
    const cx = r() * W, cy = r() * H, R0 = rg(r, 50, 120)
    o += place(cx, cy, R0)
    for (let k = 0; k < 2 + Math.floor(r() * 4); k++) { const an = r() * TAU, R1 = R0 * rg(r, 0.25, 0.6); o += place(cx + Math.cos(an) * (R0 + R1) * 0.93, cy + Math.sin(an) * (R0 + R1) * 0.93, R1) }
  }
  for (let i = 0; i < n(34); i++) o += place(r() * W, r() * H, rg(r, 8, 30))
  for (let i = 0; i < n(60); i++) o += `<circle cx="${pt(r() * W)}" cy="${pt(r() * H)}" r="${pt(1 + r() * 3)}" fill="none" stroke="${pick(r, [a, b, ink])}" stroke-opacity="${op(0.2 + r() * 0.3)}"/>`
  for (let i = 0; i < n(12); i++) o += `<path d="${star4(r() * W, r() * H, 6 + r() * 9, 0)}" fill="#fff" fill-opacity="${op(0.3 + r() * 0.3)}"/>`
  return o
}

// ---- mandala: many-ringed, built once and placed at three sizes ---------------------------------------------------------------------------------
function mandalaDefs(fine: boolean): string {
  const tear = (len: number, wid: number) => `M0 0C${-wid} ${-len * 0.25} ${-wid * 0.9} ${-len * 0.75} 0 ${-len}C${wid * 0.9} ${-len * 0.75} ${wid} ${-len * 0.25} 0 0Z`
  const at = (rad: number, an: number) => `${pt(Math.cos(an) * rad)} ${pt(Math.sin(an) * rad)}`
  let a = '<g id="mdA" fill="currentColor" stroke="currentColor" stroke-width="1">'
  for (let i = 0; i < 12; i++) a += `<path d="${tear(30, 9)}" transform="rotate(${i * 30}) translate(0 -8)" fill-opacity="0.16" stroke-opacity="0.6"/>`
  a += `<circle r="7" fill-opacity="0.4" stroke-opacity="0.8"/>`
  for (let i = 0; i < 24; i++) a += `<path d="M0 -42L-4.5 -56L0 -66L4.5 -56Z" transform="rotate(${i * 15})" fill-opacity="0.12" stroke-opacity="0.5"/>`
  for (let i = 0; i < 36; i++) a += `<circle cx="${pt(Math.cos(i / 36 * TAU) * 72)}" cy="${pt(Math.sin(i / 36 * TAU) * 72)}" r="1.6" fill-opacity="0.7" stroke="none"/>`
  let star = 'M'; for (let i = 0; i <= 12; i++) star += (i ? 'L' : '') + at(88, (i * 5 % 12) / 12 * TAU - Math.PI / 2)
  a += `<path d="${star}Z" fill="none" stroke-opacity="0.45"/><circle r="94" fill="none" stroke-opacity="0.4"/><circle r="98" fill="none" stroke-opacity="0.25" stroke-dasharray="1 4"/></g>`
  let b = '<g id="mdB" fill="currentColor" stroke="currentColor" stroke-width="1">'
  for (let i = 0; i < 16; i++) b += `<path d="${tear(78, 27)}" transform="rotate(${i * 22.5}) translate(0 -104)" fill-opacity="0.1" stroke-opacity="0.55"/><path d="${tear(48, 14)}" transform="rotate(${i * 22.5}) translate(0 -112)" fill-opacity="0.14" stroke-opacity="0.5"/><circle cx="0" cy="-196" r="2" transform="rotate(${i * 22.5})" fill-opacity="0.8" stroke="none"/>`
  for (let i = 0; i < (fine ? 72 : 0); i++) b += `<path d="M0 -176V-${i % 2 ? 182 : 188}" transform="rotate(${i * 5})" fill="none" stroke-opacity="0.5"/>`
  for (let i = 0; i < 24; i++) b += `<path d="M0 -198C-16 -214 -17 -240 0 -262C17 -240 16 -214 0 -198Z" transform="rotate(${i * 15 + 7.5})" fill-opacity="0.09" stroke-opacity="0.5"/><path d="M0 -204V-252" transform="rotate(${i * 15 + 7.5})" fill="none" stroke-opacity="0.3"/>`
  for (let i = 0; i < (fine ? 48 : 0); i++) { const a0 = i / 48 * TAU, a1 = (i + 1) / 48 * TAU; b += `<path d="M${at(270, a0)}A9.5 9.5 0 0 1 ${at(270, a1)}" fill="none" stroke-opacity="0.45"/>` }
  for (let i = 0; i < (fine ? 36 : 12); i++) b += `<path d="M-6 -286L0 -302L6 -286Z" transform="rotate(${i * (fine ? 10 : 30)})" fill-opacity="0.18" stroke-opacity="0.5"/>`
  b += `<circle r="280" fill="none" stroke-opacity="0.3"/><circle r="310" fill="none" stroke-opacity="0.4"/><circle r="316" fill="none" stroke-opacity="0.25" stroke-dasharray="2 5"/></g>`
  return `<defs>${a}${b}</defs>`
}
function pMandala(x: Ctx): string {
  const { r, a, b, L } = x
  let o = mandalaDefs(L === 1)
  const big = (px: number, py: number, R: number, rot: number) => { const k = R / 316; return `<use href="#mdA" transform="translate(${pt(px)} ${pt(py)}) rotate(${pt(rot)}) scale(${op(k)})" color="${a}"/><use href="#mdB" transform="translate(${pt(px)} ${pt(py)}) rotate(${pt(rot * 0.5)}) scale(${op(k)})" color="${b}"/>` }
  o += big(W - rg(r, 280, 340), H - rg(r, 210, 260), rg(r, 400, 450), r() * 40)
  o += big(rg(r, 200, 260), rg(r, 170, 220), rg(r, 215, 250), r() * 40)
  o += big(W - rg(r, 120, 200), rg(r, 90, 150), rg(r, 95, 125), r() * 40)
  o += big(rg(r, 400, 560), H - rg(r, 40, 110), rg(r, 110, 150), r() * 40)
  return o
}

// ---- the other patterns the editor offers ---------------------------------------------------------------------------------------------------------------
const PATTERN_FN: Record<string, (x: Ctx) => string> = { none: pNone, dots: pDots, grid: pGrid, lines: pLines, stars: pStars, scribbles: pScribbles, waves: pWaves, flowers: pFlowers, leaves: pLeaves, engraving: pEngraving, topo: pTopo, hex: pHex, constellation: pConstellation, bubbles: pBubbles, mandala: pMandala }

function sceneBody(s0: Spec, lite = false): string {
  // brightness / contrast / saturation apply to the three theme colors
  const s: Spec = { ...s0, bg: adj(s0.bg, s0), accent: adj(s0.accent, s0), accent2: adj(s0.accent2, s0) }
  const L = lite ? 3 : 1   // picker cards are 150 px wide: a third of the detail looks the same there and costs a third to build, send and draw
  const r = rng(s.seed), dark = s.mode === 'dark', ink = dark ? '#ffffff' : '#000000'
  const n = (base: number) => Math.max(1, Math.min(base * 3, Math.round(base * s.density / L)))
  const x: Ctx = { s, r, ink, dark, n, L, a: s.accent, b: s.accent2, c3: mixHex(s.accent, s.accent2, 0.5) }
  let b = baseLayer(x)
  const fn = PATTERN_FN[s.pattern]
  if (fn) b += scaleOp(fn(x), s.intensity)   // pattern strength scales every opacity inside the pattern, never the glow
  b += grain(x)
  if (s.vignette > 0) {
    const edge = dark ? '#000000' : '#2a2118'
    b += `<defs><radialGradient id="kv" cx="0.5" cy="0.5" r="0.75"><stop offset="0.5" stop-color="${edge}" stop-opacity="0"/><stop offset="1" stop-color="${edge}" stop-opacity="${(s.vignette * (dark ? 0.85 : 0.5)).toFixed(2)}"/></radialGradient></defs><rect width="${W}" height="${H}" fill="url(#kv)"/>`
  }
  if (s.text) {
    const t = esc(s.text)
    b += `<text x="800" y="520" text-anchor="middle" font-family="Georgia, serif" font-size="${Math.max(28, Math.min(300, Math.floor(1400 / (Math.max(3, t.length) * 0.62))))}" font-weight="700" fill="${ink}" fill-opacity="0.06">${t}</text>`
  }
  return b
}

const wrap = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" preserveAspectRatio="xMidYMid slice">${inner}</svg>`
const scene = (s: Spec) => wrap(sceneBody(s))
// the live backdrop is rebuilt only when the spec changes (the app may ask for a redraw on every resize); previews of fixed presets are built once
let liveKey = '', liveSvg = ''
const liveScene = (s: Spec) => { const k = fingerprint(s); if (k !== liveKey) { liveSvg = scene(s); liveKey = k } return liveSvg }
// Claude's own look as a card: flat surface, side panel, a few lines of text
function nativeBody(s: Spec): string {
  const dark = s.mode === 'dark', side = dark ? '#1f1e1d' : '#f0eee6', ink = dark ? '#ffffff' : '#000000'
  const ln = (x: number, y: number, w: number, o: number) => `<rect x="${x}" y="${y}" width="${w}" height="22" rx="11" fill="${ink}" fill-opacity="${o}"/>`
  return `<rect width="${W}" height="${H}" fill="${s.bg}"/><rect width="440" height="${H}" fill="${side}"/>` + ln(60, 90, 260, 0.2) + ln(60, 150, 200, 0.12) + ln(60, 210, 240, 0.12) + ln(60, 270, 180, 0.12) +
    ln(560, 120, 700, 0.16) + ln(560, 180, 560, 0.1) + `<rect x="560" y="300" width="560" height="110" rx="40" fill="#d97757" fill-opacity="0.85"/>` + ln(560, 480, 820, 0.14) + ln(560, 540, 640, 0.1) +
    `<rect x="560" y="680" width="960" height="90" rx="40" fill="none" stroke="${ink}" stroke-opacity="0.22" stroke-width="4"/>`
}
const thumbMemo = new Map<string, string>()
function thumbSvg(s: Spec, label = ''): string {
  const k = fingerprint(s) + '|' + label
  let v = thumbMemo.get(k)
  if (v === undefined) {
    const cap = label ? `<defs><linearGradient id="kcp" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.74"/></linearGradient></defs><rect y="${H - 250}" width="${W}" height="250" fill="url(#kcp)"/><text x="52" y="${H - 52}" font-family="Segoe UI, Arial, sans-serif" font-size="150" font-weight="700" fill="#ffffff">${esc(label)}</text>` : ''
    v = wrap((s.native ? nativeBody(s) : sceneBody(fit(s), true)) + cap); if (thumbMemo.size > 80) thumbMemo.clear(); thumbMemo.set(k, v)
  }
  return v
}
const previewMemo = new Map<string, string>()
function cachedPreview(s: Spec): string { const k = fingerprint(s); let v = previewMemo.get(k); if (v === undefined) { v = preview(s); if (previewMemo.size > 60) previewMemo.clear(); previewMemo.set(k, v) } return v }

// A mini mock of the app over the theme: frosted side panel, chat bubbles, prompt box.
function preview(s0: Spec): string {
  const s: Spec = { ...s0, bg: adj(s0.bg, s0), accent: adj(s0.accent, s0), accent2: adj(s0.accent2, s0) }   // panels use the same adjusted colors as the scene
  let o = sceneBody(s0, true)
  const dark = s.mode === 'dark', ink = dark ? '#ffffff' : '#000000', onAccent = '#ffffff'
  const op = Math.min(0.88, Math.max(0.3, s.opacity + 0.1)), line = (x: number, y: number, w: number, o: number, c = ink) => `<rect x="${x}" y="${y}" width="${w}" height="16" rx="8" fill="${c}" fill-opacity="${o}"/>`
  o += `<rect x="36" y="36" width="340" height="828" rx="30" fill="${s.bg}" fill-opacity="${op}" stroke="${ink}" stroke-opacity="0.14" stroke-width="2"/>`
  for (let i = 0; i < 6; i++) o += line(70, 110 + i * 70, 200 + ((i * 53) % 90), i === 1 ? 0.7 : 0.35, i === 1 ? s.accent : ink)
  o += line(70, 62, 120, 0.6)
  o += `<rect x="820" y="120" width="700" height="130" rx="40" fill="${s.accent}" fill-opacity="0.92"/>` + line(860, 160, 560, 0.9, onAccent) + line(860, 196, 380, 0.75, onAccent)
  for (let i = 0; i < 5; i++) o += line(430, 320 + i * 44, 900 - ((i * 97) % 380), 0.5)
  o += `<rect x="430" y="560" width="520" height="120" rx="26" fill="${s.bg}" fill-opacity="${op}" stroke="${s.accent2}" stroke-opacity="0.5" stroke-width="2"/>` + line(466, 596, 300, 0.55) + line(466, 632, 220, 0.35)
  o += `<rect x="430" y="740" width="1090" height="110" rx="46" fill="${s.bg}" fill-opacity="${op}" stroke="${ink}" stroke-opacity="0.18" stroke-width="2"/>` + line(480, 782, 420, 0.4) + `<circle cx="1456" cy="795" r="32" fill="${s.accent}"/>`
  return wrap(o)
}

function parse(args: string): { words: string[]; kv: Record<string, string> } {
  const kv: Record<string, string> = {}, words: string[] = []
  const re = /(\w+)=("([^"]*)"|'([^']*)'|(\S+))|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(args))) { if (m[1]) kv[m[1].toLowerCase()] = m[3] ?? m[4] ?? m[5] ?? ''; else words.push(m[6] as string) }
  return { words, kv }
}

function build(base: Partial<Spec>, kv: Record<string, string>): { spec?: Spec; error?: string } {
  const s: Spec = { ...DEFAULTS, ...base }
  for (const k of ['bg', 'accent', 'accent2'] as const) if (kv[k] !== undefined) { if (!HEX.test(kv[k])) return { error: `${k} must be a color like #1a2b3c` }; s[k] = kv[k] }
  if (kv.speed !== undefined) { if (!(SPEEDS as readonly string[]).includes(kv.speed)) return { error: 'speed must be slow, calm or lively' }; s.motionSpeed = kv.speed as Spec['motionSpeed'] }
  if (kv.fit !== undefined) { if (!(FITS as readonly string[]).includes(kv.fit)) return { error: 'fit must be fill, fit, stretch, tile or center' }; s.fit = kv.fit as Spec['fit'] }
  if (kv.motion !== undefined) { if (!(MOTIONS as readonly string[]).includes(kv.motion)) return { error: 'motion must be still, drift, zoom or sway' }; s.motion = kv.motion as Spec['motion'] }
  if (kv.mode !== undefined) { if (kv.mode !== 'light' && kv.mode !== 'dark') return { error: 'mode must be light or dark' }; s.mode = kv.mode }
  if (kv.pattern !== undefined || kv.scribbles !== undefined) { const p = kv.pattern ?? 'scribbles'; if (!PATTERNS.includes(p)) return { error: 'pattern must be one of ' + PATTERNS.join(', ') }; s.pattern = p as Spec['pattern'] }
  if (kv.text !== undefined) s.text = kv.text.slice(0, 40)
  if (kv.blur !== undefined) { const n = Number(kv.blur); if (!(n >= 0 && n <= 64)) return { error: 'blur must be 0 to 64' }; s.blur = n }
  if (kv.opacity !== undefined) { const n = Number(kv.opacity); if (!(n >= 0 && n <= 1)) return { error: 'opacity must be 0 to 1' }; s.opacity = n }
  if (kv.seed !== undefined) { const n = Number(kv.seed); if (!Number.isFinite(n)) return { error: 'seed must be a number' }; s.seed = Math.min(2147483647, Math.abs(Math.floor(n))) }   // clamped: a huge value would make the scribble generator return NaN
  for (const nm of NUMS) if (kv[nm.key] !== undefined) { const raw = kv[nm.key] ?? '', v = Number(raw); if (raw.trim() === '' || !(v >= nm.min && v <= nm.max)) return { error: `${nm.key} must be ${nm.min} to ${nm.max}` }; s[nm.key] = v }
  return { spec: s }
}




// Top-level helper (a plain function declaration, so `$` may be passed to it).
// The engine keeps a backdrop's drawing until the theme it was given changes. The arguments alone (tint, blur, opacity, mode) do not change when only the
// pattern, text, seed or a slider does, so the scene's name carries a fingerprint of the WHOLE spec: any change is a new backdrop and is drawn again.
function fingerprint(spec: Spec): string {
  const text = (Object.keys(DEFAULTS) as (keyof Spec)[]).filter(k => !LIVE_ONLY.includes(k)).map(k => String(spec[k] ?? DEFAULTS[k])).join('|')
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0
  return h.toString(36)
}
const isOurScene = (id: unknown) => typeof id === 'string' && id.startsWith('cthemes')
async function setBackdrop($: any, spec: Spec) {
  const glass = { blur: spec.blur, opacity: spec.opacity, tint: spec.bg }
  const id = 'cthemes-' + fingerprint(spec)
  try {
    // Claude Code 2.1.323+: the backdrop is named by scene, and the light/dark hint is top-level
    return await $.theme.set({ backdrop: { scene: id, glass }, overrideColorScheme: spec.mode })
  } catch {
    // older engines (2.1.319 to 2.1.322): id and colorScheme inside the backdrop
    return await $.theme.set({ backdrop: { id, colorScheme: spec.mode, glass } })
  }
}

const NO_DRAW = 'this Claude Desktop version cannot draw theme backdrops yet. Your choice is saved and will apply by itself once Desktop supports it'
// The engine refuses a drawing over 128 KB. A busy pattern at high density is thinned step by step until it fits, never refused.
const MAX_SVG = 120000
function fit(spec: Spec): Spec {
  let s = spec
  for (let i = 0; i < 10 && scene(s).length > MAX_SVG && s.density > 0.3; i++) s = { ...s, density: Number((s.density * 0.8).toFixed(2)) }
  return s
}
// When the Claude Desktop app runs the profile kit's app-level theme layer it sets this variable for every session it starts. The app then paints the
// WHOLE window (sidebar and top bar included) from the scene saved below, in every session, so the per-session chat-area backdrop is skipped.
async function appLayerOn($: any): Promise<boolean> { try { return (await $.env.get('CLAUDE_KIT_APP_THEME')) === '1' } catch { return false } }
async function setIfChanged($: any, key: string, value: unknown) { try { if ((await $.store.get(key)) === value) return } catch { /* write it */ } await $.store.set(key, value) }
const neutralMemo = new Map<string, string>()
function neutralScene(s: Spec): string {
  const n = { ...s, brightness: 1, contrast: 1, saturation: 1 } as Spec, k = fingerprint(n)
  let v = neutralMemo.get(k); if (v === undefined) { v = scene(n); if (neutralMemo.size > 8) neutralMemo.clear(); neutralMemo.set(k, v) }
  return v
}
async function publishScene($: any, spec: Spec) {
  const s = fit(spec)
  try { const had: any = await $.store.get('scene'); if (had && had.key === fingerprint(s)) return } catch { /* write it */ }   // unchanged: a write would re-render an open panel and send its scroll back to the top
  await $.store.set('scene', { key: fingerprint(s), svg: neutralScene(s), mode: s.mode, bg: s.bg, accent: s.accent, accent2: s.accent2, fx: { brightness: s.brightness, contrast: s.contrast, saturation: s.saturation } })
}
// true when something can draw the theme right now
async function show($: any, spec: Spec): Promise<boolean> {
  await publishScene($, spec)
  if (await appLayerOn($)) return true
  const r = await setBackdrop($, fit(spec))
  return !!r && r.isDrawn !== false
}
async function applySpec($: any, spec0: Spec, name: string): Promise<string | null> {
  if (spec0.native) {   // Claude's own look: no backdrop at all, only the mode is kept
    await $.store.set('spec', { ...spec0, name }); try { await $.theme.clear() } catch { /* nothing was set */ } await $.store.delete('scene'); await setIfChanged($, 'drawn', true)
    return null
  }
  const spec = fit(spec0)
  if (scene(spec).length > MAX_SVG) return 'scene too large'
  // A theme that is set stands for the session either way, so it is saved even when nothing can draw it right now.
  await $.store.set('spec', { ...spec, name })
  const drawn = await show($, spec)
  await setIfChanged($, 'drawn', drawn)
  return drawn ? null : NO_DRAW
}

// ---- panel actions. Plain top-level functions, so the engine handle `$` may be passed to them. -------------------------------------------------------

type Mine = { name: string; spec: Spec }
const HINTS: Record<string, string> = {
  brightness: 'Makes the whole theme lighter or darker.',
  contrast: 'The difference between light and dark areas.',
  saturation: 'How vivid or washed-out the colors are.',
  intensity: 'How strongly the pattern is drawn.',
  vignette: 'Darkened (or lightened) edges, like a frame.',
  density: 'How many flowers, leaves, stars or bubbles.',
  blur: 'How frosted the glass behind panels looks.',
  opacity: 'How see-through panels and the sidebar are.',
}
// the first tile of the gallery: a dashed outline with a plus, for "create your own"
const REPO_URL = 'https://github.com/nikhlgoel/claude-kit', REPO_SLUG = 'nikhlgoel/claude-kit'
// the GitHub mark (an octicon), drawn in a neutral light grey so it reads on any theme
const BRAND = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 46"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5eead4"/><stop offset="0.55" stop-color="#8b7cf6"/><stop offset="1" stop-color="#f472b6"/></linearGradient></defs><rect x="2" y="3" width="40" height="40" rx="11" fill="url(#g)"/><path d="M22 11l2.6 7.4L32 21l-7.4 2.6L22 31l-2.6-7.4L12 21l7.4-2.6z" fill="#fff" fill-opacity="0.92"/><text x="54" y="25" font-family="Segoe UI,system-ui,sans-serif" font-size="22" font-weight="700" fill="#f4f5f7">Backdrop</text><text x="55" y="40" font-family="Segoe UI,system-ui,sans-serif" font-size="11.5" fill="#9aa0ab">Themes for your whole Claude window</text></svg>'
const GH_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#c9ccd1" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>'
const PLUS_TILE = wrap('<rect width="1600" height="900" fill="#1b1b1d"/><rect x="70" y="70" width="1460" height="760" rx="48" fill="none" stroke="#8b8b92" stroke-width="10" stroke-dasharray="44 30"/><path d="M800 290V610M640 450H960" stroke="#d97757" stroke-width="44" stroke-linecap="round"/>')

// The pictures in a folder, newest first. Only names and sizes are read here; the theme layer opens the chosen file itself.
async function listPictures($: any, dir: string): Promise<{ files: { name: string; size: number }[]; error: string }> {
  if (!dir) return { files: [], error: 'Type the folder that holds your pictures.' }
  try {
    const all = (await $.fs.list(dir)) as { name: string; kind: string; size: number; mtimeMs: number }[]
    const files = all.filter(f => f.kind === 'file' && IMG_RE.test(f.name) && f.size <= MAX_IMG).sort((a, b) => b.mtimeMs - a.mtimeMs).map(f => ({ name: f.name, size: f.size }))
    return { files, error: files.length ? '' : 'No pictures (png, jpg, webp, avif, gif, bmp) in this folder.' }
  } catch { return { files: [], error: 'That folder could not be opened.' } }
}
async function checkPicture($: any, path: string): Promise<string> {   // '' when usable, else the reason
  if (!IMG_RE.test(path)) return 'Use a png, jpg, webp, avif, gif or bmp file.'
  try { const st = await $.fs.stat(path); if (st.kind !== 'file') return 'That is not a file.'; if (st.size > MAX_IMG) return 'That picture is over 30 MB.'; return '' } catch { return 'That file could not be found.' }
}
async function openPicker($: any, image: string) {
  const dir = image && /[\\/]/.test(image) ? image.replace(/[\\/][^\\/]*$/, '') : ''
  await update($, pickAtom, () => ({ dir, page: 0, msg: '' }))
  await update($, viewAtom, () => 'pick')
}

// keeps the typed-text fields in step with the theme that is actually applied
async function syncDraft($: any, _s: Spec) { await update($, draftAtom, x => ({ ...x, bg: '', accent: '', accent2: '' })) }   // a theme was applied: whatever was half-typed is obsolete

// Apply a theme to the whole window at once; used by every button and every live setting.
async function commit($: any, spec: Spec, name: string) {
  const why = await applySpec($, spec, name)
  await syncDraft($, spec)
  if (why) $.ui.toast(why)
  await update($, revAtom, n => (n as number) + 1)
}
// Change one or more settings of the theme that is already applied, live; the chosen theme and its name are kept.
async function tune($: any, now: Spec, name: string, patch: Partial<Spec>) { await commit($, { ...now, ...patch } as Spec, name) }

// A color typed into a field is kept as typed, and applied the moment it is a valid #rrggbb.
async function hexChange($: any, now: Spec, name: string, key: 'bg' | 'accent' | 'accent2', v: string) {
  await update($, draftAtom, x => ({ ...x, [key]: v }))
  if (HEX.test(v)) await commit($, { ...now, [key]: v } as Spec, name)
}
async function removeTheme($: any) {
  await $.theme.clear(); await $.store.delete('spec'); await $.store.delete('scene')
  await update($, viewAtom, () => 'gallery'); $.ui.toast('Theme removed')
  await update($, revAtom, n => (n as number) + 1)
}
async function startCustom($: any, now: Spec, has: boolean) {
  const base: Spec = has && !now.native ? now : { ...DEFAULTS, mode: 'dark', bg: '#101820', accent: '#ff6b6b', accent2: '#ffd166', pattern: 'scribbles' }
  await commit($, base, 'custom')
  await update($, viewAtom, () => 'edit')
}
async function surprise($: any, curName: string) {
  const pool = Object.keys(PRESETS).filter(n => n !== curName)
  const n = pool[Math.floor(Math.random() * pool.length)] as string
  await commit($, specOf(n), n)
}
async function readMine($: any): Promise<Mine[]> { try { const m = await $.store.get('mine'); return Array.isArray(m) ? (m as Mine[]) : [] } catch { return [] } }
async function saveMine($: any, now: Spec, raw: string) {
  const name = raw.replace(/[<>&"']/g, '').trim().slice(0, 24)
  if (!name) { $.ui.toast('Type a name first'); return }
  const list = (await readMine($)).filter(m => m.name !== name)
  list.push({ name, spec: { ...now } })
  while (list.length > 8) list.shift()
  await $.store.set('mine', list)
  await commit($, now, name)
  $.ui.toast('Saved as "' + name + '"')
}
async function deleteMine($: any, i: number) {
  const list = await readMine($); list.splice(i, 1); await $.store.set('mine', list)
  await update($, revAtom, n => (n as number) + 1)
}

const HELP =
  'Type /backdrop (no arguments) for the visual picker. Typing also works: /backdrop <' + Object.keys(PRESETS).concat(Object.keys(NATIVE)).join('|') + '>  |  /backdrop custom bg=#101820 accent=#ff6b6b pattern=scribbles text="focus"  |  /backdrop glass blur=20 opacity=0.4  |  /backdrop adjust brightness=1.2 contrast=1.1 saturation=0.8 intensity=1.5 vignette=0.4 density=2  |  /backdrop off'

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'backdrop', description: 'Themes: opens the picker; or /backdrop <preset> | custom ... | off' })
    const started = await next(e)
    try {
      const saved = (await $.store.get('spec')) as Saved | undefined
      if (saved && saved.bg && !saved.native && (saved as any).motion === undefined) {
        const pat = (saved as any).pattern ?? 'none'
        await $.store.set('spec', { ...saved, motion: PATTERN_MOTION[pat] ?? 'drift', motionSpeed: 'calm', fit: 'fill', image: (saved as any).image ?? '' })
      }
      if (saved && saved.bg && !saved.native) {
        const drawn = await show($, { ...DEFAULTS, ...saved } as Spec)
        await setIfChanged($, 'drawn', drawn)
      }
    } catch { /* a bad saved value must never break session start */ }
    return started
  })

  on('command.run', { command: 'backdrop' }, async ($, e) => {
    const { words, kv } = parse(e.args || '')
    const w0 = (words[0] || '').toLowerCase()
    const stray = words.slice(1).find(x => x.includes('='))   // "density=" or "bg =red": an option the parser could not read must not be dropped silently
    if (stray) return { text: `Not applied: could not read "${stray}". Write options as name=value with no spaces, e.g. density=2` }
    try {
      if (!w0 && !Object.keys(kv).length) {
        // rows / columns: how big the pane wants to be (inline above the prompt / docked beside the chat); focus: it takes the keyboard so it opens fully
        await update($, viewAtom, () => 'gallery')
        const opened: any = await $.ui.open({ id: PANE, title: 'Themes', focus: true, closeOnEscape: true, rows: 60, columns: 120 })
        if (opened && opened.isPlaced === false) return { text: 'The Themes panel could not be shown here (' + (opened.reason ?? 'no reason given') + '). You can still type: ' + HELP }
        return { text: 'Themes panel opened. Pick a theme, adjust it, or build your own; Escape closes it.' }
      }
      if (w0 === 'list') return { text: HELP }
      if (w0 === 'off' || w0 === 'clear') { await $.theme.clear(); await $.store.delete('spec'); await $.store.delete('scene'); return { text: 'Theme removed.' } }
      const cur = ((await $.store.get('spec')) as Saved | undefined) ?? DEFAULTS
      let base: Partial<Spec>
      if (w0 === 'glass' || w0 === 'adjust') base = cur
      else if (w0 === 'custom') base = { ...DEFAULTS }
      else if (PRESETS[w0]) base = specOf(w0)
      else if (NATIVE[w0]) base = nativeSpec(w0)
      else return { text: `Unknown theme "${w0}". ` + HELP }
      const { spec, error } = build(base, kv)
      if (!spec) return { text: 'Not applied: ' + error }
      const why = await applySpec($, spec, (w0 === 'glass' || w0 === 'adjust') ? ((cur as Saved).name ?? 'custom') : w0)
      if (why) return { text: `Theme saved: ${w0}, but ${why}.` }
      return { text: `Theme applied: ${w0}. Saved for next sessions. (/backdrop off to remove)` }
    } catch (err) {
      return { text: 'Theme error: ' + (err instanceof Error ? err.message : String(err)) }
    }
  })

  on('ui.render', { component: 'Backdrop' }, async ($, e, next) => {
    if (!isOurScene((e.props as any).scene ?? (e.props as any).id)) return next(e)
    let spec: Saved | undefined
    try { spec = (await $.store.get('spec')) as Saved | undefined } catch { spec = undefined }
    if (!spec || !spec.bg || spec.native) return next(e)
    spec = fit({ ...DEFAULTS, ...spec })   // a theme saved by an older version has no brightness/density/...: fill them in, never draw NaN
    const { Svg } = $.ui.resolve(e) as any
    return <Svg source={liveScene(spec)} alt={`Background theme: ${spec.name ?? spec.pattern}`} />
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    await read($, revAtom)   // subscribes the pane: bumping it redraws everything (after Apply, an adjustment, a save)
    const { Box, Text, Button, Select, Input, Svg, Link } = $.ui.resolve(e) as any
    if (e.surface === 'terminal' || !Svg) {
      // a terminal cannot draw the SVG previews: say how to use the picker there instead of drawing a broken pane
      return (
        <Box flexDirection="column">
          <Text bold>Themes</Text>
          <Text dimColor>The visual picker needs the Claude Desktop app. In a terminal session use:</Text>
          <Text>{HELP}</Text>
        </Box>
      )
    }
    const view = (await read($, viewAtom)) as string
    const filter = (await read($, filterAtom)) as string
    const page0 = Number(await read($, pageAtom)) || 0
    const d = { ...DRAFT0, ...((await read($, draftAtom)) as Draft) }
    let cur: Saved | undefined
    try { cur = (await $.store.get('spec')) as Saved | undefined } catch { cur = undefined }
    const has = !!cur && !!cur.bg
    const now: Spec = { ...DEFAULTS, ...(has ? cur : {}) } as Spec
    const curName = has ? (cur as Saved).name ?? 'custom' : ''
    let mine: Mine[] = []
    try { const m = await $.store.get('mine'); if (Array.isArray(m)) mine = m as Mine[] } catch { mine = [] }
    let drawn: unknown = undefined
    try { drawn = await $.store.get('drawn') } catch { drawn = undefined }
    const names = Object.keys(PRESETS)
    const adjust = (patch: Partial<Spec>) => tune($, now, has ? curName : 'custom', patch)
    // Layout rule: no automatic wrapping and no percentage widths (the surface does not honor them). Sizes are worked out from the width the surface
    // reports (about 9 px per column). Buttons that sit side by side always get a real gap (space()), never touch.
    const cols = Number((e.props as any).bodyColumns) || 90
    const avail = cols * 9 - 12
    const two = avail >= 640
    const narrow = avail < 480   // a narrow panel: headers stack, bars get fewer ticks
    const colW = two ? Math.floor((avail - 18) / 2) : avail
    const space = (kids: any[]) => kids.map((k, i) => <Box key={'sp-' + i} marginRight={i < kids.length - 1 ? 1 : 0}>{k}</Box>)
    const Ln = Link ?? Text
    const footer = (
      <Box flexDirection="row" alignItems="center" marginTop={1}>
        <Svg source={GH_ICON} alt="GitHub" width={18} />
        <Box marginLeft={1} marginRight={2}><Ln href={REPO_URL}>↗</Ln></Box>
        <Text dimColor>Saved automatically.</Text>
      </Box>
    )
    const warn = null as any

    // ------------------------------------------------------------------------------------------------ picture picker: a folder, a list, one click
    if (view === 'pick' && has) {
      const pk = (await read($, pickAtom)) as { dir: string; page: number; msg: string }
      let dir = pk.dir
      if (!dir) { try { const h = await $.env.get('USERPROFILE'); dir = h ? h + '\\Pictures' : '' } catch { dir = '' } }
      const found = await listPictures($, dir)
      const per = 6, ppages = Math.max(1, Math.ceil(found.files.length / per)), pp = Math.min(pk.page || 0, ppages - 1)
      const rows = found.files.slice(pp * per, pp * per + per)
      const choose = async (path: string) => {
        const why = await checkPicture($, path)
        if (why) { await update($, pickAtom, x => ({ ...(x as any), msg: why })); return }
        await update($, pickAtom, x => ({ ...(x as any), msg: '' }))
        await tune($, now, curName, { image: path })
        await update($, viewAtom, () => 'edit')
      }
      const typed = async (v0: string) => {
        const v = v0.trim().replace(/^["']|["']$/g, '')
        if (!v) return
        if (IMG_RE.test(v)) { await choose(v); return }
        await update($, pickAtom, () => ({ dir: v, page: 0, msg: '' }))
      }
      const setPage = (p: number) => update($, pickAtom, x => ({ ...(x as any), dir, page: Math.max(0, Math.min(ppages - 1, p)) }))
      return (
        <Box flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" marginBottom={1}>
            <Button key="pick-back" label="← Back" onPress={() => update($, viewAtom, () => 'edit')} />
            <Text bold>Choose a picture</Text>
            <Text> </Text>
          </Box>
          <Box marginBottom={1}><Text dimColor>Pick one from the folder below, or type another folder or the full path of a picture and press Enter.</Text></Box>
          <Box marginBottom={1}><Input key="in-folder" value={dir} placeholder={'C:\\Users\\you\\Pictures'} onSubmit={(v: string) => typed(v)} /></Box>
          {pk.msg ? <Box marginBottom={1}><Text color="red">{pk.msg}</Text></Box> : null}
          {found.error ? <Box marginBottom={1}><Text dimColor>{found.error}</Text></Box> : null}
          {rows.map((f, i) => (
            <Box key={'pf-' + i} flexDirection="row" alignItems="center" marginBottom={1}>
              <Box marginRight={2}><Button key={'pick-' + i} label="Use" variant="primary" onPress={() => choose(joinPath(dir, f.name))} /></Box>
              <Text>{f.name}</Text><Box marginLeft={1}><Text dimColor>{kb(f.size)}</Text></Box>
            </Box>
          ))}
          {ppages > 1 ? (
            <Box flexDirection="row" justifyContent="center" alignItems="center" marginTop={1}>{space([
              <Button key="pick-prev" label="‹ Previous" onPress={() => setPage(pp - 1)} />,
              <Text bold>{pp + 1} / {ppages}</Text>,
              <Button key="pick-next" label="Next ›" onPress={() => setPage(pp + 1)} />,
            ])}</Box>
          ) : null}
          <Box marginTop={1}><Text dimColor>Pictures stay on this PC. Very large ones are resized for the window; files over 30 MB are skipped.</Text></Box>
          {footer}
        </Box>
      )
    }

    // ------------------------------------------------------------------------------------------------ editor: every change is live
    if (view === 'edit' && has) {
      const fmt = (id: string, v: number) => (id === 'blur' ? v + ' px' : id === 'opacity' ? Math.round(v * 100) + ' %' : String(v))
      const row = (t: string, control: any, v?: string) => (
        <Box key={'s-' + t} flexDirection="column" marginBottom={1}>
          <Box flexDirection="row" justifyContent="space-between"><Text bold>{t}</Text>{v ? <Text dimColor>{v}</Text> : null}</Box>
          {control}
        </Box>
      )
      // A bar of ticks: click a tick to jump there, or step with - and +. The number of ticks follows the width of the column (always the first and the
      // last one), and in a very narrow column only - value + remain, so nothing ever runs off the edge.
      const bar = (id: 'brightness' | 'contrast' | 'saturation' | 'intensity' | 'vignette' | 'density' | 'blur' | 'opacity', title: string) => {
        const list = STEPS[id] as number[], v = now[id] as number, i = nearest(list, v)
        const go = (j: number) => adjust({ [id]: list[Math.max(0, Math.min(list.length - 1, j))] } as Partial<Spec>)
        const fitTicks = Math.floor((colW - 200) / 30)
        const n = fitTicks >= list.length ? list.length : fitTicks >= 4 ? fitTicks : 0
        const picks: number[] = n === list.length ? list.map((_, j) => j) : n >= 4 ? Array.from({ length: n }, (_, j) => Math.round(j * (list.length - 1) / (n - 1))) : []
        return row(title, (
          <Box flexDirection="row" alignItems="center">
            <Box marginRight={1}><Button key={'dec-' + id} label="−" onPress={() => go(i - 1)} /></Box>
            {picks.length ? <Box flexDirection="row">{picks.map(j => <Button key={'adj-' + id + '-' + j} label={j <= i ? '█' : '░'} variant={j <= i ? 'primary' : 'secondary'} onPress={() => go(j)} />)}</Box> : <Text bold>{fmt(id, v)}</Text>}
            <Box marginLeft={1}><Button key={'inc-' + id} label="+" onPress={() => go(i + 1)} /></Box>
          </Box>
        ), fmt(id, v))
      }
      const swatch = (c: string) => <Svg source={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="${HEX.test(c) ? c : '#555555'}" stroke="#ffffff" stroke-opacity="0.35"/></svg>`} alt="color sample" width={24} />
      // A color is chosen by name; the swatch shows it. "Type a color code" reveals the hex field for anyone who wants an exact color.
      const colorRow = (key: 'bg' | 'accent' | 'accent2', inKey: string, title: string, list: Named[]) => {
        const cur = String(now[key]).toLowerCase(), found = list.find(c => c.hex === cur)
        const showCode = d[key] !== '' || !found
        const shown = d[key] !== '' ? d[key] : now[key]
        return row(title, (
          <Box flexDirection="column">
            <Box flexDirection="row" alignItems="center">
              {swatch(cur)}
              <Box marginLeft={1}>
                <Select key={'color-' + key} value={found ? found.hex : 'custom'}
                  options={[...list.map(c => ({ value: c.hex, label: c.name })), { value: 'custom', label: found ? 'Type a color code…' : 'Custom (' + cur + ')' }]}
                  onSelect={(v: string) => { if (v === 'custom') return update($, draftAtom, x => ({ ...x, [key]: String(now[key]) })); return adjust({ [key]: v } as Partial<Spec>) }} />
              </Box>
            </Box>
            {showCode ? (
              <Box marginTop={1} flexDirection="column">
                <Input key={inKey} value={shown} placeholder="#rrggbb" onInput={(v: string) => hexChange($, now, curName, key, v)} onSubmit={(v: string) => hexChange($, now, curName, key, v)} />
                {d[key] === '' || HEX.test(d[key]) ? null : <Text color="red">Type a color like #1a2b3c: it applies as soon as it is valid.</Text>}
              </Box>
            ) : null}
          </Box>
        ))
      }
      const group = (title: string, kids: any[]) => (
        <Box key={'g-' + title} flexDirection="column" borderStyle="round" paddingX={1} paddingTop={1} marginBottom={1}>
          <Box marginBottom={1}><Text bold color="cyan">{title}</Text></Box>
          {kids}
        </Box>
      )
      const style = group('Style', [
        row('Mode', <Box flexDirection="row">{space([
          <Button key="mode-dark" label="Dark" variant={now.mode === 'dark' ? 'primary' : 'secondary'} onPress={() => adjust({ mode: 'dark' })} />,
          <Button key="mode-light" label="Light" variant={now.mode === 'light' ? 'primary' : 'secondary'} onPress={() => adjust({ mode: 'light' })} />,
        ])}</Box>),
        row('Pattern', <Select key="pattern" value={now.pattern} options={PATTERNS.map(p => ({ value: p, label: p }))} onSelect={(v: string) => adjust({ pattern: v as Spec['pattern'] })} />),
        bar('density', 'Pattern amount'), bar('intensity', 'Pattern strength'),
      ])
      const colors = group('Colors', [
        colorRow('bg', 'in-bg', 'Background', BG_COLORS), colorRow('accent', 'in-accent', 'Accent', ACCENT_COLORS), colorRow('accent2', 'in-accent2', 'Second accent', ACCENT_COLORS),
        row('Background word', <Input key="in-text" value={d.text} placeholder="optional, e.g. focus" onInput={(v: string) => adjust({ text: v.slice(0, 40) })} onSubmit={(v: string) => adjust({ text: v.slice(0, 40) })} />),
      ])
      const light = group('Light and contrast', [bar('brightness', 'Brightness'), bar('contrast', 'Contrast'), bar('saturation', 'Color strength'), bar('vignette', 'Edge shading')])
      const glass = group('Glass panels', [bar('blur', 'Glass blur'), bar('opacity', 'Panel opacity')])
      const motionG = group('Live effect', [
        row('Motion', <Box flexDirection="row">{space(MOTIONS.map(m => <Button key={'motion-' + m} label={MOTION_LABEL[m]} variant={now.motion === m ? 'primary' : 'secondary'} onPress={() => adjust({ motion: m })} />))}</Box>),
        ...(now.motion !== 'still' ? [row('Speed', <Box flexDirection="row">{space(SPEEDS.map(m => <Button key={'speed-' + m} label={SPEED_LABEL[m] as string} variant={now.motionSpeed === m ? 'primary' : 'secondary'} onPress={() => adjust({ motionSpeed: m })} />))}</Box>)] : []),
        <Text key="motion-hint" dimColor>A gentle movement of the background; it pauses when the window is not in front. Choose Still for a plain picture.</Text>,
      ])
      const pic = group('Picture', [
        row('Your picture', <Box flexDirection="row" alignItems="center">{space([
          <Text key="pic-name">{now.image ? baseName(now.image) : 'none (the pattern is used)'}</Text>,
          <Button key="pick-open" label={now.image ? 'Change…' : 'Choose a picture…'} onPress={() => openPicker($, now.image)} />,
          ...(now.image ? [<Button key="pick-none" label="Remove" onPress={() => adjust({ image: '' })} />] : []),
        ])}</Box>),
        ...(now.image ? [
          row('Picture fit', <Select key="fit-select" value={now.fit} options={FITS.map(f => ({ value: f, label: FIT_LABEL[f] as string }))} onSelect={(v: string) => adjust({ fit: v as Spec['fit'] })} />),
          <Text key="fit-hint" dimColor>{FIT_HINT[now.fit]}</Text>,
        ] : []),
      ])
      const keep = group('Keep this theme', [<Input key="save-name" placeholder="Name it, then press Enter" submitLabel="Save" onSubmit={(v: string) => saveMine($, now, v)} />])
      return (
        <Box flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" marginBottom={narrow ? 0 : 1}>
            <Button key="back" label="← All themes" onPress={() => update($, viewAtom, () => 'gallery')} />
            {narrow ? null : <Text bold>Editing: {curName}</Text>}
            <Box flexDirection="row">{space([
              PRESETS[curName] ? <Button key="reset-preset" label="Reset" onPress={() => commit($, specOf(curName), curName)} /> : <Text> </Text>,
              <Button key="theme-off" label="Remove" onPress={() => removeTheme($)} />,
            ])}</Box>
          </Box>
          {narrow ? <Box marginBottom={1}><Text bold>Editing: {curName}</Text></Box> : null}
          {warn}
          <Box flexDirection={narrow ? 'column' : 'row'} alignItems={narrow ? 'flex-start' : 'center'} marginBottom={1}>
            <Svg source={cachedPreview(fit(now))} alt={'Live preview of ' + curName} width={two ? 300 : Math.min(220, Math.max(120, avail - 30))} />
            <Box flexDirection="column" marginLeft={narrow ? 0 : 2} marginTop={narrow ? 1 : 0}>
              <Text dimColor>Every change below is applied to your whole window at once.</Text>
              <Box marginTop={1}><Button key="reroll" label="Shuffle the pattern" onPress={() => adjust({ seed: Math.floor(Math.random() * 100000) })} /></Box>
            </Box>
          </Box>
          {two ? (
            <Box flexDirection="row" alignItems="flex-start">
              <Box flexDirection="column" marginRight={2}>{style}{pic}{colors}</Box>
              <Box flexDirection="column">{light}{motionG}{glass}{keep}</Box>
            </Box>
          ) : <Box flexDirection="column">{style}{pic}{colors}{light}{motionG}{glass}{keep}</Box>}
          {footer}
        </Box>
      )
    }

    // ------------------------------------------------------------------------------------------------ gallery: ONE paged list of large cards
    const shown = names.filter(n => filter === 'all' || (PRESETS[n] as Partial<Spec>).mode === filter)
    type Item = { key: string; spec: Spec; label: string; mineIdx: number }
    const items: Item[] = [
      ...mine.map((m, i) => ({ key: 'mine-' + i, spec: { ...DEFAULTS, ...m.spec } as Spec, label: '★ ' + m.name, mineIdx: i })).filter(it => filter === 'all' || it.spec.mode === filter),
      ...shown.map(n => ({ key: n, spec: specOf(n), label: n, mineIdx: -1 })),
      ...Object.keys(NATIVE).filter(n => filter === 'all' || NATIVE[n]!.mode === filter).map(n => ({ key: n, spec: nativeSpec(n), label: NATIVE[n]!.label, mineIdx: -1 })),
    ]
    const perRow = avail >= 700 ? 3 : 2, perPage = perRow * 3, gapCols = 2
    const pages = Math.max(1, Math.ceil(items.length / perPage)), page = Math.min(page0, pages - 1)
    const thumb = Math.floor((avail - gapCols * 9 * (perRow - 1)) / perRow) - 2
    const slice = items.slice(page * perPage, page * perPage + perPage)
    const activeName = (it: Item) => has && (it.mineIdx >= 0 ? curName === (mine[it.mineIdx] as Mine).name : curName === it.key)
    const card = (it: Item) => (
      <Box key={'card-' + it.key} flexDirection="column" marginRight={gapCols} marginBottom={1}>
        <Svg source={thumbSvg(it.spec, it.label)} alt={'Theme ' + it.label + ': ' + it.spec.mode + (it.spec.native ? ', Claude default' : ', ' + it.spec.pattern)} width={thumb} />
        <Box marginTop={0}><Text dimColor>{it.spec.native ? 'Claude default · ' + it.spec.mode : it.spec.mode + ' · ' + (it.spec.pattern === 'none' ? 'aurora' : it.spec.pattern)}</Text></Box>
        <Box flexDirection="row" alignItems="center">{space([
          <Button key={'apply-' + it.key} label={activeName(it) ? 'In use' : 'Apply'} variant={activeName(it) ? 'primary' : 'secondary'} onPress={() => commit($, it.spec, it.mineIdx >= 0 ? (mine[it.mineIdx] as Mine).name : it.key)} />,
          it.mineIdx >= 0 ? <Button key={'del-mine-' + it.mineIdx} label="✕" onPress={() => deleteMine($, it.mineIdx)} /> : <Text> </Text>,
        ])}</Box>
      </Box>
    )
    const chunk = <T,>(a: T[], n: number): T[][] => { const o: T[][] = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o }
    const goPage = (p: number) => update($, pageAtom, () => Math.max(0, Math.min(pages - 1, p)))
    return (
      <Box flexDirection="column">
        <Box flexDirection={narrow ? 'column' : 'row'} justifyContent="space-between" alignItems={narrow ? 'flex-start' : 'center'} marginBottom={1}>
          <Svg source={BRAND} alt="Backdrop themes" width={Math.min(250, Math.max(160, avail - 20))} />
          {has ? <Box flexDirection="row">{space([
            ...(now.native ? [] : [<Button key="edit-current" label="✎ Edit" variant="primary" onPress={() => update($, viewAtom, () => 'edit')} />]),
            <Button key="theme-off" label="Remove" onPress={() => removeTheme($)} />,
          ])}</Box> : null}
        </Box>
        <Box marginBottom={1}><Text dimColor>{has ? 'Showing now: ' + (NATIVE[curName] ? NATIVE[curName]!.label : curName + ' · ' + now.mode) : "No theme set: the app's own look"}</Text></Box>
        <Box flexDirection={narrow ? 'column' : 'row'} justifyContent="space-between" alignItems={narrow ? 'flex-start' : 'center'} marginBottom={1}>
          <Box flexDirection="row" marginBottom={narrow ? 1 : 0}>{space(['all', 'dark', 'light'].map(f => <Button key={'filter-' + f} label={f === 'all' ? 'All' : f === 'dark' ? 'Dark' : 'Light'} variant={filter === f ? 'primary' : 'secondary'} onPress={() => { update($, filterAtom, () => f); update($, pageAtom, () => 0) }} />))}</Box>
          <Box flexDirection="row">{space([
            <Button key="new-custom" label="+ Create" onPress={() => startCustom($, now, has)} />,
            <Button key="surprise" label="🎲 Surprise" onPress={() => surprise($, curName)} />,
          ])}</Box>
        </Box>
        {chunk(slice, perRow).map((r, i) => <Box key={'row-' + i} flexDirection="row">{r.map(card)}</Box>)}
        <Box flexDirection="row" justifyContent="center" alignItems="center" marginTop={1}>{space([
          <Button key="page-prev" label="‹ Previous" onPress={() => goPage(page - 1)} />,
          <Text bold>{page + 1} / {pages}</Text>,
          <Button key="page-next" label="Next ›" onPress={() => goPage(page + 1)} />,
        ])}</Box>
        {footer}
      </Box>
    )
  })
}

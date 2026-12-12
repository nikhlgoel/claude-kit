import { expect, test } from 'claude-code/testing'

const PLUGIN = 'backdrop-themes'
// the gallery is paged: step forward until the wanted card is on screen
async function reveal(ui: any, key: string): Promise<boolean> {
  for (let i = 0; i < 10; i++) { if (await ui.find({ key } as any)) return true; if (!(await ui.find({ key: 'page-next' } as any))) return false; await ui.press({ key: 'page-next' }) }
  return !!(await ui.find({ key } as any))
}

const sceneOf = (s: any) => s.backdrop.scene ?? s.backdrop.id
const schemeOf = (s: any) => s.overrideColorScheme ?? s.backdrop.colorScheme

function fakeEngine(on: any) {
  const store = new Map<string, unknown>()
  const calls: { set: any[]; clear: number; keys: string[]; canDraw: boolean; appLayer: boolean } = { set: [], clear: 0, keys: [], canDraw: true, appLayer: false }
  on('command.register', () => ({ value: { command: 'backdrop' } }))
  on('store.get', (_: any, e: any) => ({ value: store.get(e.key) }))
  on('store.set', (_: any, e: any) => { store.set(e.key, e.value); calls.keys.push(e.key); return { value: undefined } })
  on('store.delete', (_: any, e: any) => { store.delete(e.key); return { value: undefined } })
  on('theme.set', (_: any, e: any) => { calls.set.push(e); return { value: calls.canDraw ? { isDrawn: true, requestId: 'r1' } : { isDrawn: false, reason: 'no attached desktop or mobile client says it draws backdrops' } } })
  on('env.get', (_: any, e: any) => ({ value: e.name === 'CLAUDE_KIT_APP_THEME' && calls.appLayer ? '1' : e.name === 'USERPROFILE' ? 'C:\\Users\\tester' : undefined }))
  on('theme.clear', () => { calls.clear++; return { value: { isDrawn: true, requestId: 'r1' } } })
  return { store, calls }
}

test('a preset sets a dark backdrop and is saved', async ($, on) => {
  const { store, calls } = fakeEngine(on)
  const r: any = await $.command.run({ command: 'backdrop', args: 'aurora' })
  expect(calls.set.length).toBe(1)
  expect(sceneOf(calls.set[0])).toMatch(/^cthemes-[0-9a-z]+$/)
  expect(schemeOf(calls.set[0])).toBe('dark')
  expect((store.get('spec') as any).accent).toBe('#4fd1c5')
  expect(JSON.stringify(r)).toMatch(/applied/)
})

test('a light preset sets a light scheme', async ($, on) => {
  const { calls } = fakeEngine(on)
  await $.command.run({ command: 'backdrop', args: 'sand' })
  expect(schemeOf(calls.set[0])).toBe('light')
})

test('custom colors, text and glass are validated and applied', async ($, on) => {
  const { calls, store } = fakeEngine(on)
  await $.command.run({ command: 'backdrop', args: 'custom bg=#101820 accent=#ff6b6b pattern=scribbles text="focus" blur=20 opacity=0.4' })
  expect(calls.set[0].backdrop.glass.blur).toBe(20)
  expect(calls.set[0].backdrop.glass.opacity).toBe(0.4)
  expect((store.get('spec') as any).text).toBe('focus')
})

test('bad input is refused and changes nothing', async ($, on) => {
  const { calls } = fakeEngine(on)
  for (const args of ['custom bg=red', 'custom blur=999', 'custom pattern=zigzag', 'custom opacity=2', 'nosuchtheme', 'custom mode=blue']) {
    const r: any = await $.command.run({ command: 'backdrop', args })
    expect(JSON.stringify(r)).toMatch(/Not applied|Unknown theme/)
  }
  expect(calls.set.length).toBe(0)
})

test('off clears the theme and the saved choice', async ($, on) => {
  const { calls, store } = fakeEngine(on)
  await $.command.run({ command: 'backdrop', args: 'midnight' })
  expect(store.has('spec')).toBe(true)
  await $.command.run({ command: 'backdrop', args: 'off' })
  expect(calls.clear).toBe(1)
  expect(store.has('spec')).toBe(false)
})

test('a saved theme is re-applied when a session starts', async ($, on) => {
  const { calls, store } = fakeEngine(on)
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  store.set('spec', { mode: 'dark', bg: '#0b1220', accent: '#4fd1c5', accent2: '#6366f1', pattern: 'none', text: '', blur: 10, opacity: 0.5, seed: 1 })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(calls.set.length).toBe(1)
  expect(calls.set[0].backdrop.glass.blur).toBe(10)
})

test('a broken saved value never breaks session start', async ($, on) => {
  const { calls, store } = fakeEngine(on)
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  store.set('spec', 'garbage')
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(calls.set.length).toBe(0)
})

test('the backdrop draws an SVG scene on desktop and mobile, and text is escaped', async ($, on) => {
  const { store } = fakeEngine(on)
  store.set('spec', { mode: 'dark', bg: '#101820', accent: '#ff6b6b', accent2: '#ffd166', pattern: 'scribbles', text: '<b>&hi</b>', blur: 14, opacity: 0.55, seed: 3 })
  for (const surface of ['desktop', 'mobile'] as const) {
    const ui = await $.ui.mount({ plugin: PLUGIN, component: 'Backdrop', requestId: 'cthemes', surface, props: { scene: 'cthemes', plugin: PLUGIN, glass: { blur: 14, opacity: 0.55 }, colorScheme: 'dark' } } as any)
    const svg: any = await ui.find({ type: 'Svg' })
    expect(svg).toBeTruthy()
    const src = JSON.stringify(svg)
    expect(src).toMatch(/<svg/)
    expect(src).not.toMatch(/<b>/)
    expect(src).toMatch(/&amp;hi/)
    await ui.unmount()
  }
})

test('another plugin\'s backdrop is left alone', async ($, on) => {
  fakeEngine(on)
  on('ui.render', ($: any, e: any) => { const { Text } = $.ui.resolve(e); return <Text>engine</Text> })
  const ui = await $.ui.mount({ plugin: 'other', component: 'Backdrop', requestId: 'x', surface: 'desktop', props: { id: 'lagoon', plugin: 'other', glass: false } } as any)
  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
  await ui.unmount()
})

function fakeUi(on: any) {
  const ui = { toasts: [] as string[], opened: [] as any[], invalidated: 0 }
  on('ui.toast', (_: any, e: any) => { ui.toasts.push(JSON.stringify(e)); return { value: undefined } })
  on('ui.open', (_: any, e: any) => { ui.opened.push(e); return { value: { isPlaced: true } } })
  on('ui.invalidate', () => { ui.invalidated++; return { value: undefined } })
  return ui
}
const PANE = { plugin: PLUGIN, component: 'Pane', requestId: 'themes', props: { title: 'Themes', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as const

test('/backdrop with no arguments opens the themes pane', async ($, on) => {
  fakeEngine(on); const ui = fakeUi(on)
  const r: any = await $.command.run({ command: 'backdrop' })
  expect(ui.opened.length).toBe(1)
  expect(ui.opened[0].id).toBe('themes')
  expect(JSON.stringify(r)).toMatch(/panel opened/)
  // asks for a big pane that takes the keyboard, so it opens fully instead of as a small collapsed strip
  expect(ui.opened[0].focus).toBe(true)
  expect(ui.opened[0].rows).toBeGreaterThanOrEqual(40)
  expect(ui.opened[0].columns).toBeGreaterThanOrEqual(100)
  expect(ui.opened[0].closeOnEscape).toBe(true)
})

test('the pane shows a preview card and Apply button for every preset', async ($, on) => {
  fakeEngine(on); fakeUi(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  for (const n of ['aurora', 'midnight', 'graphite', 'forest', 'ocean', 'sunset', 'dracula', 'noir', 'sand', 'paper', 'rose', 'mint', 'bloom', 'garden', 'engraved', 'atlas', 'nebula', 'honey', 'lotus', 'lagoon', 'blueprint', 'tumble']) {
    expect(await reveal(ui, 'apply-' + n)).toBe(true)   // all 22 are reachable by paging
  }
  const svg: any = await ui.find({ type: 'Svg' })
  expect(JSON.stringify(svg)).toMatch(/<svg/)
  await ui.unmount()
})

test('pressing Apply sets the theme, saves it and marks the card', async ($, on) => {
  const { calls, store } = fakeEngine(on); fakeUi(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  expect(await reveal(ui, 'apply-sand')).toBe(true)
  await ui.press({ key: 'apply-sand' })
  expect(calls.set.length).toBe(1)
  expect(schemeOf(calls.set[0])).toBe('light')
  expect((store.get('spec') as any).name).toBe('sand')
  await ui.unmount()
})


test('there is no always-visible button above the prompt any more', async ($, on) => {
  fakeEngine(on); fakeUi(on)
  const ui = await $.ui.mount({ plugin: PLUGIN, component: 'AbovePrompt', requestId: 'bar', surface: 'desktop', props: { hasSurvey: false } } as any)
  expect(await ui.find({ type: 'Button', key: 'open-themes' })).toBeFalsy()
  await ui.unmount()
})

test('when the app cannot draw backdrops the choice is still saved and the user is told plainly', async ($, on) => {
  const { calls, store } = fakeEngine(on); fakeUi(on)
  calls.canDraw = false
  const r: any = await $.command.run({ command: 'backdrop', args: 'aurora' })
  expect(JSON.stringify(r)).toMatch(/saved/i)
  expect(JSON.stringify(r)).toMatch(/cannot draw/)
  expect((store.get('spec') as any).name).toBe('aurora')
  expect(store.get('drawn')).toBe(false)
})

test('the pane never shows a yellow warning line, drawn or not', async ($, on) => {
  const { calls, store } = fakeEngine(on); fakeUi(on)
  calls.canDraw = false
  await $.command.run({ command: 'backdrop', args: 'aurora' })
  let ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  expect(await ui.find({ type: 'Text', text: /cannot draw themes behind the window/ })).toBeFalsy()
  await ui.unmount()
  store.set('drawn', true)
  ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  expect(await ui.find({ type: 'Text', text: /cannot draw themes behind the window/ })).toBeFalsy()
  await ui.unmount()
})

test('pressing Apply on an app that cannot draw still saves and reports it', async ($, on) => {
  const { calls, store } = fakeEngine(on); const u = fakeUi(on)
  calls.canDraw = false
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  expect(await reveal(ui, 'apply-sand')).toBe(true)
  await ui.press({ key: 'apply-sand' })
  expect((store.get('spec') as any).name).toBe('sand')
  expect(u.toasts.join(' ')).toMatch(/cannot draw/)
  await ui.unmount()
})

test('a saved theme is retried at session start and remembered as not drawn', async ($, on) => {
  const { calls, store } = fakeEngine(on)
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  calls.canDraw = false
  store.set('spec', { mode: 'dark', bg: '#0b1220', accent: '#4fd1c5', accent2: '#6366f1', pattern: 'none', text: '', blur: 10, opacity: 0.5, seed: 1, name: 'aurora' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(calls.set.length).toBe(1)
  expect(store.get('drawn')).toBe(false)
})
test('a huge seed is clamped and never produces NaN in the drawing', async ($, on) => {
  const { store } = fakeEngine(on)
  await $.command.run({ command: 'backdrop', args: 'custom pattern=scribbles seed=1e308' })
  const spec: any = store.get('spec')
  expect(spec.seed).toBeLessThanOrEqual(2147483647)
  const ui = await $.ui.mount({ plugin: PLUGIN, component: 'Backdrop', requestId: 'cthemes', surface: 'desktop', props: { scene: 'cthemes', plugin: PLUGIN, glass: false, colorScheme: 'dark' } } as any)
  const svg: any = await ui.find({ type: 'Svg' })
  expect(JSON.stringify(svg)).not.toMatch(/NaN/)
  await ui.unmount()
})

test('long background text fits the picture (font shrinks instead of clipping)', async ($, on) => {
  const { store } = fakeEngine(on)
  await $.command.run({ command: 'backdrop', args: 'custom text="this is a fairly long background sentence xx"' })
  const spec: any = store.get('spec'); expect(spec.text.length).toBeLessThanOrEqual(40)
  const ui = await $.ui.mount({ plugin: PLUGIN, component: 'Backdrop', requestId: 'cthemes', surface: 'desktop', props: { scene: 'cthemes', plugin: PLUGIN, glass: false, colorScheme: 'dark' } } as any)
  const src = JSON.stringify(await ui.find({ type: 'Svg' })); const m = /font-size=\\?"(\d+)/.exec(src)
  expect(m && Number(m[1])).toBeLessThan(60)
  await ui.unmount()
})

test('the pane on a terminal explains itself instead of breaking', async ($, on) => {
  fakeEngine(on); fakeUi(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' } as any)
  expect(await ui.find({ type: 'Text', text: /needs the Claude Desktop app/ })).toBeTruthy()
  await ui.unmount()
})
test('the backdrop is set with a name, a light/dark hint and the glass settings, in whichever shape this engine accepts', async ($, on) => {
  const { calls } = fakeEngine(on)
  await $.command.run({ command: 'backdrop', args: 'sand blur=30 opacity=0.4' })
  const s = calls.set[calls.set.length - 1]
  expect(sceneOf(s)).toMatch(/^cthemes-[0-9a-z]+$/)
  expect(schemeOf(s)).toBe('light')
  expect(s.backdrop.glass.blur).toBe(30)
  expect(s.backdrop.glass.opacity).toBe(0.4)
})
// ---- patterns, adjustments and the stale-drawing bug --------------------------------------------------------------------------------

const ALL_PATTERNS = ['none', 'dots', 'grid', 'lines', 'stars', 'scribbles', 'waves', 'flowers', 'leaves', 'engraving', 'topo', 'hex', 'constellation', 'bubbles', 'mandala']
async function drawn($: any, store: Map<string, unknown>, spec: any) {
  store.set('spec', spec)
  const ui = await $.ui.mount({ plugin: PLUGIN, component: 'Backdrop', requestId: 'cthemes-x', surface: 'desktop', props: { scene: 'cthemes-x', plugin: PLUGIN, glass: { blur: 14, opacity: 0.55 } } } as any)
  const svg: any = await ui.find({ type: 'Svg' })
  const src = JSON.stringify(svg)
  await ui.unmount()
  return src
}

test('every pattern draws a valid, bounded picture', async ($, on) => {
  const { store } = fakeEngine(on)
  const base = { mode: 'dark', bg: '#101820', accent: '#ff6b6b', accent2: '#ffd166', text: '', blur: 14, opacity: 0.55, seed: 3, brightness: 1, contrast: 1, saturation: 1, intensity: 1, vignette: 0, density: 1 }
  const seen = new Set<string>()
  for (const pattern of ALL_PATTERNS) {
    const src = await drawn($, store, { ...base, pattern })
    expect(src).toMatch(/<svg/)
    expect(src).not.toMatch(/NaN|undefined|Infinity/)
    expect(src.length).toBeLessThan(131072)
    seen.add(src)
  }
  expect(seen.size).toBe(ALL_PATTERNS.length)
})

test('extreme adjustments never produce NaN and stay under the size limit (busy patterns are thinned)', async ($, on) => {
  const { store } = fakeEngine(on)
  const base = { mode: 'light', bg: '#fff4f6', accent: '#e8648a', accent2: '#f7b267', text: 'x', blur: 64, opacity: 1, seed: 2147483647, pattern: 'flowers' }
  for (const adj of [{ brightness: 1.8, contrast: 1.8, saturation: 2, intensity: 3, vignette: 1, density: 3 }, { brightness: 0.4, contrast: 0.5, saturation: 0, intensity: 0.3, vignette: 0, density: 0.5 }]) {
    const src = await drawn($, store, { ...base, ...adj })
    expect(src).not.toMatch(/NaN|undefined|Infinity/)
    expect(src.length).toBeLessThan(131072)
  }
})

test('a theme saved by an older version (no brightness, density, ...) still draws, never NaN', async ($, on) => {
  const { store } = fakeEngine(on)
  const src = await drawn($, store, { mode: 'dark', bg: '#0b1220', accent: '#4fd1c5', accent2: '#6366f1', pattern: 'waves', text: '', blur: 10, opacity: 0.5, seed: 1 })
  expect(src).toMatch(/<svg/)
  expect(src).not.toMatch(/NaN|undefined/)
})

test('REGRESSION: changing only the pattern, text, seed or a slider gives the engine a NEW scene name, so it draws again', async ($, on) => {
  const { calls } = fakeEngine(on)
  const names = new Set<string>()
  for (const args of ['custom pattern=dots', 'custom pattern=grid', 'custom pattern=flowers', 'custom pattern=flowers seed=9', 'custom pattern=flowers text="hi"', 'custom pattern=flowers brightness=1.2', 'custom pattern=flowers density=2', 'custom pattern=flowers vignette=0.5']) {
    await $.command.run({ command: 'backdrop', args })
    names.add(sceneOf(calls.set[calls.set.length - 1]))
  }
  expect(names.size).toBe(8)
  // and the same spec twice is the same name (no needless redraw)
  await $.command.run({ command: 'backdrop', args: 'custom pattern=dots' })
  await $.command.run({ command: 'backdrop', args: 'custom pattern=dots' })
  expect(sceneOf(calls.set[calls.set.length - 1])).toBe(sceneOf(calls.set[calls.set.length - 2]))
})

test('new options are validated; an unreadable option is refused, not dropped', async ($, on) => {
  const { calls } = fakeEngine(on)
  for (const args of ['custom brightness=9', 'custom contrast=0', 'custom saturation=-1', 'custom intensity=abc', 'custom vignette=2', 'custom density=0', 'custom density=', 'custom bg =red']) {
    const r: any = await $.command.run({ command: 'backdrop', args })
    expect(JSON.stringify(r)).toMatch(/Not applied/)
  }
  expect(calls.set.length).toBe(0)
})

test('adjust keeps the chosen theme and changes only the sliders', async ($, on) => {
  const { calls, store } = fakeEngine(on)
  await $.command.run({ command: 'backdrop', args: 'bloom' })
  await $.command.run({ command: 'backdrop', args: 'adjust brightness=1.2 density=2' })
  const s: any = store.get('spec')
  expect(s.pattern).toBe('flowers')
  expect(s.bg).toBe('#fff4f6')
  expect(s.brightness).toBe(1.2)
  expect(s.density).toBe(2)
  expect(calls.set.length).toBe(2)
})

test('the new presets exist and use the new patterns', async ($, on) => {
  const { store } = fakeEngine(on)
  const want: Record<string, string> = { bloom: 'flowers', garden: 'leaves', engraved: 'engraving', atlas: 'topo', nebula: 'constellation', honey: 'hex', lotus: 'mandala' }
  for (const [name, pattern] of Object.entries(want)) {
    await $.command.run({ command: 'backdrop', args: name })
    expect((store.get('spec') as any).pattern).toBe(pattern)
  }
})

// ---- the app-level (whole window) layer -----------------------------------------------------------------------------------------------

test('with the app layer on: the scene is published for the app, and no per-session backdrop is set', async ($, on) => {
  const { calls, store } = fakeEngine(on)
  calls.appLayer = true
  const r: any = await $.command.run({ command: 'backdrop', args: 'bloom' })
  expect(JSON.stringify(r)).toMatch(/applied/)
  expect(calls.set.length).toBe(0)
  const sc: any = store.get('scene')
  expect(sc.svg).toMatch(/^<svg/)
  expect(sc.mode).toBe('light')
  expect(sc.bg).toMatch(/^#[0-9a-f]{6}$/)
  expect(String(sc.key)).toMatch(/^[0-9a-z]+$/)
  expect((store.get('spec') as any).name).toBe('bloom')
})

test('without the app layer the scene is still published and the per-session backdrop is set as before', async ($, on) => {
  const { calls, store } = fakeEngine(on)
  await $.command.run({ command: 'backdrop', args: 'atlas' })
  expect(calls.set.length).toBe(1)
  expect((store.get('scene') as any).svg).toMatch(/^<svg/)
})

test('the published colors are the theme colors as chosen; brightness / contrast / saturation travel separately for the app to apply', async ($, on) => {
  const { store } = fakeEngine(on)
  await $.command.run({ command: 'backdrop', args: 'custom bg=#808080 brightness=1.5' })
  expect((store.get('scene') as any).bg).toBe('#808080')
  expect((store.get('scene') as any).fx.brightness).toBe(1.5)
})

test('off removes both the saved choice and the published scene', async ($, on) => {
  const { calls, store } = fakeEngine(on)
  calls.appLayer = true
  await $.command.run({ command: 'backdrop', args: 'garden' })
  expect(store.has('scene')).toBe(true)
  await $.command.run({ command: 'backdrop', args: 'off' })
  expect(store.has('spec')).toBe(false)
  expect(store.has('scene')).toBe(false)
})

test('a new session re-publishes the saved theme, so every session and the app agree', async ($, on) => {
  const { calls, store } = fakeEngine(on)
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  calls.appLayer = true
  store.set('spec', { mode: 'dark', bg: '#0b1220', accent: '#4fd1c5', accent2: '#6366f1', pattern: 'waves', text: '', blur: 10, opacity: 0.5, seed: 1, name: 'x' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect((store.get('scene') as any).svg).toMatch(/^<svg/)
  expect(calls.set.length).toBe(0)
  expect(store.get('drawn')).toBe(true)
})

// ---- the panel: everything in one view, adjustments are live ---------------------------------------------------------------------------




test('if the panel cannot be placed the user is told why, not left with nothing', async ($, on) => {
  fakeEngine(on)
  on('ui.open', () => ({ value: { isPlaced: false, reason: 'no surface is attached' } }))
  const r: any = await $.command.run({ command: 'backdrop' })
  expect(JSON.stringify(r)).toContain('could not be shown here (no surface is attached)')
  expect(JSON.stringify(r)).toContain('/backdrop')
})

// ---- the panel (gallery first, editing live) -----------------------------------------------------------------------------------------

const has = async (ui: any, key: string) => !!(await ui.find({ key } as any))
const texts = async (ui: any, re: RegExp) => !!(await ui.find({ type: 'Text', text: re }))

test('gallery: with a theme set, the top shows create / edit / remove / filter / surprise and every theme to apply', async ($, on) => {
  fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'bloom' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  for (const key of ['new-custom', 'edit-current', 'theme-off', 'filter-all', 'filter-dark', 'filter-light', 'surprise', 'page-next']) expect(await has(ui, key)).toBe(true)
  expect(await reveal(ui, 'apply-lotus')).toBe(true)
  expect(await has(ui, 'in-bg')).toBe(false)           // settings live in the edit view, not in the gallery
  await ui.unmount()
})

test('gallery with no theme: create is offered, edit and remove are not', async ($, on) => {
  fakeEngine(on); fakeUi(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  expect(await has(ui, 'new-custom')).toBe(true)
  expect(await has(ui, 'edit-current')).toBe(false)
  expect(await has(ui, 'theme-off')).toBe(false)
  expect(await has(ui, 'apply-aurora')).toBe(true)
  await ui.unmount()
})

test('Edit opens the grouped settings: every setting has its own labelled row, in four titled groups', async ($, on) => {
  fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'bloom' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'edit-current' })
  for (const key of ['back', 'theme-off', 'reset-preset', 'reroll', 'mode-dark', 'mode-light', 'pattern', 'adj-density-0', 'adj-intensity-0', 'adj-brightness-0', 'adj-brightness-9', 'dec-brightness', 'inc-brightness', 'adj-contrast-0', 'adj-saturation-0', 'adj-vignette-0', 'adj-blur-0', 'adj-opacity-0', 'in-bg', 'in-accent', 'in-accent2', 'in-text', 'save-name']) expect(await has(ui, key)).toBe(true)
  for (const title of ['Style', 'Colors', 'Light and contrast', 'Glass panels', 'Brightness', 'Contrast', 'Glass blur', 'Background', 'Accent']) expect(await texts(ui, new RegExp('^' + title))).toBe(true)
  expect(await texts(ui, /applied to your whole window at once/)).toBe(true)
  expect(await has(ui, 'apply-lotus')).toBe(false)     // the gallery is not mixed into the editor
  await ui.unmount()
})

test('every change in the editor applies at once to the current theme and keeps its name', async ($, on) => {
  const { calls, store } = fakeEngine(on); fakeUi(on)
  calls.appLayer = true
  await $.command.run({ command: 'backdrop', args: 'garden' })
  const before = (store.get('scene') as any).key
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'edit-current' })
  await ui.press({ key: 'adj-brightness-8' })
  let s: any = store.get('spec')
  expect(s.brightness).toBe(1.5); expect(s.name).toBe('garden'); expect(s.pattern).toBe('leaves')
  expect((store.get('scene') as any).key).not.toBe(before)
  await ui.press({ key: 'adj-blur-6' }); expect((store.get('spec') as any).blur).toBe(40)
  await ui.press({ key: 'mode-light' }); expect((store.get('spec') as any).mode).toBe('light')
  await ui.select({ key: 'pattern', value: 'topo' } as any); expect((store.get('spec') as any).pattern).toBe('topo')
  await ui.press({ key: 'reroll' }); expect((store.get('spec') as any).seed).not.toBe(7)
  await ui.unmount()
})

test('colors apply live as soon as they are valid; a half-typed color changes nothing', async ($, on) => {
  const { calls, store } = fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'aurora' })
  const n0 = calls.set.length
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'edit-current' })
  await ui.input({ key: 'in-bg', text: '#22', kind: 'change' } as any)
  await ui.input({ key: 'in-bg', text: 'not-a-color', kind: 'change' } as any)
  expect(calls.set.length).toBe(n0)
  expect(await texts(ui, /Type a color like #1a2b3c/)).toBe(true)
  await ui.input({ key: 'in-bg', text: '#223344', kind: 'change' } as any)
  expect(calls.set.length).toBe(n0 + 1)
  expect((store.get('spec') as any).bg).toBe('#223344')
  expect(await texts(ui, /Type a color like #1a2b3c/)).toBe(false)
  await ui.input({ key: 'in-text', text: 'focus', kind: 'change' } as any)
  expect((store.get('spec') as any).text).toBe('focus')
  await ui.unmount()
})

test('+ Create your own starts a custom theme from the current look and opens the editor', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'new-custom' })
  expect((store.get('spec') as any).name).toBe('custom')
  expect(await has(ui, 'back')).toBe(true)
  await ui.press({ key: 'back' })
  expect(await has(ui, 'new-custom')).toBe(true)       // back to the gallery
  await ui.unmount()
})

test('Reset to original puts a ready-made theme back exactly as it was', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'atlas' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'edit-current' })
  await ui.press({ key: 'adj-brightness-1' })
  expect((store.get('spec') as any).brightness).toBe(0.6)
  await ui.press({ key: 'reset-preset' })
  expect((store.get('spec') as any).brightness).toBe(1)
  expect((store.get('spec') as any).name).toBe('atlas')
  await ui.unmount()
})

test('My themes: save under a name, apply it again later, delete it; names are cleaned and limited', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'custom bg=#102030 pattern=hex' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'edit-current' })
  await ui.input({ key: 'save-name', text: '   ', kind: 'submit' } as any)
  expect(((store.get('mine') as any[]) ?? []).length).toBe(0)                      // an empty name saves nothing
  await ui.input({ key: 'save-name', text: '<b>My "night"</b> theme with a very long name indeed', kind: 'submit' } as any)
  const mine = store.get('mine') as any[]
  expect(mine.length).toBe(1)
  expect(mine[0].name).toMatch(/^b?My night/)
  expect(mine[0].name.length).toBeLessThanOrEqual(24)
  expect(mine[0].name).not.toMatch(/[<>&"']/)
  expect(mine[0].spec.pattern).toBe('hex')
  await ui.press({ key: 'back' })
  await $.command.run({ command: 'backdrop', args: 'sand' })
  expect(await has(ui, 'apply-mine-0')).toBe(true)
  await ui.press({ key: 'apply-mine-0' })
  expect((store.get('spec') as any).bg).toBe('#102030')
  await ui.press({ key: 'del-mine-0' })
  expect((store.get('mine') as any[]).length).toBe(0)
  await ui.unmount()
})

test('My themes keeps at most 8, newest last', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'custom bg=#102030' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'edit-current' })
  for (let i = 1; i <= 10; i++) await ui.input({ key: 'save-name', text: 'T' + i, kind: 'submit' } as any)
  const mine = store.get('mine') as any[]
  expect(mine.length).toBe(8); expect(mine[0].name).toBe('T3'); expect(mine[7].name).toBe('T10')
  await ui.unmount()
})

test('the filter shows only dark or only light themes, and Surprise me picks a different ready-made theme', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'aurora' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'filter-light' })
  expect(await reveal(ui, 'apply-sand')).toBe(true); expect(await reveal(ui, 'apply-noir')).toBe(false)
  await ui.press({ key: 'filter-dark' })
  expect(await reveal(ui, 'apply-noir')).toBe(true); expect(await reveal(ui, 'apply-sand')).toBe(false)
  await ui.press({ key: 'filter-all' })
  expect(await reveal(ui, 'apply-sand')).toBe(true)
  await ui.press({ key: 'surprise' })
  const name = (store.get('spec') as any).name
  expect(Object.keys({ aurora: 1, midnight: 1, graphite: 1, forest: 1, ocean: 1, sunset: 1, dracula: 1, noir: 1, sand: 1, paper: 1, rose: 1, mint: 1, bloom: 1, garden: 1, engraved: 1, atlas: 1, nebula: 1, honey: 1, lotus: 1 })).toContain(name)
  expect(name).not.toBe('aurora')
  await ui.unmount()
})

test('removing the theme from the panel clears it and returns to the gallery', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'forest' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'edit-current' })
  await ui.press({ key: 'theme-off' })
  expect(store.has('spec')).toBe(false); expect(store.has('scene')).toBe(false)
  expect(await has(ui, 'new-custom')).toBe(true)
  await ui.unmount()
})

test('/backdrop always reopens the panel on the gallery, even if it was left in the editor', async ($, on) => {
  fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'forest' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'edit-current' })
  expect(await has(ui, 'back')).toBe(true)
  await $.command.run({ command: 'backdrop' })
  expect(await has(ui, 'new-custom')).toBe(true)
  await ui.unmount()
})

test('no panel draws NaN or undefined, in the gallery or the editor', async ($, on) => {
  fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'custom pattern=flowers density=3 brightness=1.8' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  expect(JSON.stringify(await ui.find({ type: 'Box' } as any))).not.toMatch(/NaN|undefined/)
  await ui.press({ key: 'edit-current' })
  expect(JSON.stringify(await ui.find({ type: 'Box' } as any))).not.toMatch(/NaN|undefined/)
  await ui.unmount()
})


// ---- bugs reported from real use: settings must never reset the theme; bars; calm updates -------------------------------------------------

test('a yellow theme stays yellow (and light) while brightness, contrast and the rest are changed', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'custom bg=#fbbf24 accent=#f59e0b accent2=#fde68a mode=light pattern=bubbles' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'edit-current' })
  for (const key of ['adj-brightness-2', 'adj-brightness-9', 'adj-contrast-1', 'adj-saturation-7', 'adj-vignette-3', 'adj-density-5', 'adj-blur-2', 'adj-opacity-6', 'inc-brightness', 'dec-contrast']) {
    await ui.press({ key })
    const sp: any = store.get('spec')
    expect(sp.bg).toBe('#fbbf24'); expect(sp.accent).toBe('#f59e0b'); expect(sp.accent2).toBe('#fde68a')
    expect(sp.mode).toBe('light'); expect(sp.pattern).toBe('bubbles'); expect(sp.name).toBe('custom')
  }
  await ui.unmount()
})

test('a ready-made theme keeps its identity through every setting too (honey stays honey)', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'honey' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'edit-current' })
  for (const key of ['adj-brightness-0', 'adj-brightness-9', 'adj-contrast-8', 'adj-saturation-0', 'adj-blur-8', 'adj-opacity-0']) {
    await ui.press({ key })
    const sp: any = store.get('spec')
    expect(sp.name).toBe('honey'); expect(sp.bg).toBe('#1a1408'); expect(sp.pattern).toBe('hex'); expect(sp.mode).toBe('dark')
  }
  await ui.unmount()
})

test('the editor shows the colors of the theme that is applied, not a built-in default', async ($, on) => {
  fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'honey' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'edit-current' })
  expect(JSON.stringify(await ui.find({ key: 'in-bg' } as any))).toContain('#1a1408')
  expect(JSON.stringify(await ui.find({ key: 'color-accent' } as any))).toContain('#fbbf24')   // Amber is a named color: shown in the list, no code field
  expect(await has(ui, 'in-accent')).toBe(false)
  expect(JSON.stringify(await ui.find({ key: 'in-bg' } as any))).not.toContain('#101820')
  await ui.unmount()
})

test('click-bars: a tick jumps there, + and - step by one, and the ends hold', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'bloom' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'edit-current' })
  await ui.press({ key: 'adj-brightness-4' }); expect((store.get('spec') as any).brightness).toBe(1)
  await ui.press({ key: 'inc-brightness' }); expect((store.get('spec') as any).brightness).toBe(1.1)
  await ui.press({ key: 'dec-brightness' }); await ui.press({ key: 'dec-brightness' }); expect((store.get('spec') as any).brightness).toBe(0.9)
  await ui.press({ key: 'adj-brightness-0' }); await ui.press({ key: 'dec-brightness' }); expect((store.get('spec') as any).brightness).toBe(0.4)   // cannot go below the first tick
  await ui.press({ key: 'adj-brightness-9' }); await ui.press({ key: 'inc-brightness' }); expect((store.get('spec') as any).brightness).toBe(1.8)  // nor above the last
  await ui.press({ key: 'adj-opacity-8' }); expect((store.get('spec') as any).opacity).toBe(1)
  await ui.unmount()
})

test('look settings are published apart from the picture: changing brightness does not rebuild the scene, it only moves fx', async ($, on) => {
  const { calls, store } = fakeEngine(on); fakeUi(on)
  calls.appLayer = true
  await $.command.run({ command: 'backdrop', args: 'lotus' })
  const before: any = store.get('scene')
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'edit-current' })
  await ui.press({ key: 'adj-brightness-8' })
  const after: any = store.get('scene')
  expect(after.svg).toBe(before.svg)                          // identical picture
  expect(after.fx.brightness).toBe(1.5); expect(before.fx.brightness).toBe(1)
  expect(after.key).not.toBe(before.key)                      // but a new version, so the app notices
  await ui.press({ key: 'adj-intensity-6' })
  expect((store.get('scene') as any).svg).not.toBe(before.svg)   // a setting that changes the drawing (pattern strength) still rebuilds it
  await ui.unmount()
})

test('REGRESSION: a session starting with an unchanged saved theme writes nothing (a write re-renders an open panel and sends its scroll to the top)', async ($, on) => {
  const { calls } = fakeEngine(on)
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  calls.appLayer = true
  await $.command.run({ command: 'backdrop', args: 'bloom' })
  const writes = () => calls.keys.filter(k => k === 'scene' || k === 'drawn' || k === 'spec').length
  const before = writes()
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(writes()).toBe(before)
})


// ---- paged gallery, spacing, identity ----------------------------------------------------------------------------------------------------

test('the gallery is ONE list, nine large cards per page, with a working pager (22 themes = 3 pages)', async ($, on) => {
  fakeEngine(on); fakeUi(on)
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 90 }, surface: 'desktop' } as any)
  const onPage = async () => { let c = 0; for (const n of ['aurora','midnight','graphite','forest','ocean','sunset','dracula','noir','sand','paper','rose','mint','bloom','garden','engraved','atlas','nebula','honey','lotus','lagoon','blueprint','tumble']) if (await has(ui, 'apply-' + n)) c++; return c }
  expect(await onPage()).toBe(9)
  expect(await texts(ui, /^1 [/] 3$/)).toBe(true)
  await ui.press({ key: 'page-next' }); expect(await texts(ui, /^2 [/] 3$/)).toBe(true); expect(await onPage()).toBe(9)
  await ui.press({ key: 'page-next' }); expect(await texts(ui, /^3 [/] 3$/)).toBe(true); expect(await onPage()).toBe(4)
  await ui.press({ key: 'page-next' }); expect(await texts(ui, /^3 [/] 3$/)).toBe(true)    // the end holds
  for (let i = 0; i < 6; i++) await ui.press({ key: 'page-prev' })
  expect(await texts(ui, /^1 [/] 3$/)).toBe(true)                                         // and so does the start
  await ui.press({ key: 'filter-light' }); expect(await texts(ui, /^1 [/] 1$/)).toBe(true)   // a filter restarts at page 1 and re-counts the pages
  await ui.unmount()
})

test('My themes join the same list: starred and first, with their own delete button; the current theme is not shown twice', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'garden' })
  store.set('mine', [{ name: 'night', spec: { mode: 'dark', bg: '#102030', accent: '#ff6b6b', accent2: '#ffd166', pattern: 'hex', text: '', blur: 14, opacity: 0.55, seed: 7, brightness: 1, contrast: 1, saturation: 1, intensity: 1, vignette: 0, density: 1 } }])
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  expect(await has(ui, 'apply-mine-0')).toBe(true); expect(await has(ui, 'del-mine-0')).toBe(true)
  expect(JSON.stringify(await ui.find({ key: 'card-mine-0' } as any))).toContain('★ night')
  expect(await reveal(ui, 'apply-garden')).toBe(true)
  const one = JSON.stringify(await ui.find({ type: 'Box' } as any)).split('Theme garden').length - 1
  expect(one).toBe(1)    // garden appears once (its card), not again in a second "current theme" list
  await ui.unmount()
})

test('the footer links to the project on GitHub, with the GitHub mark', async ($, on) => {
  fakeEngine(on); fakeUi(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  const flat = JSON.stringify(await ui.find({ type: 'Box' } as any))
  expect(flat).toContain('https://github.com/nikhlgoel/claude-kit')
  expect(flat).not.toContain('"nikhlgoel/claude-kit"')
  expect(flat).toContain('GitHub')
  await ui.unmount()
})

test('buttons that sit side by side are separated by a real gap (filters, actions, Dark/Light, Reset/Remove)', async ($, on) => {
  fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'garden' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  const gal = JSON.stringify(await ui.find({ type: 'Box' } as any))
  expect((gal.match(/"marginRight":1/g) || []).length).toBeGreaterThanOrEqual(6)
  await ui.press({ key: 'edit-current' })
  const ed = JSON.stringify(await ui.find({ type: 'Box' } as any))
  expect((ed.match(/"marginRight":1/g) || []).length).toBeGreaterThanOrEqual(3)
  await ui.unmount()
})


// ---- v0.2: live effect, Claude's own look, pictures ----------------------------------------------------------------------------------------------

test('each ready-made theme starts with a movement that suits it; a typed motion is validated', async ($, on) => {
  const { store } = fakeEngine(on)
  for (const [name, want] of [['aurora', 'drift'], ['midnight', 'zoom'], ['garden', 'sway'], ['engraved', 'still']] as const) {
    await $.command.run({ command: 'backdrop', args: name })
    expect((store.get('spec') as any).motion).toBe(want)
  }
  await $.command.run({ command: 'backdrop', args: 'custom motion=sway' })
  expect((store.get('spec') as any).motion).toBe('sway')
  const r: any = await $.command.run({ command: 'backdrop', args: 'custom motion=wobble' })
  expect(JSON.stringify(r)).toMatch(/Not applied/)
  expect((store.get('spec') as any).motion).toBe('sway')   // the bad one changed nothing
})

test('the editor has a Live effect group: one click changes the motion, Still turns it off', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'new-custom' })
  for (const m of ['still', 'drift', 'zoom', 'sway']) expect(await has(ui, 'motion-' + m)).toBe(true)
  await ui.press({ key: 'motion-zoom' }); expect((store.get('spec') as any).motion).toBe('zoom')
  await ui.press({ key: 'motion-still' }); expect((store.get('spec') as any).motion).toBe('still')
  expect(await texts(ui, /gentle movement of the background/)).toBe(true)
  await ui.unmount()
})

test('Claude default dark and light are the last cards; choosing one removes the backdrop but keeps the mode', async ($, on) => {
  const { store, calls } = fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'aurora' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  expect(await reveal(ui, 'apply-claude-dark')).toBe(true)
  expect(await reveal(ui, 'apply-claude-light')).toBe(true)
  const before = calls.clear
  await ui.press({ key: 'apply-claude-light' })
  const sp: any = store.get('spec')
  expect(sp.native).toBe(true); expect(sp.mode).toBe('light'); expect(sp.name).toBe('claude-light')
  expect(calls.clear).toBe(before + 1)                 // the engine's own backdrop is cleared
  expect(store.get('scene')).toBeUndefined()           // nothing is left for the window layer to paint
  expect(await texts(ui, /Showing now: Claude light/)).toBe(true)
  expect(await has(ui, 'edit-current')).toBe(false)    // nothing to tune on the app's own look
  expect(await has(ui, 'theme-off')).toBe(true)
  await ui.press({ key: 'filter-dark' })
  expect(await reveal(ui, 'apply-claude-dark')).toBe(true); expect(await reveal(ui, 'apply-claude-light')).toBe(false)
  await ui.unmount()
})

test('after Claude default, any theme (or /backdrop claude-dark) takes over again, and the command works too', async ($, on) => {
  const { store } = fakeEngine(on)
  await $.command.run({ command: 'backdrop', args: 'claude-dark' })
  expect((store.get('spec') as any).native).toBe(true)
  await $.command.run({ command: 'backdrop', args: 'forest' })
  expect((store.get('spec') as any).native).toBe(false)
  expect(store.get('scene')).toBeDefined()
})

test('a session that starts with Claude default saved draws no backdrop', async ($, on) => {
  const { store, calls } = fakeEngine(on)
  store.set('spec', { ...({ mode: 'dark', bg: '#262624', accent: '#d97757', accent2: '#8b8b92', pattern: 'none', native: true, name: 'claude-dark' } as any) })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect(calls.set.length).toBe(0)
})

test('the picture picker lists the images of a folder, newest first, and one click uses it', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  on('fs.list', () => ({ value: [
    { name: 'a.png', kind: 'file', size: 1000, mtimeMs: 2, isLink: false },
    { name: 'notes.txt', kind: 'file', size: 10, mtimeMs: 9, isLink: false },
    { name: 'huge.jpg', kind: 'file', size: 40 * 1024 * 1024, mtimeMs: 8, isLink: false },
    { name: 'b.JPG', kind: 'file', size: 2048, mtimeMs: 5, isLink: false },
    { name: 'sub', kind: 'dir', size: 0, mtimeMs: 7, isLink: false },
  ] }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1000, mtimeMs: 1, isLink: false } }))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'new-custom' })
  expect(await texts(ui, /none \(the pattern is used\)/)).toBe(true)
  await ui.press({ key: 'pick-open' })
  expect(await has(ui, 'pick-0')).toBe(true); expect(await has(ui, 'pick-1')).toBe(true); expect(await has(ui, 'pick-2')).toBe(false)   // text, folder and the 40 MB file are left out
  expect(await texts(ui, /^b[.]JPG$/)).toBe(true)      // newest first
  await ui.press({ key: 'pick-0' })
  expect((store.get('spec') as any).image).toBe('C:\\Users\\tester\\Pictures\\b.JPG')
  expect(await has(ui, 'pick-open')).toBe(true)        // back in the editor
  expect(await texts(ui, /^b[.]JPG$/)).toBe(true)
  await ui.press({ key: 'pick-none' })
  expect((store.get('spec') as any).image).toBe('')
  await ui.unmount()
})

test('a typed path is checked: only an existing image file under the size limit is accepted', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  on('fs.list', () => ({ value: [] }))
  on('fs.stat', (_: any, e: any) => { if (String(e.path).includes('missing')) throw new Error('ENOENT'); return { value: { kind: 'file', size: String(e.path).includes('big') ? 50 * 1024 * 1024 : 5000, mtimeMs: 1, isLink: false } } })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'new-custom' }); await ui.press({ key: 'pick-open' })
  await ui.input({ key: 'in-folder', text: 'C:\\x\\notes.txt', kind: 'submit' } as any)
  expect((store.get('spec') as any).image).toBe('')
  await ui.input({ key: 'in-folder', text: 'C:\\x\\missing.png', kind: 'submit' } as any)
  expect(await texts(ui, /could not be found/)).toBe(true); expect((store.get('spec') as any).image).toBe('')
  await ui.input({ key: 'in-folder', text: 'C:\\x\\big.png', kind: 'submit' } as any)
  expect(await texts(ui, /over 30 MB/)).toBe(true); expect((store.get('spec') as any).image).toBe('')
  await ui.input({ key: 'in-folder', text: '"C:\\x\\mine.webp"', kind: 'submit' } as any)   // quotes from "Copy as path" are stripped
  expect((store.get('spec') as any).image).toBe('C:\\x\\mine.webp')
  await ui.unmount()
})

test('a picture and the motion never change the drawn scene, so a motion click does not rewrite it', async ($, on) => {
  const { store, calls } = fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'custom pattern=stars' })
  const key = (store.get('scene') as any).key
  const setsBefore = calls.set.length
  await $.command.run({ command: 'backdrop', args: 'adjust motion=zoom' })
  expect((store.get('scene') as any).key).toBe(key)
  expect((store.get('spec') as any).motion).toBe('zoom')
  expect(calls.set.length).toBeGreaterThanOrEqual(setsBefore)
})


// ---- v0.2.1: named colors, speed, picture fit, responsive editor ---------------------------------------------------------------------------------

test('colors are chosen by name; the code field appears only for a custom color', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'forest' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'edit-current' })
  for (const k of ['color-bg', 'color-accent', 'color-accent2']) expect(await has(ui, k)).toBe(true)
  await ui.select({ key: 'color-bg', value: '#fafafa' } as any)
  expect((store.get('spec') as any).bg).toBe('#fafafa')
  await ui.select({ key: 'color-accent', value: '#3b82f6' } as any)
  expect((store.get('spec') as any).accent).toBe('#3b82f6')
  expect(await has(ui, 'in-accent')).toBe(false)
  await ui.select({ key: 'color-accent', value: 'custom' } as any)       // "Type a color code..."
  expect(await has(ui, 'in-accent')).toBe(true)
  await ui.input({ key: 'in-accent', text: '#123456', kind: 'submit' } as any)
  expect((store.get('spec') as any).accent).toBe('#123456')
  expect(await has(ui, 'in-accent')).toBe(true)                          // a color that is not on the list keeps its field
  await ui.select({ key: 'color-accent', value: '#4ade80' } as any)
  expect(await has(ui, 'in-accent')).toBe(false)
  await ui.unmount()
})

test('motion speed (Slow, Calm, Lively) shows with a movement and is saved; command options are validated', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  await $.command.run({ command: 'backdrop', args: 'aurora' })
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'edit-current' })
  for (const k of ['speed-slow', 'speed-calm', 'speed-lively']) expect(await has(ui, k)).toBe(true)
  await ui.press({ key: 'speed-lively' }); expect((store.get('spec') as any).motionSpeed).toBe('lively')
  await ui.press({ key: 'motion-still' }); expect(await has(ui, 'speed-lively')).toBe(false)   // nothing to speed up when it is Still
  await ui.unmount()
  const bad: any = await $.command.run({ command: 'backdrop', args: 'custom speed=warp' }); expect(JSON.stringify(bad)).toMatch(/Not applied/)
  const bad2: any = await $.command.run({ command: 'backdrop', args: 'custom fit=zoomed' }); expect(JSON.stringify(bad2)).toMatch(/Not applied/)
  await $.command.run({ command: 'backdrop', args: 'custom speed=slow fit=tile' })
  expect((store.get('spec') as any).motionSpeed).toBe('slow'); expect((store.get('spec') as any).fit).toBe('tile')
})

test('picture fit modes show once a picture is chosen, and the choice is saved', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  on('fs.list', () => ({ value: [{ name: 'a.png', kind: 'file', size: 1000, mtimeMs: 2, isLink: false }] }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1000, mtimeMs: 1, isLink: false } }))
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  await ui.press({ key: 'new-custom' })
  expect(await has(ui, 'fit-select')).toBe(false)           // no picture, no fit choice
  await ui.press({ key: 'pick-open' }); await ui.press({ key: 'pick-0' })
  expect(await has(ui, 'fit-select')).toBe(true)
  for (const f of ['fit', 'stretch', 'tile', 'center', 'fill']) { await ui.select({ key: 'fit-select', value: f } as any); expect((store.get('spec') as any).fit).toBe(f) }
  expect(await texts(ui, /Covers the whole window/)).toBe(true)
  await ui.unmount()
})

test('the editor adapts to the panel: ticks follow the width, a narrow panel stacks its header and still has - and +', async ($, on) => {
  const { store } = fakeEngine(on); fakeUi(on)
  const enter = async (u: any) => { if (await has(u, 'edit-current')) await u.press({ key: 'edit-current' }) }   // the pane keeps its view between mounts
  await $.command.run({ command: 'backdrop', args: 'aurora' })
  const wide = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 60 }, surface: 'desktop' } as any)
  await enter(wide)
  expect(await has(wide, 'adj-brightness-9')).toBe(true); expect(await has(wide, 'adj-brightness-4')).toBe(true)   // all ticks fit
  await wide.unmount()
  const mid = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 90 }, surface: 'desktop' } as any)
  await enter(mid)
  expect(await has(mid, 'adj-brightness-0')).toBe(true); expect(await has(mid, 'adj-brightness-9')).toBe(true)     // first and last are always there
  expect(await has(mid, 'adj-brightness-1')).toBe(false)                                                          // two columns: fewer ticks
  await mid.unmount()
  const tiny = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 34 }, surface: 'desktop' } as any)
  await enter(tiny)
  expect(await has(tiny, 'adj-brightness-0')).toBe(false)                                                         // no ticks at all
  expect(await has(tiny, 'dec-brightness')).toBe(true); expect(await has(tiny, 'inc-brightness')).toBe(true)      // but - and + work
  await tiny.press({ key: 'inc-brightness' }); expect((store.get('spec') as any).brightness).toBeGreaterThan(1)
  expect(await has(tiny, 'back')).toBe(true); expect(await texts(tiny, /^Editing: aurora$/)).toBe(true)
  const flat = JSON.stringify(await tiny.find({ type: 'Box' } as any))
  expect(flat).not.toMatch(/"width":(2[6-9]\d|[3-9]\d\d)/)    // nothing wider than the panel is drawn
  await tiny.unmount()
})

test('a theme saved by an older version gets its pattern\'s default movement once, and keeps a choice made later', async ($, on) => {
  const { store } = fakeEngine(on)
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  store.set('spec', { mode: 'dark', bg: '#0f1117', accent: '#7aa2f7', accent2: '#bb9af7', pattern: 'stars', text: '', blur: 14, opacity: 0.55, seed: 7, name: 'midnight' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect((store.get('spec') as any).motion).toBe('zoom'); expect((store.get('spec') as any).motionSpeed).toBe('calm')
  store.set('spec', { ...(store.get('spec') as any), motion: 'still' })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  expect((store.get('spec') as any).motion).toBe('still')   // the person's own choice is never overwritten
})

// State contract of the backdrop-themes mod: the custom builder's draft and the pane's tab.
export type Draft = {
  bg: string
  accent: string
  accent2: string
  mode: string
  pattern: string
  text: string
  blur: string
  opacity: string
  seed: string
  brightness: string
  contrast: string
  saturation: string
  intensity: string
  vignette: string
  density: string
}

declare module 'claude-code' {
  interface PluginState {
    'backdrop-themes': { draft: Shaped<Draft>; rev: Shaped<number>; view: Shaped<string>; filter: Shaped<string>; page: Shaped<number>; pick: Shaped<{ dir: string; page: number; msg: string }> }
  }
}

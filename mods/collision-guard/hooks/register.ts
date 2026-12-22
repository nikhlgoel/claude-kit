import type { Register } from 'claude-code'

// Collision guard: every chat records the files it edits in the plugin's shared store (one JSON file all chats of a profile read).
// Before an edit, if a DIFFERENT chat touched the same file in the last WINDOW_MIN minutes, the person is asked.
// Its own failures fail OPEN (the edit goes ahead), so the mod can never stall a long session.
// Nobody to ask (an unattended run): the edit is refused, because overwriting a sibling's work silently is the one thing this mod exists to stop.
//
// The helpers take `$`, so they are top-level declarations: the validator follows `$` only through those.

const WINDOW_MIN = 30
const KEY = 'touched'
const MAX_ENTRIES = 400

type Touched = Record<string, { by: string; at: number }>

let me = ''
let isWindows = false
const allowed = new Set<string>()

export function norm(path: string, windows: boolean): string {
  const p = path.replace(/\\/g, '/').replace(/\/+/g, '/')
  return windows ? p.toLowerCase() : p
}

export function conflict(map: Touched, key: string, who: string, now: number, windowMin = WINDOW_MIN) {
  const hit = map[key]
  if (!hit || hit.by === who) return null
  const ageMin = (now - hit.at) / 60_000
  return ageMin <= windowMin ? { ageMin } : null
}

async function ident($: any) {
  if (me) return
  const info = await $.session.info()
  isWindows = info.platform === 'windows'
  me = info.transcriptPath || `chat-${Math.random().toString(36).slice(2)}`
}

async function record($: any, key: string) {
  // versioned write: if another chat wrote between our read and our write, read again and retry
  for (let i = 0; i < 4; i++) {
    const held = (await $.store.get(KEY, { isVersioned: true })) as { value?: Touched; version: number }
    const now = await $.clock.now()
    const map: Touched = { ...(held.value ?? {}) }
    map[key] = { by: me, at: now }
    const cutoff = now - WINDOW_MIN * 4 * 60_000
    for (const k of Object.keys(map)) if (map[k]!.at < cutoff) delete map[k]
    const keys = Object.keys(map)
    if (keys.length > MAX_ENTRIES) {
      keys.sort((a, b) => map[a]!.at - map[b]!.at).slice(0, keys.length - MAX_ENTRIES).forEach(k => delete map[k])
    }
    const r = await $.store.set(KEY, map, { ifVersion: held.version })
    if (!r || r.isSet !== false) return
  }
}

async function guard($: any, e: any, next: any, path: string | undefined) {
  if (!path) return next(e)
  await ident($)
  const key = norm(path, isWindows)
  let hit: { ageMin: number } | null = null
  try {
    const map = ((await $.store.get(KEY)) ?? {}) as Touched
    hit = allowed.has(key) ? null : conflict(map, key, me, await $.clock.now())
  } catch {
    // the record could not be read (the store is busy): never hold up your work for the guard's own trouble
    hit = null
  }
  if (hit) {
    const mins = Math.max(1, Math.round(hit.ageMin))
    let answer: string
    try {
      answer = await $.ui.ask(`Another Claude chat edited ${path} ${mins} min ago. Editing it now could overwrite that work. Go ahead?`, ['Edit anyway', 'Cancel this edit'])
    } catch {
      return { deny: `collision-guard: ${path} was edited by another chat ${mins} min ago and nobody could be asked, so this edit was not made.` }
    }
    if (answer !== 'Edit anyway') {
      return { deny: `collision-guard: you chose not to edit ${path}, which another chat changed ${mins} min ago. Ask the person how to proceed.` }
    }
    allowed.add(key)
  }
  const ran = await next(e)
  if (ran.deny === undefined && ran.isError !== true) {
    try {
      await record($, key)
    } catch {
      // the edit is done; a missed record only means a sibling chat is not warned about this file
    }
  }
  return ran
}

export const register: Register = on => {
  on('tool.call', { tool: 'Edit' }, ($, e, next) => guard($, e, next, e.file_path)).catch(($, e, next) =>
    next(e) // fail open: if the guard itself breaks, the edit goes ahead,
  )
  on('tool.call', { tool: 'Write' }, ($, e, next) => guard($, e, next, e.file_path)).catch(($, e, next) =>
    next(e) // fail open: if the guard itself breaks, the edit goes ahead,
  )
  on('tool.call', { tool: 'NotebookEdit' }, ($, e, next) => guard($, e, next, e.notebook_path)).catch(($, e, next) =>
    next(e) // fail open: if the guard itself breaks, the edit goes ahead,
  )
}

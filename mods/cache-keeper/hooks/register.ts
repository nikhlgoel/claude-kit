import type { Register } from 'claude-code'

// Cache keeper, fully automatic. Nothing to configure and nothing to run by hand.
//
// What it does: while you are away, a tiny question over the chat's own transcript is served from the prompt cache.
// Reading a cache entry moves its expiry, so the chat stays warm and your next message does not rewrite the whole conversation.
// The ping is a fork: it is not added to the conversation, and it changes nothing the model sees on your next turn.
//
// What decides, by itself:
//   * WHETHER to keep warm: it learns how long your breaks usually are. A ping costs about 0.1N (N = tokens in the chat), a rewrite
//     about 1.25N on a 5-minute cache (2N on a 1-hour one), so pinging pays only if you come back soon enough. From your own
//     past breaks it picks the window that would have cost least, and if your breaks are mostly too long, it stops pinging.
//   * WHEN to stop: after that learned window, and also when the chat is small, when a ping would have to rewrite the cache,
//     or when you are close to a usage limit.
//   * HOW MUCH it saved: each time you come back it books what the kept cache saved against the pings it spent (estimate).
//
// The multipliers are Anthropic's published ones (read 0.1x, 5-minute write 1.25x, 1-hour write 2x); an estimate, the bill decides.
// The helpers take `$`, so they are top-level declarations: the validator follows `$` only through those.

const TTL_MS = { '5m': 300_000, '1h': 3_600_000 } as const
const MARGIN_MS = { '5m': 45_000, '1h': 180_000 } as const
const CAP_MIN = { '5m': 45, '1h': 480 } as const // break-even: beyond this a cold restart costs less than more pings
const START_MIN = { '5m': 30, '1h': 120 } as const // used until enough of your breaks are known
const SAVE_MULT = { '5m': 1.15, '1h': 1.9 } as const // rewrite (1.25 / 2) minus the read a warm turn pays instead
const PING_MULT = 0.1
const MIN_SAMPLES = 6
const MAX_GAPS = 60
const DEFAULT_MIN_TOKENS = 30_000
const PROMPT = 'This is an automatic cache keep-alive sent by a background tool, not by the user. Nothing needs doing. Output only the two letters ok and nothing else: no reasoning, no commentary, no tools.'

type Cfg = { on: boolean; windowMin?: number; minTokens?: number }
type Ttl = '5m' | '1h'
type Ledger = { returns: number; kept: number; netEq: number }

let cfg: Cfg = { on: true }
let gaps: number[] = []
let ledger: Ledger = { returns: 0, kept: 0, netEq: 0 }
let evidence: { at: number; read: number; wrote: number; out?: number }[] = [] // what the real API answered to the last pings
let timer: { cancel: () => void } | undefined
let ticker: { cancel: () => void } | undefined
let idleSince: number | null = null
let lastPingAt = 0
let lastN = 0
let pings = 0
let readTokens = 0
let isBusy = false
let isPinging = false
let stopped = ''

// ---- the decision, pure so it can be tested ----

/** Minutes between pings on this cache lifetime. */
export function periodMin(ttl: Ttl): number {
  return (TTL_MS[ttl] - MARGIN_MS[ttl]) / 60_000
}

/**
 * The idle window (minutes) that would have cost least over the breaks seen so far, in cost units of N input tokens.
 * `null`: too few breaks to know. `0`: pinging would have cost more than it saved, so do not.
 * A break shorter than the cache lifetime needs nothing (the cache was warm anyway).
 */
export function bestWindowMin(breaksMin: number[], ttl: Ttl): number | null {
  if (breaksMin.length < MIN_SAMPLES) return null
  const period = periodMin(ttl)
  const life = TTL_MS[ttl] / 60_000
  const steps = Math.floor(CAP_MIN[ttl] / period)
  const net = (windowMin: number): number => {
    let sum = 0
    for (const g of breaksMin) {
      if (g < life) continue
      if (windowMin > 0 && g <= windowMin + 1) sum += SAVE_MULT[ttl] - PING_MULT * Math.floor(g / period)
      else sum -= PING_MULT * Math.floor(Math.min(g, windowMin) / period)
    }
    return sum
  }
  let best = 0
  let bestNet = 0
  for (let k = 1; k <= steps; k++) {
    const w = k * period
    const n = net(w)
    if (n > bestNet + 1e-9) {
      best = w
      bestNet = n
    }
  }
  return best === 0 ? 0 : Math.ceil(best) + 1
}

/** True when the plan's own limits are nearly used up: pings then compete with real work for what is left. */
export function nearLimit(rateLimits: { kind: string; percentUsed: number }[] | undefined): boolean {
  return (rateLimits ?? []).some(r => (r.kind === 'five_hour' && r.percentUsed >= 90) || (r.kind === 'seven_day' && r.percentUsed >= 95) || (r.kind === 'spend_limit' && r.percentUsed >= 95))
}

function windowMin(ttl: Ttl): number {
  if (cfg.windowMin !== undefined) return cfg.windowMin
  return bestWindowMin(gaps, ttl) ?? START_MIN[ttl]
}
function minTokens(): number {
  return cfg.minTokens ?? DEFAULT_MIN_TOKENS
}
export function fmt(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
function compact(n: number): string {
  const a = Math.abs(n)
  return a >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : a >= 1e3 ? `${Math.round(n / 1e3)}k` : String(Math.round(n))
}

// ---- state ----

async function load($: any) {
  const saved = (await $.store.get('cfg')) as Cfg | undefined
  if (saved && typeof saved === 'object') cfg = { ...cfg, ...saved }
  const g = (await $.store.get('gaps')) as number[] | undefined
  if (Array.isArray(g)) gaps = g.filter(x => typeof x === 'number').slice(-MAX_GAPS)
  const l = (await $.store.get('ledger')) as Ledger | undefined
  if (l && typeof l === 'object') ledger = { returns: l.returns ?? 0, kept: l.kept ?? 0, netEq: l.netEq ?? 0 }
  const ev = (await $.store.get('evidence')) as typeof evidence | undefined
  if (Array.isArray(ev)) evidence = ev.slice(-5)
}

// the status line is set only when its text changes
let idleCounts = false // true only for idleness that follows a real turn: the time before your first message is not a break
let lastStatus: string | undefined
function show($: any, text: string | undefined) {
  if (text === lastStatus) return
  lastStatus = text
  $.ui.status(text)
}

async function paint($: any) {
  if (isBusy) return // while you work the keeper says nothing and asks the engine nothing
  if (!cfg.on) return show($, undefined)
  const pc = (await $.session.usage()).promptCache
  const now = await $.clock.now()
  if (!pc || !pc.isWarm || pc.expiresAt === undefined) return show($, stopped ? `cache cold (${stopped})` : 'cache cold')
  const expiresAt = Math.max(pc.expiresAt, lastPingAt ? lastPingAt + TTL_MS[pc.ttl as Ttl] : 0)
  show($, `cache warm ${fmt(expiresAt - now)}${pings ? ` · ${pings} kept` : ''}`)
}

async function arm($: any) {
  timer?.cancel()
  timer = undefined
  if (!cfg.on || isBusy || idleSince === null || stopped) return paint($)

  const usage = await $.session.usage()
  const pc = usage.promptCache
  if (!pc || !pc.isWarm || pc.expiresAt === undefined) return paint($)
  if (pc.recacheTokens !== undefined) lastN = pc.recacheTokens

  const ttl = pc.ttl as Ttl
  if (pc.recacheTokens !== undefined && pc.recacheTokens < minTokens()) {
    stopped = 'small chat, not worth keeping'
    return paint($)
  }
  if (nearLimit(usage.rateLimits)) {
    stopped = 'close to a usage limit'
    return paint($)
  }
  const w = windowMin(ttl)
  if (w === 0) {
    stopped = 'your breaks are mostly short, or too long to pay off'
    return paint($)
  }
  const now = await $.clock.now()
  const expiresAt = Math.max(pc.expiresAt, lastPingAt ? lastPingAt + TTL_MS[ttl] : 0)
  if (now - idleSince > w * 60_000) {
    stopped = 'past your usual break, going cold is cheaper now'
    return paint($)
  }
  timer = $.clock.after(Math.max(expiresAt - MARGIN_MS[ttl] - now, 1000), () => void fire($))
  return paint($)
}

async function fire($: any) {
  if (isBusy || isPinging || !cfg.on) return
  isPinging = true
  try {
    const usage = await $.session.usage()
    const pc = usage.promptCache
    if (!pc || !pc.isWarm) {
      stopped = 'it went cold before the ping'
      return await paint($)
    }
    // the window and the limits are judged here too, at the moment of paying
    if (nearLimit(usage.rateLimits)) {
      stopped = 'close to a usage limit'
      return await paint($)
    }
    if (idleSince !== null && (await $.clock.now()) - idleSince > windowMin(pc.ttl as Ttl) * 60_000) {
      stopped = 'past your usual break, going cold is cheaper now'
      return await paint($)
    }
    const before = pc.recacheTokens as number | undefined
    const r = await $.model.fork({ prompt: PROMPT })
    if (!r.isAnswered) {
      stopped = r.reason === 'nothing-to-fork' ? 'nothing to keep yet' : `ping failed (${r.reason})`
      return await paint($)
    }
    const read = r.usage.cache_read_input_tokens as number
    const wrote = r.usage.cache_creation_input_tokens as number
    // a ping that had to write the conversation again is a lost cache, not a kept one: stop, do not pay again
    if (before && read < before * 0.5 && wrote > before * 0.5) {
      stopped = 'ping rewrote the cache, stopped'
      return await paint($)
    }
    pings += 1
    readTokens += read
    lastPingAt = await $.clock.now()
    if (read > 0) lastN = read // the API's own count of the cached prefix: the ledger then speaks the same units as the bill
    evidence = [...evidence, { at: lastPingAt, read, wrote, out: r.usage.output_tokens as number }].slice(-5)
    await $.store.set('evidence', evidence)
  } finally {
    isPinging = false
  }
  await arm($)
}

/** You are back: learn the length of the break and book what the pings saved or wasted. Runs before anything else of the turn. */
async function settle($: any) {
  if (idleSince === null || !idleCounts) return
  const now = await $.clock.now()
  const breakMin = (now - idleSince) / 60_000
  if (breakMin >= 1) {
    // merged with what the store holds now, so a second chat's records are not overwritten
    const held = (await $.store.get('gaps')) as number[] | undefined
    gaps = [...(Array.isArray(held) ? held : gaps), breakMin].slice(-MAX_GAPS)
    await $.store.set('gaps', gaps)
  }
  if (pings > 0 && lastN > 0) {
    const pc = (await $.session.usage()).promptCache
    const ttl = (pc?.ttl ?? '5m') as Ttl
    const warm = !!pc?.isWarm
    const l = ((await $.store.get('ledger')) as Ledger | undefined) ?? ledger
    ledger = {
      returns: (l.returns ?? 0) + 1,
      kept: (l.kept ?? 0) + (warm ? 1 : 0),
      netEq: (l.netEq ?? 0) + (warm ? SAVE_MULT[ttl] * lastN : 0) - PING_MULT * lastN * pings,
    }
    await $.store.set('ledger', ledger)
  }
}

async function report($: any): Promise<string> {
  const pc = (await $.session.usage()).promptCache
  const ttl = (pc?.ttl ?? '5m') as Ttl
  const learned = bestWindowMin(gaps, ttl)
  const w = cfg.windowMin !== undefined ? `${cfg.windowMin} min (set by you; /keepwarm auto goes back to learning)` : learned === null ? `${START_MIN[ttl]} min (learning your breaks: ${gaps.length} of ${MIN_SAMPLES} seen)` : learned === 0 ? 'not needed: your breaks are mostly short, or too long for it to pay off' : `${learned} min (learned from ${gaps.length} of your breaks)`
  return [
    `Cache keeper is ${cfg.on ? 'on, and automatic' : 'off'}.`,
    pc ? `The cache is ${pc.isWarm ? 'warm' : 'cold'} (${ttl} lifetime${pc.recacheTokens ? `, about ${Number(pc.recacheTokens).toLocaleString()} tokens to rewrite` : ''}).` : 'No cache yet.',
    `Keeps warm for: ${w}. Skips chats under ${minTokens().toLocaleString()} tokens.`,
    `This break: ${pings} pings, ${readTokens.toLocaleString()} tokens read from cache.${stopped ? ` Stopped: ${stopped}.` : ''}`,
    evidence.length ? `Last real ping: ${evidence[evidence.length - 1]!.read.toLocaleString()} tokens read from cache, ${evidence[evidence.length - 1]!.wrote.toLocaleString()} newly written, ${(evidence[evidence.length - 1]!.out ?? 0).toLocaleString()} tokens answered (as the API reported it).` : 'No ping has run yet.',
    ledger.returns > 0 ? `So far: ${ledger.kept} of ${ledger.returns} returns found the chat warm, net ${ledger.netEq >= 0 ? 'saving' : 'cost'} about ${compact(Math.abs(ledger.netEq))} input-token equivalents (an estimate).` : 'No savings booked yet.',
    'Optional: /keepwarm off, on, auto, <minutes>, min <tokens>.',
  ].join('\n')
}

async function setting($: any, a: string): Promise<string> {
  if (a === 'on' || a === 'off') {
    cfg.on = a === 'on'
    stopped = ''
    await $.store.set('cfg', cfg)
    if (cfg.on) {
      idleSince ??= await $.clock.now()
      await arm($)
    } else {
      timer?.cancel()
      await paint($)
    }
  } else if (a === 'auto') {
    delete cfg.windowMin
    stopped = ''
    await $.store.set('cfg', cfg)
    await arm($)
  } else if (/^\d+$/.test(a)) {
    cfg.windowMin = Math.min(Math.max(Number(a), 5), 1440)
    stopped = ''
    await $.store.set('cfg', cfg)
    await arm($)
  } else if (/^min\s+\d+$/.test(a)) {
    cfg.minTokens = Number(a.split(/\s+/)[1])
    stopped = ''
    await $.store.set('cfg', cfg)
    await arm($)
  } else if (a && a !== 'status') {
    return `Not understood: "${a}".\n${await report($)}`
  }
  return report($)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await load($)
    await $.command.register({ name: 'keepwarm', description: "Cache keeper status. It runs by itself; optional: off, on, auto, <minutes>, min <tokens>" })
    idleSince ??= await $.clock.now() // a reload in the middle of an idle spell must not forget that you are idle
    ticker = $.clock.every(15_000, () => void paint($))
    return next(e)
  })

  on('command.run', { command: 'keepwarm' }, async ($, e) => ({ text: await setting($, e.args.trim().toLowerCase()) }))

  on('prompt.submit', async ($, e, next) => {
    // book the break first: the cache still shows how the pings left it
    try {
      await settle($)
    } catch {
      // bookkeeping must never get in the way of your message
    }
    isBusy = true
    idleSince = null
    idleCounts = false
    stopped = ''
    pings = 0
    readTokens = 0
    lastPingAt = 0
    timer?.cancel()
    timer = undefined
    return next(e)
  })

  // any turn that starts, however it was started (your message, a wake-up, a queued prompt), makes the keeper stand down
  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    isBusy = true
    idleSince = null
    idleCounts = false
    timer?.cancel()
    timer = undefined
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    // a subagent finishing is not you going idle: only the main conversation's turns count
    if (e.agentId !== undefined) return next(e)
    const r = await next(e)
    isBusy = false
    idleSince = await $.clock.now()
    idleCounts = true
    await arm($)
    return r
  })

  on('session.measure', { changed: 'promptCache' }, async ($, e, next) => {
    if (!isBusy && !isPinging) await arm($)
    return next(e)
  })

  on('session.end', ($, e, next) => {
    timer?.cancel()
    ticker?.cancel()
    return next(e)
  })
}

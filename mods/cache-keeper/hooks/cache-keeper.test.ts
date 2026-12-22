import { expect, mock, test } from 'claude-code/testing'

import { bestWindowMin, nearLimit, periodMin } from './register'

const MIN = 60_000

type Opts = { ttl?: '5m' | '1h'; recache?: number; forkReads?: boolean; gaps?: number[]; rateLimits?: { kind: string; percentUsed: number }[] }

// A chat whose cache the test controls: `w.expiresAt` moves when a fork reads it, as the API's does.
function world(opts: Opts) {
  const ttl = opts.ttl ?? '5m'
  const life = ttl === '5m' ? 5 * MIN : 60 * MIN
  const seenCalls: Record<string, unknown>[] = []
  const w = { inTurn: false, forkDuringTurn: 0, expiresAt: 0, forks: 0, toasts: [] as string[], life, recache: opts.recache ?? 200_000, rateLimits: opts.rateLimits ?? [] }
  return {
    w,
    seen: seenCalls,
    usage: (now: number) => ({
      promptCache: { isWarm: w.expiresAt > now, expiresAt: w.expiresAt, ttl, recacheTokens: w.recache },
      rateLimits: w.rateLimits,
    }),
    fork: (now: number) => {
      w.forks += 1
      if (w.inTurn) w.forkDuringTurn += 1
      if (opts.forkReads === false) return { isAnswered: true, text: 'ok', usage: { input_tokens: 5, output_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: w.recache } }
      w.expiresAt = now + w.life
      return { isAnswered: true, text: 'ok', usage: { input_tokens: 5, output_tokens: 2, cache_read_input_tokens: w.recache, cache_creation_input_tokens: 40 } }
    },
  }
}

async function setup($: any, on: any, o: Opts = {}) {
  const clock = mock.clock(on, { now: 1_000_000 })
  mock.store(on, o.gaps ? { gaps: o.gaps } : undefined)
  const c = world(o)
  on('session.usage', () => ({ value: c.usage(clock.now()) }))
  on('model.fork', () => ({ value: c.fork(clock.now()) }))
  on('command.register', () => ({ value: { command: 'keepwarm' } }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.toast', (_: any, e: any) => { c.w.toasts.push(e.text); return { value: undefined } })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('turn.complete', () => ({ text: 'done' }))
  on('turn.start', (_: any, e: any) => ({ turnId: e.turnId ?? 't' }))
  on('tool.call', (_: any, e: any) => { c.seen.push({ ...e }); return { result: { marker: e.command ?? e.file_path } } })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  return { clock, c }
}

async function endTurn($: any, clock: any, c: any) {
  // a real turn ends with the cache freshly written
  c.w.expiresAt = clock.now() + c.w.life
  await $.turn.complete({ reason: 'answer', answer: 'done', durationMs: 1000, isAborted: false, turnId: 't1' })
  await clock.settle()
}
const back = ($: any) => $.prompt.submit({ text: 'I am back' } as any)
const run = ($: any, args: string) => $.command.run({ command: 'keepwarm', args, origin: { kind: 'composer' } } as any)
const status = async ($: any) => String((await run($, 'status')).text)

// ---------- the automatic decision ----------

test('the learned window: short breaks get a short window, long breaks get none', () => {
  const eight = Array(8).fill(8) // always back after 8 minutes: ping about twice, then you are there
  const w8 = bestWindowMin(eight, '5m') as number
  expect(w8).toBeGreaterThanOrEqual(9)
  expect(w8).toBeLessThanOrEqual(14)

  expect(bestWindowMin(Array(8).fill(120), '5m')).toBe(0) // gone for two hours every time: pings are pure waste
  expect(bestWindowMin(Array(8).fill(3), '5m')).toBe(0) // back before the cache even expires: nothing to do
  expect(bestWindowMin([8, 8, 8], '5m')).toBeNull() // too few breaks to know yet

  const mixed = [...Array(6).fill(8), ...Array(6).fill(120)] // half quick, half long: still worth covering the quick ones
  const wm = bestWindowMin(mixed, '5m') as number
  expect(wm).toBeGreaterThan(0)
  expect(wm).toBeLessThan(20) // but not chasing the two-hour ones

  const hour = bestWindowMin(Array(8).fill(130), '1h') as number // a 1-hour cache: covers a two-hour break with a ping or two
  expect(hour).toBeGreaterThanOrEqual(120)
  expect(periodMin('1h')).toBeGreaterThan(50)
})

test('the window never exceeds the break-even cap, whatever the history says', () => {
  const w = bestWindowMin(Array(10).fill(44), '5m') as number
  expect(w).toBeLessThanOrEqual(47)
})

test('limits are read from the plan, not guessed', () => {
  expect(nearLimit([{ kind: 'five_hour', percentUsed: 91 }])).toBe(true)
  expect(nearLimit([{ kind: 'five_hour', percentUsed: 60 }, { kind: 'seven_day', percentUsed: 80 }])).toBe(false)
  expect(nearLimit([{ kind: 'seven_day', percentUsed: 96 }])).toBe(true)
  expect(nearLimit(undefined)).toBe(false)
})

// ---------- the behaviour, with the clock ----------

test('before it has learned anything it pings on a cautious default and then lets go', async ($, on) => {
  const { clock, c } = await setup($, on)
  await endTurn($, clock, c)
  await clock.advance(3 * MIN)
  expect(c.w.forks).toBe(0)
  await clock.advance(1.5 * MIN)
  expect(c.w.forks).toBe(1)

  await clock.advance(40 * MIN) // default window 30 minutes on a 5-minute cache
  expect(c.w.forks).toBeGreaterThanOrEqual(6)
  expect(c.w.forks).toBeLessThanOrEqual(8)
  const before = c.w.forks
  await clock.advance(60 * MIN)
  expect(c.w.forks).toBe(before)
})

test('with a history of long breaks it does not ping at all', async ($, on) => {
  const { clock, c } = await setup($, on, { gaps: Array(8).fill(180) })
  await endTurn($, clock, c)
  await clock.advance(60 * MIN)
  expect(c.w.forks).toBe(0)
  expect(await status($)).toMatch(/not needed/)
})

test('with a history of ten-minute breaks it covers ten minutes and no more', async ($, on) => {
  const { clock, c } = await setup($, on, { gaps: Array(8).fill(10) })
  await endTurn($, clock, c)
  await clock.advance(60 * MIN)
  expect(c.w.forks).toBeGreaterThanOrEqual(2)
  expect(c.w.forks).toBeLessThanOrEqual(3)
})

test('it learns from the breaks you actually take, and books the saving when you return to a warm chat', async ($, on) => {
  const { clock, c } = await setup($, on)
  await endTurn($, clock, c)
  await clock.advance(9 * MIN) // away nine minutes: two pings (at about 4 and 8.5 min) kept it warm
  expect(c.w.forks).toBe(2)
  await back($)

  const s = await status($)
  expect(s).toMatch(/learning your breaks: 1 of 6/)
  expect(s).toMatch(/1 of 1 returns found the chat warm/)
  // 200k tokens: saved 1.15 x 200k = 230k, spent 2 pings x 0.1 x 200k = 40k, net about 190k
  expect(s).toMatch(/net saving about 19\dk/)
})

test('a break longer than the window is booked as a cost, honestly', async ($, on) => {
  const { clock, c } = await setup($, on)
  await endTurn($, clock, c)
  await clock.advance(120 * MIN)
  await back($)
  const s = await status($)
  expect(s).toMatch(/0 of 1 returns found the chat warm/)
  expect(s).toMatch(/net cost about/)
})

test('close to a usage limit it stops pinging by itself', async ($, on) => {
  const { clock, c } = await setup($, on, { rateLimits: [{ kind: 'five_hour', percentUsed: 93 }] })
  await endTurn($, clock, c)
  await clock.advance(20 * MIN)
  expect(c.w.forks).toBe(0)
})

test('does not ping a small chat: rewriting it is cheaper than pinging', async ($, on) => {
  const { clock, c } = await setup($, on, { recache: 8_000 })
  await endTurn($, clock, c)
  await clock.advance(20 * MIN)
  expect(c.w.forks).toBe(0)
})

test('a ping that had to rewrite the cache stops the keeper instead of paying again', async ($, on) => {
  const { clock, c } = await setup($, on, { forkReads: false })
  await endTurn($, clock, c)
  await clock.advance(4.5 * MIN)
  expect(c.w.forks).toBe(1)
  await clock.advance(30 * MIN)
  expect(c.w.forks).toBe(1)
})

test('typing a new prompt cancels the pending ping', async ($, on) => {
  const { clock, c } = await setup($, on)
  await endTurn($, clock, c)
  await clock.advance(2 * MIN)
  await back($)
  await clock.advance(10 * MIN)
  expect(c.w.forks).toBe(0)
})

test('/keepwarm off stops it, on starts it again, and a number overrides the learning', async ($, on) => {
  const { clock, c } = await setup($, on)
  await endTurn($, clock, c)
  await run($, 'off')
  await clock.advance(20 * MIN)
  expect(c.w.forks).toBe(0)

  c.w.expiresAt = clock.now() + c.w.life
  await run($, 'on')
  await clock.advance(4.5 * MIN)
  expect(c.w.forks).toBe(1)
  expect(await status($)).toMatch(/automatic/)

  await run($, '10')
  expect(await status($)).toMatch(/10 min \(set by you/)
  await run($, 'auto')
  expect(await status($)).toMatch(/learning your breaks/)
})

test('a one-hour cache is pinged about once an hour, not every few minutes', async ($, on) => {
  const { clock, c } = await setup($, on, { ttl: '1h' })
  await endTurn($, clock, c)
  await clock.advance(50 * MIN)
  expect(c.w.forks).toBe(0)
  await clock.advance(10 * MIN)
  expect(c.w.forks).toBe(1)
  await clock.advance(4 * 60 * MIN)
  expect(c.w.forks).toBeLessThanOrEqual(3)
})

test('a subagent finishing is not you going idle: no pings are armed by it', async ($, on) => {
  const { clock, c } = await setup($, on)
  c.w.expiresAt = clock.now() + c.w.life
  await $.turn.complete({ reason: 'answer', answer: 'sub', durationMs: 10, isAborted: false, turnId: 's1', agentId: 'agent-1' })
  await clock.advance(10 * MIN)
  expect(c.w.forks).toBe(0)
})

// ---------- nothing about the work itself may change ----------

test('transparent: your prompt, tool calls and their results reach the engine unchanged', async ($, on) => {
  const { clock, c } = await setup($, on)
  const seen = c.seen
  const prompt = await $.prompt.submit({ text: 'Fix the race in src/auth.ts, then add tests.\nKeep the API stable.' } as any)
  expect((prompt as any).text).toBe('Fix the race in src/auth.ts, then add tests.\nKeep the API stable.')

  const bash = await $.tool.call({ tool: 'Bash', command: 'git status --short && npm test -- --runInBand' })
  const edit = await $.tool.call({ tool: 'Edit', file_path: '/repo/src/auth.ts', old_string: 'a', new_string: 'b' })
  expect((bash as any).result).toEqual({ marker: 'git status --short && npm test -- --runInBand' })
  expect((edit as any).result).toEqual({ marker: '/repo/src/auth.ts' })
  expect(seen[0]).toMatchObject({ tool: 'Bash', command: 'git status --short && npm test -- --runInBand' })
  expect(seen[1]).toMatchObject({ tool: 'Edit', file_path: '/repo/src/auth.ts', old_string: 'a', new_string: 'b' })

  c.w.expiresAt = clock.now() + c.w.life
  const done = await $.turn.complete({ reason: 'answer', answer: 'All green.', durationMs: 5, isAborted: false, turnId: 'x' })
  expect((done as any).text).toBe('done') // the engine's own answer, passed up untouched
})

// ---------- a long, heavy working day ----------

test('stress: 15 working turns with long tool runs and real breaks: it never pings while a turn runs', async ($, on) => {
  const { clock, c } = await setup($, on, { ttl: '1h', gaps: [] })
  let seed = 7
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)
  let breaks = 0
  for (let turn = 0; turn < 15; turn++) {
    await $.prompt.submit({ text: `step ${turn}` } as any)
    await $.turn.start({ text: `step ${turn}`, turnId: `t${turn}` } as any)
    c.w.inTurn = true
    // the turn runs for 2 to 90 minutes (long builds, research, big refactors); the cache is written as the work goes
    const length = Math.round(2 + rnd() * 58)
    await clock.advance(length * MIN)
    c.w.expiresAt = clock.now() + c.w.life
    c.w.inTurn = false
    await $.turn.complete({ reason: 'answer', answer: 'ok', durationMs: length * MIN, isAborted: false, turnId: `t${turn}` })
    await clock.settle()
    // then you think, read, take a break: mostly short, sometimes long
    const idle = rnd() < 0.7 ? Math.round(1 + rnd() * 10) : Math.round(30 + rnd() * 300)
    if (idle > 60) breaks += 1
    await clock.advance(idle * MIN)
  }
  expect(c.w.forkDuringTurn).toBe(0) // not one ping landed inside a turn
  expect(breaks).toBeGreaterThan(1)
  const s = await status($)
  expect(s).toMatch(/learned from \d+ of your breaks|learning|not needed/)
  expect(s).not.toMatch(/NaN|undefined/)
})
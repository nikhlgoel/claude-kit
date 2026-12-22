import { expect, mock, test } from 'claude-code/testing'

import { etaMs, minutes } from './register'

const MIN = 60_000
const trace: { calls: string[]; seen: Record<string, unknown>[] } = { calls: [], seen: [] }
const BAND = (surface: string) => ({ plugin: 'goal-meter', component: 'AbovePrompt', requestId: 'goal-meter', surface, props: { hasSurvey: false } }) as any

async function setup($: any, on: any) {
  const clock = mock.clock(on, { now: 5_000_000 })
  let next = 0
  trace.calls = []
  trace.seen = []
  on('prompt.submit', (_: any, e: any) => ({ text: e.text }))
  on('tool.call', (_: any, e: any) => {
    trace.calls.push(e.tool)
    trace.seen.push({ ...e })
    if (e.tool === 'TaskCreate') return { result: { task: { id: String(++next), subject: e.subject } } }
    if (e.tool === 'GetGoal') return { result: { condition: 'ship it' } }
    return { result: { success: true, taskId: e.taskId, updatedFields: ['status'] } }
  })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('turn.complete', () => ({ text: 'done' }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  return clock
}

const goal = ($: any, text: string) => $.prompt.submit({ text, isInteractive: true })
const create = ($: any, n: number) => Promise.all(Array.from({ length: n }, (_, i) => $.tool.call({ tool: 'TaskCreate', subject: `t${i}`, description: 'x' })))
const finish = ($: any, id: string) => $.tool.call({ tool: 'TaskUpdate', taskId: id, status: 'completed' })

test('no goal, no bar', async ($, on) => {
  await setup($, on)
  const ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ type: 'Text', text: /Goal:/ })).toBeFalsy()
  await ui.unmount()
})

test('a /goal shows planning, then tasks done, percent and time left as tasks finish', async ($, on) => {
  const clock = await setup($, on)
  await goal($, '/goal all tests pass')

  for (const surface of ['terminal', 'desktop'] as const) {
    let ui = await $.ui.mount(BAND(surface))
    expect((await ui.find({ type: 'Text', text: /Goal:/ }))?.text).toMatch(/all tests pass · planning/)
    await ui.unmount()

    if (surface === 'desktop') break
  }

  await create($, 4)
  await clock.advance(10 * MIN)
  await finish($, '1')
  await clock.advance(10 * MIN)
  await finish($, '2')

  const ui = await $.ui.mount(BAND('desktop'))
  const line = (await ui.find({ type: 'Text', text: /Goal:/ }))?.text ?? ''
  expect(line).toMatch(/2 of 4 tasks/)
  expect(line).toMatch(/50%/)
  expect(line).toMatch(/20m/) // elapsed
  expect(line).toMatch(/about 20m left/) // 10 min per task, two to go
  await ui.unmount()
})

test('a deleted task leaves the count, and /goal clear removes the bar', async ($, on) => {
  await setup($, on)
  await goal($, '/goal ship')
  await create($, 3)
  await $.tool.call({ tool: 'TaskUpdate', taskId: '3', status: 'deleted' })
  let ui = await $.ui.mount(BAND('desktop'))
  expect((await ui.find({ type: 'Text', text: /Goal:/ }))?.text).toMatch(/0 of 2 tasks/)
  await ui.unmount()

  await goal($, '/goal clear')
  ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ type: 'Text', text: /Goal:/ })).toBeFalsy()
  await ui.unmount()
})

test('the time left is withheld until there is a pace to read it from', () => {
  const m = { condition: 'x', startedAt: 0, doneAt: [MIN], tasks: [{ id: '1', status: 'completed' as const }, { id: '2', status: 'pending' as const }] }
  expect(etaMs(m, 2 * MIN)).toBeNull()
  expect(etaMs({ ...m, doneAt: [MIN, 2 * MIN] }, 2 * MIN)).toBe(MIN)
  expect(minutes(30_000)).toBe('<1m')
  expect(minutes(95 * MIN)).toBe('1h 35m')
})

test('when every task is done the bar says so, and goes once you move on', async ($, on) => {
  const clock = await setup($, on)
  await goal($, '/goal ship it')
  await create($, 2)
  await clock.advance(5 * MIN)
  await finish($, '1')
  await clock.advance(5 * MIN)
  await finish($, '2')

  let ui = await $.ui.mount(BAND('desktop'))
  expect((await ui.find({ type: 'Text', text: /Goal:/ }))?.text).toMatch(/all 2 tasks done · took 10m/)
  await ui.unmount()

  await goal($, 'now look at the logs') // an ordinary next message
  ui = await $.ui.mount(BAND('desktop'))
  expect(await ui.find({ type: 'Text', text: /Goal:/ })).toBeFalsy()
  await ui.unmount()
})

test('a goal that is still running survives ordinary messages (you can talk while it works)', async ($, on) => {
  await setup($, on)
  await goal($, '/goal ship it')
  await create($, 3)
  await finish($, '1')
  await goal($, 'what is it doing right now?')
  const ui = await $.ui.mount(BAND('desktop'))
  expect((await ui.find({ type: 'Text', text: /Goal:/ }))?.text).toMatch(/1 of 3 tasks/)
  await ui.unmount()
})

// ---------- nothing about the work itself may change ----------

test('transparent: prompts, task calls and results pass through untouched, and no tool is called on its own', async ($, on) => {
  await setup($, on)
  const calls = trace.calls
  const seen = trace.seen
  const text = 'Audit the auth flow.\n\n/goal-looking text in the middle is not a goal command\nThanks.'
  const p = await $.prompt.submit({ text } as any)
  expect((p as any).text).toBe(text)

  const created = await $.tool.call({ tool: 'TaskCreate', subject: 'Find the SSRF', description: 'check fetchers' } as any)
  expect((created as any).result).toEqual({ task: { id: '1', subject: 'Find the SSRF' } })
  expect(seen[0]).toMatchObject({ tool: 'TaskCreate', subject: 'Find the SSRF', description: 'check fetchers' })

  await $.turn.complete({ reason: 'answer', answer: 'x', durationMs: 1, isAborted: false, turnId: 't' })
  // the mod never calls a tool of its own: only the one call this test made reached the engine
  expect(calls).toEqual(['TaskCreate'])
})

test('stress: a 300-task goal stays cheap and exact', async ($, on) => {
  const clock = await setup($, on)
  await goal($, '/goal big migration')
  await create($, 300)
  for (let i = 1; i <= 150; i++) {
    await clock.advance(MIN)
    await finish($, String(i))
  }
  const ui = await $.ui.mount(BAND('desktop'))
  const line = (await ui.find({ type: 'Text', text: /Goal:/ }))?.text ?? ''
  expect(line).toMatch(/150 of 300 tasks/)
  expect(line).toMatch(/50%/)
  expect(line).toMatch(/about 2h 30m left/)
  await ui.unmount()
})
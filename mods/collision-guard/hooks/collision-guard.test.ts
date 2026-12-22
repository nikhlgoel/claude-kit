import { expect, mock, test } from 'claude-code/testing'

import { conflict, norm } from './register'

const MIN = 60_000
const NOW = 10_000_000
const db: { value: unknown; version: number; raceOnce: boolean; failGet: boolean } = { value: {}, version: 0, raceOnce: false, failGet: false }
const trace: { seen: Record<string, unknown>[] } = { seen: [] }

async function setup($: any, on: any, touched: Record<string, unknown>, ask: (q: string) => string | Error) {
  mock.clock(on, { now: NOW })
  // a versioned store like the engine's, in memory, that the tests can also reach into
  db.value = touched
  db.version = 1
  db.failGet = false
  trace.seen = []
  on('store.get', () => (db.failGet ? { deny: 'store is locked' } : { value: db.value, version: db.version }))
  on('store.set', (_: any, e: any) => {
    if (e.ifVersion !== undefined && e.ifVersion !== db.version) return { value: { isSet: false, version: db.version } }
    if (db.raceOnce) { // another chat writes between our read and our write
      db.raceOnce = false
      db.value = { ...(db.value as object), 'c:/proj/other-chat.ts': { by: 'chat-b', at: NOW } }
      db.version += 1
      return { value: { isSet: false, version: db.version } }
    }
    db.value = e.value
    db.version += 1
    return { value: { isSet: true, version: db.version } }
  })
  const asked: string[] = []
  on('session.info', () => ({ value: { transcriptPath: 'C:/chats/me.jsonl', platform: 'windows' } }))
  // $.ui.ask is the AskUserQuestion tool call; every other tool (the edit itself) is answered as done
  on('tool.call', (_: any, e: any) => {
    if (e.tool !== 'AskUserQuestion') { trace.seen.push({ ...e }); return { result: { applied: e.file_path } } }
    const q = e.questions[0].question as string
    asked.push(q)
    const a = ask(q)
    if (a instanceof Error) return { deny: a.message }
    return { result: { questions: e.questions, answers: { [q]: a } } }
  })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  return asked
}

const edit = ($: any, file = 'C:\\Proj\\App.ts') => $.tool.call({ tool: 'Edit', file_path: file, old_string: 'a', new_string: 'b' })

test('a file another chat edited 5 minutes ago asks first, and Cancel refuses the edit', async ($, on) => {
  const asked = await setup($, on, { 'c:/proj/app.ts': { by: 'someone-else', at: NOW - 5 * MIN } }, () => 'Cancel this edit')
  const r = await edit($)
  expect(asked.length).toBe(1)
  expect(asked[0]).toMatch(/another Claude chat/i)
  expect(String((r as any).deny ?? (r as any).text)).toMatch(/collision-guard/)
})

test('Edit anyway lets it through, and the same file is not asked about again', async ($, on) => {
  const asked = await setup($, on, { 'c:/proj/app.ts': { by: 'someone-else', at: NOW - 5 * MIN } }, () => 'Edit anyway')
  const first = await edit($)
  const second = await edit($)
  expect(asked.length).toBe(1)
  expect((first as any).deny).toBeUndefined()
  expect((second as any).deny).toBeUndefined()
})

test('an old touch (40 minutes) and a file nobody touched pass without a question', async ($, on) => {
  const asked = await setup($, on, { 'c:/proj/app.ts': { by: 'someone-else', at: NOW - 40 * MIN } }, () => 'Cancel this edit')
  await edit($)
  await edit($, 'C:\\Proj\\Other.ts')
  expect(asked.length).toBe(0)
})

test('when nobody can be asked, the edit is refused, never silently allowed', async ($, on) => {
  await setup($, on, { 'c:/proj/app.ts': { by: 'someone-else', at: NOW - 2 * MIN } }, () => new Error('no one to ask'))
  const r = await edit($)
  expect(String((r as any).deny ?? (r as any).text)).toMatch(/nobody could be asked/)
})

test('its own earlier edit never blocks itself, and a finished edit is recorded for the other chats', async ($, on) => {
  const asked = await setup($, on, {}, () => 'Cancel this edit')
  await edit($)
  await edit($) // the second edit of the same file by the same chat
  expect(asked.length).toBe(0)
  const stored = db.value as Record<string, { by: string }>
  expect(stored['c:/proj/app.ts']?.by).toBe('C:/chats/me.jsonl')
})

test('the path and age helpers', () => {
  expect(norm('C:\\Proj\\\\App.ts', true)).toBe('c:/proj/app.ts')
  expect(norm('/Home/A.ts', false)).toBe('/Home/A.ts')
  expect(conflict({ k: { by: 'x', at: 0 } }, 'k', 'me', 29 * MIN)).not.toBeNull()
  expect(conflict({ k: { by: 'x', at: 0 } }, 'k', 'me', 31 * MIN)).toBeNull()
  expect(conflict({ k: { by: 'me', at: 0 } }, 'k', 'me', MIN)).toBeNull()
})

test('losing a race with another chat retries and keeps the records of both chats', async ($, on) => {
  await setup($, on, {}, () => 'Cancel this edit')
  db.raceOnce = true
  await edit($)
  const stored = db.value as Record<string, { by: string }>
  expect(stored['c:/proj/app.ts']?.by).toBe('C:/chats/me.jsonl')
  expect(stored['c:/proj/other-chat.ts']?.by).toBe('chat-b') // the other chat's write was not lost
})
// ---------- nothing about the work itself may change ----------

test('transparent: an edit nobody else touched reaches the engine exactly as written, and its result comes back unchanged', async ($, on) => {
  await setup($, on, {}, () => 'Cancel this edit')
  const seen = trace.seen
  const input = { tool: 'Edit', file_path: 'C:\\Proj\\src\\App.ts', old_string: 'const a = 1\nconst b = 2', new_string: 'const a = 10\nconst b = 20' }
  const r = await $.tool.call(input as any)
  expect((r as any).result).toEqual({ applied: 'C:\\Proj\\src\\App.ts' })
  expect(seen[seen.length - 1]).toMatchObject(input)
  const w = await $.tool.call({ tool: 'Write', file_path: 'C:\\Proj\\new.ts', content: 'export {}\n' } as any)
  expect((w as any).result).toEqual({ applied: 'C:\\Proj\\new.ts' })
})

test('transparent: other tools (Bash, Read, Grep) are not touched by the guard at all', async ($, on) => {
  const asked = await setup($, on, { 'c:/proj/app.ts': { by: 'someone-else', at: NOW - MIN } }, () => 'Cancel this edit')
  for (const t of [{ tool: 'Bash', command: 'sed -n 1,5p C:/Proj/App.ts' }, { tool: 'Read', file_path: 'C:\\Proj\\App.ts' }, { tool: 'Grep', pattern: 'x' }]) {
    const r = await $.tool.call(t as any)
    expect((r as any).deny).toBeUndefined()
  }
  expect(asked.length).toBe(0)
  expect(trace.seen.map(s => s.tool)).toEqual(['Bash', 'Read', 'Grep'])
})

test('if the record cannot be read, the edit still goes ahead (the guard fails open)', async ($, on) => {
  const asked = await setup($, on, { 'c:/proj/app.ts': { by: 'someone-else', at: NOW - MIN } }, () => 'Cancel this edit')
  db.failGet = true
  const r = await edit($)
  expect((r as any).deny).toBeUndefined()
  expect(asked.length).toBe(0)
})

// ---------- a long, heavy working day ----------

test('stress: 80 turns of heavy editing across 150 files never block your own work and keep the record small', async ($, on) => {
  const asked = await setup($, on, {}, () => 'Cancel this edit')
  let denied = 0
  let edits = 0
  const started = Date.now()
  for (let turn = 0; turn < 80; turn++) {
    for (let k = 0; k < 20; k++) {
      const file = `C:\\Proj\\src\\module${(turn * 7 + k * 13) % 150}.ts`
      const r = await $.tool.call({ tool: k % 3 === 0 ? 'Write' : 'Edit', file_path: file, old_string: 'a', new_string: 'b', content: 'x' } as any)
      edits += 1
      if ((r as any).deny !== undefined) denied += 1
    }
  }
  const ms = Date.now() - started
  expect(edits).toBe(1600)
  expect(denied).toBe(0)
  expect(asked.length).toBe(0)
  expect(Object.keys(db.value as object).length).toBeLessThanOrEqual(150)
  ;(globalThis as any).console.log(`  [timing] ${edits} guarded edits in ${ms} ms in the simulated engine (${(ms / edits).toFixed(2)} ms each, mock store)`)
})

test('stress: a thousand different files stay under the cap of 400 records', async ($, on) => {
  await setup($, on, {}, () => 'Edit anyway')
  for (let i = 0; i < 1000; i++) await $.tool.call({ tool: 'Write', file_path: `C:\\Big\\f${i}.ts`, content: 'x' } as any)
  expect(Object.keys(db.value as object).length).toBeLessThanOrEqual(400)
})
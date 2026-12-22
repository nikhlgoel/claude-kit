import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Meter } from '../types'

// Goal meter: while a /goal is active, a bar above the prompt shows the tasks Claude has made for it,
// how many are done, the percentage, the time elapsed and a rough time left (from the pace so far).

const meter = atom({ plugin: 'goal-meter', key: 'meter' } as const, null as Meter | null)

// Updates are applied one at a time. A model that creates many tasks at once fires its calls in parallel, and the shared state
// gives up when many writers collide; a queue makes that impossible. A count that still cannot be written is dropped:
// the bar being slightly off is better than ever holding up the tool call it is watching.
let queue: Promise<unknown> = Promise.resolve()
function apply($: any, fn: (m: Meter | null) => Meter | null): Promise<unknown> {
  const run = async () => {
    try {
      await update($, meter, fn)
    } catch {
      try {
        await update($, meter, fn)
      } catch {
        // dropped on purpose
      }
    }
  }
  queue = queue.then(run, run)
  return queue
}
export function minutes(ms: number): string {
  if (ms < 60_000) return '<1m'
  const m = Math.round(ms / 60_000)
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}

// Time left from the pace of the finished tasks. Less than two finished tasks is no pace: say nothing rather than guess.
export function etaMs(m: Meter, now: number): number | null {
  const done = m.doneAt.length
  const left = m.tasks.filter(t => t.status !== 'completed').length
  if (done < 2 || left === 0) return null
  return ((now - m.startedAt) / done) * left
}

export const register: Register = on => {
  const started = (text: string): string | null => {
    const hit = /^\s*\/goal\s+(.+)$/is.exec(text)
    if (!hit) return null
    return hit[1]?.trim() ?? null
  }

  on('prompt.submit', async ($, e, next) => {
    const arg = started(e.text)
    // a goal whose tasks are all done is finished: the bar goes once you move on to something else
    // (this mod asks the engine nothing, so it cannot see a goal end any other way)
    if (arg === null) {
      await apply($, m => (m && m.tasks.length > 0 && m.tasks.every(t => t.status === 'completed') ? null : m))
    }
    if (arg !== null) {
      if (/^(clear|off|stop|cancel|none)$/i.test(arg)) {
        await apply($, () => null)
      } else if (!/^(pause|resume|status)$/i.test(arg)) {
        const now = await $.clock.now()
        await apply($, () => ({ condition: arg, startedAt: now, doneAt: [], tasks: [] }))
      }
    }
    return next(e)
  })

  // the model may set the goal itself (SetGoal), after the user approved it
  on('tool.call', { tool: 'SetGoal' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny === undefined && ran.isError !== true && typeof e.condition === 'string') {
      const now = await $.clock.now()
      await apply($, m => m ?? { condition: e.condition, startedAt: now, doneAt: [], tasks: [] })
    }
    return ran
  })

  on('tool.call', { tool: 'TaskCreate' }, async ($, e, next) => {
    const ran = await next(e)
    const id = (ran as { result?: { task?: { id?: string } } }).result?.task?.id
    if (id) {
      await apply($, m => (m && !m.tasks.some(t => t.id === id) ? { ...m, tasks: [...m.tasks, { id, status: 'pending' as const }] } : m))
    }
    return ran
  })

  on('tool.call', { tool: 'TaskUpdate' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError === true || !e.status) return ran
    const now = await $.clock.now()
    await apply($, m => {
      if (!m) return m
      if (e.status === 'deleted') return { ...m, tasks: m.tasks.filter(t => t.id !== e.taskId) }
      const was = m.tasks.find(t => t.id === e.taskId)
      if (!was) return m
      const tasks = m.tasks.map(t => (t.id === e.taskId ? { ...t, status: e.status as 'pending' | 'in_progress' | 'completed' } : t))
      const finished = e.status === 'completed' && was.status !== 'completed'
      return { ...m, tasks, doneAt: finished ? [...m.doneAt, now] : m.doneAt }
    })
    return ran
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const m = await read($, meter)
    if (!m || e.props.hasSurvey) return next(e)

    const now = await $.clock.now()
    const total = m.tasks.length
    const done = m.tasks.filter(t => t.status === 'completed').length
    const pct = total === 0 ? 0 : Math.round((done / total) * 100)
    const eta = etaMs(m, now)
    const label = m.condition.length > 48 ? `${m.condition.slice(0, 47)}…` : m.condition
    const finishedAt = m.doneAt.length ? m.doneAt[m.doneAt.length - 1]! : now
    const line =
      total === 0
        ? `Goal: ${label} · planning · ${minutes(now - m.startedAt)}`
        : done === total
          ? `Goal: ${label} · all ${total} tasks done · took ${minutes(finishedAt - m.startedAt)}`
          : `Goal: ${label} · ${done} of ${total} tasks · ${pct}% · ${minutes(now - m.startedAt)}${eta === null ? '' : ` · about ${minutes(eta)} left`}`

    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column" gap="xs">
        <Text dimColor>{line}</Text>
        <Box backgroundColor="promptBorder" height={0.3} width={100}>
          <Box backgroundColor="success" height={0.3} width={pct} />
        </Box>
      </Box>
    )
  })
}

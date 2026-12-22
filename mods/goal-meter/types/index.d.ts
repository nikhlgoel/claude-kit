export type Task = { id: string; status: 'pending' | 'in_progress' | 'completed' }

export type Meter = {
  condition: string
  startedAt: number
  /** when each task was completed, ms; the time left is read from this pace */
  doneAt: number[]
  tasks: Task[]
}

declare module 'claude-code' {
  interface PluginState {
    'goal-meter': { meter: Meter | null }
  }
}

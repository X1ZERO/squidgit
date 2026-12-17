// Stand-in for src/main/history.ts that runs the Rust port (src-tauri/src/history.rs).
// record() is split in two calls around the action, which itself runs through the bridge.
import { call } from './bridge.ts'

type Opts = { discard?: { paths: string[]; untracked: string[] }; hardReset?: boolean; move?: 'soft' | 'mixed' | 'keep' }

export async function record<T>(repo: string, label: string, kind: string, fn: () => Promise<T>, opts: Opts = {}): Promise<T> {
  const id = await call('historyBegin', [repo, opts])
  const result = await fn()
  await call('historyFinish', [id, label, kind])
  return result
}

export const state = (repo: string) => call('historyState', [repo])
export const undo = (repo: string, mode?: string) => call('historyUndo', [repo, mode])
export const redo = (repo: string, mode?: string) => call('historyRedo', [repo, mode])
export const clear = (repo: string) => call('historyClear', [repo])

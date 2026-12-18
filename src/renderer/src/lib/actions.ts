import { useMemo } from 'react'
import type { Branch, Commit, ResetMode, Worktree } from '@shared/types'
import { api, copy, splitRemoteRef, type RepoData } from './repo'
import { errorText, useUi, type MenuItem } from './ui'

export type Actions = ReturnType<typeof useActions>

export function useActions(
  repo: string,
  data: RepoData | null,
  refresh: () => Promise<void>,
  setBusy: (label: string | null) => void,
  openRepo: (path: string) => void
) {
  const ui = useUi()

  return useMemo(() => {
    const remotes = data?.remotes ?? []
    const status = data?.status
    const current = status?.branch ?? null

    /** Run a git action with busy state, toast for output/errors, then refresh. */
    async function run(label: string, fn: () => Promise<unknown>, done?: string) {
      setBusy(label)
      try {
        const out = await fn()
        // git prints nothing for many actions; the backend then says just "Done", and the
        // action's own message ("Fetched all remotes") reads better
        const said = typeof out === 'string' ? out.trim() : ''
        const text = said && said !== 'Done' ? said : done ?? said
        if (text) ui.toast(text.length > 400 ? text.slice(0, 400) + '…' : text, /conflict/i.test(text) ? 'error' : 'info')
        return true
      } catch (e) {
        ui.toast(errorText(e), 'error')
        return false
      } finally {
        setBusy(null)
        await refresh()
      }
    }

    const remoteOptions = () => remotes.map((r) => ({ value: r.name, label: r.name }))

    function upstreamOf(branch: string | null) {
      const b = data?.branches.find((x) => x.name === branch && !x.remote)
      return b?.upstream ? splitRemoteRef(b.upstream, remotes) : null
    }

    const a = {
      run,

      async fetchAll() {
        await run('Fetching', () => api.fetch(repo, null, true), 'Fetched all remotes')
      },
      async fetchRemote(remote: string) {
        await run(`Fetching ${remote}`, () => api.fetch(repo, remote, true), `Fetched ${remote}`)
      },

      async pull(rebase = false) {
        if (!current) return ui.toast('You are not on a branch (detached HEAD).', 'error')
        const up = upstreamOf(current)
        if (!up) return a.pullFrom()
        await run('Pulling', () => api.pull(repo, up.remote, up.branch, rebase), 'Pulled')
      },
      async pullFrom() {
        if (!current) return ui.toast('You are not on a branch (detached HEAD).', 'error')
        if (!remotes.length) return ui.toast('This repository has no remotes yet.', 'error')
        const up = upstreamOf(current)
        const v = await ui.ask({
          title: 'Pull',
          fields: [
            { name: 'remote', label: 'Remote', type: 'select', options: remoteOptions(), value: up?.remote ?? remotes[0].name },
            { name: 'branch', label: 'Remote branch', value: up?.branch ?? current },
            { name: 'rebase', label: 'Rebase instead of merge', type: 'checkbox', value: false }
          ],
          okLabel: 'Pull'
        })
        if (!v) return
        await run('Pulling', () => api.pull(repo, String(v.remote), String(v.branch), !!v.rebase), 'Pulled')
      },

      async push(force = false, branch: string | null = current) {
        if (!branch) return ui.toast('You are not on a branch (detached HEAD).', 'error')
        if (!remotes.length) return ui.toast('Add a remote first (sidebar → Remotes → +).', 'error')
        const up = upstreamOf(branch)
        let remote = up?.remote
        let setUpstream = false
        if (!remote) {
          const v = await ui.ask({
            title: `Push ${branch}`,
            message: 'This branch has no upstream yet. Choose where to push it.',
            fields: [
              { name: 'remote', label: 'Remote', type: 'select', options: remoteOptions(), value: remotes[0].name },
              { name: 'up', label: 'Set as upstream (track)', type: 'checkbox', value: true }
            ],
            okLabel: 'Push'
          })
          if (!v) return
          remote = String(v.remote)
          setUpstream = !!v.up
        }
        if (force && !(await ui.confirm('Force push?', `Overwrite ${remote}/${branch} (with lease).`, 'Force push', true)))
          return
        await run('Pushing', () => api.push(repo, remote!, branch, { force, setUpstream }), `Pushed ${branch}`)
      },
      /** Push and set (or change) the upstream, with an optional different remote branch name. */
      async pushSetUpstream(branch: string | null = current) {
        if (!branch) return ui.toast('You are not on a branch (detached HEAD).', 'error')
        if (!remotes.length) return ui.toast('Add a remote first.', 'error')
        const up = upstreamOf(branch)
        const v = await ui.ask({
          title: `Push ${branch} and set upstream`,
          fields: [
            { name: 'remote', label: 'Remote', type: 'select', options: remoteOptions(), value: up?.remote ?? remotes[0].name },
            { name: 'rb', label: 'Remote branch name', value: up?.branch ?? branch }
          ],
          okLabel: 'Push'
        })
        if (!v) return
        await run(
          'Pushing',
          () => api.push(repo, String(v.remote), branch, { force: false, setUpstream: true, remoteBranch: String(v.rb).trim() || branch }),
          `Pushed ${branch} → ${v.remote}/${v.rb}`
        )
      },
      async pushTo(branch: string) {
        if (!remotes.length) return ui.toast('Add a remote first.', 'error')
        const v = await ui.ask({
          title: `Push ${branch} to…`,
          fields: [
            { name: 'remote', label: 'Remote', type: 'select', options: remoteOptions(), value: remotes[0].name },
            { name: 'up', label: 'Set as upstream (track)', type: 'checkbox', value: false },
            { name: 'force', label: 'Force (with lease)', type: 'checkbox', value: false }
          ],
          okLabel: 'Push'
        })
        if (!v) return
        await run(
          'Pushing',
          () => api.push(repo, String(v.remote), branch, { force: !!v.force, setUpstream: !!v.up }),
          `Pushed ${branch} to ${v.remote}`
        )
      },

      async createBranch(startPoint = 'HEAD', label = 'HEAD') {
        const v = await ui.ask({
          title: 'Create branch',
          message: `Starting from ${label}`,
          fields: [
            { name: 'name', label: 'Branch name', placeholder: 'feature/my-change' },
            { name: 'checkout', label: 'Check it out', type: 'checkbox', value: true }
          ],
          okLabel: 'Create'
        })
        if (!v || !String(v.name).trim()) return
        const name = String(v.name).trim()
        await run('Creating branch', () => api.createBranch(repo, name, startPoint, !!v.checkout), `Created ${name}`)
      },
      async checkout(ref: string) {
        const b = data?.branches.find((x) => x.name === ref && !x.remote)
        if (b?.worktreePath && !b.current) return a.offerWorktree(b)
        await run(`Checking out ${ref}`, () => api.checkout(repo, ref), `Checked out ${ref}`)
      },
      /** Branch is checked out in another worktree: git can't check it out twice, so open that worktree. */
      async offerWorktree(b: Branch) {
        if (await ui.confirm(`${b.name} is open in another worktree`, b.worktreePath, 'Open that worktree'))
          openRepo(b.worktreePath!)
      },
      async checkoutRemote(b: Branch) {
        const local = data?.branches.find((x) => !x.remote && x.name === b.shortName)
        if (local?.worktreePath && !local.current) return a.offerWorktree(local)
        await run(
          `Checking out ${b.shortName}`,
          () => api.checkoutRemoteBranch(repo, b.name, b.shortName),
          `Checked out ${b.shortName} tracking ${b.name}`
        )
      },
      async deleteBranch(name: string) {
        if (!(await ui.confirm(`Delete branch ${name}?`, undefined, 'Delete', true))) return
        try {
          await api.deleteBranch(repo, name, false)
          ui.toast(`Deleted ${name}`)
        } catch (e) {
          const msg = errorText(e)
          if (/not fully merged/.test(msg) && (await ui.confirm('Branch is not fully merged', 'Delete it anyway? Unmerged commits may be lost.', 'Force delete', true))) {
            await run('Deleting', () => api.deleteBranch(repo, name, true), `Deleted ${name}`)
            return
          }
          ui.toast(msg, 'error')
        }
        await refresh()
      },
      async deleteRemoteBranch(b: Branch) {
        if (!(await ui.confirm(`Delete ${b.name} on the remote?`, 'This deletes the branch on the server.', 'Delete', true)))
          return
        await run('Deleting remote branch', () => api.deleteRemoteBranch(repo, b.remote!, b.shortName).then(() => `Deleted ${b.name}`))
      },
      async renameBranch(name: string) {
        const v = await ui.ask({ title: `Rename ${name}`, fields: [{ name: 'n', label: 'New name', value: name }], okLabel: 'Rename' })
        if (!v || !String(v.n).trim() || v.n === name) return
        await run('Renaming', () => api.renameBranch(repo, name, String(v.n).trim()), 'Renamed')
      },
      async setUpstream(name: string) {
        const remoteBranches = (data?.branches ?? []).filter((b) => b.remote)
        if (!remoteBranches.length) return ui.toast('No remote branches. Fetch or push first.', 'error')
        const v = await ui.ask({
          title: `Set upstream of ${name}`,
          fields: [
            {
              name: 'up',
              label: 'Upstream',
              type: 'select',
              options: remoteBranches.map((b) => ({ value: b.name, label: b.name })),
              value: remoteBranches.find((b) => b.shortName === name)?.name ?? remoteBranches[0].name
            }
          ]
        })
        if (!v) return
        await run('Setting upstream', () => api.setUpstream(repo, name, String(v.up)), 'Upstream set')
      },
      async merge(ref: string) {
        if (!current) return ui.toast('Check out a branch first.', 'error')
        const v = await ui.ask({
          title: `Merge ${ref} into ${current}`,
          fields: [{ name: 'noff', label: 'Always create a merge commit (--no-ff)', type: 'checkbox', value: false }],
          okLabel: 'Merge'
        })
        if (!v) return
        await run('Merging', () => api.merge(repo, ref, !!v.noff))
      },
      async rebase(onto: string) {
        if (!current) return ui.toast('Check out a branch first.', 'error')
        if (!(await ui.confirm(`Rebase ${current} onto ${onto}?`, 'Your commits will be rewritten on top of it.', 'Rebase')))
          return
        await run('Rebasing', () => api.rebase(repo, onto))
      },
      async continueOp() {
        await run('Continuing', () => api.continueOperation(repo))
      },
      async abortOp() {
        if (!(await ui.confirm(`Abort ${status?.operation}?`, 'Your branch returns to how it was before.', 'Abort', true))) return
        await run('Aborting', () => api.abortOperation(repo), 'Aborted')
      },

      /** Cherry-pick commits onto the current branch, oldest first. */
      async cherryPick(cs: Commit[]) {
        const order = sortByAge(cs, true, data?.commits ?? [])
        if (order.length > 1 && !(await ui.confirm(`Cherry-pick ${order.length} commits onto ${current ?? 'HEAD'}?`, order.map((c) => `• ${c.subject}`).join('\n'), 'Cherry-pick')))
          return
        await run('Cherry-picking', () => api.cherryPick(repo, order.map((c) => c.hash)))
      },
      /** Revert commits, newest first. */
      async revert(cs: Commit[]) {
        const order = sortByAge(cs, false, data?.commits ?? [])
        const what = order.length === 1 ? `"${order[0].subject}"` : `${order.length} commits`
        if (!(await ui.confirm(`Revert ${what}?`, 'Creates new commits that undo the changes.', 'Revert'))) return
        await run('Reverting', () => api.revert(repo, order.map((c) => c.hash)))
      },
      /** GitKraken "Reset <branch> to this commit" for a branch that isn't checked out. */
      async moveBranch(c: Commit) {
        const others = (data?.branches ?? []).filter((b) => !b.remote && !b.current && !b.worktreePath)
        if (!others.length) return ui.toast('No other local branches to move.', 'error')
        const v = await ui.ask({
          title: `Reset a branch to ${c.hash.slice(0, 7)}`,
          message: 'The branch is moved to this commit (like git branch -f). Commits only on that branch may become unreachable.',
          fields: [{ name: 'b', label: 'Branch', type: 'select', options: others.map((b) => ({ value: b.name, label: b.name })), value: others[0].name }],
          okLabel: 'Reset branch',
          danger: true
        })
        if (!v) return
        await run('Moving branch', () => api.moveBranch(repo, String(v.b), c.hash), `${v.b} now points at ${c.hash.slice(0, 7)}`)
      },
      async resetToUpstream() {
        const up = data?.status.upstream
        if (!current || !up) return ui.toast('The current branch has no upstream.', 'error')
        if (!(await ui.confirm(`Reset ${current} to ${up}?`, 'Hard reset: local commits and uncommitted changes on this branch are discarded.', 'Reset', true)))
          return
        await run('Resetting', () => api.reset(repo, up, 'hard'))
      },
      async reset(c: Commit, mode?: ResetMode) {
        if (!current && !(await ui.confirm('Detached HEAD', 'You are not on a branch. Reset HEAD anyway?', 'Continue'))) return
        const v = await ui.ask({
          title: `Reset ${current ?? 'HEAD'} to ${c.hash.slice(0, 7)}`,
          fields: [
            {
              name: 'mode',
              label: 'Mode',
              type: 'select',
              value: mode ?? 'mixed',
              options: [
                { value: 'soft', label: 'Soft — keep changes staged' },
                { value: 'mixed', label: 'Mixed — keep changes unstaged' },
                { value: 'hard', label: 'Hard — discard all changes' }
              ]
            }
          ],
          okLabel: 'Reset',
          danger: true
        })
        if (!v) return
        await run('Resetting', () => api.reset(repo, c.hash, v.mode as ResetMode), 'Reset done')
      },
      async createTag(ref: string, label: string) {
        const v = await ui.ask({
          title: 'Create tag',
          message: `At ${label}`,
          fields: [
            { name: 'name', label: 'Tag name', placeholder: 'v1.0.0' },
            { name: 'msg', label: 'Message (optional, makes an annotated tag)', type: 'textarea' }
          ],
          okLabel: 'Create'
        })
        if (!v || !String(v.name).trim()) return
        await run('Tagging', () => api.createTag(repo, String(v.name).trim(), ref, String(v.msg)), `Tagged ${v.name}`)
      },
      async deleteTag(name: string) {
        if (!(await ui.confirm(`Delete tag ${name}?`, 'Only the local tag is deleted.', 'Delete', true))) return
        await run('Deleting tag', () => api.deleteTag(repo, name), `Deleted ${name}`)
      },
      async pushTag(name: string) {
        if (!remotes.length) return ui.toast('No remotes.', 'error')
        const v = await ui.ask({
          title: `Push tag ${name}`,
          fields: [{ name: 'remote', label: 'Remote', type: 'select', options: remoteOptions(), value: remotes[0].name }],
          okLabel: 'Push'
        })
        if (!v) return
        await run('Pushing tag', () => api.pushTag(repo, String(v.remote), name), `Pushed ${name}`)
      },

      async stash() {
        const v = await ui.ask({
          title: 'Stash changes',
          fields: [
            { name: 'msg', label: 'Message (optional)' },
            { name: 'u', label: 'Include untracked files', type: 'checkbox', value: true }
          ],
          okLabel: 'Stash'
        })
        if (!v) return
        await run('Stashing', () => api.stashSave(repo, String(v.msg), !!v.u), 'Stashed')
      },
      async stashApply(index: number, pop: boolean) {
        await run(pop ? 'Popping stash' : 'Applying stash', () => api.stashApply(repo, index, pop), pop ? 'Stash popped' : 'Stash applied')
      },
      async stashDrop(index: number) {
        if (!(await ui.confirm('Delete stash?', undefined, 'Delete', true))) return
        await run('Dropping stash', () => api.stashDrop(repo, index), 'Stash deleted')
      },

      async addRemote() {
        const v = await ui.ask({
          title: 'Add remote',
          fields: [
            { name: 'name', label: 'Name', value: remotes.length ? 'upstream' : 'origin' },
            { name: 'url', label: 'URL', placeholder: 'git@github.com:owner/repo.git' }
          ],
          okLabel: 'Add'
        })
        if (!v || !String(v.name).trim() || !String(v.url).trim()) return
        const name = String(v.name).trim()
        const ok = await run('Adding remote', () => api.addRemote(repo, name, String(v.url).trim()), `Added ${name}`)
        if (ok) await a.fetchRemote(name)
      },
      async editRemote(name: string) {
        const r = remotes.find((x) => x.name === name)
        const v = await ui.ask({
          title: `Edit remote ${name}`,
          fields: [
            { name: 'name', label: 'Name', value: name },
            { name: 'url', label: 'URL', value: r?.fetchUrl ?? '' }
          ],
          okLabel: 'Save'
        })
        if (!v) return
        await run('Saving remote', async () => {
          if (String(v.url).trim() !== r?.fetchUrl) await api.setRemoteUrl(repo, name, String(v.url).trim())
          if (String(v.name).trim() !== name) await api.renameRemote(repo, name, String(v.name).trim())
        }, 'Remote updated')
      },
      async removeRemote(name: string) {
        if (!(await ui.confirm(`Remove remote ${name}?`, 'Its remote-tracking branches disappear locally.', 'Remove', true))) return
        await run('Removing remote', () => api.removeRemote(repo, name), `Removed ${name}`)
      },

      async addWorktree(opts: { branch?: string; startPoint?: string } = {}) {
        const locals = (data?.branches ?? []).filter((b) => !b.remote)
        const mainWt = data?.worktrees.find((w) => w.main)?.path ?? repo
        const parent = mainWt.replace(/[\\/][^\\/]+$/, '')
        const repoName = mainWt.split(/[\\/]/).pop() ?? 'repo'
        const existing = opts.branch ?? ''
        const v = await ui.ask({
          title: 'New worktree',
          message: 'A worktree is a second checkout of this repo in its own folder, so you can work on another branch without stashing.',
          fields: [
            {
              name: 'mode',
              label: 'Branch',
              type: 'select',
              value: existing ? 'existing' : 'new',
              options: [
                { value: 'new', label: 'Create a new branch' },
                { value: 'existing', label: 'Use an existing branch' }
              ]
            },
            { name: 'branch', label: 'Branch name (new, local, or remote like origin/feature)', value: existing, placeholder: 'task/ABC-123' },
            { name: 'start', label: 'Start from (for a new branch)', value: opts.startPoint ?? current ?? 'HEAD' },
            { name: 'path', label: 'Folder (leave empty for automatic)', placeholder: `${parent}/${repoName}.worktrees/<branch>` }
          ],
          okLabel: 'Create worktree'
        })
        if (!v || !String(v.branch).trim()) return
        const branch = String(v.branch).trim()
        const isNew = v.mode === 'new' && !locals.some((b) => b.name === branch)
        const slug = branch.replace(/^[^/]+\//, (m) => ((data?.remotes ?? []).some((r) => r.name + '/' === m) ? '' : m)).replace(/[\\/:*?"<>|]+/g, '-')
        const path = String(v.path).trim() || (await api.joinPath(parent, `${repoName}.worktrees`, slug))
        setBusy('Creating worktree')
        try {
          const info = await api.addWorktree(repo, path, { branch, newBranch: isNew, startPoint: String(v.start).trim() || 'HEAD' })
          if (await ui.confirm('Worktree created', info.path, 'Open it')) openRepo(info.path)
        } catch (e) {
          ui.toast(errorText(e), 'error')
        } finally {
          setBusy(null)
          await refresh()
        }
      },
      openWorktree(wt: Worktree) {
        openRepo(wt.path)
      },
      async removeWorktree(wt: Worktree) {
        const v = await ui.ask({
          title: `Remove worktree ${wt.branch ?? ''}`,
          message: `${wt.path}\nThe folder is deleted. The branch itself is kept.`,
          fields: [{ name: 'force', label: 'Force (discard uncommitted changes in it)', type: 'checkbox', value: false }],
          okLabel: 'Remove',
          danger: true
        })
        if (!v) return
        await run('Removing worktree', () => api.removeWorktree(repo, wt.path, !!v.force), 'Worktree removed')
      },
      async lockWorktree(wt: Worktree) {
        await run(wt.locked ? 'Unlocking' : 'Locking', () => api.lockWorktree(repo, wt.path, !wt.locked), wt.locked ? 'Unlocked' : 'Locked')
      },
      /** init (if needed) and update submodules; no paths = all of them */
      async updateSubmodules(paths: string[] = [], init = true) {
        const what = paths.length === 1 ? paths[0] : paths.length ? `${paths.length} submodules` : 'submodules'
        await run(`Updating ${what}`, () => api.submoduleUpdate(repo, paths, init), 'Submodules updated')
      },
      openSubmodule(path: string) {
        const sep = repo.includes('\\') && !repo.includes('/') ? '\\' : '/'
        openRepo(repo.replace(/[\\/]+$/, '') + sep + path.split('/').join(sep))
      },
      async pruneWorktrees() {
        await run('Pruning worktrees', () => api.pruneWorktrees(repo))
      },

      async chooseAccount(host: string) {
        const accs = (data?.accounts ?? []).filter((x) => x.host === host)
        const cur = data?.repoAccounts.find((r) => r.host === host)
        const v = await ui.ask({
          title: `Account for ${host}`,
          message: accs.length
            ? 'Used for fetch, pull, push and pull requests in this repo. If the account has a commit name/email, it is set for this repo too.'
            : `No saved accounts for ${host} yet. Add one in Accounts (⚙).`,
          fields: [
            {
              name: 'acc',
              label: 'Account',
              type: 'select',
              value: cur?.auto ? '' : (cur?.accountId ?? ''),
              options: [
                { value: '', label: accs.length === 1 ? `Automatic (${accs[0].label})` : 'Automatic' },
                ...accs.map((x) => ({ value: x.id, label: `${x.label}${x.username ? ` (${x.username})` : ''}` })),
                { value: 'system', label: 'System git credentials (SSH agent / keychain)' }
              ]
            }
          ],
          okLabel: 'Use'
        })
        if (!v) return
        await run('Saving', () => api.setRepoAccount(repo, host, String(v.acc) || null), 'Account set for this repo')
      },

      async undo() {
        const u = data?.undo
        if (!u?.undo) return ui.toast('Nothing to undo')
        if (
          u.undoPushed &&
          !(await ui.confirm(
            `Undo "${u.undo}"?`,
            'Those commits are already pushed. After undoing, the remote still has them, so you would need a force push to remove them there too.',
            'Undo anyway',
            true
          ))
        )
          return
        await run('Undoing', () => api.undo(repo))
      },
      async redo() {
        if (!data?.undo.redo) return ui.toast('Nothing to redo')
        await run('Redoing', () => api.redo(repo))
      },

      /** Drag-and-drop of a branch onto another branch or a commit (GitKraken style). */
      dropRef(
        src: { name: string; remote: boolean },
        target: { kind: 'branch'; name: string } | { kind: 'commit'; hash: string },
        at: { clientX: number; clientY: number }
      ) {
        const items: MenuItem[] = []
        const localSrc = !src.remote
        if (target.kind === 'branch') {
          const t = target.name
          if (t === src.name) return
          items.push(
            { label: `Merge ${src.name} into ${t}`, onClick: () => run(`Merging ${src.name} into ${t}`, () => api.mergeInto(repo, src.name, t, false)) },
            {
              label: `Merge ${src.name} into ${t} (merge commit)`,
              onClick: () => run(`Merging ${src.name} into ${t}`, () => api.mergeInto(repo, src.name, t, true))
            }
          )
          if (localSrc)
            items.push({ label: `Rebase ${src.name} onto ${t}`, onClick: () => run(`Rebasing ${src.name}`, () => api.rebaseBranch(repo, src.name, t)) })
          items.push({ label: `Rebase ${t} onto ${src.name}`, onClick: () => run(`Rebasing ${t}`, () => api.rebaseBranch(repo, t, src.name)) })
        } else {
          const short = target.hash.slice(0, 7)
          if (!localSrc) return ui.toast('Drop a local branch onto a commit to move or rebase it.')
          items.push({ label: `Rebase ${src.name} onto ${short}`, onClick: () => run(`Rebasing ${src.name}`, () => api.rebaseBranch(repo, src.name, target.hash)) })
          if (src.name === current) {
            items.push({ label: `Reset ${src.name} to ${short}…`, danger: true, onClick: () => a.reset({ hash: target.hash } as Commit) })
          } else {
            items.push({
              label: `Move ${src.name} to ${short}`,
              onClick: () => run('Moving branch', () => api.moveBranch(repo, src.name, target.hash), `${src.name} now points at ${short}`)
            })
          }
        }
        items.push({ separator: true }, { label: 'Cancel', onClick: () => {} })
        ui.menu({ clientX: at.clientX, clientY: at.clientY, preventDefault: () => {} }, items)
      },

      copy(text: string) {
        copy(text)
        ui.toast('Copied')
      }
    }
    return a
  }, [repo, data, refresh, setBusy, ui, openRepo])
}

/** Order commits by their position in the graph (topological). oldestFirst for cherry-pick. */
function sortByAge(cs: Commit[], oldestFirst: boolean, all: Commit[]): Commit[] {
  const pos = new Map(all.map((c, i) => [c.hash, i]))
  // the graph lists newest first, so a larger index is older
  const sorted = [...cs].sort((a, b) => (pos.get(a.hash) ?? 0) - (pos.get(b.hash) ?? 0))
  return oldestFirst ? sorted.reverse() : sorted
}

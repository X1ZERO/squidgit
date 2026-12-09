import { useMemo } from 'react'
import type { Branch, Commit, ResetMode } from '@shared/types'
import { api, copy, splitRemoteRef, type RepoData } from './repo'
import { errorText, useUi } from './ui'

export type Actions = ReturnType<typeof useActions>

export function useActions(
  repo: string,
  data: RepoData | null,
  refresh: () => Promise<void>,
  setBusy: (label: string | null) => void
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
        const text = typeof out === 'string' && out.trim() ? out.trim() : done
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
        await run(`Checking out ${ref}`, () => api.checkout(repo, ref), `Checked out ${ref}`)
      },
      async checkoutRemote(b: Branch) {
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
        await run('Deleting remote branch', () => api.deleteRemoteBranch(repo, b.remote!, b.shortName), `Deleted ${b.name}`)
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

      async cherryPick(c: Commit) {
        await run('Cherry-picking', () => api.cherryPick(repo, c.hash))
      },
      async revert(c: Commit) {
        if (!(await ui.confirm('Revert commit?', `Creates a new commit undoing "${c.subject}".`, 'Revert'))) return
        await run('Reverting', () => api.revert(repo, c.hash))
      },
      async reset(c: Commit, mode?: ResetMode) {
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

      copy(text: string) {
        copy(text)
        ui.toast('Copied')
      }
    }
    return a
  }, [repo, data, refresh, setBusy, ui])
}

import { useCallback, useEffect, useState } from 'react'
import type { Account, MergeMethod, PullRequest } from '@shared/types'
import type { Actions } from '../lib/actions'
import { api, type RepoData } from '../lib/repo'
import { errorText, useUi } from '../lib/ui'

interface Props {
  repo: string
  data: RepoData
  actions: Actions
  initialBranch?: string
  onSettings: () => void
}

export function PullRequests({ repo, data, actions, initialBranch, onSettings }: Props) {
  const ui = useUi()
  const providers = data.providers.filter((p) => p.kind)
  const [remote, setRemote] = useState(
    () => (providers.find((p) => p.remote === 'origin') ?? providers[0])?.remote ?? ''
  )
  const [prs, setPrs] = useState<PullRequest[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [creating, setCreating] = useState(!!initialBranch)

  const provider = providers.find((p) => p.remote === remote)
  const word = provider?.kind === 'gitlab' ? 'merge request' : 'pull request'
  const hostAcc = data.repoAccounts.find((r) => r.host === provider?.host)
  const hasToken = hostAcc?.accountId
    ? accounts.some((a) => a.id === hostAcc.accountId && a.hasToken)
    : accounts.some((a) => a.host === provider?.host && a.hasToken)

  const load = useCallback(async () => {
    if (!remote) return
    setPrs(null)
    setErr(null)
    try {
      setPrs(await api.listPullRequests(repo, remote))
    } catch (e) {
      setErr(errorText(e))
    }
  }, [repo, remote])

  useEffect(() => {
    load()
    api.accounts().then(setAccounts)
  }, [load])

  useEffect(() => {
    if (initialBranch) setCreating(true)
  }, [initialBranch])

  const mergePr = async (pr: PullRequest) => {
    const v = await ui.ask({
      title: `Merge #${pr.number}`,
      message: `${pr.title}\n${pr.sourceBranch} → ${pr.targetBranch}`,
      fields: [
        {
          name: 'method',
          label: 'Merge method',
          type: 'select',
          value: 'merge',
          options: [
            { value: 'merge', label: 'Create a merge commit' },
            { value: 'squash', label: 'Squash and merge' },
            ...(provider?.kind === 'github' ? [{ value: 'rebase', label: 'Rebase and merge' }] : [])
          ]
        },
        { name: 'del', label: `Delete ${pr.sourceBranch} on the server after merging`, type: 'checkbox', value: !pr.fromFork }
      ],
      okLabel: 'Merge'
    })
    if (!v) return
    const ok = await actions.run(`Merging #${pr.number}`, () =>
      api.mergePullRequest(repo, remote, pr, v.method as MergeMethod, !!v.del)
    )
    if (ok) load()
  }

  if (providers.length === 0) {
    return (
      <div className="panel-pad">
        <h3>Pull requests</h3>
        <p className="muted">
          None of this repo's remotes point at GitHub or GitLab. For a self-hosted GitLab or GitHub Enterprise, add an
          account for its host so Squidgit knows what it is.
        </p>
        <button onClick={onSettings}>Open accounts</button>
      </div>
    )
  }

  return (
    <div className="prs">
      <div className="panel-pad pr-top">
        <select value={remote} onChange={(e) => setRemote(e.target.value)}>
          {providers.map((p) => (
            <option key={p.remote} value={p.remote}>
              {p.remote} — {p.path} ({p.kind})
            </option>
          ))}
        </select>
        <button className="small" onClick={load} title="Reload">
          ↻
        </button>
        <button className="small primary" onClick={() => setCreating(!creating)}>
          {creating ? 'Cancel' : `New ${word}`}
        </button>
      </div>
      {!hasToken && provider && (
        <div className="notice">
          No token for {provider.host}. {provider.kind === 'github' ? 'Public repos can be listed, but' : ''} you need one
          to {provider.kind === 'github' ? 'create PRs or see private repos' : 'use merge requests'}.{' '}
          <a onClick={onSettings}>Add token</a>
        </div>
      )}

      {creating && provider && (
        <CreatePr
          key={remote + (initialBranch ?? '')}
          repo={repo}
          remote={remote}
          word={word}
          data={data}
          actions={actions}
          initialBranch={initialBranch}
          onCreated={(pr) => {
            setCreating(false)
            ui.toast(`Created #${pr.number}`)
            api.openExternal(pr.url)
            load()
          }}
        />
      )}

      <div className="pr-list">
        {err && <div className="error-text panel-pad">{err}</div>}
        {!err && prs === null && <div className="muted panel-pad">Loading…</div>}
        {prs?.length === 0 && <div className="muted panel-pad">No open {word}s.</div>}
        {prs?.map((pr) => (
          <div key={pr.number} className="pr-item">
            <div className="pr-title">
              <span className="muted">#{pr.number}</span> {pr.draft && <span className="badge">draft</span>} {pr.title}
            </div>
            <div className="muted small">
              {pr.author} · <code>{pr.sourceBranch}</code> → <code>{pr.targetBranch}</code>
              {pr.fromFork && ' · fork'}
            </div>
            <div className="pr-btns">
              <button className="small" onClick={() => api.openExternal(pr.url)}>
                Open
              </button>
              <button
                className="small"
                onClick={() =>
                  actions.run(`Checking out #${pr.number}`, () => api.checkoutPullRequest(repo, remote, pr))
                }
              >
                Check out
              </button>
              <button className="small primary" disabled={pr.draft} title={pr.draft ? 'Draft: mark it ready first' : undefined} onClick={() => mergePr(pr)}>
                Merge…
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function CreatePr(props: {
  repo: string
  remote: string
  word: string
  data: RepoData
  actions: Actions
  initialBranch?: string
  onCreated: (pr: PullRequest) => void
}) {
  const { repo, remote, data, word } = props
  const ui = useUi()
  const locals = data.branches.filter((b) => !b.remote)
  const remoteBranches = data.branches.filter((b) => b.remote === remote)
  const [head, setHead] = useState(props.initialBranch ?? data.status.branch ?? locals[0]?.name ?? '')
  const [base, setBase] = useState('')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [draft, setDraft] = useState(false)
  const [sending, setSending] = useState(false)

  useEffect(() => {
    api.defaultBranch(repo, remote).then((b) => setBase((cur) => cur || b || 'main'))
  }, [repo, remote])

  useEffect(() => {
    const b = locals.find((x) => x.name === head)
    if (b) setTitle(b.subject)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [head])

  const pushed = remoteBranches.some((b) => b.shortName === head)

  const submit = async () => {
    if (!title.trim()) return ui.toast('Title is required', 'error')
    setSending(true)
    try {
      props.onCreated(await api.createPullRequest(repo, remote, { title, body, head, base, draft }))
    } catch (e) {
      ui.toast(errorText(e), 'error')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="create-pr panel-pad">
      <div className="row-fields">
        <label className="field">
          <span>From</span>
          <select value={head} onChange={(e) => setHead(e.target.value)}>
            {locals.map((b) => (
              <option key={b.name}>{b.name}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Into</span>
          <select value={base} onChange={(e) => setBase(e.target.value)}>
            {!remoteBranches.some((b) => b.shortName === base) && base && <option>{base}</option>}
            {remoteBranches.map((b) => (
              <option key={b.name}>{b.shortName}</option>
            ))}
          </select>
        </label>
      </div>
      {!pushed && head && (
        <div className="notice">
          <code>{head}</code> is not on {remote} yet.{' '}
          <a onClick={() => props.actions.run('Pushing', () => api.push(repo, remote, head, { force: false, setUpstream: true }), `Pushed ${head}`)}>
            Push it now
          </a>
        </div>
      )}
      <label className="field">
        <span>Title</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="field">
        <span>Description</span>
        <textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} />
      </label>
      <label className="check">
        <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} /> Draft
      </label>
      <button className="primary" disabled={sending || !head || !base || head === base} onClick={submit}>
        {sending ? 'Creating…' : `Create ${word}`}
      </button>
    </div>
  )
}

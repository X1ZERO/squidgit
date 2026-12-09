/** GitHub and GitLab (cloud or self-hosted) pull/merge request support. */
import * as git from './git'
import { accountsForHost, prefs, resolveAccount } from './settings'
import { parseRemoteUrl } from '../shared/remoteUrl'
import type { CreatePrInput, MergeMethod, ProviderKind, PullRequest, RemoteProvider } from '../shared/types'

function detectKind(host: string): ProviderKind | null {
  const acc = accountsForHost(host).find((a) => a.kind !== 'other')
  if (acc) return acc.kind
  if (host === 'github.com') return 'github'
  if (host === 'gitlab.com' || host.includes('gitlab')) return 'gitlab'
  return null
}

export async function remoteProviders(repo: string): Promise<RemoteProvider[]> {
  const rems = await git.remotes(repo)
  return rems.map((r) => {
    const parsed = parseRemoteUrl(r.pushUrl || r.fetchUrl)
    if (!parsed) return { remote: r.name, kind: null, host: '', path: '', webUrl: '' }
    return {
      remote: r.name,
      kind: detectKind(parsed.host),
      host: parsed.host,
      path: parsed.path,
      webUrl: `https://${parsed.host}/${parsed.path}`
    }
  })
}

async function providerFor(repo: string, remote: string) {
  const p = (await remoteProviders(repo)).find((x) => x.remote === remote)
  if (!p || !p.kind || p.kind === 'other') {
    throw new Error(
      `Remote "${remote}" is not a recognised GitHub/GitLab remote. Add an account for its host in Settings to tell Squidgit which kind it is.`
    )
  }
  const token = resolveAccount(repo, p.host).account?.token ?? null
  const apiBase =
    p.kind === 'github'
      ? p.host === 'github.com'
        ? 'https://api.github.com'
        : `https://${p.host}/api/v3` // GitHub Enterprise Server
      : `https://${p.host}/api/v4`
  return { ...p, kind: p.kind, token, apiBase }
}

type Ctx = Awaited<ReturnType<typeof providerFor>>

async function api<T>(ctx: Ctx, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', 'User-Agent': 'Squidgit' }
  if (init.body) headers['Content-Type'] = 'application/json'
  if (ctx.token) {
    if (ctx.kind === 'github') headers.Authorization = `Bearer ${ctx.token}`
    else headers['PRIVATE-TOKEN'] = ctx.token
  }
  if (ctx.kind === 'github') headers['X-GitHub-Api-Version'] = '2022-11-28'
  const res = await fetch(ctx.apiBase + path, {
    method: init.method ?? 'GET',
    headers,
    body: init.body ? JSON.stringify(init.body) : undefined
  })
  const text = await res.text()
  if (!res.ok) {
    let msg = text
    try {
      const j = JSON.parse(text)
      msg = j.message ?? j.error ?? text
      if (Array.isArray(j.errors)) msg += ': ' + j.errors.map((e: { message?: string }) => e.message ?? JSON.stringify(e)).join(', ')
      if (typeof msg !== 'string') msg = JSON.stringify(msg)
    } catch {
      /* plain text error */
    }
    const hint = res.status === 401 || res.status === 404 ? ' (check the access token in Settings)' : ''
    throw new Error(`${ctx.host} API ${res.status}: ${msg}${hint}`)
  }
  return text ? (JSON.parse(text) as T) : (undefined as T)
}

const gid = (ctx: Ctx) => encodeURIComponent(ctx.path)

/* eslint-disable @typescript-eslint/no-explicit-any */
function fromGithub(pr: any): PullRequest {
  return {
    number: pr.number,
    title: pr.title,
    author: pr.user?.login ?? '',
    sourceBranch: pr.head?.ref ?? '',
    targetBranch: pr.base?.ref ?? '',
    url: pr.html_url,
    draft: !!pr.draft,
    updatedAt: pr.updated_at,
    fromFork: !!pr.head?.repo && pr.head.repo.full_name !== pr.base?.repo?.full_name
  }
}

function fromGitlab(mr: any): PullRequest {
  return {
    number: mr.iid,
    title: mr.title,
    author: mr.author?.username ?? '',
    sourceBranch: mr.source_branch,
    targetBranch: mr.target_branch,
    url: mr.web_url,
    draft: !!(mr.draft ?? mr.work_in_progress),
    updatedAt: mr.updated_at,
    fromFork: mr.source_project_id !== mr.target_project_id
  }
}

export async function listPullRequests(repo: string, remote: string): Promise<PullRequest[]> {
  const ctx = await providerFor(repo, remote)
  if (ctx.kind === 'github') {
    const list = await api<any[]>(ctx, `/repos/${ctx.path}/pulls?state=open&per_page=50&sort=updated&direction=desc`)
    return list.map(fromGithub)
  }
  const list = await api<any[]>(ctx, `/projects/${gid(ctx)}/merge_requests?state=opened&per_page=50&order_by=updated_at`)
  return list.map(fromGitlab)
}

export async function createPullRequest(repo: string, remote: string, input: CreatePrInput): Promise<PullRequest> {
  const ctx = await providerFor(repo, remote)
  if (!ctx.token) throw new Error(`Add an access token for ${ctx.host} in Settings to create pull requests.`)
  if (ctx.kind === 'github') {
    const pr = await api<any>(ctx, `/repos/${ctx.path}/pulls`, {
      method: 'POST',
      body: { title: input.title, body: input.body, head: input.head, base: input.base, draft: input.draft }
    })
    return fromGithub(pr)
  }
  const mr = await api<any>(ctx, `/projects/${gid(ctx)}/merge_requests`, {
    method: 'POST',
    body: {
      title: input.draft && !/^draft:/i.test(input.title) ? `Draft: ${input.title}` : input.title,
      description: input.body,
      source_branch: input.head,
      target_branch: input.base,
      remove_source_branch: false
    }
  })
  return fromGitlab(mr)
}

export async function defaultBranch(repo: string, remote: string): Promise<string | null> {
  // Ask git first (works offline), then the API.
  try {
    const ref = await git.run(repo, ['symbolic-ref', '--short', `refs/remotes/${remote}/HEAD`])
    return ref.trim().slice(remote.length + 1) || null
  } catch {
    /* not set locally */
  }
  try {
    const ctx = await providerFor(repo, remote)
    const info = await api<any>(ctx, ctx.kind === 'github' ? `/repos/${ctx.path}` : `/projects/${gid(ctx)}`)
    return info.default_branch ?? null
  } catch {
    return null
  }
}

export async function checkoutPullRequest(repo: string, remote: string, pr: PullRequest): Promise<string> {
  const ctx = await providerFor(repo, remote)
  const mode = prefs().autoStash
  if (!pr.fromFork) {
    await git.fetch(repo, remote, false)
    return git.checkoutRemoteBranch(repo, `${remote}/${pr.sourceBranch}`, pr.sourceBranch, mode)
  }
  const local = `pr/${pr.number}`
  const src = ctx.kind === 'github' ? `refs/pull/${pr.number}/head` : `refs/merge-requests/${pr.number}/head`
  return git.fetchAndCheckout(repo, remote, src, local, mode)
}

/** Merge a PR/MR on the server (like GitKraken's "Merge pull request"). */
export async function mergePullRequest(
  repo: string,
  remote: string,
  pr: PullRequest,
  method: MergeMethod,
  deleteBranch: boolean
): Promise<string> {
  const ctx = await providerFor(repo, remote)
  if (!ctx.token) throw new Error(`Add an access token for ${ctx.host} in Accounts to merge.`)
  if (ctx.kind === 'github') {
    const r = await api<any>(ctx, `/repos/${ctx.path}/pulls/${pr.number}/merge`, {
      method: 'PUT',
      body: { merge_method: method }
    })
    if (deleteBranch && !pr.fromFork) {
      await api(ctx, `/repos/${ctx.path}/git/refs/heads/${encodeURIComponent(pr.sourceBranch).replace(/%2F/g, '/')}`, {
        method: 'DELETE'
      }).catch(() => {})
    }
    await git.fetch(repo, remote, true).catch(() => {})
    return r?.message ?? `Merged #${pr.number}`
  }
  if (method === 'rebase') {
    await api(ctx, `/projects/${gid(ctx)}/merge_requests/${pr.number}/rebase`, { method: 'PUT' })
    throw new Error('GitLab started rebasing the MR on the server. Wait a moment, then merge again with "merge".')
  }
  await api<any>(ctx, `/projects/${gid(ctx)}/merge_requests/${pr.number}/merge`, {
    method: 'PUT',
    body: { squash: method === 'squash', should_remove_source_branch: deleteBranch }
  })
  await git.fetch(repo, remote, true).catch(() => {})
  return `Merged !${pr.number}`
}

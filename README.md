# Squidgit

A small, free Git GUI in the spirit of GitKraken. Built with Electron, React and TypeScript, it calls your installed `git` directly.

## Features

- **Commit graph**: every branch, remote and tag, with coloured lanes. Search by message, author, SHA or ref. Right-click a commit to check it out, branch, tag, cherry-pick, revert, merge, rebase or reset.
- **Stage and commit**: stage or unstage whole files, single hunks, or **individual lines** (click lines; Shift-click selects a range). Discard by file, hunk or line. Amend the last commit. `Ctrl/⌘+Enter` commits.
- **Branches**: check out (double-click), create, rename, delete, merge, rebase, set upstream. Ahead/behind counts are shown.
- **Conflicts**: a banner offers Continue and Abort. For each file you can take ours or theirs, or mark it resolved.
- **Multiple remotes**: add, edit, rename and remove remotes. Fetch all or one remote, pull or push to any remote, and force-push with lease.
- **Pull requests**: list, create and check out GitHub PRs and GitLab MRs. Self-hosted GitLab and GitHub Enterprise also work. Fork PRs are fetched as `pr/<n>`.
- Stash (save / pop / apply / drop), tags (create / push / delete), clone, init, and recent repositories.

## Requirements

- [Node.js](https://nodejs.org) 20 or newer
- Git 2.30 or newer on your PATH

## Run it

```bash
npm install
npm run dev        # starts the app with hot reload
```

## Build an installer

Build each platform on that platform:

```bash
npm run dist:mac   # on a Mac     → release/Squidgit-x.y.z-arm64.dmg (+ x64)
npm run dist:win   # on Windows   → release/Squidgit Setup x.y.z.exe
```

The builds are unsigned. On macOS, the first time you open the app, right-click it and choose **Open**, or run `xattr -cr /Applications/Squidgit.app`. On Windows, SmartScreen shows a warning: click **More info**, then **Run anyway**.

## Pull request setup

Open **⚙ Accounts** and add a personal access token:

| Host | Token |
|---|---|
| GitHub | classic token with `repo` scope, or a fine-grained token with *Pull requests: read & write* |
| GitLab (gitlab.com or your company's server) | token with `api` scope; set **Host** to your server, e.g. `gitlab.mycompany.co.th` |

Tokens are encrypted with the OS keychain (`safeStorage`) and are used only for the PR/MR API. Push, pull and fetch keep using your normal git credentials: SSH keys, or the macOS Keychain / Git Credential Manager on Windows.

## Shortcuts

| Key | Action |
|---|---|
| `Ctrl/⌘ + Enter` | Commit |
| `Ctrl/⌘ + R` | Refresh |
| `Esc` | Close diff |
| Double-click branch | Check out |
| Right-click anything | Context menu |

## Project layout

```
src/main/git.ts        git CLI wrapper (no shell, args passed safely)
src/main/providers.ts  GitHub / GitLab REST APIs
src/main/settings.ts   recent repos + encrypted tokens
src/main/index.ts      Electron window + IPC
src/shared/graph.ts    commit-graph lane layout
src/shared/diff.ts     diff parser + hunk/line patch builder
src/renderer/          React UI
tests/                 node:test suite (runs real git in temp repos)
```

`npm test` runs the git-layer tests. `npm run typecheck` checks types.

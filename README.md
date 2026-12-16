# Squidgit

<img src="build/icon.png" width="96" alt="Squidgit app icon: a cute squid peeking over a code window">

A small, free Git GUI in the spirit of GitKraken. Built with Electron, React and TypeScript, it calls your installed `git` directly.

## Features

- **Commit graph**: every branch, remote and tag, with coloured lanes. Search by message, author, SHA or ref. Right-click a commit to check it out, branch, tag, cherry-pick, revert, merge, rebase or reset.
- **Stage and commit**: stage or unstage whole files, single hunks, or **individual lines** (click lines; Shift-click selects a range). Discard by file, hunk or line. Amend the last commit. `Ctrl/⌘+Enter` commits.
- **Branches**: check out (double-click), create, rename, delete, merge, rebase, set upstream. Ahead/behind counts are shown.
- **Conflicts**: a banner offers Continue and Abort. The merge editor shows each conflict with A (current) and B (incoming) side by side: pick a side, both, or single lines, edit the result, then save and mark it resolved. "Open in editor" jumps to the conflict line in VS Code, Cursor or your editor.
- **Submodules**: clone with submodules, see each one's state in the sidebar, review a submodule change as a list of commits, and keep submodules in step after checkout and pull.
- **Project files**: browse every file in the working copy or at any commit, with history and blame.
- **Clear progress** for fetch, pull, push and clone, and automatic updates.
- **Multiple remotes**: add, edit, rename and remove remotes. Fetch all or one remote, pull or push to any remote, and force-push with lease.
- **Pull requests**: list, create and check out GitHub PRs and GitLab MRs. Self-hosted GitLab and GitHub Enterprise also work. Fork PRs are fetched as `pr/<n>`.
- **Multiple accounts**: add as many accounts as you like, even several for the same host (for example a personal and a work GitHub). Each account can have a token (for HTTPS and the PR/MR API), an SSH key, and a commit name/email. Each repo picks one account per host: click the chip next to a remote.
- **Clone**: creates the destination folder for you (optionally `…/host/owner/repo`) and uses the account you pick.
- **Auto-stash on branch switch**, GitKraken style. Under Settings → Preferences, *carry* brings your changes to the new branch and *keep* parks them on the old branch and restores them when you come back. Pull, merge and rebase use `--autostash`.
- **Worktrees**: list, create (new, local or remote branch), open, lock, remove and prune. Branches checked out in another worktree are marked with ⧉ and open that worktree instead of failing.
- **Multi-select commits** (Ctrl/⌘-click, Shift-click) to cherry-pick or revert several at once. You can reset the current branch (soft/mixed/hard), reset *another* branch to any commit, or reset to upstream.
- **Merge pull requests** from the app: merge, squash or rebase, and optionally delete the source branch.
- **Detective mode** (🔍): file history across renames, blame (at any commit), and "find the commits that added or removed this text" (`git log -S`), optionally limited to a path.
- **Tabs**: keep many repos open. Background tabs stop polling and refresh when you switch back, and tabs are restored on the next launch. Shortcuts: `Ctrl/⌘+T` new tab, `Ctrl/⌘+W` close, `Ctrl+Tab` next, `Ctrl/⌘+1…9` jump. Drag tabs to reorder; middle-click closes.
- **Workspaces**: named groups of repos (for example one per client) on the Home tab, with a live status table (branch, ahead/behind, changes, conflicts, stashes, last commit), **Open all** as tabs, and **Fetch all**.
- **WSL2 repos (Windows)**: open `\\wsl.localhost\<distro>\…` (or use **🐧 Open WSL repo**). Git runs *inside* the distro through `wsl.exe`, so it's fast and uses your Linux git config, SSH keys and file modes, with no "dubious ownership" errors and no fake CRLF/chmod changes. Paths are translated both ways, so worktrees, blame and history all work. Clone can target a WSL distro directly. Accounts work there too: tokens are forwarded with `WSLENV`, and each account can have a separate *SSH key inside WSL*.
- **Friendly layout**: title bar with tabs and a global search (`Ctrl/⌘+K`) for branches, commits and files; a sidebar with repo/branch pickers and Changes · Branches · Tags · Remotes · Stashes · Worktrees; an icon toolbar; Commits/Changes tabs; author avatars and an inline diff preview.
- **Undo / redo** (`Ctrl/⌘+Z`, `Ctrl/⌘+Shift+Z`): commit (changes come back staged), checkout, create/delete/rename branch, merge, rebase, cherry-pick, revert, pull, reset (a hard reset brings back your uncommitted work) and discard (files come back). It warns before undoing commits that are already pushed, and refuses while a merge or rebase is in progress.
- **Drag-and-drop branches**: drag a branch pill (graph or sidebar) onto another branch to merge or rebase, or onto a commit to rebase or move the branch there. Each drop is a single undo step.
- **Who committed, at a glance**: every commit in the graph shows its author's photo (Gravatar, or GitHub for `users.noreply.github.com` emails) or coloured initials. Each person in a repo gets their own colour. Photos are cached for a week and can be turned off in Settings → Preferences.
- **Pastel look**: pastel light (default) and pastel dark themes, or match your system (Settings → Preferences), with rounded Nunito/Fredoka type and the squid mascot.
- Stash (save / pop / apply / drop), tags (create / push / delete), init, and recent repositories.



See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## Requirements

- [Node.js](https://nodejs.org) 20 or newer
- Git 2.30 or newer on your PATH

## Run it

```bash
npm install
npm run dev        # starts the app with hot reload
```

## Install

Download the latest version from **[Releases](https://github.com/X1ZERO/squidgit/releases/latest)**.

- **Windows:** run `Squidgit-x.y.z-win-x64.exe`. It installs for your user only (no admin rights needed) and adds a Start menu entry. If SmartScreen warns you (the app isn't code-signed yet), click **More info**, then **Run anyway**.
- **macOS:** open `Squidgit-x.y.z-mac-arm64.dmg` (Apple Silicon) or `-mac-x64.dmg` (Intel) and drag Squidgit to Applications. Until the app is signed by Apple, macOS may say it "is damaged" or "can't be opened". Run this once in Terminal:
  ```bash
  xattr -cr /Applications/Squidgit.app
  ```

**Updates:** Squidgit checks GitHub for new versions a few seconds after it starts, then every few hours (Settings → About). On Windows the update downloads in the background and a **Restart to update** button appears in the title bar. On macOS (until it's signed) you get a link to download the new version.

**Found a bug?** Settings → About → **Report a problem** opens a GitHub issue with your version and OS filled in.

## Releasing a new version (maintainers)

1. Update `version` in `package.json` and add a section for it at the top of `CHANGELOG.md`.
2. Commit, then tag and push:
   ```bash
   git tag v1.0.1 && git push && git push --tags
   ```
3. The **Release** workflow builds the Windows installer and both macOS disk images, uploads them with the update files (`latest.yml`, `latest-mac.yml`), takes the notes from `CHANGELOG.md`, and publishes the release. Installed apps pick it up automatically.

The tag must match `package.json`, or the workflow stops. Running the workflow by hand (Actions → Release → Run workflow) only builds the installers as downloadable artifacts.

### Code signing (optional, recommended)

Without signing, the builds work but show the warnings above. Add these repository secrets (Settings → Secrets and variables → Actions) and the workflow signs automatically:

| Platform | Secrets | Where from |
| --- | --- | --- |
| macOS | `MAC_CERT_P12_BASE64`, `MAC_CERT_PASSWORD` | "Developer ID Application" certificate exported as .p12, then base64 (`base64 -i cert.p12`) |
| macOS notarization | `APPLE_ID`, `APPLE_APP_PASSWORD`, `APPLE_TEAM_ID` | your Apple ID, an [app-specific password](https://account.apple.com), and your team ID |
| Windows | `WIN_CERT_PFX_BASE64`, `WIN_CERT_PASSWORD` | a code-signing certificate as .pfx, then base64 |

Signed macOS builds also update themselves in place, like Windows.

## Build an installer yourself

Build each platform on that platform:

```bash
npm run dist:mac   # on a Mac     → release/Squidgit-x.y.z-arm64.dmg (+ x64)
npm run dist:win   # on Windows   → release/Squidgit-x.y.z-win-x64.exe
```

The builds are unsigned. On macOS, the first time you open the app, right-click it and choose **Open**, or run `xattr -cr /Applications/Squidgit.app`. On Windows, SmartScreen shows a warning: click **More info**, then **Run anyway**.

## Accounts and pull requests

Open **⚙ Settings → Accounts → Add account**. HTTPS remotes use the token; `git@…` remotes use the SSH key you set (with `IdentitiesOnly`, so the right user is picked even with several keys). Tokens go to git as a host-scoped auth header through environment variables. They never land in `.git/config` or the process list.

| Host | Token |
|---|---|
| GitHub | classic token with `repo` scope, or a fine-grained token with *Pull requests: read & write* |
| GitLab (gitlab.com or your company's server) | token with `api` scope; set **Host** to your server, e.g. `gitlab.mycompany.co.th` |

Tokens are encrypted with the OS keychain (`safeStorage`) and are used only for the PR/MR API. Push, pull and fetch keep using your normal git credentials: SSH keys, or the macOS Keychain / Git Credential Manager on Windows.

## WSL2 notes

- Install git inside the distro (`sudo apt install git`). Squidgit tells you if it's missing.
- For SSH remotes, set **SSH key inside WSL** on the account (for example `~/.ssh/id_ed25519_work`). Keys on `/mnt/c` usually have permissions too open for ssh.
- WSL repos in your recent list don't wake the distro until you open them.

## Shortcuts

| Key | Action |
|---|---|
| `Ctrl/⌘ + T` / `W` | New tab / close tab |
| `Ctrl + Tab`, `Ctrl/⌘ + 1…9` | Switch tabs |
| `Ctrl/⌘ + Z` / `Ctrl/⌘ + Shift + Z` | Undo / redo |
| `Ctrl/⌘ + K` | Search commits, branches, files |
| `Ctrl/⌘ + Enter` | Commit |
| `Ctrl/⌘ + R` | Refresh |
| `Esc` | Close diff |
| Double-click branch | Check out |
| Right-click anything | Context menu |

## Project layout

```
src/main/git.ts        git CLI wrapper (no shell, args passed safely)
src/main/providers.ts  GitHub / GitLab REST APIs
src/main/settings.ts   recent repos, accounts (encrypted), prefs
src/main/auth.ts       per-repo credentials for git network commands
src/main/history.ts    undo / redo (snapshots of HEAD and branches around each action)
src/main/index.ts      Electron window + IPC
src/shared/graph.ts    commit-graph lane layout
src/shared/diff.ts     diff parser + hunk/line patch builder
src/shared/wsl.ts      WSL path translation
src/renderer/          React UI (FileHistory.tsx = detective mode)
tests/                 node:test suite (real git in temp repos; fake-wsl.mjs emulates wsl.exe)
```

`npm test` runs the git-layer tests. `npm run typecheck` checks types.

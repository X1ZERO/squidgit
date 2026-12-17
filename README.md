# Squidgit

<img src="src-tauri/icons/icon.png" width="96" alt="Squidgit app icon: a cute squid peeking over a code window">

A small, free Git GUI in the spirit of GitKraken. Built with [Tauri 2](https://tauri.app) (a Rust backend), React and TypeScript, it calls your installed `git` directly.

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

- [Node.js](https://nodejs.org) 22 or newer
- [Rust](https://rustup.rs) (stable)
- Git 2.30 or newer on your PATH
- Linux only (for development): `sudo apt install build-essential pkg-config libssl-dev libwebkit2gtk-4.1-dev librsvg2-dev`

## Run it

```bash
npm install
npm run dev        # starts the app with hot reload for the UI
```

## Install

Download the latest version from **[Releases](https://github.com/X1ZERO/squidgit/releases/latest)**.

- **Windows:** run `Squidgit_x.y.z_x64-setup.exe`. It installs for your user only (no admin rights needed) and adds a Start menu entry. If SmartScreen warns you (the app isn't code-signed yet), click **More info**, then **Run anyway**.
- **macOS:** open `Squidgit_x.y.z_aarch64.dmg` (Apple Silicon) or `Squidgit_x.y.z_x64.dmg` (Intel) and drag Squidgit to Applications. Until the app is signed by Apple, macOS may say it "is damaged" or "can't be opened". Run this once in Terminal:
  ```bash
  xattr -cr /Applications/Squidgit.app
  ```
- **Coming from 1.x:** 1.x updates itself to 2.0 like any other update (on Windows, 2.0 then removes the old 1.x files). Recent repos, workspaces, tabs and preferences carry over; add your access tokens again in Settings → Accounts.

**Updates:** Squidgit checks GitHub for new versions a few seconds after it starts, then every few hours (Settings → About). The update downloads in the background, is checked against the project's signing key, and a **Restart to update** button appears in the title bar. On macOS, if Squidgit can't replace itself (for example when run from the disk image), you get a link to download the new version instead.

**Found a bug?** Settings → About → **Report a problem** opens a GitHub issue with your version and OS filled in.

## Releasing a new version (maintainers)

1. Set the new `version` in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json`, and add a section for it at the top of `CHANGELOG.md`.
2. Commit, push, and when the push has succeeded, tag and push the tag:
   ```bash
   git push && git tag v2.0.1 && git push origin v2.0.1
   ```
3. The **Release** workflow runs every test (including the app tests), builds the Windows installer and both macOS disk images with their signed update bundles, writes `latest.json`, takes the notes from `CHANGELOG.md`, and publishes the release. Installed apps pick it up automatically.

The tag must match `src-tauri/tauri.conf.json`, or the workflow stops. Running the workflow by hand (Actions → Release → Run workflow) only tests and builds the installers as downloadable artifacts.

The workflow needs the repository secret `TAURI_SIGNING_PRIVATE_KEY`: the updater key, whose public half is in `src-tauri/tauri.conf.json`. Installed apps accept only updates signed with it, so keep a backup. Apple and Windows code signing are not set up yet.

## Build an installer yourself

Build each platform on that platform:

```bash
npm run build      # → src-tauri/target/release/bundle/ (dmg on macOS, nsis on Windows)
```

The builds are unsigned. On macOS, the first time you open the app, right-click it and choose **Open**, or run `xattr -cr /Applications/Squidgit.app`. On Windows, SmartScreen shows a warning: click **More info**, then **Run anyway**.

## Accounts and pull requests

Open **⚙ Settings → Accounts → Add account**. HTTPS remotes use the token; `git@…` remotes use the SSH key you set (with `IdentitiesOnly`, so the right user is picked even with several keys). Tokens go to git as a host-scoped auth header through environment variables. They never land in `.git/config` or the process list.

| Host | Token |
|---|---|
| GitHub | classic token with `repo` scope, or a fine-grained token with *Pull requests: read & write* |
| GitLab (gitlab.com or your company's server) | token with `api` scope; set **Host** to your server, e.g. `gitlab.mycompany.co.th` |

Tokens are kept in the macOS Keychain or Windows Credential Manager (on Linux, in the settings file) and are used only for the PR/MR API. Push, pull and fetch keep using your normal git credentials: SSH keys, or the macOS Keychain / Git Credential Manager on Windows.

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
src-tauri/src/git.rs        git CLI wrapper (no shell, args passed safely)
src-tauri/src/providers.rs  GitHub / GitLab REST APIs
src-tauri/src/settings.rs   recent repos, accounts (tokens in the OS keychain), prefs
src-tauri/src/auth.rs       per-repo credentials for git network commands
src-tauri/src/history.rs    undo / redo (snapshots of HEAD and branches around each action)
src-tauri/src/api.rs        every call the UI makes (src/shared/api.ts)
src-tauri/src/window.rs     window, zoom, macOS menu;  updater.rs: auto-update
src-tauri/src/paths.rs      WSL path translation
src/shared/graph.ts         commit-graph lane layout
src/shared/diff.ts          diff parser + hunk/line patch builder
src/renderer/               React UI (FileHistory.tsx = detective mode)
tests/                      node:test suite (real git in temp repos, run against the Rust backend;
                            fake-wsl.mjs emulates wsl.exe); tests/e2e: app tests over WebDriver
```

`npm test` runs the git-layer and UI-logic tests (it builds the Rust test bridge first), `cd src-tauri && cargo test` the Rust unit tests, and `npm run test:e2e` the app tests (Linux and Windows; needs `cargo install tauri-driver`, plus `webkit2gtk-driver` on Linux). `npm run typecheck` checks types.

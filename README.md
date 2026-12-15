# Squidgit

<img src="build/icon.png" width="96" alt="Squidgit app icon: a cute squid peeking over a code window">

A small, free Git GUI in the spirit of GitKraken. Built with Electron, React and TypeScript, it calls your installed `git` directly.

## Features

- **Commit graph**: every branch, remote and tag, with coloured lanes. Search by message, author, SHA or ref. Right-click a commit to check it out, branch, tag, cherry-pick, revert, merge, rebase or reset.
- **Stage and commit**: stage or unstage whole files, single hunks, or **individual lines** (click lines; Shift-click selects a range). Discard by file, hunk or line. Amend the last commit. `Ctrl/⌘+Enter` commits.
- **Branches**: check out (double-click), create, rename, delete, merge, rebase, set upstream. Ahead/behind counts are shown.
- **Conflicts**: a banner offers Continue and Abort. For each file you can take ours or theirs, or mark it resolved.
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


### 0.9.1
- Clear progress: a floating card with an animated squid shows what's running, git's real progress for fetch/pull/push/clone (e.g. "Downloading · 57%"), and elapsed time. The busy toolbar button is highlighted and other git buttons wait until it finishes.
- Opening a repo shows a proper loading screen.
- After a checkout (double-click, menu, PR, or even the terminal) the graph jumps to the new HEAD and flashes the row.
- Single-click a branch or tag in the sidebar to jump to its commit. If it's older than the loaded history, more history loads automatically.

### Merge editor (0.9.0)
- Click a file under **Conflicts** to open the merge editor: each conflict shows **A** (current) and **B** (incoming) next to each other.
- Per conflict: use A, B, A + B, B + A, the common base, or none, or tick single lines from either side.
- The **Result** box is editable: type your own fix right in the app (Tab inserts a tab).
- Prev/next conflict, "x of y left", All A / All B, Start over (puts the original conflict back), Save, and **Save & mark resolved**, which stages the file and jumps to the next conflicted file.
- Labels follow the operation (merge, rebase, cherry-pick, revert), so during a rebase B is "your commit".
- Changed/deleted and binary conflicts get Keep A / Keep B / Delete instead.
- **Open in editor**: set your editor in Settings (e.g. `code`, `cursor`); VS Code and Cursor open at the conflict line. Edits made there are picked up when you come back to Squidgit.

### 0.8.1
- Commit graph uses date order, so busy repos with many merges (e.g. a long-lived `uat` branch) stay compact instead of spreading across dozens of lanes.
- The graph stays inside its own column; lanes past the edge show as a coloured dot at the edge.
- Resize columns by dragging the dividers in the header (Graph, Author, Date, SHA). Double-click a divider to reset. Widths are remembered.
- Zoom: Ctrl/⌘ + `+` / `-`, and Ctrl/⌘ + `0` to reset. Zoom is remembered.
- Code with tab indentation no longer pushes lines off to the right in previews.

### Project files (0.8.0)
- **Sidebar → Files**: the whole working copy as a folder tree, not only changed files. Changed files get a status letter, folders show how many changes they contain, and "Changed" filters to just those.
- Click a file to read it with line numbers and code colours; changed files open their diff. Every file has History and Blame.
- **Commit details → All files**: browse the full project as it was at that commit and open any file at that version.
- Type in "Find in N files…" to jump to any file by name.

## Requirements

- [Node.js](https://nodejs.org) 20 or newer
- Git 2.30 or newer on your PATH

## Run it

```bash
npm install
npm run dev        # starts the app with hot reload
```

## Install the prebuilt app

- **macOS**: unzip `Squidgit-…-mac-arm64.zip` (Apple Silicon) or `…-mac-x64.zip` (Intel) and drag `Squidgit.app` to Applications. It isn't signed, so run this once in Terminal:
  ```bash
  xattr -cr /Applications/Squidgit.app && codesign --force --deep -s - /Applications/Squidgit.app
  ```
- **Windows**: unzip `Squidgit-…-win-x64.zip` anywhere and run `Squidgit.exe`. On the SmartScreen warning, click *More info*, then *Run anyway*.

For proper installers (`.dmg` and Windows `Setup.exe`), push this repo to GitHub and run the **Build installers** workflow (Actions tab), or push a tag like `v0.2.0`. The installers are attached to the release.

## Build an installer yourself

Build each platform on that platform:

```bash
npm run dist:mac   # on a Mac     → release/Squidgit-x.y.z-arm64.dmg (+ x64)
npm run dist:win   # on Windows   → release/Squidgit Setup x.y.z.exe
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

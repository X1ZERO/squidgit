# Changelog

All notable changes to Squidgit. Versions follow [semantic versioning](https://semver.org).

## [2.0.4] - 2026-12-22

### Fixes
- Windows: tabs can be dragged to reorder them again, and branches can be dragged onto other branches to merge or rebase. Since 2.0, Windows ignored these drags.

### Changes
- Dragging a tab shows where it will go: the tab fades while you move it, and a bar marks the gap it will drop into.
- Merging always makes a merge commit, even when a fast-forward would do, so the history shows where each branch came in. Its message names both sides, as GitKraken does: "Merge branch 'feature/login' into main" (or "remote-tracking branch", "tag", "commit"). The "--no-ff" checkbox and the extra "(merge commit)" drag-and-drop item are gone.
- Notifications all have the same width, so several at once line up in a tidy column.

## [2.0.3] - 2026-12-18

### Fixes
- Notifications look tidier: the coloured bar on the left is straight (it was bent by the rounded corners), with a little more room for the text.
- Notifications say what was done ("Fetched all remotes", "Pulled") instead of just "Done" when git has nothing else to report.

## [2.0.2] - 2026-12-18

### Fixes
- **Windows: automatic updates work.** 2.0.0 and 2.0.1 didn't recognise their own installation folder, so they never checked for updates. If you're on 2.0.0 or 2.0.1 on Windows, download and run this version's installer once; later updates are automatic. (macOS, and 1.x on either system, update as usual.)

## [2.0.1] - 2026-12-18

### Fixes
- The window title (and the taskbar or Dock entry) shows the open repo and branch again, as in 1.x.

## [2.0.0] - 2026-12-18

Squidgit now runs on [Tauri 2](https://tauri.app) instead of Electron. The UI is the same; everything behind it (git, accounts, undo, pull requests, updates) was rewritten in Rust.

### Updating from 1.x
- **1.x updates itself to 2.0** like any other update. On Windows, 2.0 removes the old 1.x files the first time it starts. Recent repos, workspaces, tabs and preferences carry over.
- **Add your access tokens again** (Settings → Accounts). 1.x encrypted them in a way 2.0 can't read. Accounts, SSH keys and commit identities are kept; only the tokens need re-entering. Tokens are now kept in the macOS Keychain or Windows Credential Manager.

### Changes
- Updates are signed and checked before they install, on Windows and macOS alike.
- Installer names changed: `Squidgit_2.0.0_x64-setup.exe`, `Squidgit_2.0.0_aarch64.dmg`, `Squidgit_2.0.0_x64.dmg`.
- Settings → About shows the Tauri version instead of the Electron version.

### Quality
- The git tests now check the Rust code the app ships, and the app tests drive the real app over WebDriver before every release (on Linux; macOS has no WebDriver).

## [1.1.4] - 2026-12-17

### Fixes
- **Show author photos** works when you switch it back on. Before, photos stayed as initials until Squidgit restarted.

### Quality
- New automated app tests (`npm run test:e2e`) open Squidgit on a test repo and check menus, dialogs, staging, the sidebar divider, the commit graph and every setting. Each release now runs them on macOS and Windows before anything is built.

## [1.1.3] - 2026-12-17

### New
- **Custom colours:** Settings → Preferences → Colors. Pick a preset (Lavender, Ocean, Mint, Peach, Rose, Graphite) or your own accent, background, panel and text colours. They work with every theme.
- **macOS updates itself** without code signing: Squidgit downloads and checks the update, then swaps it in when you click *Restart to update*. If you're on 1.1.2 or older, download this version by hand once; later updates are automatic.

### Fixes
- Commit graph avatars are no longer cut off at the left edge, and are a little smaller.

## [1.1.2] - 2026-12-17

### Changes
- **Resizable sidebar:** drag the bar under the section menu (Changes … Settings) to give the branch list more or less room. The height is remembered; double-click the bar to reset.
- The sidebar **mascot** is now a faint background behind the list instead of taking up space at the bottom.
- **macOS:** the close / minimize / zoom buttons appear only when you move the pointer to the top-left corner, so the logo and tabs start at the edge of the window.

## [1.1.1] - 2026-12-17

### Fixes
- The **branch picker** under Repository opens its menu again (it closed on the same click).
- **Dialogs close with Escape** wherever focus is, and focus starts inside them. The New worktree dialog no longer leaves the app stuck behind it.
- **Settings** and **Clone** close with Escape too.
- **Notifications** pop up at the bottom center, in plain sight, instead of covering the Commit button.

## [1.1.0] - 2026-12-17

### Submodules (sub repos)
- **Clone** downloads submodules too (untick "Include submodules" to skip).
- **Submodules** section in the sidebar shows every sub repo and its state: up to date, *moved*, *not set up*, or *changes* inside. Double-click to open one in its own tab, or to download it if it isn't set up. Right-click for Initialize, Update, Show in folder, Copy path or URL.
- A changed submodule shows as **"moved from `abc1234` → `def5678`"** with the list of new commits (or commits left behind), instead of a one-line text diff. Stage it to record the new commit, or Reset to go back. This works in Changes and in commit details.
- **Submodules follow along** after checkout, pull, merge, rebase, reset, undo and redo. Turn this off in Settings → Preferences → Submodules.
- Discarding a submodule change resets it to the recorded commit. It never deletes the submodule's files.

### Code viewer
- **Find in file:** Ctrl/⌘ F, Enter / Shift+Enter to step through matches, match case and regex toggles.
- **File-type icons** in the project files tree, the code viewer and global search.

## [1.0.0] - 2026-12-15

First official release. 🦑

### Highlights
- **Commit graph** with author avatars, branch and tag labels, resizable columns and fast scrolling through large histories.
- **Stage and commit** whole files, hunks or single lines.
- **Branches:** checkout, create, rename, delete, merge, rebase, cherry-pick, revert, reset. Drag a branch onto another to merge or rebase.
- **Undo / redo** for local operations (Ctrl/⌘ Z, Ctrl/⌘ Shift Z).
- **Merge editor** for conflicts: pick A, B or both, or single lines, then edit the result in place. "Open in editor" for VS Code, Cursor and others.
- **GitHub and GitLab pull requests:** list, create, check out and merge.
- **Multiple accounts and remotes**, tokens kept in the OS keychain. SSH keys supported.
- **Auto-stash** on branch switch, **worktrees**, **WSL2 repos** on Windows.
- **Detective mode:** file history, blame, and searching for when text was added or removed.
- **Project files** browser for the working copy and any commit.
- Repo tabs, workspaces, global search (Ctrl/⌘ K).
- **Three themes:** Pastel light, Pastel dark and Dark (neutral charcoal), or match your system. Pick one from the moon/sun button in the title bar or in Settings.
- **Zoom** with Ctrl + / − / 0 (⌘ on macOS). It works with any keyboard layout, including Thai, and the level is remembered.

### New in this release
- **Automatic updates** from GitHub Releases (Settings → About). On Windows updates download in the background, then "Restart to update". macOS builds without an Apple signature show a download link instead.
- **Report a problem** (Settings → About) opens a GitHub issue with your version and OS filled in.
- Proper Windows installer (Start menu and uninstaller) and macOS disk images.

## [0.9.1] - 2026-12-15
- Clear progress card for fetch, pull, push and clone with real percentages.
- The graph jumps to the branch after checkout. Single-click a branch or tag to jump to it.

## [0.9.0] - 2026-12-11
- Merge editor for conflicts. Open in editor.

## [0.8.1] - 2026-12-11
- Compact date-ordered graph, resizable columns, zoom shortcuts.

## [0.8.0] - 2026-12-11
- Project files browser.

## [0.7.0] - 2026-12-10
- Undo / redo, drag-and-drop merge and rebase.

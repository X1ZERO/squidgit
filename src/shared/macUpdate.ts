/**
 * Self-update for unsigned macOS builds (pure parts, unit-tested).
 * Squirrel.Mac only installs Developer ID signed apps, so Squidgit downloads the release
 * zip itself, checks it against latest-mac.yml and swaps the app bundle on restart.
 */

/** One file entry of latest-mac.yml, as electron-updater reports it. */
export interface UpdateFile {
  url: string
  sha512: string
  size?: number
}

/** The zip built for this Mac's architecture ("arm64" or "x64"). */
export function pickMacZip(files: UpdateFile[], arch: string): UpdateFile | null {
  const zips = files.filter((f) => /\.zip$/i.test(f.url))
  return zips.find((f) => new RegExp(`-mac-${arch}\\.zip$`, 'i').test(f.url)) ?? null
}

/** Download URL of a release asset. */
export function assetUrl(repoUrl: string, version: string, file: string): string {
  return `${repoUrl}/releases/download/v${version}/${encodeURIComponent(file)}`
}

/** The .app bundle that contains this executable, e.g. /Applications/Squidgit.app. */
export function appBundleOf(exe: string): string | null {
  const m = /^(.*?\.app)\/Contents\/MacOS\/[^/]+$/.exec(exe)
  return m ? m[1] : null
}

/** Apps run from a disk image or quarantined in place (App Translocation) can't replace themselves. */
export function canReplaceInPlace(bundle: string): boolean {
  return !bundle.startsWith('/Volumes/') && !bundle.includes('/AppTranslocation/')
}

/**
 * Shell script that waits for the running app to quit, swaps in the new bundle (putting the
 * old one back if the move fails) and starts the new version.
 * Arguments: $1 pid of the running app, $2 installed bundle, $3 new bundle, $4 staging dir.
 */
export const SWAP_SCRIPT = `
pid="$1"; app="$2"; new="$3"; stage="$4"
for i in $(seq 1 300); do kill -0 "$pid" 2>/dev/null || break; sleep 0.2; done
old="$stage/previous.app"
if mv "$app" "$old"; then
  if ! mv "$new" "$app"; then mv "$old" "$app"; fi
fi
xattr -dr com.apple.quarantine "$app" 2>/dev/null
open "$app"
rm -rf "$stage"
`

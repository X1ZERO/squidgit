import {
  File,
  FileArchive,
  FileBox,
  FileBraces,
  FileCode,
  FileCog,
  FileImage,
  FileKey,
  FileLock,
  FileMusic,
  FilePlay,
  FileTerminal,
  FileText,
  FileType,
  type LucideIcon
} from 'lucide-react'

type Kind = 'code' | 'web' | 'style' | 'data' | 'config' | 'shell' | 'doc' | 'image' | 'media' | 'audio' | 'archive' | 'font' | 'lock' | 'key' | 'binary' | 'other'

const ICONS: Record<Kind, LucideIcon> = {
  code: FileCode,
  web: FileCode,
  style: FileCode,
  data: FileBraces,
  config: FileCog,
  shell: FileTerminal,
  doc: FileText,
  image: FileImage,
  media: FilePlay,
  audio: FileMusic,
  archive: FileArchive,
  font: FileType,
  lock: FileLock,
  key: FileKey,
  binary: FileBox,
  other: File
}

const BY_EXT: Record<string, Kind> = {}
const add = (kind: Kind, exts: string) => exts.split(' ').forEach((e) => (BY_EXT[e] = kind))
add('code', 'ts tsx js jsx mjs cjs mts cts py rb go rs java kt kts scala swift m mm c h cc cpp cxx hpp hh cs fs vb php pl lua r dart ex exs erl hs clj elm zig nim sql gradle groovy')
add('web', 'html htm vue svelte astro xml xhtml ejs hbs pug')
add('style', 'css scss sass less styl')
add('data', 'json jsonc json5 yaml yml toml csv tsv ndjson graphql gql proto')
add('config', 'ini cfg conf env properties editorconfig')
add('shell', 'sh bash zsh fish ps1 psm1 bat cmd')
add('doc', 'md mdx markdown txt rst adoc tex log rtf pdf doc docx')
add('image', 'png jpg jpeg gif webp bmp ico icns svg tif tiff avif heic psd ai sketch fig')
add('media', 'mp4 mov avi mkv webm m4v')
add('audio', 'mp3 wav ogg flac m4a aac')
add('archive', 'zip tar gz tgz bz2 xz 7z rar jar war dmg iso')
add('font', 'ttf otf woff woff2 eot')
add('lock', 'lock')
add('key', 'pem key crt cer p12 pfx pub gpg asc')
add('binary', 'exe dll so dylib bin wasm o a class pyc node')

const BY_NAME: Record<string, Kind> = {
  dockerfile: 'config',
  makefile: 'config',
  license: 'doc',
  'package-lock.json': 'lock',
  'pnpm-lock.yaml': 'lock',
  'yarn.lock': 'lock',
  'cargo.lock': 'lock'
}

/** Category of a file, from its name or extension. */
export function fileKind(path: string): Kind {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  if (BY_NAME[name]) return BY_NAME[name]
  if (name.startsWith('.env')) return 'config'
  const dot = name.lastIndexOf('.')
  if (dot < 0) return 'other'
  // dotfiles with no known extension (.gitignore, .npmrc…) are config
  return BY_EXT[name.slice(dot + 1)] ?? (dot === 0 ? 'config' : 'other')
}

/** Lucide icon for a file, coloured by category (see .fi-* in styles.css). */
export function FileIcon({ path, size = 14, className = '' }: { path: string; size?: number; className?: string }) {
  const kind = fileKind(path)
  const Icon = ICONS[kind]
  return <Icon size={size} className={`fi fi-${kind} ${className}`} aria-hidden="true" />
}

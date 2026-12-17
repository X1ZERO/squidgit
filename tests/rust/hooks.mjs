// `node --import ./tests/rust/register.mjs`: imports of src/main/git.ts and history.ts get the
// Rust-backed stand-ins in tests/rust/ instead, except the stand-ins' own imports of the TS helpers.
const swaps = new Map(
  ['git', 'history'].map((m) => [new URL(`../../src/main/${m}.ts`, import.meta.url).href, new URL(`./${m}.ts`, import.meta.url).href])
)
const ours = new Set(swaps.values())

export async function resolve(specifier, context, next) {
  const r = await next(specifier, context)
  const swap = swaps.get(r.url)
  if (swap && !ours.has(context.parentURL)) return { ...r, url: swap }
  return r
}

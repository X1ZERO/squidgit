// `node --import ./tests/rust/register.mjs`: every import of src/main/git.ts gets the Rust
// bridge (tests/rust/git.ts) instead, except the bridge's own import of the TS helpers.
const target = new URL('../../src/main/git.ts', import.meta.url).href
const bridge = new URL('./git.ts', import.meta.url).href

export async function resolve(specifier, context, next) {
  const r = await next(specifier, context)
  if (r.url === target && context.parentURL !== bridge) return { ...r, url: bridge }
  return r
}

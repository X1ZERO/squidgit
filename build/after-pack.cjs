/**
 * electron-builder afterPack hook.
 * Puts the Squidgit icon and version info into Squidgit.exe. electron-builder
 * only does this with rcedit, which needs Windows (or Wine). This works on any OS.
 */
const fs = require('node:fs')
const path = require('node:path')
const ResEdit = require('resedit')

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return
  const productName = context.packager.appInfo.productFilename
  const exePath = path.join(context.appOutDir, `${productName}.exe`)
  const icoPath = path.join(context.packager.projectDir, 'build', 'icon.ico')
  const version = context.packager.appInfo.version

  const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true })
  const res = ResEdit.NtExecutableResource.from(exe)

  // icon: replace the main icon group (Electron's) with ours
  const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath))
  const groups = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)
  const target = groups[0] ?? { id: 1, lang: 1033 }
  ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
    res.entries,
    target.id,
    target.lang,
    iconFile.icons.map((i) => i.data)
  )

  // version info shown in Explorer → Properties → Details
  const [vi] = ResEdit.Resource.VersionInfo.fromEntries(res.entries)
  if (vi) {
    const parts = version.split('.').map((n) => parseInt(n, 10) || 0)
    vi.setFileVersion(parts[0], parts[1], parts[2], 0, 1033)
    vi.setProductVersion(parts[0], parts[1], parts[2], 0, 1033)
    vi.setStringValues(
      { lang: 1033, codepage: 1200 },
      {
        FileDescription: 'Squidgit',
        ProductName: 'Squidgit',
        CompanyName: 'Mez',
        OriginalFilename: `${productName}.exe`,
        InternalName: productName,
        LegalCopyright: `© ${new Date().getFullYear()} Mez`
      }
    )
    vi.outputToResourceEntries(res.entries)
  }

  res.outputResource(exe)
  fs.writeFileSync(exePath, Buffer.from(exe.generate()))
  console.log(`  • squidgit: set icon and version info on ${path.basename(exePath)}`)
}

const fs = require('fs'),
  path = require('path'),
  sharp = require('sharp'),
  { execFileSync } = require('child_process')
async function build() {
  fs.mkdirSync('ui', { recursive: true })
  require('./notices.cjs')
  await require('esbuild').build({
    entryPoints: ['src/App.jsx'],
    bundle: true,
    format: 'iife',
    outdir: 'ui',
    minify: true,
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    target: 'chrome142',
    legalComments: 'external'
  })
  fs.copyFileSync('src/index.html', 'ui/index.html')
  fs.copyFileSync('assets/brand.svg', 'ui/brand.svg')
  if (
    !fs.existsSync('assets/icon.icns') ||
    !fs.existsSync('assets/icon.ico') ||
    fs.statSync('assets/brand.svg').mtimeMs > fs.statSync('assets/icon.ico').mtimeMs
  ) {
    const d = 'assets/brand.iconset'
    fs.mkdirSync(d, { recursive: true })
    const files = []
    for (const s of [16, 32, 128, 256, 512])
      for (const z of [1, 2]) {
        const f = path.join(d, 'icon_' + s + 'x' + s + (z === 1 ? '' : '@2x') + '.png')
        await sharp('assets/brand.svg')
          .resize(s * z)
          .png()
          .toFile(f)
        if ([16, 32, 64, 128, 256].includes(s * z) && !files.some((x) => x[0] === s * z)) files.push([s * z, f])
      }
    fs.copyFileSync(path.join(d, 'icon_512x512@2x.png'), 'assets/icon.png')
    if (process.platform === 'darwin') execFileSync('iconutil', ['-c', 'icns', d, '-o', 'assets/icon.icns'])
    fs.writeFileSync('assets/icon.ico', await require('png-to-ico').default(files.map((x) => x[1])))
  }
}
build().catch((e) => {
  console.error(e)
  process.exit(1)
})

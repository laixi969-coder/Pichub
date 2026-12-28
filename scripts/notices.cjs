const fs = require('fs')
const path = require('path')
const names = ['react', 'react-dom', 'scheduler', 'lucide-react', 'three', 'sharp', 'exifr', 'music-metadata']
const packages = require('../package-lock.json').packages
const sections = [
  'PICHUB • Third-party notices\nElectron and Chromium notices are distributed with the runtime.'
]
for (const [key, pkg] of Object.entries(packages)) {
  if (!key) continue
  const name = key.split('node_modules/').pop()
  if (!names.includes(name) && (pkg.dev || !fs.existsSync(key))) continue
  const dir = path.resolve(key)
  const file = fs.readdirSync(dir).find((s) => /^licen[sc]e(\.md|\.txt)?$/i.test(s))
  sections.push(
    [
      name + ' ' + pkg.version + '   ' + (pkg.license || ''),
      file ? fs.readFileSync(path.join(dir, file), 'utf8') : ''
    ].join('\n')
  )
}
fs.writeFileSync('ui/THIRD_PARTY.txt', sections.join('\n\n-----------------------\n\n'))

const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const sharp = require('sharp')
const { analyze, transform } = require('../main/media.cjs')

async function dir(t) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'pichub-media-test-'))
  t.after(() => fs.rm(temp, { recursive: true, force: true }))
  return (name) => path.join(temp, name)
}

test('Image indexing reads visible colors and preserves orientation and metadata', async (t) => {
  const p = await dir(t)
  await sharp({ create: { width: 720, height: 360, channels: 3, background: '#fe0000' } })
    .withMetadata({ orientation: 6 })
    .withExif({ IFD0: { Make: 'PICHUB', Model: 'Test Camera' } })
    .jpeg()
    .toFile(p('shot.jpg'))
  const first = await analyze(p('shot.jpg'), p('Thumbs/first.jpg'), 'jpg')
  assert.deepEqual([first.width, first.height], [360, 720])
  assert.equal(first.meta.camera, 'Test Camera')
  assert.equal(first.thumb, true)
  const { width, height, format } = await sharp(p('Thumbs/first.jpg')).metadata()
  assert.deepEqual([width, height, format], [320, 640, 'jpeg'])
  assert.match(first.colors[0], /^#F[0-9A-F]0[0-9A-F]0[0-9A-F]$/)
  assert.match(first.phash, /^[0-9a-f]{16}$/)
  await transform(p('shot.jpg'), p('corrected.png'), { format: 'png', width: 120 })
  const fixed = await sharp(p('corrected.png')).metadata()
  assert.deepEqual([fixed.width, fixed.height], [120, 240])
})

test('Canvas, dHash-sized visual fingerprint, transparent pixels and transforms', async (t) => {
  const p = await dir(t)
  const svg = Buffer.from(
    '<svg width="200" height="100" xmlns="http://www.w3.org/2000/svg"><rect x="0" y="0" width="100" height="100" fill="#00aa44"/></svg>'
  )
  await sharp(svg).png().toFile(p('sample.png'))
  const result = await analyze(p('sample.png'), p('small.jpg'), 'png')
  assert.equal(result.colors[0], '#00AA44')
  await transform(p('sample.png'), p('flipped.webp'), {
    format: 'webp',
    flip: true,
    quality: 91,
    width: 150,
    height: 60
  })
  const flipped = await sharp(p('flipped.webp')).metadata()
  assert.deepEqual([flipped.width, flipped.height, flipped.format], [120, 60, 'webp'])
  const flipResult = await analyze(p('flipped.webp'), p('small2.jpg'), 'webp')
  assert.notEqual(flipResult.phash, result.phash)
  await transform(p('sample.png'), p('rotated.jpg'), { format: 'jpeg', rotate: 90, width: 40 })
  const rotated = await sharp(p('rotated.jpg')).metadata()
  assert.deepEqual([rotated.width, rotated.height], [40, 80])
  const saved = await fs.readFile(p('rotated.jpg'))
  await assert.rejects(transform(p('sample.png'), p('rotated.jpg'), {}), { code: 'EEXIST' })
  assert.deepEqual(saved, await fs.readFile(p('rotated.jpg')))
  await assert.rejects(transform(p('sample.png'), p('sample.png'), {}))
  await assert.rejects(transform(p('sample.png'), p('bad.webp'), { width: -9 }))
  await assert.rejects(transform(p('sample.png'), p('bad.webp'), { format: 'tiff' }))
})

test('Unknown files are indexable and audio duration is measured in seconds', async (t) => {
  const p = await dir(t)
  await fs.writeFile(p('empty.xyz'), 'unknown')
  const empty = await analyze(p('empty.xyz'), p('bad.jpg'), 'xyz')
  assert.equal(empty.thumb, false)
  const pcm = Buffer.alloc(8044)
  pcm.write('RIFF')
  pcm.writeUInt32LE(8036, 4)
  pcm.write('WAVEfmt ', 8)
  pcm.writeUInt32LE(16, 16)
  pcm.writeUInt16LE(1, 20)
  pcm.writeUInt16LE(1, 22)
  pcm.writeUInt32LE(8000, 24)
  pcm.writeUInt32LE(8000, 28)
  pcm.writeUInt16LE(1, 32)
  pcm.writeUInt16LE(8, 34)
  pcm.write('data', 36)
  pcm.writeUInt32LE(8000, 40)
  await fs.writeFile(p('silence.wav'), pcm)
  const wave = await analyze(p('silence.wav'), p('blank.jpg'), 'wav')
  assert.equal(wave.duration, 1)
  assert.equal(wave.meta.sampleRate, 8000)
})

async function swatches(t, name, pixel) {
  const p = await dir(t)
  const data = Buffer.alloc(64 * 64 * 4)
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) data.set(pixel(x, y), (64 * y + x) * 4)
  }
  await sharp(data, { raw: { width: 64, height: 64, channels: 4 } })
    .png()
    .toFile(p(name + '.png'))
  const result = await analyze(p(name + '.png'), p(name + '.jpg'), 'png')
  assert.ok(result.thumb)
  const weights = result.meta.colorWeights
  assert.equal(weights.length, result.colors.length)
  assert.ok(weights.every((v, i) => v > 0 && v <= 1 && (!i || weights[i - 1] >= v)))
  assert.ok(Math.abs(weights.reduce((a, b) => a + b, 0) - (weights.length ? 1 : 0)) < 1e-10)
  return result
}

test('Palette percentages account for near colors, transparent pixels and opacity', async (t) => {
  const near = await swatches(t, 'near', (x) =>
    x >= 48 ? [0, 0, 255, 255] : x >= 24 ? [255, 0, 0, 255] : [238, 0, 0, 255]
  )
  assert.deepEqual(near.meta.colorWeights, [0.75, 0.25])
  assert.equal(near.colors[1], '#0000FF')
  assert.equal(near.meta.grayscale, false)
  const alpha = await swatches(t, 'alpha', (x) =>
    x >= 40 ? [0, 0, 255, 128] : x >= 16 ? [0, 255, 0, 255] : [255, 0, 0, 0]
  )
  assert.deepEqual(alpha.colors, ['#00FF00', '#0000FF'])
  assert.ok(Math.abs(alpha.meta.colorWeights[0] - 255 / 383) < 1e-10)
  const empty = await swatches(t, 'empty', () => [255, 50, 120, 0])
  assert.deepEqual(empty.colors, [])
  assert.equal(empty.meta.grayscale, false)
  assert.equal(empty.phash, '')
})

test('Grayscale detection tolerates slight noise but preserves a visible color accent', async (t) => {
  const gray = await swatches(t, 'gray', (x) => [x * 4, x * 4 + 2, x * 4, 255])
  assert.equal(gray.meta.grayscale, true)
  assert.match(gray.phash, /^[0-9a-f]{16}$/)
  assert.equal(gray.colors.length, 6)
  const accent = await swatches(t, 'accent', (x) => (x < 4 ? [0, 255, 180, 255] : [90, 90, 90, 255]))
  assert.equal(accent.meta.grayscale, false)
})

test('Replacing a WebP at the same path updates dimensions and preview without a restart', async (t) => {
  const p = await dir(t)
  const original = p('source.webp')
  const preview = p('thumb.jpg')
  const make = (name, width, background) =>
    sharp({ create: { width, height: 95, channels: 3, background } })
      .webp()
      .toFile(name)
  await make(original, 120, '#ee0011')
  const before = await analyze(original, preview)
  assert.equal(before.width, 120)
  await make(p('replacement.webp'), 240, '#1133ee')
  await fs.rename(p('replacement.webp'), original)
  const after = await analyze(original, preview)
  assert.equal(after.width, 240)
  assert.notDeepEqual(after.colors, before.colors)
  assert.equal((await sharp(await fs.readFile(preview)).metadata()).width, 240)
  await fs.unlink(original)
})

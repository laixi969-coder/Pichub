'use strict'

const sharp = require('./image-engine.cjs')
const exifr = require('exifr')
const fs = require('node:fs/promises')
const path = require('node:path')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const exec = promisify(execFile)
const options = { limitInputPixels: 100_000_000, pages: 1, failOn: 'error' }
const movie = new Set('mp4 m4v mov mkv webm avi flv f4v mts m2ts ts mpg mpeg 3gp wmv'.split(' '))
const audio = new Set('mp3 ogg wav aac flac m4a aiff aif alac wma opus caf'.split(' '))
const photographic = new Set(
  'jpg jpeg jpe jfif png tif tiff heic heif avif webp dng nef cr2 arw orf'.split(' ')
)
const raster = new Set('jpg jpeg jpe jfif png tif tiff heic heif avif webp gif svg bmp jxl'.split(' '))
const native = new Set(
  'psd psb pdf ai eps sketch afdesign afphoto xd indd pages numbers key ppt pptx doc docx xls xlsx ttf otf ttc ico icns dng nef cr2 cr3 arw orf raf raw rw2 hdr exr glb usdz'.split(
    ' '
  )
)

function photoFields(tags = {}) {
  const list = tags.Keywords ?? tags.IPTCKeywords ?? []
  const keys = Array.isArray(list) ? list : [list]
  return {
    camera: tags.Model || tags.Make,
    make: tags.Make,
    lens: tags.LensModel,
    iso: Number(tags.ISO || tags.ISOSpeedRatings) || undefined,
    aperture: tags.FNumber,
    shutter: tags.ExposureTime,
    focalLength: tags.FocalLength,
    dateTaken: tags.DateTimeOriginal instanceof Date ? tags.DateTimeOriginal.toISOString() : undefined,
    iptc: keys
      .filter((x) => typeof x === 'string')
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 100)
  }
}

// Weighted by visible area. Ignore invisible RGB values, then merge nearby buckets.
function palette(rgba) {
  const bins = new Map()
  let visible = 0,
    chromatic = 0
  for (let i = 0; i < rgba.length; i += 4) {
    const weight = rgba[i + 3]
    if (weight < 32) continue
    visible += weight
    const high = Math.max(rgba[i], rgba[i + 1], rgba[i + 2])
    const low = Math.min(rgba[i], rgba[i + 1], rgba[i + 2])
    // Ignore low-amplitude JPEG noise near black, and tolerate a little tint.
    if ((high - low) / Math.max(64, high) > 0.08) chromatic += weight
    const k = (rgba[i] >> 4) * 256 + (rgba[i + 1] >> 4) * 16 + (rgba[i + 2] >> 4)
    const bin = bins.get(k) || [0, 0, 0, 0]
    for (let j = 0; j < 3; j++) bin[j] += rgba[i + j] * weight
    bin[3] += weight
    bins.set(k, bin)
  }
  const samples = Array.from(bins.values()).sort((a, b) => b[3] - a[3])
  const groups = []
  const distance = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
  for (const b of samples) {
    const rgb = b.slice(0, 3).map((n) => Math.round(n / b[3]))
    if (groups.every((g) => distance(g.rgb, rgb) >= 42 ** 2)) groups.push({ rgb, weight: 0 })
    if (groups.length === 6) break
  }
  // Count all visible pixels, including colors too close or too rare to be representatives.
  for (const b of samples) {
    const rgb = b.slice(0, 3).map((n) => n / b[3])
    let nearest = groups[0],
      best = Infinity
    for (const g of groups) {
      const d = distance(g.rgb, rgb)
      if (d < best) {
        nearest = g
        best = d
      }
    }
    nearest.weight += b[3]
  }
  groups.sort((a, b) => b.weight - a.weight)
  return {
    colors: groups.map((g) => '#' + Buffer.from(g.rgb).toString('hex').toUpperCase()),
    colorWeights: groups.map((g) => g.weight / visible),
    grayscale: visible > 0 && chromatic <= 0.02 * visible
  }
}

// 32x32 luma -> low 8x8 DCT. Zero out floating-point noise on flat artwork.
const cosines = Array.from({ length: 8 }, (_, k) =>
  Array.from({ length: 32 }, (_, n) => Math.cos((Math.PI * (n + 0.5) * k) / 32))
)
function fingerprint(gray) {
  const rows = new Float64Array(8 * 32)
  for (let y = 0; y < 32; y++) {
    for (let u = 0; u < 8; u++) {
      for (let x = 0; x < 32; x++) rows[y * 8 + u] += gray[y * 32 + x] * cosines[u][x]
    }
  }
  const low = []
  for (let v = 0; v < 8; v++) {
    for (let u = 0; u < 8; u++) {
      let sum = 0
      for (let y = 0; y < 32; y++) sum += rows[y * 8 + u] * cosines[v][y]
      low.push(Math.round(sum * 1000))
    }
  }
  const median = low.slice(1).sort((a, b) => a - b)[31]
  let bits = 0n
  for (const n of low) bits = (bits << 1n) | BigInt(n > median)
  return bits.toString(16).padStart(16, '0')
}

async function nativePreview(src) {
  if (process.versions.electron) {
    const { nativeImage } = require('electron')
    if (nativeImage?.createThumbnailFromPath) {
      const image = await nativeImage.createThumbnailFromPath(src, { width: 600, height: 600 })
      if (!image.isEmpty()) return image.toPNG()
    }
  }
  if (process.platform !== 'darwin') return null
  const tmp = await fs.mkdtemp(path.join(require('node:os').tmpdir(), 'pichub-ql-'))
  try {
    await exec('/usr/bin/qlmanage', ['-t', '-s', '600', '-o', tmp, path.resolve(src)], {
      timeout: 10000,
      maxBuffer: 65536
    })
    const png = (await fs.readdir(tmp)).find((f) => f.endsWith('.png'))
    return png ? await fs.readFile(path.join(tmp, png)) : null
  } finally {
    await fs.rm(tmp, { force: true, recursive: true })
  }
}

async function movieFields(src, out) {
  if (process.platform !== 'darwin') return
  const keys = ['kMDItemPixelWidth', 'kMDItemPixelHeight', 'kMDItemDurationSeconds']
  const { stdout } = await exec('/usr/bin/mdls', [...keys.flatMap((k) => ['-name', k]), path.resolve(src)], {
    timeout: 3500,
    maxBuffer: 8192
  })
  const values = Object.fromEntries(
    stdout
      .trim()
      .split('\n')
      .map((line) => line.split(/\s*=\s*/))
  )
  out.width = Number(values[keys[0]]) || 0
  out.height = Number(values[keys[1]]) || 0
  out.duration = Number(values[keys[2]]) || 0
}

async function mediaTags(src, out) {
  const { parseFile } = await import('music-metadata')
  const { common, format } = await parseFile(src, { duration: true, skipPostHeaders: false })
  if (Number.isFinite(format.duration)) out.duration = format.duration
  const track = format.trackInfo?.find((t) => t.video?.pixelWidth && t.video?.pixelHeight)
  if (track && !out.width) {
    out.width = track.video.pixelWidth
    out.height = track.video.pixelHeight
  }
  Object.assign(out.meta, {
    artist: common.artist,
    title: common.title,
    album: common.album,
    bpm: common.bpm,
    sampleRate: format.sampleRate,
    channels: format.numberOfChannels,
    codec: format.codec
  })
  const pic = common.picture?.[0]?.data
  return pic && pic.byteLength <= 12 * 1024 * 1024 ? Buffer.from(pic) : null
}

async function analyze(src, thumbPath, ext) {
  ext = (ext || path.extname(src)).replace(/^\./, '').toLowerCase()
  const out = { width: 0, height: 0, duration: 0, colors: [], phash: '', meta: {}, thumb: false }
  // A failed codec should not prevent an opaque asset from being collected.
  if (path.resolve(src) === path.resolve(thumbPath)) return out
  let image
  if (['txt', 'md', 'markdown', 'srt', 'vtt'].includes(ext)) {
    const file = await fs.open(src, 'r')
    try {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(32 * 1024), 0, 32 * 1024, 0)
      if (!buffer.subarray(0, bytesRead).includes(0)) out.meta.body = buffer.toString('utf8', 0, bytesRead)
    } finally {
      await file.close()
    }
    return out
  }
  if (audio.has(ext) || movie.has(ext)) {
    if (movie.has(ext)) await movieFields(src, out).catch(() => {})
    image = await mediaTags(src, out).catch(() => null)
  } else if (raster.has(ext) || photographic.has(ext)) {
    const header = await sharp(src, options)
      .metadata()
      .catch(() => null)
    if (header) {
      const swap = header.orientation >= 5 && header.orientation <= 8
      const h = header.pageHeight || header.height
      out.width = (swap ? h : header.width) || 0
      out.height = (swap ? header.width : h) || 0
      out.meta.alpha = !!header.hasAlpha
      if (header.pages) out.meta.pages = header.pages
      if (header.delay?.length) out.duration = header.delay.reduce((a, b) => a + b, 0) / 1000
      image = src
    }
    if (photographic.has(ext)) {
      const fields = await exifr
        .parse(src, { iptc: true, gps: false, xmp: false, makerNote: false })
        .then(photoFields)
        .catch(() => null)
      if (fields) Object.assign(out.meta, fields)
    }
  }
  if (!image && (native.has(ext) || movie.has(ext) || raster.has(ext))) {
    image = await nativePreview(src).catch(() => null)
    if (image) out.meta.systemPreview = true
  }
  if (!image) return out
  try {
    const { data, info } = await sharp(image, options)
      .autoOrient()
      .toColourspace('srgb')
      .resize(640, 640, { fit: 'inside', withoutEnlargement: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    const raw = { width: info.width, height: info.height, channels: 4 }
    const pixels = () => sharp(data, { raw })
    if (raster.has(ext) || photographic.has(ext)) {
      const small = await pixels().resize(64, 64, { fit: 'fill' }).raw().toBuffer()
      const { colors, colorWeights, grayscale } = palette(small)
      out.colors = colors
      Object.assign(out.meta, { colorWeights, grayscale })
      const gray = await pixels()
        .flatten({ background: '#ffffff' })
        .resize(32, 32, { fit: 'fill' })
        .greyscale()
        .raw()
        .toBuffer()
      if (out.colors.length) out.phash = fingerprint(gray)
    }
    await fs.mkdir(path.dirname(thumbPath), { recursive: true })
    await pixels().flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toFile(thumbPath)
    out.thumb = true
  } catch {
    /* retain dimensions and any available metadata */
  }
  return out
}

async function transform(src, dest, optionsIn = {}) {
  if (path.resolve(src) === path.resolve(dest)) throw new Error('请为导出副本选择单独的文件名')
  const { format = 'jpeg', quality = 90, rotate = 0, flip = false } = optionsIn
  if (!['png', 'jpeg', 'webp'].includes(format)) throw new Error('不支持的导出格式')
  const dimension = (n) => {
    if (n == null || n === '' || Number(n) === 0) return undefined
    if (!Number.isInteger(Number(n)) || n < 1 || n > 16384) throw new Error('边长须为 1 至 16384 像素')
    return Number(n)
  }
  const width = dimension(optionsIn.width),
    height = dimension(optionsIn.height)
  const q = Number(quality),
    angle = Number(rotate)
  if (!Number.isInteger(q) || q < 1 || q > 100) throw new Error('图像质量须为 1 至 100')
  if (!Number.isInteger(angle) || angle % 90 !== 0) throw new Error('旋转角度须为 90 度的整数倍')
  const pipeline = sharp(src, options).autoOrient()
  if (angle) pipeline.rotate(angle % 360)
  if (flip === 'vertical') pipeline.flip()
  else if (flip) pipeline.flop()
  if (width || height) {
    const header = await sharp(src, options).metadata()
    const swap = (header.orientation >= 5 && header.orientation <= 8) !== (angle % 180 !== 0)
    const h = header.pageHeight || header.height
    const [w0, h0] = swap ? [h, header.width] : [header.width, h]
    const scale = Math.min(width ? width / w0 : Infinity, height ? height / h0 : Infinity)
    if (
      Math.round(w0 * scale) * Math.round(h0 * scale) > options.limitInputPixels ||
      Math.max(w0, h0) * scale > 16384
    )
      throw new Error('导出尺寸过大')
    pipeline.resize(width, height, { fit: 'inside' })
  }
  if (format === 'jpeg') pipeline.flatten({ background: '#ffffff' })
  await fs.mkdir(path.dirname(dest), { recursive: true })
  const tmp = await fs.mkdtemp(path.join(path.dirname(dest), '.pichub-'))
  try {
    const file = path.join(tmp, 'output.' + format)
    const result = await pipeline.toFormat(format, format === 'png' ? {} : { quality: q }).toFile(file)
    await fs.copyFile(file, dest, fs.constants.COPYFILE_EXCL)
    return result
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
}

module.exports = { analyze, transform }

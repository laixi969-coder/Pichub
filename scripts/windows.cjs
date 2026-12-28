// Cross-package on macOS/Linux after "npm run build". The target npm install is isolated.
// Usage: node scripts/windows.cjs [--zip-only] [--offline]
// Set PICHUB_ELECTRON_ZIP to select a non-default, checksum-matching Electron archive.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const asar = require('@electron/asar')
const PE = require('pe-library')
const { Data, Resource } = require('resedit')

const root = path.resolve(__dirname, '..')
const project = (...parts) => path.join(root, ...parts)
const out = project('out-win')
const pkg = require('../package.json')
const { version, main, dependencies } = pkg
const electronVersion = require('../node_modules/electron/package.json').version
const runtimeName = 'electron-v' + electronVersion + '-win32-x64.zip'
const base = 'PICHUB-' + version + '-win-x64'
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const requiredUI = ['ui/index.html', 'ui/App.js', 'ui/App.css', 'ui/brand.svg', 'assets/icon.png']

function runtimeZip() {
  const dirs = [
    process.env.electron_config_cache,
    process.env.ELECTRON_CACHE,
    path.join(os.homedir(), 'Library/Caches/electron'),
    path.join(os.homedir(), '.cache/electron')
  ]
  const candidates = [process.env.PICHUB_ELECTRON_ZIP]
  for (const dir of dirs.filter(Boolean)) {
    if (!fs.existsSync(dir)) continue
    candidates.push(path.join(dir, runtimeName))
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (d.isDirectory()) candidates.push(path.join(dir, d.name, runtimeName))
    }
  }
  const file = candidates.find((p) => p && fs.existsSync(p))
  assert(file, '请用 PICHUB_ELECTRON_ZIP 指定已下载的 ' + runtimeName)
  assert.equal(
    sha(file),
    require('../node_modules/electron/checksums.json')[runtimeName],
    'Electron 校验失败，请重新获取官方 Windows x64 压缩包'
  )
  return file
}

function brandRuntime(dir) {
  const source = path.join(dir, 'electron.exe'),
    target = path.join(dir, 'PICHUB.exe')
  const exe = PE.NtExecutable.from(fs.readFileSync(source), { ignoreCert: true })
  assert.equal(exe.newHeader.fileHeader.machine, 0x8664, 'Electron 不是 x64')
  const res = PE.NtExecutableResource.from(exe)
  const icons = Data.IconFile.from(fs.readFileSync(project('assets/icon.ico'))).icons.map((i) => i.data)
  assert(icons.length && icons.some((i) => (i.width || i.bitmapInfo?.width) === 256), '缺少 256px 图标')
  const group = Resource.IconGroupEntry.fromEntries(res.entries)[0]
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icons)
  const vi = Resource.VersionInfo.fromEntries(res.entries)[0]
  const lang = vi.getAllLanguagesForStringValues()[0]
  vi.setFileVersion(version + '.0', lang.lang)
  vi.setProductVersion(version + '.0', lang.lang)
  vi.setStringValues(lang, {
    CompanyName: 'PICHUB',
    ProductName: 'PICHUB',
    FileDescription: 'PICHUB',
    OriginalFilename: 'PICHUB.exe',
    InternalName: 'PICHUB.exe',
    FileVersion: version,
    ProductVersion: version
  })
  vi.outputToResourceEntries(res.entries)
  res.outputResource(exe)
  fs.writeFileSync(target, Buffer.from(exe.generate()))
  const check = PE.NtExecutableResource.from(PE.NtExecutable.from(fs.readFileSync(target)))
  assert.equal(
    Resource.IconGroupEntry.fromEntries(check.entries)[0].getIconItemsFromEntries(check.entries).length,
    icons.length
  )
  assert.equal(Resource.VersionInfo.fromEntries(check.entries)[0].getStringValues(lang).ProductName, 'PICHUB')
  fs.unlinkSync(source)
}

function installProductionDeps(stage) {
  fs.mkdirSync(stage)
  for (const file of ['package.json', 'package-lock.json'])
    fs.copyFileSync(project(file), path.join(stage, file))
  const options = [
    'ci',
    '--os=win32',
    '--cpu=x64',
    '--omit=dev',
    '--include=optional',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    process.argv.includes('--offline') ? '--offline' : '--prefer-offline'
  ]
  const npmCli = process.env.npm_execpath
  if (npmCli && npmCli.endsWith('npm-cli.js')) {
    execFileSync(process.execPath, [npmCli, ...options], { cwd: stage, stdio: 'inherit' })
  } else {
    execFileSync('npm', options, { cwd: stage, stdio: 'inherit' })
  }
  for (const file of ['package-lock.json', 'node_modules/.bin', 'node_modules/.package-lock.json']) {
    fs.rmSync(path.join(stage, file), { recursive: true, force: true })
  }
  const { name, productName, description, author } = pkg
  fs.writeFileSync(
    path.join(stage, 'package.json'),
    JSON.stringify({ name, productName, version, description, author, main, dependencies }, null, 2)
  )
  for (const file of ['main', 'ui', 'assets/icon.png']) {
    fs.cpSync(project(file), path.join(stage, file), {
      recursive: true,
      filter: (src) => !path.basename(src).startsWith('.')
    })
  }
}

function checkArchive(archive) {
  // The ASAR reader splits nested directories using the host platform separator.
  const readJSON = (rel) => JSON.parse(asar.extractFile(archive, path.normalize(rel)))
  const stat = (rel) => asar.statFile(archive, path.normalize(rel))
  assert.equal(readJSON('package.json').main, main)
  for (const rel of [main, 'main/preload.cjs', ...requiredUI]) assert(stat(rel).size > 0, rel)
  for (const [dep, expected] of Object.entries(dependencies)) {
    assert.equal(readJSON('node_modules/' + dep + '/package.json').version, expected, dep)
  }
  const sharp = 'node_modules/@img/sharp-win32-x64'
  assert.equal(readJSON(sharp + '/package.json').version, dependencies.sharp)
  const dir = path.join(archive + '.unpacked', sharp, 'lib')
  const libs = fs.readdirSync(dir).filter((p) => /\.(dll|node)$/.test(p))
  assert(
    libs.some((f) => f.endsWith('.node')) && libs.filter((f) => f.endsWith('.dll')).length >= 2,
    'Windows sharp 原生扩展或 libvips 不完整'
  )
  for (const f of libs) {
    const buf = fs.readFileSync(path.join(dir, f))
    assert.equal(buf.readUInt16LE(buf.readUInt32LE(0x3c) + 4), 0x8664, f + ' 不是 x64')
    assert(stat(sharp + '/lib/' + f).unpacked)
  }
  assert(!asar.listPackage(archive).some((p) => p.includes('sharp-darwin') || p.includes('sharp-linux')))
  console.log('ASAR 与 Windows x64 依赖检查通过 · ' + libs.join(', '))
}

// Record the payload explicitly. Uninstall only files we ship, leaving user-created data intact.
function buildInstaller(work, app) {
  const files = [],
    dirs = []
  for (const rel of fs.readdirSync(app, { recursive: true })) {
    const fullPath = path.join(app, rel)
    assert(!/[$"\r\n]/.test(rel), 'NSIS 路径不支持该字符: ' + rel)
    const entry = '"$INSTDIR\\' + rel.replaceAll('/', '\\') + '"'
    if (fs.statSync(fullPath).isDirectory()) dirs.unshift('RMDir ' + entry)
    else files.push('Delete ' + entry)
  }
  const key = 'Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\PICHUB'
  fs.copyFileSync(project('assets/icon.ico'), path.join(work, 'icon.ico'))
  const script = String.raw`
Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
Name "PICHUB"
OutFile "PICHUB-Windows.exe"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\PICHUB"
SetCompressor zlib
VIProductVersion "${version}.0"
VIAddVersionKey "ProductName" "PICHUB"
VIAddVersionKey "FileDescription" "PICHUB 安装程序"
VIAddVersionKey "FileVersion" "${version}"
VIAddVersionKey "LegalCopyright" "PICHUB"
!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\PICHUB.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
  ${'$'}{IfNot} ${'$'}{RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "请使用 64 位 Windows。"
    Abort
  ${'$'}{EndIf}
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\PICHUB"
  IfFileExists "$INSTDIR\*.*" 0 done
  IfFileExists "$INSTDIR\Uninstall.exe" done
    MessageBox MB_OK|MB_ICONSTOP "安装目录已被占用，请先移走原有文件。"
    Abort
  done:
FunctionEnd

!macro ensureClosed
  IfFileExists "$INSTDIR\PICHUB.exe" 0 done
  ClearErrors
  FileOpen $0 "$INSTDIR\PICHUB.exe" a
  IfErrors busy 0
  FileClose $0
  Goto done
  busy:
    MessageBox MB_OK|MB_ICONSTOP "请先退出 PICHUB 并确认有权限修改安装目录。"
    Abort
  done:
!macroend

Section "PICHUB"
  SetShellVarContext current
  SetRegView 64
  !insertmacro ensureClosed
  SetOutPath "$INSTDIR"
  File /r "PICHUB/*"
  ReadRegStr $0 HKCU "Software\Classes\pichub\shell\open\command" ""
  StrCmp $0 "" registerlink skiplink
  registerlink:
    WriteRegStr HKCU "Software\Classes\pichub" "" "URL:PICHUB"
    WriteRegStr HKCU "Software\Classes\pichub" "URL Protocol" ""
    WriteRegStr HKCU "Software\Classes\pichub\shell\open\command" "" '"$INSTDIR\PICHUB.exe" "%1"'
  skiplink:
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\PICHUB.lnk" "$INSTDIR\PICHUB.exe"
  CreateShortcut "$DESKTOP\PICHUB.lnk" "$INSTDIR\PICHUB.exe"
  WriteRegStr HKCU "${key}" "DisplayName" "PICHUB"
  WriteRegStr HKCU "${key}" "Publisher" "PICHUB"
  WriteRegStr HKCU "${key}" "DisplayVersion" "${version}"
  WriteRegStr HKCU "${key}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${key}" "DisplayIcon" "$INSTDIR\PICHUB.exe"
  WriteRegStr HKCU "${key}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${key}" "NoModify" 1
  WriteRegDWORD HKCU "${key}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  !insertmacro ensureClosed
  ReadRegStr $0 HKCU "Software\Classes\pichub\shell\open\command" ""
  StrCmp $0 '"$INSTDIR\PICHUB.exe" "%1"' 0 +2
  DeleteRegKey HKCU "Software\Classes\pichub"
  DeleteRegKey HKCU "${key}"
  Delete "$SMPROGRAMS\PICHUB.lnk"
  Delete "$DESKTOP\PICHUB.lnk"
  ${files.concat(dirs).join('\n  ')}
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
`
  fs.writeFileSync(path.join(work, 'setup.nsi'), '\uFEFF' + script)
  execFileSync('makensis', ['-V2', 'setup.nsi'], { cwd: work, stdio: 'inherit' })
  if (spawnSync('7z', ['i'], { stdio: 'ignore' }).status === 0) {
    const verification = path.join(work, 'check')
    execFileSync('7z', ['x', '-y', '-ocheck', 'PICHUB-Windows.exe'], { cwd: work, stdio: 'ignore' })
    for (const rel of fs.readdirSync(app, { recursive: true })) {
      const src = path.join(app, rel)
      if (fs.statSync(src).isFile()) assert.equal(sha(path.join(verification, rel)), sha(src), rel)
    }
    console.log('安装包所有应用文件逐个比对通过')
  }
  return path.join(work, 'PICHUB-Windows.exe')
}

async function run() {
  assert(/^\d+\.\d+\.\d+$/.test(version), '需要三段式版本号')
  for (const rel of [...requiredUI, main, 'assets/icon.ico', 'extension/manifest.json']) {
    assert(
      fs.existsSync(project(rel)) && fs.statSync(project(rel)).size,
      '缺少 ' + rel + '，请先执行 npm run build'
    )
  }
  const nativeCheck = process.argv.includes('--check-native')
  if (nativeCheck) assert(process.platform === 'win32' && process.arch === 'x64', '原生验证需要 64 位 Windows')
  const runtime = nativeCheck ? path.dirname(require('electron')) : runtimeZip()
  fs.mkdirSync(out, { recursive: true })
  const work = fs.mkdtempSync(path.join(out, '.stage-'))
  const app = path.join(work, 'PICHUB'),
    stage = path.join(work, 'app')
  const resources = path.join(app, 'resources'),
    archive = path.join(resources, 'app.asar')
  function publish(file, suffix) {
    const target = path.join(out, base + suffix)
    fs.renameSync(file, target)
    console.log(sha(target) + '  ' + target)
  }
  try {
    installProductionDeps(stage)
    if (nativeCheck) fs.cpSync(runtime, app, { recursive: true })
    else execFileSync('unzip', ['-q', runtime, '-d', app])
    brandRuntime(app)
    fs.rmSync(path.join(resources, 'default_app.asar'), { force: true })
    fs.cpSync(project('extension'), path.join(resources, 'PICHUB-extension'), {
      recursive: true,
      filter: (src) => !path.basename(src).startsWith('.')
    })
    await asar.createPackageWithOptions(stage, archive, { unpackDir: 'node_modules/{@img,sharp}' })
    checkArchive(archive)
    if (nativeCheck) {
      const env = { ...process.env, PICHUB_EXECUTABLE: path.join(app, 'PICHUB.exe') }
      for (const test of ['boundaries', 'desktop', 'journey']) {
        console.log('Windows x64 · ' + test)
        execFileSync(process.execPath, [project('tests/' + test + '.cjs')], {
          env,
          stdio: 'inherit',
          timeout: 180000
        })
      }
      console.log('已在 Windows x64 运行打包后的 PICHUB.exe')
      return
    }
    const zip = path.join(work, 'portable.zip')
    execFileSync('zip', ['-Xqr', '-5', zip, 'PICHUB'], { cwd: work })
    execFileSync('unzip', ['-tq', zip])
    publish(zip, '.zip')
    if (!process.argv.includes('--zip-only')) {
      if (spawnSync('makensis', ['-VERSION'], { stdio: 'ignore' }).status === 0) {
        publish(buildInstaller(work, app), '-Setup.exe')
      } else console.warn('makensis 未安装，仅已生成便携版')
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 })
  }
}

run().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})

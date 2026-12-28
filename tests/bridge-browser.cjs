// Optional integration check. Set PICHUB_CHROMIUM to a test Chromium executable.
// PICHUB_EXECUTABLE=/path/to/PICHUB.app (or the actual executable) uses the
// packaged app + its bundled extension. Set PICHUB_DEV=1 for an existing UI build.
// No flags uses the same local bridge with an isolated SQLite library.
// All modes use fresh browser and app profiles. No clipboard access.
const { chromium } = require('playwright')
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { randomBytes } = require('node:crypto')
const assert = require('node:assert/strict')
const sharp = require('sharp')
const { startBridge } = require('../main/bridge.cjs')
const { Library } = require('../main/library.cjs')

async function smoke() {
  const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pichub-browser-test-')))
  const desktopPath = process.env.PICHUB_EXECUTABLE
  const mode = desktopPath ? 'packaged' : process.env.PICHUB_DEV === '1' ? 'development' : 'standalone'
  const captured = []
  let extension = path.resolve(__dirname, '../extension')
  let folder, token, db, bridge, lib, app, main, server, ctx, page
  let nextLibrary,
    renameParent = false,
    skip = false,
    writes = 0,
    legacy = false

  async function receive() {
    const current = main ? await main.evaluate(() => window.hub.call('state')) : lib.state()
    const fresh = current.items.filter((item) => !captured.includes(item.id))
    assert.equal(fresh.length, 1, 'Expected one new saved item')
    const item = fresh[0]
    if (main) {
      const tile = main.locator('[data-card="' + item.id + '"]')
      await tile.waitFor({ state: 'visible' })
      assert.equal(await tile.locator('.asset-caption').first().innerText(), item.name)
      assert.equal(await main.locator('[data-card]').count(), captured.length + 1)
    }
    captured.push(item.id)
    return item
  }

  async function waitForQuickSave() {
    const start = Date.now()
    while (Date.now() - start < 5000) {
      const state = main ? await main.evaluate(() => window.hub.call('state')) : lib.state()
      if (state.items.length > captured.length) return receive()
      await page.waitForTimeout(70)
    }
    assert.fail('Quick capture did not reach the library')
  }

  try {
    if (mode === 'standalone') {
      db = path.join(temporary, '测试素材库.pichub')
      lib = new Library(db)
      for (let i = 0; i < 75; i++) {
        const parent = lib.folder({ name: '品牌 ' + i })
        lib.folder({ name: '饮料', parentId: parent.id })
      }
      const brand = lib.folder({ name: '品牌 MOCK' })
      const child = lib.folder({ name: '视觉', parentId: brand.id })
      folder = lib.folder({ name: '饮料', parentId: child.id })
      token = randomBytes(32).toString('hex')
      bridge = await startBridge({
        token,
        state: async () => {
          const data = {
            ...lib.state(),
            libraryId: legacy ? undefined : lib.root === db ? 'library-a' : 'library-b'
          }
          if (renameParent) {
            lib.folder({ id: folder.parentId, name: '另一个项目' })
            renameParent = false
          }
          if (nextLibrary) {
            // Force a same-name library switch between preflight and POST.
            lib.close()
            lib = nextLibrary
            nextLibrary = null
          }
          return data
        },
        save: async (input) => {
          writes++
          if (skip) return { skipped: true }
          const { bytes, name, folderId, note, tags, url } = input
          const source = path.join(temporary, name)
          fs.writeFileSync(source, bytes, { flag: 'wx' })
          const { ids, errors } = await lib.importPaths([source], { tags, folderId, note, url })
          fs.unlinkSync(source)
          assert.deepEqual(errors, [])
          assert.equal(ids.length, 1)
          return { id: ids[0] }
        }
      })
    } else {
      const home = path.join(temporary, 'desktop')
      fs.mkdirSync(home)
      const executablePath = desktopPath
        ? path.resolve(desktopPath, /[.]app\/?$/i.test(desktopPath) ? 'Contents/MacOS/PICHUB' : '')
        : require('electron')
      const args = ['--user-data-dir=' + home]
      if (!desktopPath) args.push(path.resolve(__dirname, '..'))
      app = await require('playwright')._electron.launch({
        executablePath,
        args,
        timeout: 25000,
        env: { ...process.env, PICHUB_TEST_HOME: home, PICHUB_HIDDEN: '1' }
      })
      const actual = await app.evaluate(({ app }) => ({
        home: app.getPath('userData'),
        packaged: app.isPackaged,
        resources: process.resourcesPath
      }))
      assert.equal(fs.realpathSync(actual.home), home)
      assert.equal(actual.packaged, !!desktopPath)
      if (actual.packaged) extension = path.join(actual.resources, 'PICHUB-extension')
      assert.equal(require(path.join(extension, 'manifest.json')).name, 'PICHUB 素材采集')
      main = await app.firstWindow({ timeout: 15000 })
      main.setDefaultTimeout(9000)
      await main.waitForFunction(() => !!window.hub)
      await main.locator('.grid-viewport').first().waitFor()
      const empty = await main.evaluate(() => window.hub.call('state'))
      assert.equal(empty.bridgeReady, false)
      assert.equal(empty.items.length, 0)
      db = fs.realpathSync(empty.root)
      assert.ok(db.startsWith(home + path.sep), 'The test requires an isolated library')
      folder = await main.evaluate(() => window.hub.call('folder', { name: '饮料' }))
      const cfg = await main.evaluate(() => window.hub.call('config', { bridge: true }))
      assert.ok(cfg.ready, cfg.bridgeError || 'Could not enable browser capture')
      token = JSON.parse(fs.readFileSync(path.join(home, 'settings.json'), 'utf8')).token
      assert.ok(/^[a-f0-9]{64}$/.test(token), 'Expected a temporary pairing token')
    }
    const image = await sharp({ create: { width: 320, height: 160, channels: 3, background: '#34ae8f' } })
      .png()
      .toBuffer()
    const fast = await sharp(image).resize(110).png().toBuffer()
    const drop = await sharp(image).resize(130).png().toBuffer()
    server = http.createServer((req, res) => {
      if (req.url === '/test.png' || req.url === '/fast.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' })
        res.end(req.url === '/test.png' ? image : fast)
      } else {
        res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' })
        res.end(
          '<title>示例网站</title><body style="margin:0;height:1200px;background:linear-gradient(white,cyan)">' +
            '<img alt="杯子" src="/test.png"><img alt="点选" id="fast" src="/fast.png">' +
            '<img alt="拖入" id="drop" draggable="true" src="data:image/png;base64,' +
            drop.toString('base64') +
            '"></body>'
        )
      }
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    ctx = await chromium.launchPersistentContext('', {
      executablePath: process.env.PICHUB_CHROMIUM,
      headless: true,
      channel: 'chromium',
      viewport: null,
      args: [
        '--disable-extensions-except=' + extension,
        '--load-extension=' + extension,
        '--enable-unsafe-extension-debugging',
        '--disable-background-networking'
      ]
    })
    const worker = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 8000 }))
    const id = new URL(worker.url()).host
    const site = ctx.pages()[0]
    // Deliberately avoid the desktop bridge's explicit 127.0.0.1 host permission.
    const fixture = await site.goto('http://localhost:' + server.address().port + '/#sample')
    assert.equal(fixture.status(), 200)
    assert.deepEqual(
      await site.evaluate(async () =>
        Promise.all(
          [...document.images].map(async (img) => {
            await img.decode()
            return img.naturalWidth
          })
        )
      ),
      [320, 110, 130]
    )
    page = await ctx.newPage()
    page.setDefaultTimeout(4500)
    page.on('pageerror', (e) => console.error('Popup error:', e.message))
    await site.bringToFront()
    const browserDev = await ctx.browser().newBrowserCDPSession()
    const { targetInfos } = await browserDev.send('Target.getTargets', { filter: [{ type: 'tab' }] })
    const targetInfo = targetInfos.find((t) => t.url === site.url())
    if (!targetInfo) throw Error('Test tab not found: ' + JSON.stringify(targetInfos))
    await browserDev.send('Extensions.triggerAction', { id, targetId: targetInfo.targetId })
    await page.goto('chrome-extension://' + id + '/popup.html')
    await page.fill('#token', token)
    await page.click('#pairForm button')
    await page.waitForSelector('.tile')
    if (mode === 'standalone') {
      assert.equal(await page.inputValue('#folder'), '')
      await page.click('#searchFolders')
      await page.fill('#folderQuery', '饮料')
      assert.match(await page.innerText('#matchCount'), /76/)
      await page.fill('#folderQuery', '完全不存在')
      assert.equal(await page.locator('#matches button').count(), 0)
      await page.fill('#folderQuery', 'mock/视觉 饮料')
      assert.equal(await page.innerText('#matches button'), '品牌 MOCK / 视觉 / 饮料')
      await page.press('#folderQuery', 'Enter')
      assert.equal(await page.inputValue('#folder'), folder.id)
    } else {
      await page.click('#searchFolders')
      await page.fill('#folderQuery', '饮料')
      await page.press('#folderQuery', 'Enter')
      assert.equal(await page.inputValue('#folder'), folder.id)
    }
    await page.fill('#tags', '春季，包装,春季')
    await page.fill('#note', '从网页保存')
    await page.fill('#minW', '400')
    assert.equal(await page.locator('.tile').count(), 0)
    await page.fill('#minW', '300')
    await page.click('.tile')
    if (process.env.PICHUB_SHOTS && !fs.existsSync(path.join(process.env.PICHUB_SHOTS, 'browser.png'))) {
      fs.mkdirSync(process.env.PICHUB_SHOTS, { recursive: true })
      await page.locator('body').screenshot({ path: path.join(process.env.PICHUB_SHOTS, 'browser.png') })
    }
    if (mode === 'standalone') {
      // Change a parent folder only after preflight, while the image is being downloaded.
      renameParent = true
      await page.click('#save')
      await page.waitForFunction(() => document.querySelector('#status').textContent.includes('库或分类已变化'))
      assert.equal(writes, 0)
      assert.equal(lib.state().items.length, 0)
      assert.equal(await page.inputValue('#note'), '从网页保存')
      lib.folder({ id: folder.parentId, name: '视觉' })
      await page.click('#refreshFolders')
      await page.waitForSelector('#save:enabled')
      // An invalid replacement pairing code must not break the old pairing or lose the unsaved form.
      await page.click('#settings')
      await page.fill('#token', 'invalid')
      await page.click('#pairForm button')
      await page.waitForFunction(() => document.querySelector('#status').textContent.includes('完整配对码'))
      await page.click('#settings')
      await page.waitForSelector('#save:enabled')
      assert.equal(await page.inputValue('#note'), '从网页保存')
      // Let the desktop commit a write, then lose only its HTTP response.
      await page.route(
        'http://127.0.0.1:47831/v1/capture',
        async (route) => {
          const response = await route.fetch()
          assert.equal(response.status(), 201)
          await route.abort('failed')
        },
        { times: 1 }
      )
      await page.click('#save')
      await page.waitForFunction(() => document.querySelector('#status').textContent.includes('连接中断'))
      assert.equal(writes, 1)
    }
    await page.click('#save')
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('已收藏 1'))
    if (mode === 'standalone') assert.equal(writes, 1, 'Lost-response retry must not write a second copy')
    const first = await receive()
    assert.equal(first.name, '杯子')
    assert.equal(first.url, site.url())
    assert.deepEqual([first.width, first.height], [320, 160])
    if (main) {
      const original = await main.evaluate((id) => window.hub.call('path', id), first.id)
      assert.ok(fs.realpathSync(original).startsWith(db + path.sep))
      assert.deepEqual(fs.readFileSync(original), image)
      await main.waitForFunction((id) => {
        const img = document.querySelector('[data-card="' + id + '"] .media-thumb img')
        return img?.complete && img.naturalWidth > 0
      }, first.id)
    }
    assert.deepEqual(first.tags, ['春季', '包装'])
    assert.deepEqual(first.folders, [folder.id])
    assert.equal(first.note, '从网页保存')
    assert.equal(first.thumb, true)
    if (main) await main.evaluate(() => window.hub.call('config', { dup: 'skip' }))
    else skip = true
    await page.click('.tile')
    await page.click('#save')
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('重复已跳过 1'))
    assert.ok(await page.isDisabled('#save'))
    if (main) await main.evaluate(() => window.hub.call('config', { dup: 'reuse' }))
    else skip = false
    assert.equal((main ? await main.evaluate(() => window.hub.call('state')) : lib.state()).items.length, 1)
    console.log('Duplicate-skip feedback and selection reset OK')
    await page.click('#inbox')
    assert.equal(await page.inputValue('#folder'), '')
    await page.click('#recentFolders button')
    assert.equal(await page.inputValue('#folder'), folder.id)
    await page.fill('#tags', '')
    assert.equal(await page.locator('#recentTags button').count(), 2)
    for (const tag of first.tags) await page.getByRole('button', { name: tag, exact: true }).click()
    assert.equal(await page.inputValue('#tags'), '春季，包装')
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= 420 && document.body.scrollHeight <= 600))
    await page.click('[data-mode="mark"]')
    await page.click('#save')
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('书签已保存'))
    const bookmark = await receive()
    assert.equal(bookmark.ext, 'url')
    assert.equal(bookmark.url, site.url())
    for (const mode of ['shot', 'crop', 'full']) {
      await page.click('[data-mode="' + mode + '"]')
      await page.waitForSelector('#canvas')
      await page.waitForFunction(() => !document.querySelector('#settings').disabled)
      if (mode === 'crop') {
        const box = await page.locator('#canvas').boundingBox()
        await page.mouse.move(box.x + 12, box.y + 12)
        await page.mouse.down()
        await page.mouse.move(box.x + box.width - 15, box.y + box.height - 15, { steps: 6 })
        await page.mouse.up()
      }
      const prior = captured.length
      await page.click('#save')
      await page.waitForFunction(() => document.querySelector('#status').textContent.includes('截图已保存'))
      const screenshot = await receive()
      assert.equal(screenshot.ext, 'png')
      assert.equal(captured.length, prior + 1)
    }
    const query = new URLSearchParams({ q: '杯子', tag: '春季', folder: folder.id })
    const response = await fetch('http://127.0.0.1:47831/v1/items?' + query, {
      headers: { Authorization: 'Bearer ' + token }
    })
    const result = await response.json()
    assert.equal(result.total, 1)
    assert.equal(result.items[0].id, first.id)
    assert.equal(Object.hasOwn(result.items[0], 'note'), false)
    const widget = site.locator('[data-pichub-quick]')
    assert.equal(await widget.count(), 0)
    await page.click('[data-mode="batch"]')
    await page.click('#quick')
    await page.waitForSelector('#quick[aria-pressed=true]:enabled')
    await widget.waitFor({ timeout: 2500 })
    assert.equal(await site.evaluate(() => window.__pichubQuick), undefined)
    assert.equal(await widget.evaluate((el) => el.shadowRoot === null), true)
    await site.evaluate(() => {
      document
        .querySelector('#fast')
        .dispatchEvent(new MouseEvent('click', { bubbles: true, altKey: true, button: 0 }))
    })
    await site.locator('#fast').click()
    await page.waitForTimeout(350)
    assert.equal((main ? await main.evaluate(() => window.hub.call('state')) : lib.state()).items.length, 5)
    await site.locator('#fast').click({ modifiers: ['Alt'] })
    const clicked = await waitForQuickSave()
    await site.locator('#drop').dragTo(widget)
    const dragged = await waitForQuickSave()
    assert.deepEqual([clicked.name, dragged.name], ['点选', '拖入'])
    for (const item of [clicked, dragged]) {
      assert.equal(item.url, first.url)
      assert.deepEqual(item.tags, first.tags)
      assert.deepEqual(item.folders, first.folders)
      assert.equal(item.note, first.note)
    }
    const bounds = await widget.boundingBox()
    await site.mouse.click(bounds.x + bounds.width - 19, bounds.y + 19)
    await widget.waitFor({ state: 'detached', timeout: 2000 })
    await page.waitForFunction(
      async () => !Object.keys(await chrome.storage.session.get()).some((k) => k.startsWith('quick-'))
    )
    await page.reload()
    await page.waitForSelector('#quick:enabled')
    assert.equal(await page.inputValue('#folder'), folder.id)
    assert.equal(await page.locator('#recentTags button').count(), 2)
    assert.equal(await page.inputValue('#tags'), '')
    await page.click('#quick')
    await page.waitForSelector('#quick[aria-pressed=true]:enabled')
    await widget.waitFor({ timeout: 2000 })
    await page.click('[data-mode="shot"]')
    await page.waitForSelector('#settings:enabled')
    assert.ok(
      await page.evaluate(() => {
        const canvas = document.querySelector('#canvas')
        return canvas.getContext('2d').getImageData(canvas.width - 150, canvas.height - 56, 1, 1).data[1] > 240
      }),
      'The floating quick collector must not appear in screenshots'
    )
    await page.click('[data-mode="batch"]')
    await page.click('#quick')
    await widget.waitFor({ state: 'detached', timeout: 2000 })
    await page.click('#quick')
    await page.waitForSelector('#quick[aria-pressed=true]:enabled')
    await widget.waitFor({ timeout: 2000 })
    await site.reload()
    assert.equal(await widget.count(), 0)
    await page.waitForFunction(
      async () => !Object.keys(await chrome.storage.session.get()).some((k) => k.startsWith('quick-'))
    )
    await site.evaluate(() => history.replaceState(null, '', '#next'))
    await page.click('[data-mode="batch"]')
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('页面已切换'))
    assert.equal(await page.locator('.tile').count(), 0)
    assert.ok(await page.isDisabled('#save'))
    await site.evaluate(() => history.replaceState(null, '', '#sample'))
    console.log('A new single-page view cannot be scanned with an outdated source URL')
    if (main) {
      assert.equal(await main.locator('[data-card]').count(), 7)
      const close = await main.evaluate(() => window.hub.call('config', { bridge: false }))
      assert.equal(close.ready, false)
      await app.close()
      app = null
    } else {
      await page.reload()
      await page.click('[data-mode="mark"]')
      await page.click('#inbox')
      await page.fill('#tags', '不应跨库')
      await page.fill('#note', '备注仅当前库')
      nextLibrary = new Library(path.join(temporary, '另一个目录', '测试素材库.pichub'))
      const other = nextLibrary.folder({ name: '饮料' })
      await page.click('#save')
      await page.waitForFunction(() => document.querySelector('#status').textContent.includes('库或分类已变化'))
      assert.equal(lib.state().items.length, 0, 'A switch during save must not write even an unclassified item')
      assert.equal(await page.inputValue('#tags'), '')
      assert.equal(await page.inputValue('#note'), '')
      assert.equal(await page.locator('#recentTags button').count(), 0)
      assert.equal(await page.locator('#recentFolders button').count(), 0)
      await page.fill('#tags', '其他库')
      await page.click('#save')
      await page.waitForFunction(() => document.querySelector('#status').textContent.includes('书签已保存'))
      assert.deepEqual(lib.state().items[0].folders, [])
      assert.deepEqual(lib.state().items[0].tags, ['其他库'])
      await page.selectOption('#folder', other.id)
      lib.removeFolder(other.id)
      await page.click('#save')
      await page.waitForFunction(() => document.querySelector('#status').textContent.includes('库或分类已变化'))
      assert.equal(lib.state().items.length, 1)
      assert.equal(await page.inputValue('#folder'), '')
      assert.equal(await page.locator('#folder option').count(), 1)
      legacy = true
      await page.click('#refreshFolders')
      await site.evaluate(async () => {
        const source = document.querySelector('#drop')
        await Promise.all(
          Array.from({ length: 12 }, async (_, i) => {
            const img = new Image()
            img.src = source.src + '#' + i
            document.body.append(img)
            await img.decode()
          })
        )
      })
      await page.click('[data-mode="batch"]')
      await page.fill('#tags', Array.from({ length: 12 }, (_, i) => '春季物料参考' + i).join('，'))
      await page.fill('#minW', '300')
      await page.click('.tile')
      await page.click('#save')
      await page.waitForFunction(() => document.querySelector('#status').textContent.includes('已收藏 1'))
      assert.equal(lib.state().items.length, 2, 'Legacy desktop without libraryId remains usable')
      await page.fill('#minW', '')
      assert.ok((await page.locator('.tile').count()) > 8)
      assert.equal(await page.locator('#recentTags button').count(), 12)
      assert.ok(
        await page.evaluate(() => document.body.scrollWidth <= 420 && document.body.scrollHeight <= 600)
      )
      legacy = false
      lib.close()
      lib = new Library(db)
      await page.click('#refreshFolders')
      await page.waitForSelector('#recentFolders button')
      assert.equal(await page.inputValue('#folder'), folder.id)
      assert.deepEqual(await page.locator('#recentTags button').allTextContents(), first.tags)
      await page.click('#settings')
      await page.click('#clearRecent')
      await page.waitForFunction(() => document.querySelector('#status').textContent.includes('配对仍有效'))
      await page.reload()
      await page.waitForSelector('#quick:enabled')
      assert.equal(await page.inputValue('#folder'), '')
      assert.equal(await page.locator('#recentTags button').count(), 0)
      assert.equal(await page.locator('#recentFolders button').count(), 0)
      console.log('Renamed parent, rejected pairing change, lost-response retry without second write OK.')
      console.log(
        'Full path search, recent folders and tags, same-name cross-library 409, inbox, folder removal, legacy desktop and preference reset OK.'
      )
      await bridge.close()
      bridge = null
      lib.close()
    }
    lib = new Library(db)
    assert.deepEqual(fs.readFileSync(lib.file(first.id)), image)
    assert.ok(lib.get(first.id).tags.includes('春季'))
    assert.ok(lib.get(first.id).folders.includes(folder.id))
    assert.ok(fs.readFileSync(lib.file(bookmark.id), 'utf8').includes(site.url()))
    assert.equal(lib.state().items.length, 7)
    assert.deepEqual(fs.readFileSync(lib.file(clicked.id)), fast)
    assert.deepEqual(fs.readFileSync(lib.file(dragged.id)), drop)
    const [screen, crop, full] = await Promise.all(
      captured.slice(2, 5).map((id) => sharp(lib.file(id)).metadata())
    )
    assert.ok(screen.width > crop.width && screen.height > crop.height)
    const metrics = await site.evaluate(() => [document.scrollingElement.scrollHeight, innerHeight, scrollY])
    assert.equal(full.height, Math.round((metrics[0] * screen.height) / metrics[1]))
    assert.equal(metrics[2], 0)
    assert.ok(full.height > screen.height)
    console.log(
      'PICHUB ' +
        mode +
        ' browser pairing, filter, capture, tags, bookmark, screenshots, quick Alt+click and drag, synthetic event denial, close, reload, SQLite reopen and item API OK.',
      [screen, crop, full].map((m) => [m.width, m.height])
    )
  } catch (error) {
    if (page)
      console.error(
        await page
          .locator('#status')
          .innerText()
          .catch(() => 'Unavailable')
      )
    throw error
  } finally {
    await ctx?.close().catch(() => {})
    server?.close()
    await bridge?.close()
    await app?.close().catch(() => {})
    lib?.close()
    nextLibrary?.close()
    await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}
smoke().catch((error) => {
  console.error(error)
  process.exitCode = 1
})

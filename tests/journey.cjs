const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  assert = require('node:assert/strict')
const { _electron } = require('playwright'),
  sharp = require('sharp')
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ph-journey-')))
const home = path.join(temp, 'desktop')
fs.mkdirSync(home)
const currentVersion = process.env.PICHUB_EXECUTABLE,
  previousVersion = process.env.PICHUB_UPGRADE_FROM,
  baseline = !!process.env.PICHUB_BASELINE
let app, page
const $ = (q) => page.locator(q),
  btn = (n) => page.getByRole('button', { name: n, exact: true }),
  call = (...a) => page.evaluate((a) => hub.call(...a), a)
const count = (n) => page.waitForFunction((n) => Number(document.querySelector('.count')?.innerText) === n, n)
const shot = async (n) => {
  if (!process.env.PICHUB_SHOTS) return
  await page.waitForTimeout(260)
  fs.mkdirSync(process.env.PICHUB_SHOTS, { recursive: true })
  const png = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')
  )
  await sharp(Buffer.from(png, 'base64'))
    .resize({ width: 1150, withoutEnlargement: true })
    .png()
    .toFile(path.join(process.env.PICHUB_SHOTS, n + '.png'))
}
const errors = []
async function launch(executable = currentVersion) {
  app = await _electron.launch({
    executablePath: executable
      ? path.resolve(executable, /\.app$/.test(executable) ? 'Contents/MacOS/PICHUB' : '')
      : require('electron'),
    args: [
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--user-data-dir=' + home,
      ...(executable ? [] : [path.resolve(__dirname, '..')])
    ],
    env: {
      ...process.env,
      PICHUB_HIDDEN: process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true' ? '' : '1',
      PICHUB_TEST_HOME: home
    },
    timeout: 20000
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(5700)
  page.on('pageerror', (e) => errors.push(e.message))
  await $('.grid-viewport').waitFor()
  assert.equal(await app.evaluate(({ app }) => app.isPackaged), !!executable)
}
async function run() {
  await launch(previousVersion || currentVersion)
  const projects = []
  for (const name of ['夏日企划', '画册设计', '品牌参考']) {
    const root = await call('folder', { name })
    const child = await call('folder', { name: '首屏', parentId: root.id })
    projects.push({ root, child })
  }
  const paths = []
  for (let j = 0; j < 44; j++) {
    const i = j % 7,
      bg = ['#143e58', '#d34632', '#3f8c72', '#6566a6', '#b76c3e', '#006795', '#e1b465'][i],
      fg = ['#e7462d', '#fca47d', '#ffca53', '#bbe3be', '#e6af66', '#f5e09b', '#305228'][i]
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      (j % 2 ? 720 : 540) +
      '" height="540"><rect width="100%" height="100%" fill="' +
      bg +
      '"/><g transform="translate(' +
      (j % 2 ? 360 : 270) +
      ',266) rotate(' +
      j * 9 +
      ')">' +
      Array.from(
        { length: 7 },
        (_, k) =>
          '<ellipse fill="' +
          fg +
          '" cx="0" cy="-106" rx="' +
          (55 - (j % 12)) +
          '" ry="101" transform="rotate(' +
          (k * 360) / 7 +
          ')"/>'
      ).join('') +
      '<circle r="' +
      (49 + (j % 30)) +
      '" fill="' +
      bg +
      '"/></g></svg>'
    const target = path.join(
      temp,
      ['印花', '包装', '字体研究', '构成'][j % 4] + ' · ' + String(j + 1).padStart(2, '0') + '.png'
    )
    await sharp(Buffer.from(svg)).png().toFile(target)
    paths.push(target)
  }
  const { ids, errors: fail } = await call('import', paths)
  assert.deepEqual(fail, [])
  await call(
    'multi',
    ids.map((id, j) => [
      id,
      {
        tags: [j % 2 ? '海报' : '插画', j % 3 ? '花卉' : '春季'],
        url: 'https://' + (j % 2 ? 'art' : 'studio') + '.example.com/gallery/' + j,
        folders: j < 4 ? [projects[j % 2].child.id] : []
      }
    ])
  )
  await count(44)
  await $('.search input').fill('花卉')
  await count(29)
  await $('.grid-viewport').evaluate((el) => (el.scrollTop = 420))
  await page.waitForTimeout(150)
  await $('.navrow[title="品牌参考"]').click()
  await count(0)
  await btn('后退').click()
  await page.waitForTimeout(250)
  const returned = await page.evaluate(() => [
    document.querySelector('.search input').value,
    document.querySelector('.grid-viewport').scrollTop,
    document.querySelector('.count').textContent
  ])
  console.log('Search, scroll offset, count after Back', returned)
  if (previousVersion) {
    const before = await call('state')
    const originals = await Promise.all(ids.map((id) => call('path', id).then((p) => fs.readFileSync(p))))
    const version = await app.evaluate(({ app }) => app.getVersion())
    await app.close()
    await launch()
    await count(44)
    const after = await call('state')
    assert.deepEqual(after.folders, before.folders)
    for (const [j, id] of ids.entries()) {
      const old = before.items.find((i) => i.id === id),
        now = after.items.find((i) => i.id === id)
      for (const k of ['name', 'tags', 'folders', 'url', 'note', 'rating', 'annotations'])
        assert.deepEqual(now[k], old[k])
      assert.deepEqual(fs.readFileSync(await call('path', id)), originals[j])
    }
    console.log(
      'Opened ' +
        version +
        ' fixture in ' +
        (await app.evaluate(({ app }) => app.getVersion())) +
        '; 44 originals byte identical, IDs, metadata and folders retained'
    )
    await more(ids, projects)
    return
  }
  if (baseline) {
    console.log('Old version had compare/inbox?', await $('.compare,.navrow[title="待整理"]').count())
    return
  }
  assert.deepEqual(returned, ['花卉', 420, '29'])
  await btn('清除搜索').click()
  await count(44)
  await more(ids, projects)
}
run()
  .catch(async (err) => {
    console.error(err)
    if (page && !page.isClosed()) {
      console.log((await $('body').innerText()).slice(-700))
      await shot('error11').catch(() => {})
    }
    process.exitCode = 1
  })
  .finally(async () => {
    if (app) await app.close().catch(() => {})
    await fs.promises.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })

async function more(ids, projects) {
  const nav = (name) => $('.navrow[title="' + name + '"]').click()
  const stable = async () =>
    page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  const data = (id) => call('state').then((s) => s.items.find((i) => i.id === id))
  const tile = (id) => $('[data-card="' + id + '"]')
  await shot('explore')
  await nav('待整理')
  await count(40)
  await tile(ids[43]).click()
  await btn('完成整理').click()
  await count(39)
  assert.equal((await data(ids[43])).reviewed, true)
  await btn('撤销').click()
  await count(40)
  assert.equal((await data(ids[43])).reviewed, false)
  await btn('整理建议').click()
  await $('.dialog-organize').getByRole('button', { name: '来源网站' }).click()
  await $('.org-group').first().waitFor()
  assert.equal(await $('.org-group').count(), 2)
  await $('.org-card').first().click()
  await shot('group')
  await $('.dialog-organize footer .primary').click()
  await count(1)
  assert.equal((await call('state')).items.filter((i) => !i.folders.length).length, 1)
  await btn('撤销').click()
  await count(40)
  assert.ok((await call('state')).items.every((i) => i.tags.length === 2))
  console.log('Triage, undo, group by site, exclude one, 39 changes and undo OK')
  await tile(ids[43]).click()
  await $('.phi-recommend-row').first().waitFor()
  await shot('recommend')
  await $('.phi-recommend-row').first().click()
  await count(39)
  assert.equal((await data(ids[43])).folders.length, 1)
  await nav('全部素材')
  await count(44)
  await tile(ids[43]).click()
  await page.keyboard.press('f')
  const target = projects[2].child
  const picker = page.getByPlaceholder('筛选文件夹')
  await picker.fill('品牌参考')
  await picker.press('ArrowDown')
  await picker.press('Enter')
  await page.waitForFunction(
    async (id) => (await hub.call('state')).items.find((i) => i.id === id).folders.length === 2,
    ids[43]
  )
  await picker.press('Escape')
  const choosePlace = async (q) => {
    const find = page.getByLabel('查找分类或标签')
    await find.fill(q)
    assert.equal(await $('.find-place button').count(), 1)
    await find.press('Enter')
    await stable()
  }
  const finder = page.getByLabel('查找分类或标签')
  await finder.fill('首屏')
  assert.equal(await $('.find-place button').count(), 3)
  await finder.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.evaluate(() => document.activeElement.title), '画册设计 / 首屏')
  await page.keyboard.press('Enter')
  await count(3)
  await $('.folderrow[title="品牌参考"] .arrow').click()
  await choosePlace('品牌参考 首屏')
  assert.equal(await $('.folderrow.active').getAttribute('title'), '首屏')
  assert.ok((await data(ids[43])).folders.includes(target.id))
  await count(1)
  await tile(ids[43]).hover()
  await tile(ids[43]).locator('.card-bookmark').click()
  await page.waitForFunction(() => document.querySelector('.navrow[title="候选集"] small')?.innerText === '1')
  await choosePlace('夏日企划 首屏')
  await tile(ids[0]).click()
  await page.keyboard.press('Shift+b')
  await page.waitForFunction(() => document.querySelector('.navrow[title="候选集"] small')?.innerText === '2')
  await nav('候选集')
  await count(2)
  await tile(ids[43]).click()
  await tile(ids[0]).click({ modifiers: ['ControlOrMeta'] })
  assert.equal(await $('[data-card][aria-selected="true"]').count(), 2)
  await page.keyboard.press('Space')
  await $('.phv-shell').waitFor()
  await page.keyboard.press('Escape')
  await $('.phv-shell').waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.querySelectorAll('[data-card][aria-selected="true"]').length === 2)
  await page.keyboard.press('Escape')
  await btn('比较图片').click()
  await page.waitForFunction(
    () => [...document.querySelectorAll('.cmp-pane img')].filter((im) => im.naturalWidth).length === 2
  )
  // Screenshot housekeeping only. A disappearing status message must not delay the next action.
  if (process.env.PICHUB_SHOTS) await page.evaluate(() => document.querySelector('.toast')?.click())
  await shot('compare')
  await btn('同步放大').click()
  const transforms = await $('.cmp-pane img').evaluateAll((imgs) => imgs.map((im) => im.style.transform))
  assert.equal(transforms[0], transforms[1])
  assert.match(transforms[0], /1\.25/)
  await btn('滑动比较').click()
  await $('.cmp-split').focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await $('.cmp-split').getAttribute('aria-valuenow'), '54')
  await shot('swipe')
  await page.keyboard.press('Escape')
  await $('.cmp').waitFor({ state: 'hidden' })
  await count(2)
  console.log(
    'Suggestions, two projects, duplicate folder names, cross-folder shortlist and synchronized comparison OK'
  )
  await nav('全部素材')
  await count(44)
  await $('.explore-line[title="art.example.com"]').click()
  await count(22)
  await $('.color-choices button').first().click()
  const size = Number(await $('.count').innerText())
  assert.ok(size > 0 && size < 22)
  await shot('facets')
  await $('.trail button[title*="移除主色"]').click()
  await count(22)
  await $('.search input').fill('花卉')
  await count(15)
  await btn('保存为智能文件夹').click()
  await $('.dialog-smart input').first().fill('花卉来源')
  await btn('保存规则').click()
  await $('h1').filter({ hasText: '花卉来源' }).waitFor()
  await count(15)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(850, 545))
  await call('config', { theme: 'dark' })
  await nav('待整理')
  await count(39)
  await tile(ids[42]).click()
  await shot('dense')
  assert.ok(
    await page.evaluate(() =>
      [...document.querySelectorAll('.toolbar,.selection-tools,.nav-scroll,.details')].every(
        (el) => el.scrollWidth <= el.clientWidth + 2
      )
    )
  )
  await app.close()
  await launch()
  await nav('花卉来源')
  await count(15)
  await nav('候选集')
  await count(2)
  assert.ok((await data(ids[43])).folders.length === 2)
  console.log('Source + color + text, smart view, dark compact layout and restart persistence OK')
  await nav('全部素材')
  await count(44)
  const item = ids[42]
  await tile(item).click()
  await page.keyboard.press('Shift+b')
  await btn('撤销').waitFor()
  await page.keyboard.press('4')
  await page.waitForFunction(
    async (id) => (await hub.call('state')).items.find((i) => i.id === id).rating === 4,
    item
  )
  await btn('撤销').waitFor({ state: 'hidden' })
  assert.equal((await data(item)).shortlisted, true)
  await nav('候选集')
  await count(3)
  await tile(ids[0]).click()
  await page.keyboard.press('Shift+c')
  await $('.cmp').waitFor()
  assert.equal(await $('.cmp-pane img').first().getAttribute('alt'), (await data(ids[0])).name)
  await page.keyboard.press('Escape')
  await $('.cmp').waitFor({ state: 'hidden' })
  await tile(item).click()
  await page.keyboard.press('Delete')
  await count(2)
  await nav('废纸篓')
  await count(1)
  assert.equal(await tile(item).evaluate((el) => el.draggable), false)
  const dest = $('.folderrow[title="画册设计"]')
  await dest.evaluate((el, id) => {
    const dt = new DataTransfer()
    dt.setData('application/x-pichub', JSON.stringify([id]))
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, item)
  await $('.toast').filter({ hasText: '请先还原' }).waitFor()
  assert.deepEqual((await data(item)).folders, [])
  await nav('夏日企划')
  const file = path.join(temp, '新导入.png')
  await sharp({ create: { width: 100, height: 100, channels: 3, background: '#4f2841' } })
    .png()
    .toFile(file)
  await page.evaluate(() => {
    const el = document.createElement('input')
    el.type = 'file'
    el.id = 'dropped-file'
    el.hidden = true
    document.body.append(el)
  })
  await $('#dropped-file').setInputFiles(file)
  await dest.evaluate((el) => {
    const dt = new DataTransfer()
    dt.items.add(document.querySelector('#dropped-file').files[0])
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  })
  await $('h1').filter({ hasText: '画册设计' }).waitFor()
  await $('[data-card][aria-selected="true"]').filter({ hasText: '新导入' }).waitFor()
  console.log('No stale undo, selected image in slot A, trash protection and drop destination OK')

  // Every action here runs on a synthetic temporary collection.
  const selected = () => $('.asset-tile[aria-selected="true"]').count()
  await nav('全部素材')
  await count(44)
  await $('[data-card]').first().click()
  await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('Shift+ArrowRight')
  const range = await selected()
  await page.keyboard.press('Shift+ArrowLeft')
  const contracted = await selected()

  await nav('废纸篓')
  await count(1)
  await tile(item).click()
  const previousRating = (await data(item)).rating
  await page.keyboard.press('1')
  await stable()
  const trashRating = (await data(item)).rating

  await nav('候选集')
  await count(2)
  const pair = [ids[0], ids[43]]
  await call(
    'multi',
    pair.map((id, index) => [id, { note: '稿件 ' + index }])
  )
  await tile(pair[0]).click()
  await tile(pair[1]).click({ modifiers: ['ControlOrMeta'] })
  await page.getByLabel('批量追加备注').fill('复核')
  await btn('追加到 2 项').click()
  await page.waitForFunction(
    async (pair) =>
      (await hub.call('state')).items.filter((i) => pair.includes(i.id)).every((i) => i.note.endsWith('复核')),
    pair
  )
  await btn('更多功能').click()
  await page.getByRole('menuitem', { name: '撤销上次修改' }).click()
  await $('.toast').filter({ hasText: '已撤销' }).waitFor()
  const notes = await Promise.all(pair.map((id) => data(id).then((i) => i.note)))
  assert.deepEqual(
    { range, contracted, trashRating, notes },
    { range: 3, contracted: 2, trashRating: previousRating, notes: ['稿件 0', '稿件 1'] }
  )
  assert.deepEqual(errors, [])
  console.log('Range extension and contraction, read-only trash and single-step batch note undo OK')
  const originalFolders = (await data(ids[43])).folders
  const folder = await call('folder', { name: '临时项目' })
  const sub = await call('folder', { name: '子分类', parentId: folder.id })
  await call(
    'multi',
    [ids[41], ids[43]].map((id) => [id, { addFolders: [sub.id] }])
  )
  await nav('临时项目')
  await count(2)
  await tile(ids[43]).click()
  await page.keyboard.press('f')
  const choice = page.getByRole('option', { name: '夏日企划', exact: true })
  await choice.click()
  await btn('撤销').waitFor()
  await page.getByPlaceholder('筛选文件夹').press('Escape')
  assert.ok((await data(ids[43])).folders.includes(projects[0].root.id))
  await $('.folderrow[title="临时项目"]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除文件夹…' }).click()
  await page.getByLabel('将失去所有分类的 1 项素材移入废纸篓').check()
  assert.match(await $('.dialog-deleteFolder').innerText(), /仍属于其他文件夹的 1 项/)
  await btn('确认删除').click()
  await count(43)
  assert.equal((await data(ids[41])).trashed, true)
  assert.equal((await data(ids[43])).trashed, false)
  await btn('更多功能').click()
  await page.getByRole('menuitem', { name: '撤销上次修改' }).click()
  await $('.toast').waitFor()
  const undoResult = (await data(ids[43])).folders
  await btn('后退').click()
  await stable()
  const restoredHeading = await $('h1').innerText()
  await nav('废纸篓')
  await count(2)
  await btn('条件筛选').click()
  await $('.dialog-filter summary').click()
  await $('.dialog-filter input[placeholder="最小"]').first().fill('700')
  await $('.dialog-filter input[placeholder="最大"]').first().fill('750')
  await page.getByLabel('匹配任一条件').check()
  await btn('应用筛选').click()
  await count(1)
  await btn('永久删除当前结果（1）').click()
  await page.getByRole('dialog', { name: '永久删除 1 项？' }).getByText('永久删除', { exact: true }).click()
  await count(0)
  assert.equal(await data(ids[41]), undefined)
  assert.equal((await data(item)).trashed, true)
  assert.deepEqual({ undoResult, restoredHeading }, { undoResult: originalFolders, restoredHeading: '候选集' })
  assert.deepEqual(errors, [])
  console.log(
    'Shared items survive folder removal, filtered trash purge keeps non-matches and undo skips removed folders OK'
  )
  await nav('全部素材')
  const beforeCapture = (await call('state')).items.length
  const http = require('node:http')
  const image = await sharp({ create: { width: 48, height: 32, channels: 3, background: '#725198' } })
    .png()
    .toBuffer()
  const server = http.createServer((req, res) => {
    if (req.url === '/failed.png') {
      res.writeHead(404)
      res.end()
      return
    }
    res.writeHead(200, { 'Content-Type': 'image/png' })
    if (req.url === '/pause.png') {
      res.write(image.subarray(0, 8))
      return
    }
    res.end(image)
  })
  await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve))
  try {
    const base = 'http://127.0.0.1:' + server.address().port
    const links = ['/ok.png', '/failed.png', '/pause.png'].map((p) => base + p)
    await btn('更多导入方式').click()
    await page.getByRole('menuitem', { name: '收藏网址或图片链接' }).click()
    await $('.dialog-link textarea').fill(links.join('\n'))
    await $('.dialog-link input[type="checkbox"]').uncheck()
    await btn('保存到库').click()
    await $('.progress small').filter({ hasText: '/pause.png' }).waitFor()
    await btn('取消任务').click()
    await $('.toast').filter({ hasText: '已停止，已保存 1 项' }).waitFor()
    assert.equal(await $('.dialog-link textarea').inputValue(), links.slice(1).join('\n'))
    assert.equal((await call('state')).items.length, beforeCapture + 1)
    await btn('取消').click()
  } finally {
    server.closeAllConnections()
    server.close()
  }
  console.log('Cancelled link import preserves incomplete inputs and counts only committed items OK')
  await nav('夏日企划')
  const lost = path.join(temp, '等待重试.txt')
  fs.writeFileSync(lost, '尚未完成')
  await $('#dropped-file').setInputFiles(lost)
  fs.unlinkSync(lost)
  await dest.evaluate((el) => {
    const dt = new DataTransfer()
    dt.items.add(document.querySelector('#dropped-file').files[0])
    el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  })
  await $('.dialog-errors').waitFor()
  fs.writeFileSync(lost, '副本重试成功')
  await btn('重试失败项').click()
  await $('.dialog-errors').waitFor({ state: 'hidden' })
  const recovered = (await call('state')).items.find((i) => i.name === '等待重试')
  assert.deepEqual(recovered?.folders, [projects[1].root.id])
  assert.deepEqual(errors, [])
  console.log('Failed drop retried into the original target folder OK')
}

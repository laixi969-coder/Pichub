"""Build a portable, offline Chinese setup and acceptance guide with real test screenshots."""
from pathlib import Path
import sys, base64, csv, html, json
from collections import Counter

src = Path(__file__).resolve().parents[1]
photos = Path(sys.argv[1])
out = Path(sys.argv[2])
version = json.loads((src / 'package.json').read_text(encoding='utf-8'))['version']
def data(path, mime='image/png'):
    return 'data:'+mime+';base64,'+base64.b64encode(path.read_bytes()).decode('ascii')
def shot(name, description):
    label = html.escape(description, quote=True)
    image = data(photos / (name + '.png'))
    return (f'<button class="shot" type="button" aria-label="放大查看{label}">'
            f'<img alt="{label}" src="{image}"></button>')
with (src/'docs'/'需求验证.csv').open(encoding='utf-8-sig') as f:
    rows = list(csv.reader(f))[1:]
assert len(rows) == 76
counts = Counter(r[3] for r in rows)
status = ''.join('<option>'+html.escape(s)+' · '+str(n)+'</option>' for s,n in counts.items())
tr = ''.join('<tr>'+''.join('<td>'+html.escape(r[i])+'</td>' for i in [0,2,3,4,5])+'</tr>' for r in rows)
style = """
*{box-sizing:border-box}body{background:#f3f4f8;color:#282838;margin:0;font:15px/1.75 -apple-system,'PingFang SC','Microsoft YaHei',sans-serif}
header{background:#fff;border-bottom:1px solid #e4e4ec;padding:12px 6vw;display:flex;align-items:center;gap:12px;font-size:14px;flex-wrap:wrap}
header b{letter-spacing:.06em;font-size:17px;margin-right:auto}
header a{text-decoration:none;color:#57546c;padding:0 4px}
main{max-width:1130px;padding:0 26px;margin:auto}
section{margin:26px 0;background:white;padding:clamp(18px,3vw,40px);border:1px solid #e6e7ef;border-radius:17px}
#hero{background:transparent;border:0;text-align:center;margin:0;padding-bottom:8px}
h1{font-size:clamp(25px,4vw,42px);line-height:1.3;letter-spacing:-.02em;margin:0}
h2{margin:0 0 20px;font-size:24px;line-height:1.5}h3{font-size:16px;margin:18px 0 4px}p{margin:4px 0 12px;color:#5b5c72}
span{font-size:12px;color:#6952ce;font-weight:650;letter-spacing:.1em}
#hero>.shot{margin:20px auto auto;box-shadow:0 12px 32px #22214518}
.cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:28px}img{max-width:100%}
ol{padding-left:23px}li{margin-bottom:10px}
article{display:grid;grid-template-columns:minmax(0,4fr) minmax(0,6fr);align-items:center;gap:28px;padding:24px 0;border-top:1px solid #e8e9ed;scroll-margin:12px}
article:last-child{padding-bottom:0}article h3{font-size:20px;line-height:1.5;margin:0 0 10px}
article p,.tip{font-size:14px;margin:8px 0}
.links{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 18px}.links a{text-decoration:none;color:#5642b2;background:#f2f0ff;padding:6px 12px;border-radius:8px;font-size:14px}
a:hover{text-decoration:underline}
.shot{cursor:zoom-in;display:block;background:none;line-height:0;max-width:100%;padding:0;border:1px solid #dddfe9;border-radius:10px;overflow:hidden;margin:auto}
.shot:hover{border-color:#7663dc}
.shot img{display:block;height:auto}
dialog{border:0;border-radius:12px;padding:10px;max-width:96vw;max-height:96vh}
dialog::backdrop{background:#151626cf}dialog img{display:block;margin:auto}
dialog button{color:#4d3eb0;font:inherit;border:0;background:#f2f0ff;border-radius:6px;padding:3px 12px;cursor:pointer}
dialog div{display:flex;align-items:center;gap:8px;justify-content:space-between;margin-bottom:8px}
dialog figure{overflow:auto;margin:0;max-height:80vh}dialog img{max-width:none}
code,kbd{border-radius:5px;padding:3px 5px;background:#eeedf9;color:#5342ad;font:13px monospace;overflow-wrap:anywhere}
.note{background:#f6f4ff;border-radius:9px;padding:13px 18px;color:#564b84;font-size:14px;margin-top:16px}
input,select{border-radius:7px;font:inherit;border:1px solid #dadcea;background:#fff;padding:5px 10px;color:inherit;max-width:100%;margin:6px 9px 16px 0}
input{width:310px}table{width:100%;border-collapse:collapse;font-size:13px;text-align:left;line-height:1.68;min-width:780px}
th,td{padding:10px;vertical-align:top;border-bottom:1px solid #e8e9ed}th{background:#f6f7fc;position:sticky;top:0}td:nth-child(2){width:15%;font-weight:600}td:nth-child(3){color:#6150bb;width:11%}td:nth-child(4){width:33%}
.scroll{overflow:auto;max-height:80vh}footer{text-align:center;padding:0 0 28px;font-size:13px;color:#747488}
@media(max-width:740px){.cols,article{grid-template-columns:1fr;gap:12px}main{padding:0 10px}header a{font-size:12px}#hero{padding-inline:0}header{gap:7px}header b{flex-basis:calc(100% - 44px)}section{margin:16px 0}article{padding:18px 0}}
@media print{.scroll{overflow:visible;max-height:none}section{break-before:page}tr{break-inside:avoid}input,select{display:none}}
"""
doc=f"""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PICHUB {version} · 安装与使用</title><style>{style}</style></head><body>
<header><img width="31" alt="" src="{data(src/'assets'/'brand.svg','image/svg+xml')}"><b>PICHUB</b><a href="#install">安装升级</a><a href="#browser">浏览器采集</a><a href="#work">四个场景</a><a href="#data">备份迁移</a><a href="#checks">验证基线</a></header>
<main><section id="hero"><p><span>{version}　 /　 中文本地版</span></p><h1>从收集灵感到选定设计稿</h1>
<p>网页图片和本地素材放在同一个库。免费使用，无需注册。点击截图可以放大查看。</p>
{shot('explore','全部素材和右侧的查找线索')}</section>
<section id="install"><span>01　/　开始使用</span><h2>安装或升级 PICHUB</h2>
<div class="cols"><div><h3>Mac · Apple 芯片</h3><p>打开 <code>PICHUB-{version}-mac-arm64.dmg</code>，把 PICHUB 拖入 Applications。从「应用程序」启动后可推出磁盘映像。</p><p>已在 Apple 芯片 Mac 上测试。采用本地临时签名，未经 Developer ID 签名和公证。</p></div>
<div><h3>Windows · x64</h3><p>运行名称以 <code>Setup.exe</code> 结尾的安装程序。便携版需完整解压 <code>PICHUB-{version}-win-x64.zip</code>，再打开 PICHUB.exe，保留同目录的运行时文件。</p><p>两个包均未签名。安装与卸载尚未在实际用户电脑验证。</p></div></div>
<p><b>第一次使用</b>　启动后会创建「我的资源库」。点左上角库名可以查看位置、新建或打开其他库。试着拖入一张图片，选中后在右侧查看尺寸和主色。</p>
<div class="note"><b>从 1.0 或 1.1.0 升级</b>　先<a href="#data">备份整库</a>，退出旧版再更新。用新版打开原库，无需重新导入。原有未分类素材也可能出现在「待整理」，这是同一批素材的另一种查看方式。单独加载过浏览器扩展的用户还需要更新扩展。</div></section>
<section id="browser"><span>02　/　浏览器采集</span><h2>把网页上的图存进当前库</h2>
<div class="cols"><div><ol><li>在桌面端点右上角拼图图标，开启本机采集服务，复制配对码。</li>
<li>Chrome 打开 <code>chrome://extensions</code>，Edge 打开 <code>edge://extensions</code>。启用开发者模式，点「加载已解压的扩展程序」，选择包含 <code>manifest.json</code> 的 <b>PICHUB-extension</b> 文件夹。保留这个目录。</li>
<li>在普通网页点扩展图标，粘贴配对码并连接。核对库名后，按尺寸或格式选图。点「搜索」输入上级和下级分类名，或点「待整理」暂不分类。</li>
<li>填入可选标签和备注，点击收藏。下次可以直接点常用或最近分类，点近期标签即可添加，再点一次移除。</li></ol></div>
{shot('browser','Chromium 采集面板的分类搜索与待整理入口')}</div>
<h3>连续采集和截图</h3><p>点「在本页快速采集」，核对悬浮区中的保存位置。按住 <kbd>Option</kbd> 或 <kbd>Alt</kbd> 单击图片，也可以把图片拖入悬浮区。分类、标签、备注沿用开启时的设置。点 × 或刷新网页即可停止。</p>
<p>需要原网页时可存书签。原图因登录或权限无法访问时，可用「可视区」「框选」或「整页」截图。仅采集有权保存的内容。单张上限 12 MiB，其他限制见扩展目录内的 README.md。</p>
<div class="note"><b>升级扩展到 {version}</b>　把新版扩展完整放到原来加载的位置，在浏览器扩展管理页点「重新加载」，核对版本号。改用新目录时请停用旧扩展再加载新版，必要时重新配对。<br>
<b>换库后</b>　先在桌面端切库，再在扩展点「刷新分类」。如保存时库或分类已变化，请重新确认。旧版桌面端无法可靠区分同名空库或复制库。扩展每次只选一个分类，各库偏好分开记录。点「设置」可清除分类和标签偏好并保留配对。</div>
<p class="tip">连接时保持桌面端运行和解锁。服务默认关闭，仅监听本机 127.0.0.1 的 47831 端口。配对码请勿外传，可在桌面端重置。扩展实测环境为 Chromium。Edge 和 Firefox 尚未实机验证，Firefox 仅提供临时加载方式，暂无 Safari 包。</p></section>
<section id="work"><span>03　/　四个场景</span><h2>用一批参考图试试新版</h2>
<nav class="links" aria-label="场景跳转"><a href="#inbox">先收后分</a><a href="#group">批量归类</a><a href="#facets">按线索找图</a><a href="#compare">比较候选图</a></nav>
<article id="inbox"><div><h3>1　刚收的图放在哪个项目？</h3>
<ol><li>打开左侧「待整理」，选中一张图。右侧「建议归类」会列出可选路径及理由，如同一网站或相同标签。核对后点路径即可加入。</li>
<li>一张图可同时用于多个项目。按 <kbd>F</kbd> 打开文件夹选择器，查找另一个项目再添加。两个位置共用同一份素材。</li>
<li>只想保留标签时，点「完成整理」。素材仍在「全部素材」和「未分类」中，右键可以「放回待整理」。</li></ol>
<p>建议来自本库已有的归类记录。新库可能暂时没有建议。</p></div>
{shot('recommend','检查器中建议归类的项目路径和依据')}</article>
<article id="group"><div><h3>2　几十张图怎样一次分好？</h3>
<ol><li>选中要处理的素材，点顶部「整理」。没有选中素材时，处理范围为当前列表。</li>
<li>点「来源网站」，逐组核对缩略图。可以取消勾选个别图片，再为每组指定已有文件夹或新建顶级文件夹。</li>
<li>查看底部数量再点「确认归类」。图中 40 项取消勾选 1 项，剩下 39 项归入两个目标。</li></ol>
<p>也能按类型、相同标签或文件名前缀分组。操作保留已有分类和标签。撤销此次归类时，新建文件夹会保留。</p></div>
{shot('group','按来源分组并排除一项后的归类预览')}</article>
<article id="facets"><div><h3>3　忘了名字，只记得来源和颜色</h3>
<ol><li>打开「全部素材」并取消选中。右侧「按线索查找」会列出当前结果中的来源、颜色、标签和画面方向。</li>
<li>点来源网站，再点常见颜色。图中选中一个网站和红色后剩下 10 项。点上方条件旁的 × 可单独移除该条件。</li>
<li>需要反复查看时，点条件栏「保存」，给智能文件夹起名并保存规则。</li></ol>
<p>知道项目名时可直接在左侧「查找分类或标签」输入「品牌参考 首屏」，区分不同项目的同名子文件夹。</p></div>
{shot('facets','来源网站与主色组合筛选')}</article>
<article id="compare"><div><h3>4　跨项目挑出更合适的版本</h3>
<ol><li>悬停在图片上点书签图标，或选中后按 <kbd>Shift + B</kbd>。切换文件夹继续添加，再打开左侧「候选集」。</li>
<li>至少加入两张可显示的图片，点「比较」或按 <kbd>Shift + C</kbd>。并排查看时滚轮同步缩放，放大后拖动平移。</li>
<li>点「滑动比较」，拖动分界线看差异。有更多候选时，点上方 A 或 B，再点底部缩略图替换该侧。按 <kbd>Esc</kbd> 返回。</li></ol>
<p>移出候选集会保留原件和分类。标有「预览图」的格式使用缩略图，核对精细细节时请打开原件。</p></div>
{shot('compare','两张候选图并排比较和底部的切换区')}</article>
<h3>预览、查重与其他工具</h3><p>双击图片预览，编辑时选「保存副本」保留原件。右上角「…」中的「以图找图」可按颜色与构图寻找相似图。清理前用「查找相同或相似项」核对各版本，移入废纸篓的素材仍可还原。</p>
<p>左下「工具与插件」提供拼图、声明式 JSON 动作和本机 Ollama 连接。模型需另行准备，接口仅通过模拟服务验证。专业格式的显示效果取决于预览支持和设备编解码器。</p></section>
<section id="data"><span>04　/　数据保护</span><h2>备份和迁移</h2>
<p><b>备份整库</b>　点库名选择「备份整库」，目标选当前资源库之外的目录。用「打开资源库」打开备份，抽查几张图和整理信息。手动搬移时，先退出 PICHUB，保留整个 .pichub 文件夹。</p>
<p><b>迁移已有收藏</b>　建议先备份原始素材库，再新建空白 PICHUB 库，选「导入旧版素材库（试验）」并指向 .library 目录。只用合成样本验证过，未支持 第三方素材包格式 双向转换，受保护目录及回收站会跳过。</p>
<p><b>导出所选</b>　可输出原件、分类目录、指定尺寸的图片、CSV 清单或 .pichubpack。清单内可能含本地路径和来源。应用锁只锁界面，磁盘没有加密。</p>
<div class="note">不要在多台设备同时写入同一资源库。需要跨设备时使用完整备份或素材包，保留旧库直到新库核对完毕。</div></section>
<section id="checks"><span>05　/　交付边界</span><h2>1.0 验证基线 · 76 项</h2>
<p>下表保留 1.0 版的需求验证记录，状态只对应当时的样本和环境。1.1 的整理、检索、比较和扩展功能见上方场景。1.1.1 的修复范围见交付目录的验证记录。旧表未按新版逐项复验。</p>
<input type="search" aria-label="搜索清单" placeholder="搜索编号、功能或验收说明" id="q"><select id="filter" aria-label="验收状态"><option>全部状态</option>{status}</select> <b id="count">76 项</b>
<div class="scroll"><table><thead><tr><th>编号</th><th>需求</th><th>状态</th><th>实现情况</th><th>边界与待测项</th></tr></thead><tbody>{tr}</tbody></table></div></section></main>
<dialog id="zoom" aria-labelledby="zoom-label"><div><b id="zoom-label"></b><button type="button">关闭</button></div><figure></figure></dialog>
<footer>PICHUB {version}　·　界面截图来自隔离测试资源库，图片为合成样本</footer>"""
doc+="""
<script>
const search=document.querySelector('#q'), select=document.querySelector('#filter')
function update(){
 const word=search.value.toLowerCase().trim(),key=select.value.split(' · ')[0]
 let n=0
 for(const r of document.querySelectorAll('tbody tr')){
  r.hidden=!r.textContent.toLowerCase().includes(word)||(select.selectedIndex!==0&&r.cells[2].textContent!==key)
  if(!r.hidden)n++
 }
 document.querySelector('#count').textContent=n+' 项'
}
search.oninput=select.onchange=update
const zoom=document.querySelector('#zoom')
for (const button of document.querySelectorAll('.shot')) button.onclick=()=>{
 const img=button.querySelector('img')
 document.querySelector('#zoom-label').textContent=img.alt
 zoom.querySelector('figure').replaceChildren(img.cloneNode())
 zoom.showModal()
}
zoom.querySelector('button').onclick=()=>zoom.close()
zoom.onclose=()=>zoom.querySelector('figure').replaceChildren()
</script></body></html>"""
out.write_text(doc,encoding='utf-8')

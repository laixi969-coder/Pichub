# PICHUB 1.1.1

本地优先的中文素材库与浏览器采集扩展。免费使用，无账户、试用期、设备名额、订阅或激活流程。所有基本操作可离线使用。

本次修复跨项目误删、范围筛选、切库误投、旧配置恢复和采集重试等问题。参见 [优先处理的十个问题](docs/本次交付.md) 与 [工程审查范围](docs/工程审查.md)。

## 从 1.0 或 1.1.0 升级

先在「资源库管理」备份整库，再退出旧版并更新应用。用 1.1.1 打开原库即可，不用再导入。单独加载的浏览器扩展需要同步更新并在扩展管理页重新加载。更换加载目录时先停用旧扩展，必要时重新配对。

- 网页选「待整理」即可先存下来。桌面端可以按来源、共同标签、文件名前缀或素材类型预览分组，再确认归类。撤销归类会保留新建的空文件夹。
- 选中素材后按 F 可以追加多个项目。建议归类依据本库历史，显示具体理由。只想保留标签的素材可以点「完成整理」，之后在「未分类」里仍然能找到。
- 没选中素材时，右栏按当前结果显示来源、颜色、标签和构图方向。左侧搜索框支持用空格分开父子目录名。上方搜索框查找素材内容。常用条件可以保存为智能文件夹。
- 缩略图右上角的书签或 Shift+B 将素材加入候选集。选好两张图片后按 Shift+C 比较。支持同步缩放、拖动和滑动比较。按 Esc 返回。
- 详见 [交互与分类设计](docs/交互与分类设计.md) 与 [验收范围](docs/本次交付.md)。1.0 验证表作为历史记录保留。

## 使用

1. Apple 芯片 Mac 打开 DMG，将 PICHUB 拖入应用程序，再从应用程序启动。本地构建仅使用临时签名，未做 Developer ID 签名与公证。Windows x64 选择当前用户安装包，或完整解压便携包后启动 PICHUB.exe。Windows 包未签名，安装和卸载尚未在实际用户电脑验证。
2. 首次打开自动创建默认资源库。点击左上库名可新建、打开、合并、备份或试验性导入 旧版 .library 目录。建议在独立新库迁移，保留来源库备份。不要在两台电脑上同时写入同一个库。
3. 拖入本地文件或目录。双击预览，F 归类，G 调用快捷动作。筛选时可以保存预设，也可以保存为智能文件夹。更多操作可在右键菜单、顶部「…」和「工具与插件」找到。
4. 浏览器端请见 [安装、权限、限额和 API](extension/README.md)。浏览器采集默认关闭。通过右上拼图按钮开启并复制配对码。扩展目录需保留在固定位置。
5. 工具中的本地模型可选。仅使用本机运行的 Ollama 服务，自行准备本地模型后才可分析或向量检索。模型接口用模拟服务验证，未验证真实模型推理。普通检索和以图找图无需模型。

## 数据约定

- 每个 .pichub 目录含 catalog.sqlite、originals、previews。单个素材拥有稳定 ID、原始文件、内容摘要、元数据、多对多分类、标签、星级、备注、标注、时间戳和废纸篓状态。图片标注按原图相对坐标保存，音视频笔记带时间点。清空废纸篓会永久移除所选库内文件。
- 导入复制原件。默认复用相同内容，可选跳过或保留副本。查重时对现有原件重新核对内容，相似图另用感知指纹。手动设封面仅替换预览。整库备份保留手动封面，合并及 .pichubpack 交换包重新生成预览。
- 选中素材可导出文件、目录、CSV、调整尺寸的图片和 .pichubpack。CSV 含本地路径和来源，分享前先检查。应用锁只限制访问界面，不执行磁盘加密。
- 应用配置与扩展密钥在用户配置目录 settings.json，切勿分享。应用内点左上库名可查看当前库完整路径。支持复制 pichub:// 链接并粘贴到搜索框，在当前库定位对应素材或分类。
- 关闭应用后才可使用文件管理器复制整个库。日常备份请直接用库管理的「备份整库」。恢复时选择「打开资源库」并指向备份目录。只保留导出的文件不足以恢复全部整理信息。

## 从源码运行

本轮用 Node.js 25.8.0、Electron 43.8.3 和本地打包工具。依赖由 package-lock.json 锁定。建议使用支持 node:sqlite 的 Node.js 24 或 25。首次安装需可获取 npm 包和 Electron 运行时。

```sh
npm ci
npm test
npm start
```

### 目录

| 路径 | 职责 |
|---|---|
| main/index.cjs、preload.cjs | 窗口与应用生命周期、受限 IPC、本地媒体协议、采集开关、导入队列与目录监测 |
| main/library*.cjs | SQLite 事务、导入恢复、合并、备份、素材包与只读迁移 |
| main/media.cjs、tools.cjs | 图片分析、系统预览、媒体信息、工作线程查重 |
| main/extras.cjs、bridge.cjs | 本地工具、模型与扩展配对接口 |
| src | React 桌面窗口、网格虚拟化、多媒体查看器、检查器、筛选与工具面板 |
| extension | 可直接加载的 Manifest V3 采集扩展 |
| samples | 可在工具中加载的声明式插件样例 |
| tests、scripts | 独立样本测试、应用联调、打包与磁盘映像验证 |

### 开发与验收

测试使用隔离的用户配置和临时样本。不要把自己的真实资源库设为测试目标。桌面用例替代系统文件选择框的返回值，执行真实的主进程和渲染进程。扩展测试需本机 47831 端口空闲。

```sh
npm run build
node tests/desktop.cjs
PICHUB_EXTENDED=1 node tests/desktop.cjs
node tests/journey.cjs
node tests/boundaries.cjs
PICHUB_CHROMIUM="/path/to/chromium" node tests/bridge-browser.cjs
PICHUB_DEV=1 PICHUB_CHROMIUM="/path/to/chromium" node tests/bridge-browser.cjs
```

macOS 在 Apple 芯片上运行以下命令。验证脚本只读挂载 DMG、检查签名、调用映像内主程序和扩展，然后卸载。可加 PICHUB_SHOTS 指向测试截图输出目录。

```sh
npm run release:mac
PICHUB_CHROMIUM="/path/to/chromium" npm run verify:mac
# 两份本地 DMG 的跨版本验证，可选
bash scripts/verify-upgrade.sh /path/to/old.dmg /path/to/new.dmg
```

独立 Windows x64 环境可执行 `npm run test:win`。它用安装的 Electron 运行时组装临时应用，直接运行其中的 PICHUB.exe，结束后移除临时构建。此流程不安装到系统。

Windows 打包脚本用于从 macOS 或 Linux 交叉构建。需准备对应版本的 Windows x64 Electron 存档、zip、unzip。安装 makensis 可同时生成 NSIS 安装包，有 7z 时会逐文件比对安装包载荷。若已经有校验匹配的 Electron 缓存，可省略 PICHUB_ELECTRON_ZIP。此流程只验证包内容，仍需 Windows 环境完成启动、安装及卸载测试。

```sh
PICHUB_ELECTRON_ZIP="/path/to/electron-v43.8.3-win32-x64.zip" npm run dist:win
```

打包后的第三方声明在 ui/THIRD_PARTY.txt 和 Electron 随附的许可文件中。功能边界及本次实测范围见 docs 目录。

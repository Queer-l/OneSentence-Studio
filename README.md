# 一句话游戏工坊

游戏策划可以输入一句描述，生成可离线打开的单文件 HTML 游戏。Electron 提供桌面界面，Java 负责生成和校验，玩法模板还会提供通关路线。

项目范围包括单人原型生成、任务对话、预览诊断、游戏库和玩法插件。多人联机、云端同步、关卡编辑器和插件市场留待后续。

项目仓库见 [OneSentence Studio](https://github.com/Queer-l/OneSentence-Studio)，架构、扩展契约及失败处理见 [系统设计文档](docs/OneSentence-Studio.docx)，本次优化记录见 [优化说明](docs/OPTIMIZATION.md)。Windows 发行包的启动和校验步骤见提交目录中的 `release/RELEASE.md`。

## Windows 安装包

在 [GitHub Releases](https://github.com/Queer-l/OneSentence-Studio/releases/latest) 下载 Windows x64 安装包。双击安装包，选择安装位置，再从开始菜单打开「一句话游戏工坊」。安装包自带 Java 21 运行时。安装版的游戏、版本数据和模型设置写入应用的用户数据目录。可以从游戏库的「打开游戏目录」找到游戏与版本文件。

从源码重建安装包时，在 Windows x64 的工程根目录执行 `npm.cmd ci` 和 `npm.cmd run build:installer`。脚本构建引擎与插件，校验下载的 Java 运行时，并将安装程序写入同级 `release` 目录。

## 启动

在本目录使用 PowerShell。需要 Node.js 22 或更新版本、JDK 21 或更新版本（带 javac）和 Maven 3.9。安装依赖时需要访问 npm 和 Maven 仓库。

```powershell
npm.cmd ci
npm.cmd run build:engine
npm.cmd start
```

如果当前目录的依赖与引擎已经构建好，直接运行 `npm.cmd start`。在「生成」页可以选一个示例，或直接输入玩法描述，然后按 Enter 发送。Shift+Enter 可以换行。生成后，可从对应消息试玩、另存 HTML，或点「保存到游戏库」将游戏加入项目的 `games/`。

左侧可新建和切换任务。消息、草稿和模板选择保存在本地。每个任务是一段独立对话，消息、草稿、模板选择和版本号互不影响。可以在一个任务生成时切换到另一个任务继续发送，不同任务会并行生成；同一任务在生成完成前不能重复发送。左侧任务会标记「生成中」。在线模式下，继续使用同一模板生成时，会附带当前任务中该模板最近四条成功生成的需求或对话。

在成果卡片点击「基于此版本修改」，输入改动并发送。工坊从选中版本的 HTML 读取源码和可调参数，交给在线模型生成可单独试玩的新版本。原版本可继续试玩和保存。版本号按同一任务内成功生成的顺序增加，成果会注明基于哪一版。

在对话顶部点击「打开 HTML」，可载入 1 MB 以内的 UTF-8 HTML 文件并编辑源码。保存后会在当前任务中出现一张成果卡片。若尚无任务，保存时会创建任务。已有成果可通过「编辑 HTML」修改并保存为新版本。适合导入内嵌脚本、样式和资源的单文件游戏。

顶栏的「工作台」集中编辑 HTML。可直接从左侧打开游戏库文件，也可点「打开 HTML」导入本地文件，编辑后保存到游戏库。对话和游戏库的编辑按钮会打开工作台。切换顶栏页面时会保留当前草稿，打开其他文件或关闭文件前会确认未保存的修改。

源码编辑器显示行号，并高亮 HTML、CSS 和 JavaScript。编辑时会检查 HTML 标签、`<style>` 规则和 `<script>` 语法。点击问题列表可跳到对应行列，运行时问题可通过试玩查看。

编辑时可点「试玩当前修改」，在预览窗口运行此刻的 HTML 草稿。关闭预览后可继续编辑，再点一次即可试玩新的内容。确认效果后再选择保存。从本地直接打开的 HTML 适合使用内嵌资源；从游戏库打开的文件也可以加载原游戏目录内的相对资源。

用在线模型自由生成时，可在需求里注明想调的数值。模型会随 HTML 返回适合玩法的参数、范围、步长和默认值。打开「试玩」，游戏有可调参数时会显示「边玩边调」面板。实时参数拖动即可应用，标注「下一局生效」的参数在游戏重开时使用。「保存为新版本」会将当前数值写入新的 HTML 并保存到游戏库。对应任务仍在列表时，新版本也会出现在任务中。

## 游戏库

「游戏库」打开时重新扫描 `games/`，按修改时间展示其中的 HTML 文件。可以从卡片直接试玩。手动放入 `.html` 或 `.htm` 文件后，点击「刷新」即可显示。游戏文件会保留在本地，重启应用后仍可读取。

游戏库卡片显示来源任务、模板和版本。来源任务仍在列表时，可以从卡片跳回对应成果。手动放入的文件显示为「本地 HTML」。

在游戏库输入游戏名称、任务名或版本号可查找已保存的作品，例如输入「迷宫 V2」查找第二版。在来源列表选择一个任务，可按版本号从新到旧浏览；选择「本地 HTML」可查找手动导入的作品。打开游戏详情也可以直接查看同一任务的其他已保存版本。

搜索「迷宫 V2」也会匹配名为「迷宫 V2.html」的本地游戏。打开作品详情，点击「对比版本」，可选择同一任务中另一份已入库的版本，并排查看生成需求、来源版本和已记录的调参值，或分别试玩。两份本地 HTML 也能手动选来对照试玩。

点击「启动对话」可基于卡片对应的版本继续修改。已有来源对话时沿用原任务，本地 HTML 会打开专属对话。发送修改请求需要启用在线模型。

点击游戏库卡片的「上传展示图片」，可选择不超过 1 MB 的 PNG、JPEG 或 WebP。图片保存在本地游戏库，刷新和重启后仍会显示，之后可通过「更换展示图片」替换。

在游戏库卡片点击「编辑 HTML」可修改游戏名称和源码。「新建保存」会把副本加入游戏库。「覆盖保存」会更新当前文件并保留原文件名和版本号。点击「删除」并确认后，HTML 会移入系统回收站，来源任务保留对话记录。

任务成果和游戏库的「试玩」会打开应用内预览。预览窗口下方列出运行期间发现的控制台错误与资源加载失败，点击「重新加载」可重新检查。预览支持内嵌资源和游戏文件所在目录内的本地资源。

## 对话模式

在「生成」页的玩法模板中选择「对话模式」，可以像聊天一样与在线模型讨论玩法、询问规则或让它帮忙构思。每次发送后，模型会先判断这次输入是否需要生成 HTML 文件，并返回判断结果：不需要时只显示普通对话回复；需要时生成可试玩的 HTML 游戏，并在游戏卡片上方同时显示模型的对话回复。其他玩法模板在模型判断输入只是提问或讨论时，也会以同样的方式只回复对话。对话模式需要先在「我的」启用在线模型。

## 本地示例与在线生成

未指定玩法时使用「空模板（自由生成）」。在线模式下，空模板要求生成带有操作提示、进度反馈、结束条件和重开的单文件游戏。引擎检查 HTML 结构、外部脚本和样式引用，发现问题时让模型尝试修正一次。初次构建使用本地示例模式，各模板均提供固定示例，空模板自带「点星星」示例。

选择玩法模板后，在线模型根据基础规则、胜负和结算要求生成完整 HTML。画风、操作方式、难度和扩展机制由用户输入决定。引擎检查 HTML 格式和离线依赖，并在发现问题时请求模型修正一次。实际玩法通过试玩确认。

在「模板管理」点「创建模板」，可手动填写名称、简介和默认设定。也可选择 HTML 后点「根据 HTML 用 AI 生成模板」，将源码发送给当前在线模型，自动填入可编辑的模板资料。确认后点击「生成插件 JAR」，应用会将插件保存到 `runtime/plugins/` 并自动启用。点插件详情里的「导出 JAR」可保存副本。将文件复制到另一台运行新版应用的电脑的插件目录，刷新并启用即可使用。

在自建模板的详情中选择「编辑并重新打包」，可修改名称、玩法简介、默认设定，并保留、替换或移除已有 HTML。保存后可导出更新后的 JAR。

创建或编辑模板时，可以上传不超过 1 MB 的 PNG、JPEG 或 WebP 作为展示图片。图片会显示在模板卡片和详情中，并随 JAR 一起导出。重新打包时可保留、替换或移除图片。

创建模板时填写基础规则、胜负和结算。上传的 UTF-8 HTML 文件（最大 256 KB）随 JAR 保存，供在线模型参考，也可作为本地示例页面。请将样式、脚本和资源内嵌到页面中。

按输入定制关卡时，打开顶栏「我的」，选择 OpenAI 兼容、OpenAI Responses 或 Anthropic，填写配置名称、供应商地址、模型名称和 API Key。在列表点「使用」即可切换。API Key 由操作系统加密。OpenAI 兼容使用 `/chat/completions`，OpenAI Responses 使用 `/responses`，Anthropic 使用 `/messages`。Responses 可填写供应商的基础地址或完整 `/responses` 地址。旧版在线配置和命令行直接调用可通过 `GAMEFORGE_MODEL_API_KEY` 提供密钥。

已保存的模型配置支持「测试连接」「编辑」和「删除」。连接测试会向该模型发送一次实际请求。编辑时留空 API Key 可沿用同一供应商地址和接口格式下的已有密钥。删除当前配置时会切回本地示例。

## 安装独立模板

点击解谜随核心构建。网格迷宫只依赖公开的 `GameTemplate` SPI，单独构建为 `grid-maze.jar`。

```powershell
mvn -f engine/pom.xml -pl template-spi -am install
mvn -f plugins/grid-maze/pom.xml package
```

在「模板管理」中打开插件目录，将 `plugins/grid-maze/target/grid-maze.jar` 放入并刷新。点击模板卡片查看玩法介绍，在右侧启用或停用插件。生成页会同步更新模板列表。插件加载失败时，页面会显示原因。`npm.cmd run build:engine` 会构建引擎和随附插件，并在配置文件不存在时写入示例配置。

节奏跑酷、弹球打砖块、记忆翻牌、贪吃蛇和接金币各自打包为独立插件。应用首次发现这些随附插件时会安装并启用。离线模式提供固定示例。在线模式按基础规则和用户描述生成完整游戏，可离线试玩。

接入时只复制插件 JAR，核心源码和核心 JAR 保持原样。每次调用引擎会重新读取启用列表，桌面端刷新后即可使用，无需重启或重打包核心。用同一条迷宫请求对比启用前的 `TEMPLATE_NOT_FOUND` 和启用后的 HTML、通关路线。

## 命令行验证

```powershell
' {"action":"listTemplates"} ' | java -jar runtime/gameforge.jar --home runtime --out out
' {"action":"generate","templateId":"escape","prompt":"Escape room"} ' | java -jar runtime/gameforge.jar --home runtime --out out
```

第二条命令生成 `out/game.html`。直接使用命令行提交非 ASCII 内容时，请确保标准输入采用 UTF-8。桌面应用已经按 UTF-8 传递。

## 测试与持续集成

在工程根目录用 PowerShell 运行下列命令。测试使用独立临时目录和 Mock 模式，可以离线重复执行。

```powershell
npm.cmd run build:engine
npm.cmd run check
npm.cmd test
```

- `npm.cmd run check` 检查桌面 JavaScript 语法。
- `npm.cmd test` 运行桌面单元测试和引擎集成测试。
- `npm.cmd run test:desktop` 运行桌面单元测试，不需要 Java 引擎，覆盖配置存储、模型配置校验、游戏库文件名与草稿保存、搜索和版本筛选、版本快照和调参清单。
- `npm.cmd run test:engine` 只运行 12 个引擎集成测试，检查密室游戏的 HTML 与数据、空模板的 500 字边界、空白或超长输入、独立迷宫插件的接入和停用、损坏插件的告警与降级。
- 故障演示可在临时工作副本中将迷宫样例 `plugins/grid-maze/src/main/resources/com/gameforge/maze/example.json` 中的 `K` 改为 `.`。重建后运行测试应出现迷宫集成测试失败。恢复钥匙再重建，复测应通过。
- [GitHub Actions](https://github.com/Queer-l/OneSentence-Studio/actions) 会在推送 `main`、版本 Tag 或提交 PR 时执行依赖安装、构建、语法检查、桌面单元测试和引擎集成测试。

## Git 提交记录

下表按 Git 日志顺序记录截至 2026-12-07 已纳入 `main` 的提交。点击提交号可查看改动，带版本标签的提交可从 [Releases](https://github.com/Queer-l/OneSentence-Studio/releases) 查看发布记录。

| 日期 | 提交 | 改动摘要 |
| --- | --- | --- |
| 2026-12-07 | [`3bbb2f8`](https://github.com/Queer-l/OneSentence-Studio/commit/3bbb2f8580f3aaa71be0ea224d3844da2027656c) | 完善分工记录与易用性改进说明。 |
| 2026-12-07 | [`5062b25`](https://github.com/Queer-l/OneSentence-Studio/commit/5062b254efc47205e392d2db64d64d110dcd1419) | 更新设计文档并缩减页尾留白。 |
| 2026-12-07 | [`89a3a9c`](https://github.com/Queer-l/OneSentence-Studio/commit/89a3a9c0e4c0e262f124a6c6f71412e5987a36f1) | 将 `main` 合并到 `developing`。 |
| 2026-12-07 | [`2c79e06`](https://github.com/Queer-l/OneSentence-Studio/commit/2c79e0637646f64a4194fe4d05cc46b9ba80fba6) | 改进模型流式回复和 HTML 版本修改。 |
| 2026-12-06 | [`98219fb`](https://github.com/Queer-l/OneSentence-Studio/commit/98219fbe5af74e05d31e853268c70a8514aeb13e) | 新增游戏库搜索筛选、版本对比和工作台草稿试玩。 |
| 2026-12-03 | [`d7ad0a3`](https://github.com/Queer-l/OneSentence-Studio/commit/d7ad0a388a5e2505ecb568794f01d0f4b67e7a02) | 新增对话模式、独立任务并行生成与运行日志。 |
| 2026-12-01 | [`5c609b8`](https://github.com/Queer-l/OneSentence-Studio/commit/5c609b893e0e39f894529d1fde26e91fea1710e8) | 合并性能优化 [PR #2](https://github.com/Queer-l/OneSentence-Studio/pull/2)。 |
| 2026-12-01 | [`cdffbda`](https://github.com/Queer-l/OneSentence-Studio/commit/cdffbdaa1d0a3a928f575d1b96cf3ee0a08f9517) | 优化模板加载、草稿持久化与引擎启动。 |
| 2026-12-01 | [`7417f70`](https://github.com/Queer-l/OneSentence-Studio/commit/7417f709d2fa167efe56d0176fa91ad49483e17d) | 显示模型请求状态并支持取消生成。 |
| 2026-12-01 | [`48c95c6`](https://github.com/Queer-l/OneSentence-Studio/commit/48c95c64e2dd8b99ef119bf13d6b093fd5684479) | 发布 `v0.1.6`。 |
| 2026-12-01 | [`2d6fa46`](https://github.com/Queer-l/OneSentence-Studio/commit/2d6fa46d8add46d50e443bccc1124ef34dc14b23) | 发布 `v0.1.5`。 |
| 2026-12-01 | [`8937c3b`](https://github.com/Queer-l/OneSentence-Studio/commit/8937c3bb63f83d9b0b274d53a397b23ad1839f4b) | 支持游戏库封面图片并固定顶栏。 |
| 2026-11-30 | [`31266d6`](https://github.com/Queer-l/OneSentence-Studio/commit/31266d622f506928b2c914297f67bddffd0bf8ee) | 新增 HTML 工作台和小游戏模板。 |
| 2026-11-30 | [`0eaf5ba`](https://github.com/Queer-l/OneSentence-Studio/commit/0eaf5ba07423bd744904da89b531c2603ec2a2f1) | 新增「边玩边调」并改进生成流程，对应 `v0.1.4`。 |
| 2026-11-29 | [`f5027a1`](https://github.com/Queer-l/OneSentence-Studio/commit/f5027a11298113bbe3b5e0769aef19792586c15c) | 发布 `v0.1.3`。 |
| 2026-11-29 | [`9fb700f`](https://github.com/Queer-l/OneSentence-Studio/commit/9fb700f0478e345928ed094add409677c1e1bdc8) | 准备课程提交版本 `v0.1.0`。 |
| 2026-11-29 | [`f2de37e`](https://github.com/Queer-l/OneSentence-Studio/commit/f2de37ef6cedb2306c81aa4baaadb94bb72e7d27) | 导入项目初版。 |

后续提交可在 [main 分支提交历史](https://github.com/Queer-l/OneSentence-Studio/commits/main/) 查看。

## 协作与贡献

在 Issue 或 PR 中说明问题、行为和验证方式。由另一个成员审查改动并记录具体意见。作者处理后由审查人复核，复核通过再合并。

### 审查记录

| 作者 | 审查人 | Commit 或 PR | 具体意见 | 处理及复核结果 |
| --- | --- | --- | --- | --- |
| | | | | |
| | | | | |
| | | | | |

### 成员贡献与 AI 核验

| 姓名与学号 | 代码或测试改动及 Commit 或 PR | 审查过的改动及结论 | AI 建议、采用情况与验证结论 |
| --- | --- | --- | --- |
| | | | |
| | | | |
| | | | |

## 许可证与局限

项目使用 [MIT](LICENSE)，允许复用和修改，分发时保留版权和许可声明。Electron 发行物保留上游 MIT 许可和 Chromium 第三方声明。Java 引擎中的依赖沿用上游许可，发行包附有第三方声明。

本地示例模式使用固定关卡。在线生成需要相应供应商支持的模型和凭据。自由玩法仍需通过试玩确认操作、目标与难度。应用内预览支持游戏目录中的本地资源，外部网络资源会被拦截并记录。

## 工程目录

- `desktop/` 存放 Electron 界面和主进程。
- `engine/` 存放 Java CLI、生成核心、公开 SPI 和内置点击解谜模板。
- `plugins/grid-maze/` 存放独立迷宫模板。
- `plugins/arcade/` 存放五种小游戏玩法及各自的关卡结构和示例。
- `docs/OneSentence-Studio.docx` 存放系统设计和组员任务分工。当前工程使用已安装的 Maven，命令见本文。

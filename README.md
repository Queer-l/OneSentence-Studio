# 一句话游戏工坊

游戏策划可以输入一句描述，生成可离线打开的单文件 HTML 游戏。Electron 提供桌面界面，Java 负责生成和校验，玩法模板还会提供通关路线。

项目范围包括单人原型生成、任务对话、预览诊断、游戏库和玩法插件。多人联机、云端同步、关卡编辑器和插件市场留待后续。

项目仓库见 [OneSentence Studio](https://github.com/Queer-l/OneSentence-Studio)，架构、扩展契约及失败处理见 [系统设计文档](docs/DESIGN.docx)。Windows 发行包的启动和校验步骤见提交目录中的 `release/RELEASE.md`。

## Windows 安装包

双击 `OneSentence-Studio-Setup-0.1.3-x64.exe`，选择安装位置，再从开始菜单打开「一句话游戏工坊」。安装包自带 Java 21 运行时。安装版的游戏、版本数据和模型设置写入应用的用户数据目录。可以从游戏库的「打开游戏目录」找到游戏与版本文件。

从源码重建安装包时，在 Windows x64 的工程根目录执行 `npm.cmd ci` 和 `npm.cmd run build:installer`。脚本构建引擎与插件，校验下载的 Java 运行时，并将安装程序写入同级 `release` 目录。

## 启动

在本目录使用 PowerShell。需要 Node.js 22 或更新版本、JDK 21 或更新版本（带 javac）和 Maven 3.9。安装依赖时需要访问 npm 和 Maven 仓库。

```powershell
npm.cmd ci
npm.cmd run build:engine
npm.cmd start
```

如果当前目录的依赖与引擎已经构建好，直接运行 `npm.cmd start`。在「生成」页可以选一个示例，或直接输入玩法描述，然后按 Enter 发送。Shift+Enter 可以换行。生成后，可从对应消息试玩、另存 HTML，或点「保存到游戏库」将游戏加入项目的 `games/`。

左侧可新建和切换任务。消息、草稿和模板选择保存在本地。在线模式下，继续使用同一模板生成时，会附带当前任务中该模板最近四条成功生成的需求。

在成果卡片点击「基于此版本修改」，输入改动并发送。在线模型会读取选中版本的关卡数据或 HTML，生成可单独试玩的新版本。原版本可继续试玩和保存。版本号按同一任务内成功生成的顺序增加，成果会注明基于哪一版。

用在线模型自由生成时，可在需求里注明想调的数值。模型会随 HTML 返回适合玩法的参数、范围、步长和默认值。打开「试玩」，游戏有可调参数时会显示「边玩边调」面板。实时参数拖动即可应用，标注「下一局生效」的参数在游戏重开时使用。「保存为新版本」会将当前数值写入新的 HTML 并保存到游戏库。对应任务仍在列表时，新版本也会出现在任务中。

## 游戏库

「游戏库」打开时重新扫描 `games/`，按修改时间展示其中的 HTML 文件。可以从卡片直接试玩。手动放入 `.html` 或 `.htm` 文件后，点击「刷新」即可显示。游戏文件会保留在本地，重启应用后仍可读取。

游戏库卡片显示来源任务、模板和版本。来源任务仍在列表时，可以从卡片跳回对应成果。手动放入的文件显示为「本地 HTML」。

任务成果和游戏库的「试玩」会打开应用内预览。预览窗口下方列出运行期间发现的控制台错误与资源加载失败，点击「重新加载」可重新检查。预览支持内嵌资源和游戏文件所在目录内的本地资源。

## 本地示例与在线生成

未指定玩法时使用「空模板（自由生成）」。在线模式下，空模板要求生成带有操作提示、进度反馈、结束条件和重开的单文件游戏。引擎检查 HTML 结构、外部脚本和样式引用，发现问题时让模型尝试修正一次。初次构建使用本地示例模式，各模板均提供固定示例，空模板自带「点星星」示例。

选择玩法模板后，生成页会显示玩法、通关条件和校验方式，输入框会提示可填写的主题与细节。插件可以通过 `GameTemplate.generationGuide()` 提供这些说明。在线模型也会收到这些规则。需要重试时，引擎提供具体校验问题以及尺寸允许的上一轮结果。

在「模板管理」点「创建模板」，可手动填写名称、简介和默认设定。也可选择 HTML 后点「根据 HTML 用 AI 生成模板」，将源码发送给当前在线模型，自动填入可编辑的模板资料。确认后点击「生成插件 JAR」，应用会将插件保存到 `runtime/plugins/` 并自动启用。点插件详情里的「导出 JAR」可保存副本。将文件复制到另一台运行新版应用的电脑的插件目录，刷新并启用即可使用。

在自建模板的详情中选择「编辑并重新打包」，可修改名称、玩法简介、默认设定，并保留、替换或移除已有 HTML。保存后可导出更新后的 JAR。

新建模板采用空模板的自由生成流程。上传的 UTF-8 HTML 文件（最大 256 KB）会打包在 JAR 中并用作导出页面，脚本可通过 `window.gameForgeLevel` 读取生成数据。请将样式、脚本和资源内嵌到页面中。未上传文件时，在线模型根据描述和默认设定生成页面，本地模式提供「点星星」示例。

按输入定制关卡时，打开顶栏「我的」，选择 OpenAI 兼容、OpenAI Responses 或 Anthropic，填写配置名称、供应商地址、模型名称和 API Key。在列表点「使用」即可切换。API Key 由操作系统加密。OpenAI 兼容使用 `/chat/completions`，OpenAI Responses 使用 `/responses`，Anthropic 使用 `/messages`。Responses 可填写供应商的基础地址或完整 `/responses` 地址。旧版在线配置和命令行直接调用可通过 `GAMEFORGE_MODEL_API_KEY` 提供密钥。

已保存的模型配置支持「测试连接」「编辑」和「删除」。连接测试会向该模型发送一次实际请求。编辑时留空 API Key 可沿用同一供应商地址和接口格式下的已有密钥。删除当前配置时会切回本地示例。

## 安装独立模板

点击解谜随核心构建。网格迷宫只依赖公开的 `GameTemplate` SPI，单独构建为 `grid-maze.jar`。

```powershell
mvn -f engine/pom.xml -pl template-spi -am install
mvn -f plugins/grid-maze/pom.xml package
```

在「模板管理」中打开插件目录，将 `plugins/grid-maze/target/grid-maze.jar` 放入并刷新。点击模板卡片查看玩法介绍，在右侧启用或停用插件。生成页会同步更新模板列表。插件加载失败时，页面会显示原因。`npm.cmd run build:engine` 会复制两个 JAR，并在配置文件不存在时写入示例配置。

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
- `npm.cmd test` 检查密室游戏的 HTML 与数据、空模板的 500 字边界、空白或超长输入、独立迷宫插件的接入和停用、损坏插件的告警与降级。
- 故障演示可在临时工作副本中将迷宫样例 `plugins/grid-maze/src/main/resources/com/gameforge/maze/example.json` 中的 `K` 改为 `.`。重建后运行测试应出现迷宫集成测试失败。恢复钥匙再重建，复测应通过。
- [GitHub Actions](https://github.com/Queer-l/OneSentence-Studio/actions) 会在推送 `main`、版本 Tag 或提交 PR 时执行依赖安装、构建、语法检查和测试。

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
- `docs/DESIGN.docx` 存放初版设计。当前工程使用已安装的 Maven，命令见本文。

# 优化说明

本文记录本次针对「一句话游戏工坊」的优化内容、原因、行为变化和验证结果。改动只涉及桌面端、引擎构建期校验和测试，不改变游戏生成协议与插件 SPI。

## 概览

| 方向 | 主要收益 |
| --- | --- |
| 交互性能 | 重复进入模板页不再启动 JVM；任务草稿写入防抖；预览窗口缩放合并重排 |
| 引擎启动 | JSON Schema 改为按需编译，`listTemplates` 不再加载校验器 |
| 文件与 IPC | 游戏库元数据按批并发读取，避免串行等待与瞬时大量文件句柄 |
| 稳定性 | 引擎子进程只结算一次并可强制终止；修复首次保存到游戏库失败 |
| 健壮性 | 损坏的本地任务与模型配置不再导致界面渲染异常 |
| 可维护性 | 删除 40 行遗留样式；新增 14 个桌面单元测试并接入 CI |

共修改 12 个源文件，新增 `tests/desktop.test.cjs`。

## 1. 性能优化

### 1.1 模板页按需刷新

`desktop/renderer.js`

- 原实现每次点击「模板管理」都会调用 `refreshPlugins()`，其中 `loadTemplates()` 会启动一个新的 Java 进程执行 `listTemplates`。实测单次调用约 0.9 秒，反复切换标签会重复付出启动成本。
- 现在用 `catalogFresh` 记录模板目录是否仍然有效：启动后首次进入、手动点「刷新」、启用/停用插件、创建模板、切换模型时才会重新拉取；之后重复切换标签直接复用已渲染的目录。
- 模板目录加载失败时保持 `catalogFresh = false`，下次进入仍会自动重试，不会把错误状态永久缓存。

### 1.2 任务草稿写入防抖

`desktop/renderer.js`

- 原实现输入框每次 `input` 都同步执行 `JSON.stringify(整个任务列表)` 和 `localStorage.setItem`。任务和对话较多时，连续输入会阻塞渲染线程。
- 现在草稿写入延迟 300 ms 合并；`pagehide`、页面隐藏（`visibilitychange`）以及所有关键操作（发送、新建、删除、重命名、切换任务）仍会立即落盘，不会丢失草稿。

### 1.3 JSON Schema 按需编译

`engine/core/src/main/java/com/gameforge/core/TemplateRegistry.java`

- 原实现构造注册表时，会为每个模板（含插件和自定义模板）立即初始化 Schema 工厂并编译 JSON Schema，即使这次请求只是 `listTemplates`。
- 现在 `Entry` 用 `volatile` 字段缓存编译结果，首次真正需要校验关卡（生成流程）时才编译；Schema 工厂也改为静态惰性持有。
- 实测（同一台机器，各 3 次取平均）：

| 指标 | 优化前 | 优化后 |
| --- | --- | --- |
| 注册表初始化（含 3 个模板） | ~70 ms | ~16 ms |
| `listTemplates` 进程总耗时 | ~898 ms | ~836 ms |

进程总耗时仍以 JVM 启动为主，因此收益小于注册表初始化本身；要彻底消除启动成本需要常驻引擎进程，见文末「后续建议」。

### 1.4 游戏库元数据批量读取

`desktop/games.cjs`、`desktop/main.cjs`

- `list()`、`nextVersion()`、`forge:games` 原先分别对每个游戏/版本目录发起异步读取，数量多时同时打开大量文件；`nextVersion()` 则是完全串行。
- 新增 `mapBatched()`，以 16 个为一批并发处理；`forge:games` 改为一次批量读取全部 `origin.json`，不再在 IPC 层逐个 `await`。

### 1.5 预览窗口尺寸更新合并

`desktop/preview.cjs`

- 拖动窗口边缘会高频触发 `resize`，原实现每次都调用 `setBounds`。
- 现在 16 ms 内合并为一次布局计算，并在窗口销毁后取消待执行任务。

### 1.6 主窗口首帧显示

`desktop/main.cjs`

- 主窗口改为 `show: false` 创建，在 `ready-to-show` 后显示，避免加载样式和脚本期间出现白屏闪烁。

## 2. 稳定性与正确性修复

### 2.1 引擎子进程只结算一次

`desktop/main.cjs`

- 原实现在超时或输出超限时调用 `child.kill()`，但 `close` 回调仍可能再次结算；超时后 stdout 还会继续累积。
- 现在：`settled` 守卫保证 Promise 只结算一次；超时先 `SIGKILL` 兜底；stderr 按分片限制总量；stdout 上限由 256 KB 提升到 1 MB，避免模板较多时 `listTemplates` 被误判为协议错误。

### 2.2 修复首次保存到游戏库失败

`desktop/games.cjs`

- `games/` 目录由 `list()`/`prepare()` 创建，但用户可能第一次生成后直接点「保存到游戏库」，此时目录尚不存在。
- 原 `saveDraft()` 直接 `rename` 到不存在的目录，抛出 `ENOENT` 后被吞掉，界面显示「游戏文件不存在」。
- 现在 `saveDraft()` 和 `publish()` 都会先 `prepare()` 创建目录，首次保存即可成功。新增测试覆盖该路径。

### 2.3 续改请求必须携带来源任务

`desktop/main.cjs`

- 渲染进程始终同时发送 `origin` 和 `revision`，但主进程原先只在 `origin` 存在时校验来源信息。
- 现在只要带 `revision` 就必须带合法的 `origin` 与 `revision.filename`，否则返回 `INVALID_ORIGIN`，避免生成无法归属到任务的版本。

### 2.4 本地任务恢复校验

`desktop/renderer.js`

- `localStorage` 中的任务可能来自旧版本或被手工修改：`turns` 不是数组、`result` 缺少 `title`/`filename`/`solution`、任务 id 重复等，原实现可能在渲染时抛出异常。
- `restoreTasks()` 现在逐项校验、截断超长字段、丢弃重复 id，并为中断的生成补齐失败提示；记录不完整的成功结果会降级为可重试的失败提示。

### 2.5 过滤损坏的模型配置

`desktop/config.cjs`

- `config.json` 中格式非法的配置项（缺少 id/name、接口格式未知、地址不是字符串等）原样进入设置页，可能渲染出空字段。
- `modelProfiles()` 现在过滤不符合结构的配置项；设置接口仍然只返回 `hasApiKey`，不返回密钥明文。

### 2.6 引擎提示与诊断

- `TEMPLATE_NOT_FOUND` 不再提示「重启应用」，改为提示刷新模板列表并确认插件已启用（与当前热加载行为一致）。
- 引擎未处理异常写入 stderr 时带上异常消息，便于定位。

## 3. 可维护性

### 3.1 删除遗留样式

`desktop/styles.css`：292 行 / 19,226 字节 → 252 行 / 15,912 字节（体积减少 17.2%）。

删除的是旧版单页界面留下、当前 HTML/JS 已不再使用的规则，包括：

`workspace-grid`、`generate-panel-title`、`template-field`、`prompt-box`、`field-foot`、`examples`、`editor-actions`、`result-empty`、`preview-art*`、`preview-pulse`、`result-template`、`result-actions`、`error`、`warnings`。

清理后用脚本核对：样式表中已没有被 HTML/JS 引用的类名，花括号数量平衡。

### 3.2 新增桌面单元测试

新增 `tests/desktop.test.cjs`，14 个用例，不依赖 Electron 或 Java，覆盖：

- 配置存储：缺失文件、BOM、并发更新合并、损坏配置拒绝、插件目录过滤；
- 模型配置：地址/格式/密钥校验、旧版环境变量配置、设置脱敏、损坏项过滤；
- 游戏库：标题净化、排序、目录穿越拒绝、草稿保存、非 HTML 忽略；
- 版本快照：来源记录、关卡数据、版本号递增、非法文件名；
- 调参：清单解析、范围/步长校验、写回默认值、非法参数拒绝。

`package.json` 拆分 `test`、`test:desktop`、`test:engine`；CI 改为 `npm ci --omit=dev`（检查、桌面测试和引擎构建都不需要 Electron），先运行语法检查与桌面测试，再构建引擎并运行集成测试，失败时能更早停止。

### 3.3 文档

README 的测试章节补充了桌面测试命令和用例范围，并链接本文。

## 4. 兼容性与行为变化

1. `listTemplates` 不再预编译 Schema。Schema 本身无效的插件仍会出现在模板列表中，只有在生成时才会返回 `TEMPLATE_FAILURE`（原实现会在加载阶段跳过该插件并给出告警）。正常的模板和插件不受影响。
2. 模板页改为缓存目录：外部手动放入插件后，需要点「刷新」才能看到，和原来的显式刷新入口一致。
3. 草稿写入延迟最多 300 ms；关闭窗口、切换页面或执行关键操作时会立即写入。
4. 引擎 stdout 上限从 256 KB 提升到 1 MB，避免大量模板时误报。
5. 新增测试文件不参与打包，安装包内容不变。

## 5. 验证

```powershell
npm.cmd run build:engine
npm.cmd run check
npm.cmd test
```

结果：

- `check`：10 个桌面脚本语法检查通过；
- `test`：22 个用例全部通过（14 个桌面单元测试 + 8 个引擎集成测试）；
- 引擎构建成功，`runtime/gameforge.jar` 与 `runtime/plugins/grid-maze.jar` 正常产出；
- 首次「保存到游戏库」由新增测试覆盖；模板页缓存和预览布局属于窗口/渲染逻辑，已通过语法检查与代码路径复核。

## 6. 后续建议

1. **常驻引擎进程**：当前每次请求启动一次 JVM 约占 0.8 秒。把 CLI 改为 JSON Lines 常驻服务并由主进程复用，可把后续请求降到毫秒级；需要同时设计进程健康检查、配置热加载和异常重启。
2. **对话增量渲染**：`renderConversation()` 目前重建整个会话；任务很长时可改为只追加新回合。
3. **大型任务存储**：任务和草稿都在 `localStorage`，容量有限；可迁移到 IndexedDB 并保留导出/清理入口。
4. **模板目录自动失效**：监听插件目录变化（`fs.watch`）替代手动刷新，同时保留防抖。

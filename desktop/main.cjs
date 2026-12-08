const { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } = require('electron');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { constants, existsSync } = require('node:fs');
const { mkdir, mkdtemp, readdir, rm, copyFile, readFile, realpath, stat, writeFile } = require('node:fs/promises');
const { basename, join, resolve, relative, isAbsolute } = require('node:path');
const { createInterface } = require('node:readline');
const os = require('node:os');
const { createConfigStore, modelProfiles, activeProfileId, settings, profileFromInput, replaceFile } = require('./config.cjs');
const { createGameLibrary, createGameVersions, readEditSource, coverMime, maxCoverBytes } = require('./games.cjs');
const { createPreview } = require('./preview.cjs');
const { createLog } = require('./logs.cjs');
const { readTuning, tunedHtml } = require('./tuning.cjs');

const bundledRuntime = app.isPackaged ? join(process.resourcesPath, 'gameforge') : null;
const installed = Boolean(bundledRuntime && existsSync(join(bundledRuntime, 'gameforge.jar')));
const dataRoot = installed ? app.getPath('userData') : join(__dirname, '..');
const home = resolve(process.env.GAMEFORGE_HOME || join(dataRoot, 'runtime'));
const engineJar = join(installed && !process.env.GAMEFORGE_HOME ? bundledRuntime : home, 'gameforge.jar');
const java = process.env.GAMEFORGE_JAVA || (installed ? join(bundledRuntime, 'java', 'bin', 'java.exe') : 'java');
const configStore = createConfigStore(home);
const log = createLog(join(home, 'logs'));
const gameLibrary = createGameLibrary(resolve(process.env.GAMEFORGE_GAMES_DIR || join(dataRoot, 'games')));
const generatedGames = createGameLibrary(join(gameLibrary.directory, '.generated'));
const gameVersions = createGameVersions(join(gameLibrary.directory, '.versions'));
let window;
let showPreview;
let temporaryRoot;
let resultFilename;
const generations = new Map();
const generationTimeoutMs = 10 * 60_000;
const generationTimeoutMessage = '生成已达到 10 分钟时限，请重试。';
const generationCancelled = () => failure('GENERATION_CANCELLED', '已取消生成。');
let savingTuning = false;
let changingGames = false;
let changingModel = false;
let packagingTemplate = false;

function failure(code, message) {
  return { ok: false, code, message };
}

function taskGeneration(taskId) {
  if (!taskId) return undefined;
  for (const item of generations.values()) {
    if (item.taskId === taskId) return item;
  }
  return undefined;
}

function templateHtmlFromInput(input) {
  const { name, source } = input ?? {};
  if (typeof name !== 'string' || name.length > 255 || !/^[^/\\\x00-\x1f]+\.html?$/i.test(name) ||
      typeof source !== 'string' || !source.trim() || Buffer.byteLength(source, 'utf8') > 256 * 1024) {
    return null;
  }
  return { name, source };
}

function profileCredentials(profile) {
  if (!profile || profile.useEnvironmentKey) return { ok: true };
  try {
    return { ok: true, apiKey: safeStorage.decryptString(Buffer.from(profile.encryptedKey, 'base64')) };
  } catch {
    return failure('KEY_UNAVAILABLE', '无法读取此配置的 API Key，请重新添加配置。');
  }
}

function modelCredentials(config) {
  return profileCredentials(modelProfiles(config).find((item) => item.id === activeProfileId(config)));
}

function runEngine(request, out, apiKey, timeoutMs = 70_000, reportStage, signal, meta = {}) {
  return new Promise((settle) => {
    if (signal?.aborted) {
      settle(generationCancelled());
      return;
    }
    const runId = randomUUID();
    const operation = request.action;
    const started = performance.now();
    const details = { runId, operation, ...meta };
    log.record('engine.start', details);
    function finish(result) {
      log.record('engine.finish', {
        ...details, ok: result.ok, code: result.code, durationMs: Math.round(performance.now() - started)
      });
      settle(result);
    }
    const child = spawn(java, ['-jar', engineJar, '--home', home, '--out', out], {
      windowsHide: true,
      env: { ...process.env, GAMEFORGE_LOG_REQUESTS: '1', ...(apiKey === undefined ? {} : { GAMEFORGE_MODEL_API_KEY: apiKey }) },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    const output = [];
    const outputLimit = request.action === 'readTemplateCover'
      ? Math.ceil(maxCoverBytes / 3) * 4 + 1024
      : 1024 * 1024;
    let length = 0;
    let diagnostics = '';
    let stopped;
    function stop(result) {
      if (stopped) return;
      stopped = result;
      if (process.platform === 'win32' && child.pid) {
        const taskkill = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
        const terminate = spawn(taskkill, ['/pid', String(child.pid), '/t', '/f'], {
          windowsHide: true, stdio: 'ignore'
        });
        terminate.on('error', () => child.kill());
        terminate.on('exit', (code) => {
          if (code !== 0) child.kill();
        });
      } else {
        child.kill();
      }
      const force = setTimeout(() => child.kill('SIGKILL'), 2_000);
      force.unref?.();
    }
    const cancel = () => stop(generationCancelled());
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => {
      stop(failure('ENGINE_TIMEOUT', reportStage ? generationTimeoutMessage : '引擎操作超时，请重试。'));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      length += chunk.length;
      if (length > outputLimit) {
        stop(failure('ENGINE_PROTOCOL', '生成引擎返回的数据过多。'));
      } else {
        output.push(chunk);
      }
    });
    const stderr = createInterface({ input: child.stderr, crlfDelay: Infinity });
    stderr.on('line', (line) => {
      const deltaPrefix = 'GAMEFORGE_MODEL_DELTA ';
      if (line.startsWith(deltaPrefix)) {
        if (stopped || !reportStage) return;
        try {
          const delta = JSON.parse(line.slice(deltaPrefix.length));
          if (typeof delta === 'string') reportStage('model_delta', delta);
        } catch {
          log.record('engine.invalid_model_delta', details);
        }
        return;
      }
      const stage = /^GAMEFORGE_PROGRESS (OPTIMIZE|GENERATE|LOCAL|EXPORT|MODEL_REQUEST|MODEL_ACCEPTED|MODEL_OUTPUT|MODEL_REPLIED|MODEL_REPAIR)$/.exec(line)?.[1];
      if (stage) {
        if (!stopped) reportStage?.(stage.toLowerCase());
        if (!stage.startsWith('MODEL_') || stage === 'MODEL_REPAIR') {
          log.record('engine.stage', { ...details, stage: stage.toLowerCase() });
        }
        return;
      }
      if (line.startsWith('GAMEFORGE_MODEL_LOG ')) {
        try {
          const trace = JSON.parse(line.slice('GAMEFORGE_MODEL_LOG '.length));
          if (!['start', 'response', 'body', 'finish'].includes(trace.event)) return;
          log.record('model.' + trace.event, { ...trace.fields, ...details });
        } catch {
          log.record('engine.invalid_model_log', details);
        }
        return;
      }
      if (diagnostics.length < 4_000) diagnostics += (line + '\n').slice(0, 4_000 - diagnostics.length);
    });
    child.on('error', () => {
      stopped ??= failure('JAVA_UNAVAILABLE', '无法启动 Java。请安装 Java 21 或较新版本。');
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      if (stopped) {
        finish(stopped);
        return;
      }
      if (code !== 0) {
        if (diagnostics) console.error(diagnostics);
        finish(failure('ENGINE_UNAVAILABLE', '无法启动生成引擎。请先构建 Java 模块。'));
        return;
      }
      try {
        const value = JSON.parse(Buffer.concat(output).toString('utf8'));
        if (typeof value?.ok !== 'boolean') throw new Error('Invalid response');
        finish(value);
      } catch {
        finish(failure('ENGINE_PROTOCOL', '生成引擎的响应格式有误。'));
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(request), 'utf8');
  });
}

function register(channel, handler) {
  ipcMain.handle(channel, async (event, payload) => {
    if (event.sender !== window?.webContents || event.senderFrame !== event.sender.mainFrame) {
      return failure('INVALID_SOURCE', '当前页面无法执行此操作。');
    }
    try {
      return await handler(payload);
    } catch (error) {
      console.error(error.message);
      log.record('desktop.error', { operation: channel, error: error.name });
      return failure('DESKTOP_FAILURE', '桌面操作失败。请重试。');
    }
  });
}

register('forge:list', () => runEngine({ action: 'listTemplates' }, temporaryRoot));

register('forge:games', async () => {
  const games = await gameLibrary.list();
  const origins = await gameVersions.origins(games.map((game) => game.filename));
  return { ok: true, games: games.map((game, index) => ({ ...game, origin: origins[index] })) };
});

register('forge:game-cover', async (filename) => {
  const cover = await gameLibrary.readCover(filename);
  return cover ? { ok: true, ...cover } : failure('GAME_COVER_UNAVAILABLE', '无法读取游戏展示图片。');
});

register('forge:game-comparison', async (filename) => {
  const parameters = await gameLibrary.comparisonParameters(filename, gameVersions);
  return parameters === null ? failure('GAME_NOT_FOUND', '找不到这个游戏，请刷新游戏库。')
    : { ok: true, parameters };
});

register('forge:save-game-cover', async (input) => {
  if (changingGames) return failure('BUSY', '当前有游戏正在处理，请稍后上传。');
  const { filename, cover } = input ?? {};
  const bytes = typeof cover === 'string' && cover.length <= Math.ceil(maxCoverBytes / 3) * 4 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(cover) ? Buffer.from(cover, 'base64') : null;
  if (!bytes || !coverMime(bytes)) {
    return failure('INVALID_GAME_COVER', '请选择不超过 1 MB 的 PNG、JPEG 或 WebP 图片。');
  }
  changingGames = true;
  try {
    return await gameLibrary.saveCover(filename, bytes) ? { ok: true }
      : failure('GAME_NOT_FOUND', '找不到这个游戏，请刷新游戏库。');
  } finally {
    changingGames = false;
  }
});

register('forge:save-game', async (filename) => {
  if (changingGames) return failure('BUSY', '当前有游戏正在处理，请稍后保存。');
  changingGames = true;
  try {
    return await gameLibrary.saveDraft(generatedGames, filename)
      ? { ok: true }
      : failure('GAME_NOT_FOUND', '游戏文件不存在。');
  } finally {
    changingGames = false;
  }
});

register('forge:delete-game', async (filename) => {
  if (savingTuning || changingGames) return failure('BUSY', '当前有游戏正在处理，请稍后删除。');
  changingGames = true;
  try {
    const path = await gameLibrary.find(filename);
    if (!path) return failure('GAME_NOT_FOUND', '找不到这个游戏，请刷新游戏库。');
    await shell.trashItem(path);
    return { ok: true };
  } catch (error) {
    console.error(error.message);
    return failure('DELETE_GAME_FAILED', '无法将游戏移入回收站，请重试。');
  } finally {
    changingGames = false;
  }
});

register('forge:open-games', async () => {
  await gameLibrary.prepare();
  const issue = await shell.openPath(gameLibrary.directory);
  return issue ? failure('OPEN_FAILED', '无法打开游戏目录。') : { ok: true };
});

register('forge:play-game', async (input) => {
  const { filename, title, theme } = typeof input === 'string' ? { filename: input } : input ?? {};
  const path = await gameLibrary.find(filename);
  if (!path) return failure('GAME_NOT_FOUND', '找不到这个游戏，请刷新游戏库。');
  return openPreview(path, title, theme);
});

// 返回插件的已安装/已启用状态，供模板管理页渲染卡片。
register('forge:plugins', async () => {
  const [config, installed] = await Promise.all([configStore.read(), configStore.pluginNames()]);
  const enabled = new Set(config.enabledPlugins || []);
  const plugins = [...new Set([...installed, ...enabled])]
    .filter((name) => typeof name === 'string')
    .sort()
    .map((name) => ({ name, enabled: enabled.has(name), installed: installed.includes(name) }));
  const customTemplates = (config.customTemplates || []).map(({ html, cover, ...definition }) => ({
    ...definition, htmlName: html?.name
  }));
  return { ok: true, plugins, customTemplates };
});

register('forge:describe-template', async (input) => {
  const html = templateHtmlFromInput(input);
  if (!html) return failure('INVALID_TEMPLATE_HTML', '请选择非空且不超过 256 KB 的 HTML 文件。');
  const config = await configStore.read();
  if (config.modelMode !== 'online') {
    return failure('ONLINE_MODEL_REQUIRED', '请先在「我的」中启用在线模型。');
  }
  const credentials = modelCredentials(config);
  if (!credentials.ok) return credentials;
  return runEngine({ action: 'describeTemplate', html }, temporaryRoot, credentials.apiKey);
});

async function packageTemplate(input) {
  const fields = { name: 60, description: 240, defaults: 1500 };
  const definition = { baseId: 'blank' };
  for (const [field, limit] of Object.entries(fields)) {
    const value = typeof input?.[field] === 'string' ? input[field].trim() : '';
    if (!value || value.length > limit) return failure('INVALID_TEMPLATE', '请填写所有模板字段，并检查字数限制。');
    definition[field] = value;
  }
  if (input.html != null) {
    const html = templateHtmlFromInput(input.html);
    if (!html) {
      return failure('INVALID_TEMPLATE_HTML', '请选择非空且不超过 256 KB 的 HTML 文件。');
    }
    definition.html = html;
  }
  if (input.cover != null) {
    const cover = input.cover;
    if (typeof cover !== 'string' || cover.length > Math.ceil(maxCoverBytes / 3) * 4 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(cover) || Buffer.from(cover, 'base64').length > maxCoverBytes) {
      return failure('INVALID_TEMPLATE_COVER', '请选择不超过 1 MB 的 PNG、JPEG 或 WebP 图片。');
    }
    definition.cover = cover;
  }
  const existing = input.filename;
  const legacyId = input.legacyId;
  if (existing != null && (typeof existing !== 'string' || !(await configStore.pluginNames()).includes(existing))) {
    return failure('PLUGIN_NOT_FOUND', '找不到插件文件，请刷新模板管理页。');
  }
  if (legacyId != null) {
    const legacy = (await configStore.read()).customTemplates?.find((item) => item.id === legacyId);
    if (!legacy || typeof legacyId !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(legacyId)) {
      return failure('INVALID_TEMPLATE', '找不到原有模板，请刷新模板管理页。');
    }
    definition.id = legacy.id;
    definition.baseId = legacy.baseId;
    if (input.keepHtml === true) definition.html = legacy.html;
  }
  definition.id ||= 'custom-' + randomUUID().replaceAll('-', '');
  const filename = existing || definition.id + '.jar';
  if (legacyId != null && (await configStore.pluginNames()).includes(filename)) {
    return failure('PLUGIN_EXISTS', '已有同名插件文件，请先移走同名 JAR。');
  }
  await mkdir(configStore.pluginDirectory, { recursive: true });
  const staging = await mkdtemp(join(configStore.pluginDirectory, '.package-'));
  try {
    const request = existing
      ? { action: 'repackageTemplate', filename, definition, keepHtml: input.keepHtml === true,
          keepCover: input.keepCover !== false && !definition.cover }
      : { action: 'packageTemplate', definition };
    const result = await runEngine(request, staging);
    if (!result.ok) return result;
    if (result.filename !== filename) return failure('ENGINE_PROTOCOL', '引擎返回的插件文件名无效。');
    const target = join(configStore.pluginDirectory, filename);
    await replaceFile(join(staging, filename), target);
    if (existing) return { ok: true, filename };
    try {
      await configStore.update((config) => {
        config.enabledPlugins = [...new Set([...(config.enabledPlugins || []), filename])];
        if (legacyId != null) {
          config.customTemplates = config.customTemplates.filter((item) => item.id !== legacyId);
        }
      });
    } catch (error) {
      await rm(target, { force: true }).catch(console.error);
      throw error;
    }
    return { ok: true, filename };
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(console.error);
  }
}

register('forge:create-template', async (input) => {
  if (packagingTemplate) return failure('BUSY', '请等待当前模板打包完成。');
  packagingTemplate = true;
  try {
    return await packageTemplate(input);
  } finally {
    packagingTemplate = false;
  }
});

register('forge:template-cover', async (filename) => {
  if (typeof filename !== 'string' || !(await configStore.pluginNames()).includes(filename)) {
    return failure('PLUGIN_NOT_FOUND', '找不到插件文件，请刷新模板管理页。');
  }
  return runEngine({ action: 'readTemplateCover', filename }, temporaryRoot);
});

register('forge:export-plugin', async (name) => {
  if (typeof name !== 'string' || !(await configStore.pluginNames()).includes(name)) {
    return failure('PLUGIN_NOT_FOUND', '找不到插件文件，请刷新模板管理页。');
  }
  const pick = await dialog.showSaveDialog(window, {
    title: '导出模板插件',
    defaultPath: name,
    filters: [{ name: '模板插件', extensions: ['jar'] }]
  });
  if (pick.canceled) return { ok: true, canceled: true };
  const source = join(configStore.pluginDirectory, name);
  const target = /\.jar$/i.test(pick.filePath) ? pick.filePath : pick.filePath + '.jar';
  if (resolve(target) !== source) await copyFile(source, target);
  return { ok: true };
});

// 启用/停用只修改 enabledPlugins，不移动 JAR；引擎每次请求会重读配置。
register('forge:toggle-plugin', async ({ name, enabled } = {}) => {
  if (typeof name !== 'string' || typeof enabled !== 'boolean') {
    return failure('INVALID_PLUGIN', '插件设置有误。');
  }
  if (enabled && !(await configStore.pluginNames()).includes(name)) {
    return failure('PLUGIN_NOT_FOUND', '插件文件不存在。请将 JAR 放入插件目录后刷新。');
  }
  await configStore.update((config) => {
    const configured = new Set(config.enabledPlugins || []);
    if (enabled) configured.add(name);
    else configured.delete(name);
    config.enabledPlugins = [...configured];
  });
  return { ok: true };
});

// 确保插件目录存在后用系统文件管理器打开。
register('forge:open-plugins', async () => {
  await mkdir(configStore.pluginDirectory, { recursive: true });
  const issue = await shell.openPath(configStore.pluginDirectory);
  return issue ? failure('OPEN_FAILED', '无法打开插件目录。') : { ok: true };
});

register('forge:settings', async () => ({ ok: true, ...settings(await configStore.read()) }));
register('forge:read-log', async () => ({ ok: true, ...await log.read() }));
register('forge:open-logs', async () => {
  await mkdir(log.directory, { recursive: true });
  const error = await shell.openPath(log.directory);
  return error ? failure('OPEN_FAILED', '无法打开日志目录。') : { ok: true };
});

function setActiveModel(config, profile) {
  config.activeModelProfileId = profile?.id ?? null;
  config.modelMode = profile ? 'online' : 'mock';
  if (profile) {
    config.modelFormat = profile.format;
    config.modelBaseUrl = profile.modelBaseUrl;
    config.useExactModelUrl = profile.useExactModelUrl === true;
    config.modelName = profile.modelName;
  }
}

async function changeModel(change) {
  if (generations.size || changingModel) return failure('BUSY', '请等待当前生成完成后再修改模型配置。');
  changingModel = true;
  try {
    const problem = await change(await configStore.read());
    if (problem) return problem;
    return { ok: true, ...settings(await configStore.read()) };
  } finally {
    changingModel = false;
  }
}

const modelNotFound = () => failure('MODEL_NOT_FOUND', '找不到这套模型配置。');

register('forge:save-settings', (input) => changeModel(async (current) => {
  const id = input?.id;
  const profiles = modelProfiles(current);
  const previous = profiles.find((item) => item.id === id);
  if (id != null && !previous) return modelNotFound();
  const profile = profileFromInput(input, Boolean(previous));
  if (!profile) return failure('INVALID_SETTINGS', '请填写有效的配置名称、供应商地址、模型名称和 API Key。');
  const { apiKey, ...fields } = profile;
  const next = { ...previous, ...fields, id: previous?.id ?? randomUUID() };
  if (apiKey) {
    if (!safeStorage.isEncryptionAvailable() ||
        (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
      return failure('KEY_STORAGE_UNAVAILABLE', '系统密钥存储不可用，无法保存 API Key。');
    }
    next.encryptedKey = safeStorage.encryptString(apiKey).toString('base64');
    delete next.useEnvironmentKey;
  } else {
    const previousEndpoint = profileFromInput(previous, true)?.modelBaseUrl;
    if (fields.format !== previous.format || fields.modelBaseUrl !== previousEndpoint) {
      return failure('KEY_REQUIRED', '更换供应商地址或接口格式时，请重新填写 API Key。');
    }
  }
  await configStore.update((config) => {
    config.modelProfiles = previous ? profiles.map((item) => item.id === next.id ? next : item) : [...profiles, next];
    if (activeProfileId(config) === next.id) setActiveModel(config, next);
  });
}));

register('forge:use-model', (id) => changeModel(async (current) => {
  const profiles = modelProfiles(current);
  const profile = profiles.find((item) => item.id === id);
  if (id !== null && !profile) return modelNotFound();
  await configStore.update((config) => {
    config.modelProfiles = profiles;
    setActiveModel(config, profile);
  });
}));

register('forge:delete-model', (id) => changeModel(async (current) => {
  const profiles = modelProfiles(current);
  if (!profiles.some((item) => item.id === id)) return modelNotFound();
  await configStore.update((config) => {
    config.modelProfiles = profiles.filter((item) => item.id !== id);
    if (activeProfileId(config) === id) setActiveModel(config, null);
  });
}));

register('forge:test-model', async (id) => {
  const profile = modelProfiles(await configStore.read()).find((item) => item.id === id);
  if (!profile) return modelNotFound();
  const credentials = profileCredentials(profile);
  if (!credentials.ok) return credentials;
  const { format, modelBaseUrl, useExactModelUrl, modelName } = profile;
  return runEngine({ action: 'testModel', format, modelBaseUrl, useExactModelUrl, modelName }, temporaryRoot, credentials.apiKey);
});

register('forge:cancel-generation', (requestId) => {
  const current = typeof requestId === 'string' ? generations.get(requestId) : undefined;
  if (!current || current.finished) {
    return { ok: true, cancelled: false };
  }
  current.controller.abort();
  return { ok: true, cancelled: true };
});

register('forge:generate', async (input) => {
  if (savingTuning || changingGames || changingModel) return failure('BUSY', '请等待当前操作完成后再生成。');
  if (typeof input?.prompt !== 'string' || input.prompt.length > 500 ||
      (input.templateId != null && typeof input.templateId !== 'string')) {
    return failure('INVALID_PROMPT', '请输入 1 至 500 字的游戏描述。');
  }
  const context = input.context ?? [];
  if (!Array.isArray(context) || context.length > 4 ||
      context.some((message) => typeof message !== 'string' || message.length > 500)) {
    return failure('INVALID_CONTEXT', '对话上下文格式无效。');
  }
  const { origin, revision, requestId } = input;
  if (revision != null && (!origin || typeof revision.filename !== 'string' ||
      (revision.title != null && typeof revision.title !== 'string'))) {
    return failure('INVALID_ORIGIN', '与原版本关联的任务信息有误。');
  }
  if (origin && (typeof origin.taskId !== 'string' || origin.taskId.length > 100 ||
      typeof origin.taskName !== 'string' || origin.taskName.length > 100 ||
      typeof origin.templateName !== 'string' || origin.templateName.length > 100 ||
      !Number.isSafeInteger(origin.version) || origin.version < 1 ||
      (revision && (!Number.isSafeInteger(origin.baseVersion) || origin.baseVersion < 1 ||
        origin.baseVersion >= origin.version)))) {
    return failure('INVALID_ORIGIN', '任务来源信息有误。');
  }
  if (typeof requestId !== 'string' || !requestId || requestId.length > 100) {
    return failure('INVALID_REQUEST', '生成请求标识无效。');
  }
  if (generations.has(requestId)) {
    return failure('BUSY', '这个生成请求已经在处理中。');
  }
  const taskId = origin?.taskId;
  if (taskGeneration(taskId)) {
    return failure('TASK_BUSY', '这个对话正在生成，请等待完成后再发送。');
  }
  const controller = new AbortController();
  const { signal } = controller;
  const current = { requestId, taskId, controller, finished: false };
  generations.set(requestId, current);
  const deadline = performance.now() + generationTimeoutMs;
  function reportStage(stage, delta) {
    if (!signal.aborted && typeof requestId === 'string' && requestId.length <= 100 && window && !window.isDestroyed()) {
      window.webContents.send('forge:generation-progress', { requestId, stage, delta });
    }
  }
  let directory;
  try {
    const config = await configStore.read();
    const credentials = modelCredentials(config);
    if (!credentials.ok) return credentials;
    const request = { action: 'generate', prompt: input.prompt, templateId: input.templateId, context, streamOutput: true };
    if (revision != null) {
      if (config.modelMode !== 'online') return failure('ONLINE_MODEL_REQUIRED', '请先在「我的」启用在线模型。');
      const fromLibrary = revision.library === true && request.templateId === 'blank';
      const source = fromLibrary ? await gameLibrary.find(revision.filename) : await findGeneratedGame(revision.filename);
      if (!source) return failure('REVISION_NOT_FOUND', '找不到选中的旧版 HTML。');
      const base = await gameVersions.origin(revision.filename);
      const title = typeof revision.title === 'string' ? revision.title.slice(0, 100) : '原版本';
      if (!fromLibrary) {
        const htmlEdited = await gameVersions.wasEdited(revision.filename, base);
        if (base && ((!htmlEdited && base.templateId !== input.templateId) || (origin && base.taskId !== origin.taskId))) {
          return failure('INVALID_REVISION', '选中的版本与当前任务或模板不匹配。');
        }
        if (htmlEdited) request.templateId = 'blank';
      }
      const html = await readHtmlSource(source, 8 * maxRevisionBytes);
      if (!html?.trim()) return failure('INVALID_REVISION', '无法读取这个版本的 UTF-8 HTML。');
      const tuning = readTuning(html);
      request.previousLevel = { title, html: readEditSource(html).source, ...(tuning.length && { tuning }) };
      if (Buffer.byteLength(JSON.stringify(request), 'utf8') > maxRevisionBytes) {
        return failure('REVISION_TOO_LARGE', '原版本数据超过 2 MB，无法发送给模型。');
      }
    }
    await generatedGames.prepare();
    directory = await mkdtemp(join(generatedGames.directory, '.pending-'));
    const remaining = deadline - performance.now();
    if (remaining <= 0) return failure('ENGINE_TIMEOUT', generationTimeoutMessage);
    const result = await runEngine(request, directory, credentials.apiKey, remaining, reportStage, signal,
      { taskId, requestId });
    if (!result.ok) return result;
    const reply = typeof result.reply === 'string' ? result.reply.slice(0, 4000) : '';
    if (result.chat === true) {
      return { ok: true, chat: true, needsHtml: false, reply, templateId: result.templateId,
        title: result.title, modelMode: result.modelMode, solution: [] };
    }

    const root = await realpath(directory);
    const output = await realpath(resolve(root, result.htmlPath));
    const within = relative(root, output);
    if (within !== 'game.html' || isAbsolute(within) || !(await stat(output)).isFile()) {
      return failure('ENGINE_PROTOCOL', '生成文件位置有误。');
    }
    const { title, templateId, solution, modelMode } = result;
    const provenance = origin ? {
      taskId: origin.taskId, taskName: origin.taskName, prompt: input.prompt,
      templateName: templateId === input.templateId ? origin.templateName : '空模板', templateId,
      version: await gameVersions.nextVersion(origin.taskId, origin.version),
      ...(revision && { baseVersion: origin.baseVersion, baseFilename: revision.filename })
    } : undefined;
    if (performance.now() >= deadline) return failure('ENGINE_TIMEOUT', generationTimeoutMessage);
    signal.throwIfAborted();
    const published = await generatedGames.publish(output, title, provenance && gameVersions,
      provenance, signal);
    resultFilename = basename(published);
    return { ok: true, needsHtml: true, title, templateId, solution, modelMode, reply,
      filename: resultFilename, origin: provenance, savedToLibrary: false };
  } catch (error) {
    if (signal.aborted) return generationCancelled();
    throw error;
  } finally {
    current.finished = true;
    generations.delete(requestId);
    if (directory) {
      await rm(directory, { recursive: true, force: true }).catch(console.error);
    }
  }
});

async function findGeneratedGame(filename) {
  return await generatedGames.find(filename) || await gameLibrary.find(filename);
}

const maxEditorBytes = 1024 * 1024;
const maxRevisionBytes = 2 * 1024 * 1024;

function validEditorSource(source) {
  return typeof source === 'string' && source.trim() !== '' && Buffer.byteLength(source, 'utf8') <= maxEditorBytes;
}

async function readHtmlSource(path, limit = maxEditorBytes) {
  const info = await stat(path);
  if (!info.isFile() || info.size > limit) return null;
  const bytes = await readFile(path);
  if (bytes.length > limit) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

register('forge:open-html', async () => {
  const selection = await dialog.showOpenDialog(window, {
    title: '打开 HTML',
    properties: ['openFile'],
    filters: [{ name: 'HTML 文档', extensions: ['html', 'htm'] }]
  });
  if (selection.canceled) return { ok: true, canceled: true };
  const path = selection.filePaths[0];
  const source = /\.html?$/i.test(path) ? await readHtmlSource(path) : null;
  if (!source?.trim()) return failure('INVALID_HTML_FILE', '请选择不超过 1 MB 的非空 UTF-8 HTML 文件。');
  const filename = basename(path);
  return { ok: true, title: filename.replace(/\.html?$/i, ''), filename, source };
});

async function editableGame(filename, library = false) {
  const path = library ? await gameLibrary.find(filename) : await findGeneratedGame(filename);
  if (!path) return null;
  const html = await readHtmlSource(path);
  if (html == null) return null;
  return { path, ...readEditSource(html) };
}

register('forge:read-html', async (input) => {
  const { filename, library } = typeof input === 'string' ? { filename: input } : input ?? {};
  const game = await editableGame(filename, library === true);
  return game ? { ok: true, source: game.source }
    : failure('INVALID_HTML_FILE', '找不到 HTML，或文件不是 1 MB 以内的 UTF-8 文档。');
});

register('forge:preview-html-edit', async (input) => {
  const { source, title, baseFilename, library, theme } = input ?? {};
  if (!validEditorSource(source)) return failure('INVALID_HTML_EDIT', '请输入不超过 1 MB 的非空 HTML 源码。');
  const base = baseFilename == null ? null : await editableGame(baseFilename, library === true);
  const name = typeof title === 'string' ? title.trim().slice(0, 100) : '';
  await showPreview(window, {
    source: base?.path, html: base ? base.render(source) : source,
    title: name ? name + ' · 工作台' : '工作台草稿', theme
  });
  return { ok: true };
});

register('forge:save-html-edit', async (input) => {
  if (savingTuning || changingGames) return failure('BUSY', '当前有游戏正在处理，请稍后保存。');
  const { source, title, baseFilename, origin, mode = 'task' } = input ?? {};
  const imported = baseFilename == null;
  const toLibrary = mode !== 'task';
  if (!validEditorSource(source) ||
      typeof title !== 'string' || !title.trim() || title.length > 100 ||
      !['task', 'copy', 'overwrite'].includes(mode) || (mode === 'overwrite' && imported) ||
      ((!toLibrary || origin != null) && (
        typeof origin?.taskId !== 'string' || !origin.taskId || origin.taskId.length > 100 ||
        typeof origin.taskName !== 'string' || origin.taskName.length > 100 ||
        !Number.isSafeInteger(origin.version) || origin.version < 1 ||
        (!imported && (!Number.isSafeInteger(origin.baseVersion) || origin.baseVersion < 1 || origin.baseVersion >= origin.version))))) {
    return failure('INVALID_HTML_EDIT', '请填写标题，并输入不超过 1 MB 的 HTML 源码。');
  }
  changingGames = true;
  let directory;
  try {
    const base = imported ? null : await editableGame(baseFilename, toLibrary);
    const storedOrigin = base && await gameVersions.origin(baseFilename);
    if (!imported && (!base || (storedOrigin && (!toLibrary || origin) &&
        (storedOrigin.taskId !== origin.taskId || storedOrigin.version !== origin.baseVersion)))) {
      return failure('INVALID_REVISION', '找不到原版本，或原版本不属于当前任务。');
    }
    const html = base ? base.render(source) : source;
    const encoded = '\uFEFF' + html.replace(/^\uFEFF/, '');
    if (Buffer.byteLength(encoded, 'utf8') > maxEditorBytes) {
      return failure('INVALID_HTML_EDIT', '保存后的 HTML 超过 1 MB，请缩减源码。');
    }
    const library = toLibrary ? gameLibrary : generatedGames;
    await library.prepare();
    directory = await mkdtemp(join(library.directory, '.html-edit-'));
    const output = join(directory, 'game.html');
    await writeFile(output, encoded, 'utf8');
    if (mode === 'overwrite') {
      await gameVersions.replaceHtml(baseFilename, base.path, output, storedOrigin, directory);
      return { ok: true, title, filename: baseFilename, origin: storedOrigin, solution: [], savedToLibrary: true, htmlEdited: true };
    }
    const taskSource = origin ?? storedOrigin;
    const baseVersion = storedOrigin?.version ?? origin?.baseVersion;
    const provenance = taskSource ? {
      taskId: taskSource.taskId, taskName: taskSource.taskName, templateId: 'blank',
      templateName: imported ? '导入 HTML' : '编辑 HTML',
      version: await gameVersions.nextVersion(taskSource.taskId, origin?.version ?? baseVersion + 1),
      ...(!imported && { baseFilename, baseVersion })
    } : undefined;
    const filename = basename(await library.publish(output, title, provenance && gameVersions, provenance));
    return { ok: true, title, filename, origin: provenance, solution: [], savedToLibrary: toLibrary };
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(console.error);
    changingGames = false;
  }
});

async function openPreview(source, title, theme) {
  const displayName = typeof title === 'string' && title.trim() ? title.trim().slice(0, 160) : basename(source);
  const filename = basename(source);
  const html = (await stat(source)).size <= 16 * 1024 * 1024 ? await readFile(source, 'utf8') : '';
  const parameters = readTuning(html);
  const tuning = parameters.length ? {
    parameters,
    htmlFor: (values) => tunedHtml(html, parameters, values),
    saveVersion: (values) => saveTunedGame(filename, displayName, html, parameters, values)
  } : null;
  await showPreview(window, { source, title: displayName, theme, tuning });
  return { ok: true };
}

async function saveTunedGame(baseFilename, title, html, parameters, values) {
  if (savingTuning || changingGames) return failure('BUSY', '当前有游戏正在处理，请稍后保存。');
  savingTuning = true;
  let directory;
  try {
    const base = await gameVersions.origin(baseFilename);
    const origin = base ? {
      taskId: base.taskId, taskName: base.taskName, templateId: base.templateId, templateName: base.templateName,
      baseFilename, baseVersion: base.version,
      version: await gameVersions.nextVersion(base.taskId, base.version + 1)
    } : undefined;
    await gameLibrary.prepare();
    directory = await mkdtemp(join(gameLibrary.directory, '.tuning-'));
    const output = join(directory, 'game.html');
    await writeFile(output, tunedHtml(html, parameters, values), 'utf8');

    const name = title + ' · 调参版';
    const filename = basename(await gameLibrary.publish(output, name, origin && gameVersions, origin));
    const result = { ok: true, title: name, filename, origin, solution: [], savedToLibrary: true };
    if (!window.isDestroyed()) window.webContents.send('forge:tuned-game', result);
    return result;
  } catch (error) {
    console.error(error.message);
    return failure('SAVE_TUNING_FAILED', '无法保存调参版本，请重试。');
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(console.error);
    savingTuning = false;
  }
}

register('forge:preview', async (input) => {
  const { filename = resultFilename, title, theme } = typeof input === 'string' ? { filename: input } : input ?? {};
  const source = await findGeneratedGame(filename);
  if (!source) return failure('NO_GAME', '游戏文件不存在。');
  return openPreview(source, title, theme);
});

register('forge:save', async (filename = resultFilename) => {
  const source = await findGeneratedGame(filename);
  if (!source) return failure('NO_GAME', '游戏文件不存在。');
  const pick = await dialog.showSaveDialog(window, {
    defaultPath: filename,
    filters: [{ name: 'HTML 文档', extensions: ['html'] }]
  });
  if (pick.canceled) return { ok: true, canceled: true };
  const target = /\.html?$/i.test(pick.filePath) ? pick.filePath : pick.filePath + '.html';
  if (resolve(target) !== source) await copyFile(source, target);
  return { ok: true };
});

async function initializeInstalledRuntime() {
  if (!installed || process.env.GAMEFORGE_HOME) return;
  await mkdir(configStore.pluginDirectory, { recursive: true });
  for (const file of ['config.json', 'plugins/grid-maze.jar']) {
    try {
      await copyFile(join(bundledRuntime, file), join(home, file), constants.COPYFILE_EXCL);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

async function initializeArcadePlugins() {
  const source = join(installed && !process.env.GAMEFORGE_HOME ? bundledRuntime : home, 'bundled-arcade');
  let files;
  try {
    files = await readdir(source, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  await mkdir(configStore.pluginDirectory, { recursive: true });
  const added = [];
  try {
    for (const entry of files) {
      if (!entry.isFile() || !/^arcade-[a-z0-9-]+\.jar$/.test(entry.name)) continue;
      try {
        await copyFile(join(source, entry.name), join(configStore.pluginDirectory, entry.name), constants.COPYFILE_EXCL);
        added.push(entry.name);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    if (added.length) await configStore.update((config) => {
      config.enabledPlugins = [...new Set([...(config.enabledPlugins || []), ...added])];
    });
  } catch (error) {
    await Promise.all(added.map((name) => rm(join(configStore.pluginDirectory, name), { force: true }).catch(console.error)));
    throw error;
  }
}

app.whenReady().then(async () => {
  await initializeInstalledRuntime();
  await initializeArcadePlugins();
  temporaryRoot = await mkdtemp(join(os.tmpdir(), 'gameforge-'));
  showPreview = createPreview();
  window = new BrowserWindow({
    width: 1160, height: 800, minWidth: 760, minHeight: 660,
    icon: join(__dirname, 'app-icon.png'),
    backgroundColor: '#f5f4f8',
    show: false,
    autoHideMenuBar: true,
    webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true }
  });
  window.once('ready-to-show', () => {
    if (!window.isDestroyed()) window.show();
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  await window.loadFile(join(__dirname, 'index.html'));
  log.record('desktop.start', { version: app.getVersion() });
}).catch((error) => {
  console.error(error.message);
  app.quit();
});

app.on('window-all-closed', () => app.quit());
app.on('will-quit', (event) => {
  if (!temporaryRoot) return;
  event.preventDefault();
  const directory = temporaryRoot;
  temporaryRoot = undefined;
  Promise.all([log.flush(), rm(directory, { recursive: true, force: true }).catch(console.error)])
    .finally(() => app.quit());
});

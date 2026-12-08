'use strict';

const byId = (id) => document.getElementById(id);
const form = byId('form');
const prompt = byId('prompt');
const freePromptHint = prompt.placeholder;
const template = byId('template');
const button = byId('generate');
const modeIndicator = byId('mode');
const tasks = restoreTasks();
let activeTask = tasks.items.find((task) => task.id === tasks.activeId) || tasks.items[0];
let templates = [];
let templatePackages = {};
const generations = new Map();
const generationStages = ['优化提示词并判断', '生成游戏', '创建 HTML 文件'];
const generationStageIndex = { optimize: 0, generate: 1, local: 1, export: 2 };
const replyFormatCodes = new Set(['MODEL_INVALID_RESPONSE', 'MODEL_OUTPUT_TRUNCATED', 'INVALID_GAME_HTML']);
const modelProgressLabels = {
  model_request: '正在请求模型，等待响应…',
  model_accepted: 'AI 正在回复，等待输出…',
  model_output: 'AI 正在回复…',
  model_repair: '正在自动修复回复格式…'
};
const modelOutputIdleMs = 10_000;
let ready = false;
let onlineModel = false;
let templateRequest = 0;
let pluginBusy = false;
let catalog = [];
let catalogFresh = false;
let selectedTemplate = null;
let settingsReady = false;
let settingsBusy = false;
let streamHistory;

function taskBusy(task) {
  return Boolean(task) && [...generations.values()].some((item) => item.task.id === task.id);
}

function generationFor(turn) {
  return turn?.generation?.requestId ? generations.get(turn.generation.requestId) : undefined;
}

function updateForm() {
  const base = revisionBase(activeTask);
  const selectedTemplate = base?.result.htmlEdited ? 'blank' : base?.templateId || template.value || 'blank';
  const missingTemplate = base && !base.result.htmlEdited && base.templateId !== 'blank' &&
    !templates.some((item) => item.id === base.templateId);
  const chatUnavailable = selectedTemplate === 'chat' && !onlineModel;
  const running = taskBusy(activeTask);
  byId('count').textContent = prompt.value.length + ' / 500';
  button.disabled = !activeTask || running || !ready || !prompt.value.trim() || chatUnavailable ||
    Boolean(base && (!onlineModel || missingTemplate));
  const notice = byId('revision-notice');
  notice.textContent = missingTemplate ? '请先启用原版本使用的模板。'
    : chatUnavailable ? '请在「我的」启用在线模型后使用对话模式。'
    : base && !onlineModel ? '请在「我的」启用在线模型后发送。' : '';
  notice.hidden = !notice.textContent;
  button.setAttribute('aria-label', running ? '正在生成' : '发送生成请求');
  form.setAttribute('aria-busy', String(running));
}

function showGenerationProgress(panel, turn) {
  const status = turn.generation;
  panel.hidden = !status;
  if (!status) return;
  const steps = panel.querySelector('.chat-generation-steps');
  steps.setAttribute('aria-live', turn.result ? 'off' : 'polite');
  const chatOnly = turn.result?.ok && turn.result.needsHtml === false;
  const replyFormatIssue = replyFormatCodes.has(turn.result?.code);
  const labels = chatOnly ? ['判断结果：普通对话'] : generationStages;
  steps.replaceChildren(...labels.map((label, index) => {
    const step = document.createElement('li');
    let state = '等待';
    if (index === 0 && status.local) state = '已跳过';
    else if (turn.result?.ok || index < status.stage) state = '已完成';
    else if (index === status.stage) state = turn.result?.code === 'GENERATION_CANCELLED' ? '已取消'
      : replyFormatIssue ? '回复未通过解析或校验' : turn.result ? '已停止' : '进行中';
    else if (replyFormatIssue) state = '未执行';
    step.textContent = label + ' · ' + state;
    if (state === '进行中') step.setAttribute('aria-current', 'step');
    return step;
  }));
  showGenerationTime(panel, turn);
}

function showGenerationTime(panel, turn) {
  const current = turn.result ? undefined : generationFor(turn);
  const elapsed = turn.generation.elapsedMs ?? (current ? performance.now() - current.startedAt : 0);
  const seconds = Math.floor(elapsed / 1000);
  const label = panel.querySelector('.chat-generation-time');
  const replyCount = turn.generation.replyCount;
  const elapsedText = (turn.result ? '总耗时 ' : '已用时 ') + Math.floor(seconds / 60) + ' 分 ' + (seconds % 60) + ' 秒';
  label.textContent = replyCount === undefined ? elapsedText : elapsedText + ' · 模型回复 ' + replyCount + ' 次';
  const modelLabel = panel.querySelector('.chat-model-progress');
  const cancel = panel.querySelector('.chat-cancel-generation');
  cancel.hidden = !current;
  cancel.disabled = Boolean(current?.cancelling);
  cancel.textContent = current?.cancelling ? '正在取消…' : '取消生成';
  let modelText = current?.cancelling ? '正在取消生成…' : modelProgressLabels[current?.modelStatus];
  if (!current?.cancelling && current?.modelStatus === 'model_output' &&
      performance.now() - current.lastOutput >= modelOutputIdleMs) {
    modelText = '等待模型继续输出…';
  }
  modelLabel.hidden = !modelText;
  if (modelLabel.textContent !== (modelText ?? '')) modelLabel.textContent = modelText ?? '';
}

function updateTemplateGuide() {
  const selected = templates.find((item) => item.id === template.value);
  const current = selected && !selected.chat && selected.id !== 'blank' ? selected : undefined;
  byId('template-info').hidden = !current;
  if (selected?.chat) {
    prompt.placeholder = '和模型聊聊，或描述你想制作的游戏…';
    return;
  }
  if (!current) {
    prompt.placeholder = freePromptHint;
    return;
  }
  const guide = current.generationGuide;
  const rules = current.templateRules;
  const outcome = onlineModel ? rules?.outcome : guide?.winCondition;
  byId('guide-gameplay').textContent = onlineModel ? current.defaults || rules?.gameplay || current.description
    : guide?.gameplay || current.description;
  byId('guide-win-row').hidden = !outcome;
  byId('guide-win').textContent = outcome || '';
  byId('guide-settlement-row').hidden = !onlineModel || !rules?.settlement;
  byId('guide-settlement').textContent = rules?.settlement || '';
  byId('guide-validation-row').hidden = onlineModel;
  byId('guide-validation').textContent = guide?.validation || '检查关卡数据格式，再执行该模板提供的校验。';
  prompt.placeholder = onlineModel ? '描述主题、画风、操作、难度或要加入的玩法。'
    : guide?.promptHint || '填写游戏主题、场景和希望出现的细节。';
}

async function loadTemplates() {
  const request = ++templateRequest;
  try {
    const result = await window.forge.templates();
    if (request !== templateRequest) return;
    if (!result.ok) {
      modeIndicator.textContent = '引擎不可用';
      modeIndicator.dataset.state = 'error';
      feedback('generation-notice', result.message, true);
      ready = false;
      updateForm();
      return;
    }
    if (!ready) feedback('generation-notice', '');
    templates = result.templates;
    templatePackages = result.packages || {};
    catalogFresh = false;
    ready = true;
    const offline = result.modelMode === 'mock';
    onlineModel = !offline;
    modeIndicator.textContent = offline ? '本地示例模式' : '在线模型模式';
    modeIndicator.dataset.state = offline ? 'local' : 'online';
    const notes = byId('warnings');
    notes.textContent = (result.warnings || []).join('　');
    notes.hidden = !notes.textContent;
    const pluginWarnings = byId('plugin-warnings');
    pluginWarnings.textContent = notes.textContent;
    pluginWarnings.hidden = notes.hidden;

    template.options.length = 1;
    byId('samples').replaceChildren();
    for (const item of templates) {
      if (item.id !== 'blank') {
        const option = new Option(item.name, item.id);
        option.disabled = Boolean(item.onlineOnly && offline);
        template.add(option);
      }
      if (item.onlineOnly && offline) continue;
      const sample = document.createElement('button');
      sample.type = 'button';
      sample.textContent = item.id === 'blank' ? '点星星' : item.name;
      sample.addEventListener('click', () => {
        prompt.value = item.examplePrompt;
        selectTaskTemplate(item.id);
        prompt.focus();
      });
      byId('samples').append(sample);
    }
    showTaskComposer();
  } catch {
    if (request !== templateRequest) return;
    modeIndicator.textContent = '引擎不可用';
    modeIndicator.dataset.state = 'error';
    feedback('generation-notice', '无法连接生成引擎。', true);
    ready = false;
    updateForm();
  }
}

function feedback(target, message, isError = false) {
  const status = typeof target === 'string' ? byId(target) : target;
  status.textContent = message;
  status.dataset.error = String(isError);
}

const builtinCard = {
  key: 'builtin:escape', name: '点击解谜', status: '始终可用', artwork: 'escape',
  templateId: 'escape',
  description: '点击场景物件、拾取道具，满足条件后通关。'
};
const chatCard = {
  key: 'builtin:chat', name: '对话模式', status: '在线模型可用', artwork: 'plugin',
  templateId: 'chat',
  description: '与模型自由对话。模型会判断本次输入是否需要生成游戏：需要时生成 HTML，否则只回复对话。'
};
const bundledMaze = {
  name: '网格迷宫', description: '用方向键移动，避开墙壁，拾取钥匙后抵达出口。'
};
const templateGrid = byId('template-grid');
const templateDetails = byId('template-details');
const useTemplate = byId('use-template');
const toggleTemplate = byId('toggle-template');
const exportTemplatePlugin = byId('export-template-plugin');
const editTemplateButton = byId('edit-template');
const coverTypes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const coverLoads = new Map();
const imageUpdates = new WeakMap();
let templateCoverObserver;

function coverDataUrl(result) {
  if (result.ok && Object.values(coverTypes).includes(result.mime)) return `data:${result.mime};base64,${result.bytes}`;
}

function templateCoverSource(item) {
  if (!item?.hasCover) return undefined;
  const name = item.plugin.name;
  if (!coverLoads.has(name)) {
    coverLoads.set(name, window.forge.templateCover(name).then(coverDataUrl).catch(() => undefined));
  }
  return coverLoads.get(name);
}

async function showCoverImage(image, source) {
  const update = {};
  imageUpdates.set(image, update);
  image.hidden = true;
  image.removeAttribute('src');
  const url = await source;
  if (!url || imageUpdates.get(image) !== update) return;
  image.src = url;
  try {
    await image.decode();
    if (imageUpdates.get(image) === update) image.hidden = false;
  } catch {
    if (imageUpdates.get(image) === update) image.removeAttribute('src');
  }
}

function renderCatalog(plugins, customTemplates) {
  coverLoads.clear();
  templateCoverObserver?.disconnect();
  templateCoverObserver = new IntersectionObserver((entries, observer) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting || !target.isConnected) continue;
      observer.unobserve(target);
      const item = catalog.find((entry) => entry.key === target.dataset.templateKey);
      showCoverImage(target.querySelector('.template-card-image'), templateCoverSource(item));
    }
  });
  const blank = templates.find((item) => item.id === 'blank');
  const chat = templates.find((item) => item.id === 'chat');
  const chatBuiltin = chat ? [{ ...chatCard, status: onlineModel ? '在线模型可用' : '需要在线模型' }] : [];
  const builtins = blank ? [{
    key: 'builtin:blank', templateId: blank.id, name: blank.name,
    description: blank.description, status: '始终可用'
  }, builtinCard, ...chatBuiltin] : [builtinCard, ...chatBuiltin];
  catalog = [...builtins, ...plugins.map((plugin) => {
    const loaded = ready && templates.find((item) => item.pluginFile === plugin.name);
    const maze = plugin.name === 'grid-maze.jar' || loaded?.id === 'grid-maze';
    const packageInfo = templatePackages[plugin.name];
    const details = loaded || packageInfo || (maze ? bundledMaze : null);
    const status = !plugin.installed ? '文件缺失'
      : !plugin.enabled ? '已停用'
      : ready && !loaded ? '加载失败'
      : '已启用';
    return {
      key: 'plugin:' + plugin.name,
      templateId: loaded?.id,
      name: details?.name || plugin.name,
      description: details?.description || '插件可用后会在这里显示玩法介绍。',
      baseName: loaded?.baseName,
      defaults: details?.defaults,
      htmlName: details?.htmlName,
      hasCover: Boolean(packageInfo?.hasCover),
      artwork: maze ? 'maze' : 'plugin',
      editable: Boolean(packageInfo),
      status,
      plugin
    };
  }), ...customTemplates.map((definition) => ({
    key: 'custom:' + definition.id,
    templateId: definition.id,
    name: definition.name,
    description: definition.description,
    defaults: definition.defaults,
    htmlName: definition.htmlName,
    editable: true,
    baseName: templates.find((item) => item.id === definition.baseId)?.name || definition.baseId,
    status: templates.some((item) => item.id === definition.id) ? '可用' : '基础玩法不可用'
  }))];

  const focused = document.activeElement?.dataset.templateKey;
  const cards = catalog.map((item) => {
    const card = byId('template-card').content.firstElementChild.cloneNode(true);
    card.dataset.templateKey = item.key;
    if (item.artwork) card.dataset.artwork = item.artwork;
    card.querySelector('.template-card-name').textContent = item.name;
    card.querySelector('.template-card-status').textContent = item.status;
    if (item.hasCover) templateCoverObserver.observe(card);
    card.addEventListener('click', () => {
      selectedTemplate = item.key;
      renderTemplateDetails();
      templateDetails.showModal();
    });
    return card;
  });
  templateGrid.replaceChildren(...cards);
  if (focused) cards.find((card) => card.dataset.templateKey === focused)?.focus();
}

function renderTemplateDetails() {
  const item = catalog.find((entry) => entry.key === selectedTemplate);
  for (const card of templateGrid.children) {
    card.setAttribute('aria-pressed', String(Boolean(item) && card.dataset.templateKey === selectedTemplate));
  }
  showCoverImage(byId('template-detail-cover'), templateCoverSource(item));
  if (!item) {
    if (templateDetails.open) templateDetails.close();
    return;
  }
  const plugin = item.plugin;
  byId('template-detail-type').textContent = plugin ? '独立插件' : item.baseName ? '自定义模板' : '内置模板';
  byId('template-detail-name').textContent = item.name;
  byId('template-detail-description').textContent = item.description;
  byId('template-detail-status').textContent = item.status;
  byId('template-detail-base-row').hidden = !item.baseName;
  byId('template-detail-base').textContent = item.baseName || '';
  const defaults = byId('template-detail-defaults');
  defaults.hidden = !item.defaults;
  defaults.querySelector('p').textContent = item.defaults || '';
  byId('template-detail-file-row').hidden = !plugin;
  byId('template-detail-file').textContent = plugin?.name || '';
  byId('template-detail-html-row').hidden = !item.htmlName;
  byId('template-detail-html').textContent = item.htmlName || '';
  useTemplate.disabled = pluginBusy || taskBusy(activeTask) || !ready ||
    !templates.some((entry) => entry.id === item.templateId && (!entry.onlineOnly || onlineModel));
  toggleTemplate.hidden = !plugin;
  toggleTemplate.disabled = pluginBusy || !plugin || (!plugin.installed && !plugin.enabled);
  toggleTemplate.textContent = plugin?.enabled ? '停用插件' : '启用插件';
  exportTemplatePlugin.hidden = !plugin?.installed;
  editTemplateButton.hidden = !item.editable;
  editTemplateButton.disabled = pluginBusy || !ready;
}

byId('close-template').addEventListener('click', () => templateDetails.close());
templateDetails.addEventListener('click', (event) => {
  if (event.target === templateDetails) templateDetails.close();
});
templateDetails.addEventListener('close', () => {
  if (templateDetails.open) return;
  const card = Array.from(templateGrid.children).find((item) => item.dataset.templateKey === selectedTemplate);
  selectedTemplate = null;
  renderTemplateDetails();
  feedback('plugin-status', '');
  if (!byId('page-templates').hidden) card?.focus();
});

// 启用/停用后先写配置，再并行刷新插件列表和模板目录；成功后复用目录缓存。
async function refreshPlugins(change) {
  if (pluginBusy) return;
  pluginBusy = true;
  byId('refresh-plugins').disabled = true;
  byId('open-template-creator').disabled = true;
  toggleTemplate.disabled = true;
  useTemplate.disabled = true;
  editTemplateButton.disabled = true;
  feedback('plugin-status', '');
  feedback('plugin-list-status', '');
  let message = '';
  let failed = false;
  try {
    if (change) {
      const result = await window.forge.togglePlugin(change);
      if (!result.ok) {
        message = result.message;
        failed = true;
        return;
      }
    }
    const [result] = await Promise.all([window.forge.plugins(), loadTemplates()]);
    if (!result.ok) {
      message = result.message;
      failed = true;
      return;
    }
    renderCatalog(result.plugins, result.customTemplates || []);
    catalogFresh = ready;
    if (change && ready) {
      message = change.enabled ? '已保存启用设置。' : '已停用插件。';
    }
  } catch {
    message = '无法更新模板列表。';
    failed = true;
  } finally {
    pluginBusy = false;
    byId('refresh-plugins').disabled = false;
    byId('open-template-creator').disabled = !ready;
    renderTemplateDetails();
    if (failed && !catalog.length) {
      templateGrid.firstElementChild.textContent = '模板加载失败，请刷新。';
    }
    feedback(templateDetails.open ? 'plugin-status' : 'plugin-list-status', message, failed);
  }
}

useTemplate.addEventListener('click', () => {
  const item = catalog.find((entry) => entry.key === selectedTemplate);
  if (!item || useTemplate.disabled) return;
  activate(byId('tab-generate'));
  if (!activeTask) {
    openTaskNameDialog(null, item.templateId);
    return;
  }
  selectTaskTemplate(item.templateId);
  prompt.focus();
});

// 详情抽屉的按钮切换启用状态；引擎每次请求重读配置，无需重启应用。
toggleTemplate.addEventListener('click', () => {
  const plugin = catalog.find((item) => item.key === selectedTemplate)?.plugin;
  if (plugin) refreshPlugins({ name: plugin.name, enabled: !plugin.enabled });
});

exportTemplatePlugin.addEventListener('click', async () => {
  const plugin = catalog.find((item) => item.key === selectedTemplate)?.plugin;
  if (!plugin?.installed) return;
  exportTemplatePlugin.disabled = true;
  feedback('plugin-status', '');
  try {
    const result = await window.forge.exportPlugin(plugin.name);
    if (!result.ok) feedback('plugin-status', result.message, true);
    else if (!result.canceled) feedback('plugin-status', 'JAR 已导出。');
  } catch {
    feedback('plugin-status', '无法导出 JAR，请重试。', true);
  } finally {
    exportTemplatePlugin.disabled = false;
  }
});

byId('refresh-plugins').addEventListener('click', () => refreshPlugins());
const templateCreator = byId('template-creator');
const templateCreatorForm = byId('template-creator-form');
const saveNewTemplate = byId('save-new-template');
const closeTemplateCreator = byId('close-template-creator');
const templateHtml = byId('new-template-html');
const removeTemplateHtml = byId('remove-template-html');
const describeTemplateHtml = byId('describe-template-html');
const existingTemplateHtml = byId('existing-template-html');
const templateCover = byId('new-template-cover');
const removeTemplateCover = byId('remove-template-cover');
const templateCoverPreview = byId('new-template-cover-preview');
let editingTemplate;
let keepTemplateHtml = false;
let keepTemplateCover = false;
let chosenTemplateCover;

function setTemplateCreatorBusy(busy) {
  saveNewTemplate.disabled = busy || !ready;
  closeTemplateCreator.disabled = busy;
  templateHtml.disabled = busy;
  removeTemplateHtml.disabled = busy;
  templateCover.disabled = busy;
  removeTemplateCover.disabled = busy;
  removeTemplateCover.hidden = !keepTemplateCover && !chosenTemplateCover;
  removeTemplateCover.textContent = chosenTemplateCover ? '清除所选图片' : '移除图片';
  removeTemplateHtml.hidden = !keepTemplateHtml && !templateHtml.files.length;
  removeTemplateHtml.textContent = templateHtml.files.length ? '清除所选文件' : '移除已有 HTML';
  existingTemplateHtml.hidden = !keepTemplateHtml;
  existingTemplateHtml.textContent = keepTemplateHtml
    ? (templateHtml.files.length ? '保存时替换 ' : '现有文件：') + editingTemplate.htmlName : '';
  describeTemplateHtml.disabled = busy || !templateHtml.files.length;
  for (const field of ['name', 'description', 'defaults']) {
    templateCreatorForm.elements[field].readOnly = busy;
  }
}

async function readTemplateHtml() {
  const file = templateHtml.files[0];
  if (!file) return undefined;
  if (!/\.html?$/i.test(file.name) || file.size > 256 * 1024 || !file.size) {
    feedback('template-creator-status', '请选择非空且不超过 256 KB 的 HTML 文件。', true);
    return null;
  }
  try {
    const source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    if (source.trim()) return { name: file.name, source };
    feedback('template-creator-status', '请选择非空的 HTML 文件。', true);
  } catch {
    feedback('template-creator-status', '无法读取 HTML 文件，请确认文件使用 UTF-8 编码。', true);
  }
  return null;
}

async function readCoverFile(file) {
  const extension = /\.(png|jpe?g|webp)$/i.exec(file.name)?.[1].toLowerCase();
  const mime = coverTypes[extension];
  if (!mime || !file.size || file.size > 1024 * 1024) {
    throw new Error('请选择不超过 1 MB 的 PNG、JPEG 或 WebP 图片。');
  }
  const source = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('无法读取展示图片。'));
    reader.readAsDataURL(file);
  });
  const bytes = source.slice(source.indexOf(',') + 1);
  const url = `data:${mime};base64,${bytes}`;
  const image = new Image();
  image.src = url;
  await image.decode().catch(() => { throw new Error('无法打开这张图片，请检查文件是否损坏。'); });
  return { url, bytes };
}

function refreshTemplateCoverPreview() {
  showCoverImage(templateCoverPreview, chosenTemplateCover?.url ??
    (keepTemplateCover ? templateCoverSource(editingTemplate) : undefined));
}

function openTemplateEditor(item) {
  editingTemplate = item;
  keepTemplateHtml = Boolean(item?.htmlName);
  keepTemplateCover = Boolean(item?.hasCover);
  chosenTemplateCover = undefined;
  templateCreatorForm.reset();
  refreshTemplateCoverPreview();
  byId('template-creator-title').textContent = item ? '编辑模板' : '创建模板';
  saveNewTemplate.textContent = item ? '保存并重新打包' : '生成插件 JAR';
  for (const field of ['name', 'description', 'defaults']) {
    templateCreatorForm.elements[field].value = item?.[field] ?? '';
  }
  setTemplateCreatorBusy(false);
  feedback('template-creator-status', '');
  if (item) feedback('plugin-status', '');
  templateCreator.showModal();
}

byId('open-template-creator').addEventListener('click', () => openTemplateEditor());
editTemplateButton.addEventListener('click', () => {
  const item = catalog.find((entry) => entry.key === selectedTemplate);
  if (item?.editable) openTemplateEditor(item);
});
templateHtml.addEventListener('change', () => {
  setTemplateCreatorBusy(false);
  feedback('template-creator-status', '');
});
templateCover.addEventListener('change', async () => {
  chosenTemplateCover = undefined;
  setTemplateCreatorBusy(true);
  feedback('template-creator-status', '');
  try {
    if (templateCover.files.length) chosenTemplateCover = await readCoverFile(templateCover.files[0]);
  } catch (error) {
    templateCover.value = '';
    feedback('template-creator-status', error.message, true);
  } finally {
    refreshTemplateCoverPreview();
    setTemplateCreatorBusy(false);
  }
});
removeTemplateCover.addEventListener('click', () => {
  if (!chosenTemplateCover) keepTemplateCover = false;
  chosenTemplateCover = undefined;
  templateCover.value = '';
  refreshTemplateCoverPreview();
  setTemplateCreatorBusy(false);
  feedback('template-creator-status', '');
  templateCover.focus();
});
removeTemplateHtml.addEventListener('click', () => {
  if (!templateHtml.files.length) keepTemplateHtml = false;
  templateHtml.value = '';
  setTemplateCreatorBusy(false);
  feedback('template-creator-status', '');
  templateHtml.focus();
});
closeTemplateCreator.addEventListener('click', () => templateCreator.close());
templateCreator.addEventListener('cancel', (event) => {
  if (closeTemplateCreator.disabled) event.preventDefault();
});
describeTemplateHtml.addEventListener('click', async () => {
  if (describeTemplateHtml.disabled) return;
  setTemplateCreatorBusy(true);
  feedback('template-creator-status', 'AI 正在分析 HTML…');
  try {
    const html = await readTemplateHtml();
    if (!html) return;
    const result = await window.forge.describeTemplate(html);
    if (!result.ok) {
      feedback('template-creator-status', result.message, true);
      return;
    }
    for (const field of ['name', 'description', 'defaults']) {
      templateCreatorForm.elements[field].value = result.draft[field];
    }
    feedback('template-creator-status', '已填入模板资料。确认后可生成插件 JAR。');
  } catch {
    feedback('template-creator-status', 'AI 分析失败，请重试。', true);
  } finally {
    setTemplateCreatorBusy(false);
  }
});
templateCreatorForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (saveNewTemplate.disabled) return;
  const definition = Object.fromEntries(new FormData(templateCreatorForm));
  setTemplateCreatorBusy(true);
  feedback('template-creator-status', '');
  try {
    const html = await readTemplateHtml();
    if (html === null) return;
    if (html) definition.html = html;
    if (chosenTemplateCover) definition.cover = chosenTemplateCover.bytes;
    const editing = editingTemplate;
    if (editing) {
      if (editing.plugin) definition.filename = editing.plugin.name;
      else definition.legacyId = editing.templateId;
      definition.keepHtml = !html && keepTemplateHtml;
      definition.keepCover = !chosenTemplateCover && keepTemplateCover;
    }
    const result = await window.forge.createTemplate(definition);
    if (!result.ok) {
      feedback('template-creator-status', result.message, true);
      return;
    }
    templateCreator.close();
    await refreshPlugins();
    const created = catalog.find((item) => item.plugin?.name === result.filename);
    if (created) {
      selectedTemplate = created.key;
      renderTemplateDetails();
      if (!templateDetails.open) templateDetails.showModal();
      feedback('plugin-status', editing ? '模板已更新，可导出新的 JAR。' : '插件已生成并启用，可导出 JAR。');
    }
  } catch {
    feedback('template-creator-status', '无法生成插件 JAR，请重试。', true);
  } finally {
    setTemplateCreatorBusy(false);
  }
});

const templateGuide = byId('template-guide');
byId('open-template-guide').addEventListener('click', () => templateGuide.showModal());
templateGuide.addEventListener('click', (event) => {
  if (event.target === templateGuide) templateGuide.close();
});
byId('open-plugins').addEventListener('click', async () => {
  try {
    const result = await window.forge.openPlugins();
    if (!result.ok) feedback('plugin-list-status', result.message, true);
  } catch {
    feedback('plugin-list-status', '无法打开插件目录。', true);
  }
});

const profileForm = byId('settings-form');
const profileList = byId('model-profiles');
const modelFormat = byId('model-format');
const useLocalModel = byId('use-local-model');
const deleteModelDialog = byId('delete-model-dialog');
let editingProfile;
let profileToDelete;

function updateSettingsForm() {
  const unavailable = settingsBusy || !settingsReady;
  byId('model-fields').disabled = unavailable;
  for (const button of [useLocalModel, ...profileList.querySelectorAll('button')]) {
    const switching = button === useLocalModel || button.classList.contains('profile-use');
    button.disabled = unavailable || (switching && button.closest('.profile-slot').dataset.active === 'true');
  }
}

function renderSettings(result, scrollToSaved = false) {
  const listScroll = profileList.scrollTop;
  const localActive = result.activeProfileId === null;
  useLocalModel.closest('.profile-slot').dataset.active = String(localActive);
  useLocalModel.textContent = localActive ? '当前使用' : '使用';
  byId('profile-count').textContent = result.profiles.length + ' 套';
  const emptyState = byId('profiles-empty');
  emptyState.hidden = result.profiles.length > 0;
  emptyState.textContent = '暂无已保存的配置。';
  const cards = result.profiles.map((profile) => {
    const card = byId('model-profile-slot').content.firstElementChild.cloneNode(true);
    const active = profile.id === result.activeProfileId;
    card.dataset.active = String(active);
    card.querySelector('.profile-name').textContent = profile.name;
    const format = Array.from(modelFormat.options).find((option) => option.value === profile.format)?.textContent
      ?? profile.format;
    card.querySelector('.profile-model').textContent = format + ' · ' + profile.modelName;
    card.querySelector('.profile-address').textContent = profile.modelBaseUrl;
    card.querySelector('.profile-key').textContent = profile.hasApiKey ? 'API Key 已配置' : 'API Key 未配置';
    const use = card.querySelector('.profile-use');
    use.textContent = active ? '当前使用' : '使用';
    use.setAttribute('aria-label', use.textContent + ' ' + profile.name);
    use.addEventListener('click', () => switchModel(profile.id));
    const actions = {
      test: () => testModel(profile),
      edit: () => editModel(profile),
      delete: () => confirmDeleteModel(profile)
    };
    for (const [key, action] of Object.entries(actions)) {
      const control = card.querySelector('.profile-' + key);
      control.addEventListener('click', action);
      control.setAttribute('aria-label', control.textContent + ' ' + profile.name);
    }
    return card;
  });
  profileList.replaceChildren(...cards);
  profileList.scrollTop = scrollToSaved ? profileList.scrollHeight : listScroll;
}

const logDialog = byId('log-dialog');
const logContent = byId('log-content');
const refreshLogButton = byId('refresh-log');

async function loadLog() {
  refreshLogButton.disabled = true;
  feedback('log-status', '正在读取日志…');
  try {
    const result = await window.forge.readLog();
    if (!result.ok) throw new Error(result.message);
    logContent.textContent = result.text;
    logContent.hidden = !result.text;
    logContent.scrollTop = logContent.scrollHeight;
    feedback('log-status', !result.text ? '暂无日志。' : result.filename + (result.truncated ? ' · 显示最近的记录' : ''));
  } catch {
    logContent.hidden = true;
    feedback('log-status', '无法读取日志。', true);
  } finally {
    refreshLogButton.disabled = false;
  }
}

byId('view-logs').addEventListener('click', () => {
  logDialog.showModal();
  if (!refreshLogButton.disabled) loadLog();
});
refreshLogButton.addEventListener('click', loadLog);
byId('open-log-directory').addEventListener('click', async () => {
  try {
    const result = await window.forge.openLogs();
    if (!result.ok) feedback('log-status', result.message, true);
  } catch {
    feedback('log-status', '无法打开日志目录。', true);
  }
});

async function loadSettings() {
  if (settingsReady || settingsBusy) return;
  settingsBusy = true;
  updateSettingsForm();
  try {
    const result = await window.forge.settings();
    if (result.ok) {
      renderSettings(result);
      settingsReady = true;
      feedback('settings-status', '');
    } else {
      feedback('settings-status', result.message, true);
      byId('profiles-empty').textContent = '配置读取失败。';
    }
  } catch {
    feedback('settings-status', '无法读取设置。', true);
    byId('profiles-empty').textContent = '配置读取失败。';
  } finally {
    settingsBusy = false;
    updateSettingsForm();
  }
}

async function switchModel(id) {
  if (!settingsReady || settingsBusy) return;
  settingsBusy = true;
  updateSettingsForm();
  feedback('profile-status', '');
  try {
    const result = await window.forge.useModel(id);
    if (!result.ok) {
      feedback('profile-status', result.message, true);
      return;
    }
    renderSettings(result);
    await loadTemplates();
    feedback('profile-status', '已切换生成模型。');
  } catch {
    feedback('profile-status', '无法切换模型。', true);
  } finally {
    settingsBusy = false;
    updateSettingsForm();
  }
}

function updateModelPlaceholder() {
  const anthropic = modelFormat.value === 'anthropic';
  const base = anthropic ? 'https://api.anthropic.com/v1/' : 'https://api.openai.com/v1/';
  const suffix = { openai: 'chat/completions', responses: 'responses', anthropic: 'messages' };
  byId('model-url').placeholder = byId('model-exact-url').checked ? base + suffix[modelFormat.value] : base;
  byId('model-name').placeholder = anthropic ? '例如：供应商提供的 Claude 模型名称' : '例如：gpt-4.1-mini';
}

function editModel(profile) {
  editingProfile = profile;
  profileForm.reset();
  if (profile) {
    modelFormat.value = profile.format;
    byId('profile-name').value = profile.name;
    byId('model-url').value = profile.modelBaseUrl;
    byId('model-exact-url').checked = profile.useExactModelUrl;
    byId('model-name').value = profile.modelName;
  }
  byId('model-title').textContent = profile ? '编辑模型配置' : '新增模型配置';
  byId('model-key').required = !profile || !profile.hasApiKey;
  byId('edit-key-hint').hidden = !profile?.hasApiKey;
  byId('cancel-model-edit').hidden = !profile;
  updateModelPlaceholder();
  feedback('settings-status', '');
  if (profile) byId('profile-name').focus();
}

async function testModel(profile) {
  if (settingsBusy) return;
  settingsBusy = true;
  updateSettingsForm();
  feedback('profile-status', '正在测试 ' + profile.name + '…');
  try {
    const result = await window.forge.testModel(profile.id);
    feedback('profile-status', profile.name + (result.ok ? ' 连接成功。' : ' · ' + result.message), !result.ok);
  } catch {
    feedback('profile-status', '连接测试失败，请重试。', true);
  } finally {
    settingsBusy = false;
    updateSettingsForm();
  }
}

function confirmDeleteModel(profile) {
  if (settingsBusy) return;
  profileToDelete = profile;
  deleteModelDialog.returnValue = '';
  byId('delete-model-description').textContent = '删除「' + profile.name + '」的配置与密钥？删除当前配置时会切回本地示例。';
  deleteModelDialog.showModal();
}

deleteModelDialog.addEventListener('close', async () => {
  const profile = profileToDelete;
  profileToDelete = undefined;
  if (!profile || deleteModelDialog.returnValue !== 'delete' || settingsBusy) return;
  settingsBusy = true;
  updateSettingsForm();
  feedback('profile-status', '');
  try {
    const result = await window.forge.deleteModel(profile.id);
    if (!result.ok) {
      feedback('profile-status', result.message, true);
      return;
    }
    if (profile.id === editingProfile?.id) editModel();
    renderSettings(result);
    await loadTemplates();
    feedback('profile-status', '已删除「' + profile.name + '」。');
  } catch {
    feedback('profile-status', '无法删除配置，请重试。', true);
  } finally {
    settingsBusy = false;
    updateSettingsForm();
  }
});

useLocalModel.addEventListener('click', () => switchModel(null));
byId('cancel-model-edit').addEventListener('click', () => {
  editModel();
  byId('profile-name').focus();
});
modelFormat.addEventListener('change', updateModelPlaceholder);
byId('model-exact-url').addEventListener('change', updateModelPlaceholder);
profileForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!settingsReady || settingsBusy) return;
  const selectedFormat = modelFormat.value;
  const editing = editingProfile;
  settingsBusy = true;
  updateSettingsForm();
  feedback('settings-status', '');
  try {
    const result = await window.forge.saveSettings({
      id: editing?.id,
      format: selectedFormat,
      name: byId('profile-name').value,
      modelBaseUrl: byId('model-url').value,
      useExactModelUrl: byId('model-exact-url').checked,
      modelName: byId('model-name').value,
      apiKey: byId('model-key').value
    });
    if (result.ok) {
      editModel();
      modelFormat.value = selectedFormat;
      updateModelPlaceholder();
      renderSettings(result, !editing);
      if (editing?.id && editing.id === result.activeProfileId) await loadTemplates();
      feedback('settings-status', editing ? '已更新模型配置。' : '已新增一套模型配置。');
    } else {
      feedback('settings-status', result.message, true);
    }
  } catch {
    feedback('settings-status', '无法保存设置。', true);
  } finally {
    settingsBusy = false;
    updateSettingsForm();
  }
});

const gameNamesKey = 'gameforge.gameNames.v1';
const renameGameDialog = byId('rename-game-dialog');
const renameGameInput = byId('game-display-name');
let gameNames = {};
let renamingFilename;
try {
  gameNames = JSON.parse(localStorage.getItem(gameNamesKey)) || {};
} catch {}

function showGameName(card, name) {
  card.querySelector('h2, h3, .game-row-name').textContent = name;
  if (card.classList.contains('game-row')) return;
  card.querySelector('.game-card-play, .chat-play').setAttribute('aria-label', '试玩 ' + name);
  card.querySelector('.rename-game').setAttribute('aria-label', '重命名 ' + name);
  card.querySelector('.game-card-edit')?.setAttribute('aria-label', '编辑 HTML ' + name);
  card.querySelector('.game-card-chat')?.setAttribute('aria-label', '启动对话 ' + name);
  card.querySelector('.game-card-delete')?.setAttribute('aria-label', '删除 ' + name);
  const upload = card.querySelector('.game-card-upload');
  upload?.setAttribute('aria-label', upload.textContent + ' · ' + name);
}

function previewRequest(card, filename) {
  return { filename, title: card.querySelector('h2, h3').textContent, theme: document.documentElement.dataset.theme };
}

function bindGameName(card, filename, originalName) {
  card.dataset.gameFilename = filename;
  showGameName(card, gameNames[filename] ?? originalName);
  card.querySelector('.rename-game').addEventListener('click', () => {
    renamingFilename = filename;
    renameGameInput.value = gameNames[filename] ?? originalName;
    feedback('rename-game-status', '');
    renameGameDialog.showModal();
    renameGameInput.select();
  });
}

byId('cancel-game-rename').addEventListener('click', () => renameGameDialog.close());
renameGameInput.addEventListener('input', () => feedback('rename-game-status', ''));
byId('rename-game-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const name = renameGameInput.value.trim();
  if (!name || name.length > renameGameInput.maxLength) {
    feedback('rename-game-status', '请输入 1 至 80 字的展示名称。', true);
    renameGameInput.focus();
    return;
  }
  if (storeGameName(renamingFilename, name, 'rename-game-status')) renameGameDialog.close();
});

function storeGameName(filename, name, status) {
  const updatedNames = { ...gameNames, [filename]: name };
  try {
    localStorage.setItem(gameNamesKey, JSON.stringify(updatedNames));
  } catch {
    feedback(status, '无法保存名称，请重试。', true);
    return false;
  }
  gameNames = updatedNames;
  for (const card of document.querySelectorAll('[data-game-filename]')) {
    if (card.dataset.gameFilename === filename) showGameName(card, name);
  }
  const game = libraryGames.find((entry) => entry.filename === filename);
  if (game) {
    game.displayTitle = name;
    libraryRows.delete(filename);
    renderLibraryMatches();
  }
  if (revisionBase(activeTask)?.result.filename === filename) showRevision();
  return true;
}

const gamesList = byId('games-list');
const gameDetails = byId('game-details');
const gameDetailBody = byId('game-detail-body');
const gamesEmpty = byId('games-empty');
const gamesSearch = byId('games-search');
const gamesSource = byId('games-source');
const clearGameFilters = byId('clear-games-filters');
const libraryRows = new Map();
let libraryGames = [];
const refreshGamesButton = byId('refresh-games');
const refreshWorkbenchButton = byId('refresh-workbench-files');
const workbenchFiles = byId('workbench-files');
const deleteGameDialog = byId('delete-game-dialog');
const confirmGameDelete = byId('confirm-game-delete');
const cancelGameDelete = byId('cancel-game-delete');
const gameDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
let gamesRequest = 0;
let deletingGame;

function showLibraryGameDate(time, modifiedAt) {
  time.dateTime = new Date(modifiedAt).toISOString();
  time.textContent = gameDate.format(modifiedAt);
}

function libraryGameOrigin({ origin, taskName }) {
  return origin
    ? '任务：' + taskName + ' · ' + origin.templateName + ' · ' + versionLabel(origin)
    : '本地 HTML';
}

function updateCompareButton(detail, game) {
  const button = detail.querySelector('.game-card-compare');
  const candidates = game ? comparisonCandidates(game, libraryGames) : [];
  button.hidden = !candidates.length;
  button.onclick = button.hidden ? null : () => {
    const task = tasks.items.find((item) => item.id === game.origin?.taskId);
    openLibraryComparison(game, candidates, task);
  };
}

function openGameDetails(game) {
  const detail = byId('game-detail').content.firstElementChild.cloneNode(true);
  const sourceTask = game.origin && tasks.items.find((task) => task.id === game.origin.taskId);
  bindGameName(detail, game.filename, game.title);
  bindGameCover(detail, game);
  showLibraryGameDate(detail.querySelector('time'), game.modifiedAt);
  detail.querySelector('.game-detail-origin').textContent = libraryGameOrigin(game);
  detail.querySelector('.game-detail-file').textContent = game.filename;
  const taskButton = detail.querySelector('.game-card-task');
  const versionsButton = detail.querySelector('.game-card-versions');
  updateCompareButton(detail, game);
  const status = detail.querySelector('.feedback');
  versionsButton.hidden = !game.origin?.taskId;
  versionsButton.addEventListener('click', () => {
    gamesSource.value = 'task:' + game.origin.taskId;
    gamesSearch.value = '';
    renderLibraryMatches();
    gameDetails.close();
    gamesSource.focus();
  });
  taskButton.hidden = !sourceTask;
  taskButton.addEventListener('click', () => {
    activate(byId('tab-generate'));
    openTask(sourceTask);
    saveTasks();
    const result = Array.from(document.querySelectorAll('.chat-result[data-game-filename]'))
      .find((entry) => entry.dataset.gameFilename === game.filename);
    result?.scrollIntoView({ block: 'nearest' });
    result?.querySelector('.chat-play').focus({ preventScroll: true });
  });
  detail.querySelector('.game-card-play').addEventListener('click', () => runLibraryAction(
    () => window.forge.playGame(previewRequest(detail, game.filename)), status));
  detail.querySelector('.game-card-chat').addEventListener('click', () => startGameConversation(game, sourceTask));
  detail.querySelector('.game-card-edit').addEventListener('click', () => runLibraryAction(
    () => editLibraryHtml(game), status));
  detail.querySelector('.game-card-delete').addEventListener('click', () => {
    deletingGame = game.filename;
    byId('delete-game-description').textContent = '将「' + detail.querySelector('h2').textContent + '」移入系统回收站？';
    feedback('delete-game-status', '');
    deleteGameDialog.showModal();
  });
  gameDetailBody.replaceChildren(detail);
  gameDetails.showModal();
  gameDetails.scrollTop = 0;
}

function libraryRow(game) {
  if (libraryRows.has(game.filename)) return libraryRows.get(game.filename);
  const item = byId('game-row').content.firstElementChild.cloneNode(true);
  const row = item.firstElementChild;
  row.dataset.gameFilename = game.filename;
  showGameName(row, game.displayTitle);
  showLibraryGameDate(row.querySelector('time'), game.modifiedAt);
  row.querySelector('.game-row-origin').textContent = libraryGameOrigin(game);
  if (game.hasCover) {
    showCoverImage(row.querySelector('.game-card-image'), window.forge.gameCover(game.filename).then(coverDataUrl).catch(() => undefined));
  }
  row.addEventListener('click', () => openGameDetails(game));
  libraryRows.set(game.filename, item);
  return item;
}

function renderLibraryMatches() {
  const matches = filterLibraryGames(libraryGames, gamesSearch.value, gamesSource.value);
  gamesList.replaceChildren(...matches.map(libraryRow));
  clearGameFilters.disabled = !gamesSearch.value && !gamesSource.value;
  gamesEmpty.hidden = matches.length > 0;
  gamesEmpty.firstElementChild.textContent = libraryGames.length
    ? '没有符合条件的游戏。试试其他关键词或清除筛选。'
    : '游戏库为空。生成游戏或将 HTML 文件放入 games 目录。';
}

async function refreshGames() {
  const request = ++gamesRequest;
  refreshGamesButton.disabled = true;
  refreshWorkbenchButton.disabled = true;
  gamesList.setAttribute('aria-busy', 'true');
  workbenchFiles.setAttribute('aria-busy', 'true');
  feedback('games-status', '');
  feedback('workbench-files-status', '');
  try {
    const result = await window.forge.games();
    if (request !== gamesRequest) return;
    if (!result.ok) throw new Error(result.message);
    const availableGames = new Set(result.games.map((game) => game.filename));
    const savedOrigins = new Map();
    let restored = false;
    for (const task of tasks.items) {
      let version = 0;
      for (const turn of task.turns) {
        if (!turn.result?.ok || !turn.result.filename) continue;
        const { filename, deleted } = turn.result;
        version += 1;
        if (turn.htmlAction !== 'library') savedOrigins.set(filename, gameOrigin(task, turn, version));
        if (deleted && availableGames.has(filename)) {
          delete turn.result.deleted;
          restored = true;
        }
      }
    }
    if (restored) {
      saveTasks(undefined, undefined, 'games-status');
      renderConversation();
    }
    const taskNames = new Map(tasks.items.map((task) => [task.id, taskTitle(task)]));
    libraryGames = result.games.map((game) => {
      const origin = game.origin ?? savedOrigins.get(game.filename);
      return { ...game, origin, displayTitle: gameNames[game.filename] ?? game.title,
        taskName: taskNames.get(origin?.taskId) ?? origin?.taskName };
    });
    const selectedSource = gamesSource.value;
    gamesSource.length = 2;
    for (const { value, label } of libraryTaskOptions(libraryGames)) {
      gamesSource.add(new Option(label, value));
    }
    gamesSource.value = selectedSource;
    if (gamesSource.selectedIndex < 0) gamesSource.value = '';
    byId('games-filters').hidden = !libraryGames.length;
    if (!libraryGames.length) {
      gamesSearch.value = '';
      gamesSource.value = '';
    }
    libraryRows.clear();
    renderLibraryMatches();
    if (gameDetails.open) {
      const detail = gameDetailBody.firstElementChild;
      updateCompareButton(detail, libraryGames.find((item) => item.filename === detail.dataset.gameFilename));
    }
    renderWorkbenchFiles(libraryGames);
    return true;
  } catch {
    if (request !== gamesRequest) return;
    if (!gamesList.childElementCount) {
      gamesEmpty.firstElementChild.textContent = '游戏库读取失败。';
    }
    feedback('games-status', '无法读取游戏库，请刷新重试。', true);
    feedback('workbench-files-status', '无法读取游戏库，请刷新重试。', true);
  } finally {
    if (request === gamesRequest) {
      refreshGamesButton.disabled = false;
      refreshWorkbenchButton.disabled = false;
      gamesList.removeAttribute('aria-busy');
      workbenchFiles.removeAttribute('aria-busy');
    }
  }
}

function bindGameCover(card, { filename, hasCover }) {
  const image = card.querySelector('.game-card-image');
  const upload = card.querySelector('.game-card-upload');
  const picker = card.querySelector('.game-card-cover-file');
  function showUploadedCover() {
    upload.textContent = '更换展示图片';
    upload.setAttribute('aria-label', upload.textContent + ' · ' + card.querySelector('h2').textContent);
    showCoverImage(image, window.forge.gameCover(filename).then(coverDataUrl).catch(() => undefined));
  }
  if (hasCover) {
    showUploadedCover();
  }
  upload.addEventListener('click', () => picker.click());
  picker.addEventListener('change', async () => {
    const file = picker.files[0];
    picker.value = '';
    if (!file || upload.disabled) return;
    upload.disabled = true;
    const status = card.querySelector('.feedback');
    feedback(status, '');
    try {
      const { bytes } = await readCoverFile(file);
      const result = await window.forge.saveGameCover({ filename, cover: bytes });
      if (!result.ok) {
        feedback(status, result.message, true);
        return;
      }
      showUploadedCover();
      feedback(status, '展示图片已保存。');
      await refreshGames();
    } catch (error) {
      feedback(status, error.message || '无法上传展示图片，请重试。', true);
    } finally {
      upload.disabled = false;
    }
  });
}

async function runLibraryAction(action, status = 'games-status') {
  feedback(status, '');
  try {
    const result = await action();
    if (!result.ok) feedback(status, result.message, true);
  } catch {
    feedback(status, '操作失败，请重试。', true);
  }
}

refreshGamesButton.addEventListener('click', refreshGames);
gamesSearch.addEventListener('input', renderLibraryMatches);
gamesSource.addEventListener('change', renderLibraryMatches);
clearGameFilters.addEventListener('click', () => {
  gamesSearch.value = '';
  gamesSource.value = '';
  renderLibraryMatches();
  gamesSearch.focus();
});
byId('close-game-details').addEventListener('click', () => gameDetails.close());
gameDetails.addEventListener('click', (event) => {
  if (event.target === gameDetails) gameDetails.close();
});
gameDetails.addEventListener('close', () => {
  if (gameDetails.open || byId('page-games').hidden || document.activeElement !== document.body) return;
  const filename = gameDetailBody.firstElementChild?.dataset.gameFilename;
  const row = Array.from(gamesList.querySelectorAll('.game-row')).find((entry) => entry.dataset.gameFilename === filename);
  (row ?? refreshGamesButton).focus({ preventScroll: true });
});
refreshWorkbenchButton.addEventListener('click', refreshGames);
byId('open-games').addEventListener('click', () => runLibraryAction(window.forge.openGames));
cancelGameDelete.addEventListener('click', () => deleteGameDialog.close());
deleteGameDialog.addEventListener('cancel', (event) => {
  if (confirmGameDelete.disabled) event.preventDefault();
});
byId('delete-game-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (confirmGameDelete.disabled) return;
  const filename = deletingGame;
  confirmGameDelete.disabled = true;
  cancelGameDelete.disabled = true;
  feedback('delete-game-status', '');
  try {
    const response = await window.forge.deleteGame(filename);
    if (!response.ok) {
      feedback('delete-game-status', response.message, true);
      return;
    }
    let changed = false;
    for (const task of tasks.items) {
      for (const turn of task.turns) {
        if (turn.result?.filename !== filename) continue;
        turn.result.deleted = true;
        changed = true;
      }
      if (task.revisionBase === filename) delete task.revisionBase;
    }
    deleteGameDialog.close();
    gameDetails.close();
    const refreshed = await refreshGames();
    if (refreshed) feedback('games-status', '游戏已移入回收站。');
    if (changed) {
      showTaskComposer();
      renderConversation();
      saveTasks(undefined, undefined, 'games-status');
    }
    refreshGamesButton.focus();
  } catch {
    feedback('delete-game-status', '无法删除游戏，请重试。', true);
  } finally {
    confirmGameDelete.disabled = false;
    cancelGameDelete.disabled = false;
  }
});

const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
function activate(tab, focus = false) {
  for (const item of tabs) {
    const active = item === tab;
    item.setAttribute('aria-selected', String(active));
    item.tabIndex = active ? 0 : -1;
    byId(item.getAttribute('aria-controls')).hidden = !active;
  }
  if (focus) tab.focus();
  if (tab.id !== 'tab-templates' && templateDetails.open) templateDetails.close();
  if (tab.id !== 'tab-games' && gameDetails.open) gameDetails.close();
  if (tab.id === 'tab-templates' && !catalogFresh) refreshPlugins();
  if (tab.id === 'tab-games' || tab.id === 'tab-workbench') refreshGames();
  if (tab.id === 'tab-workbench' && htmlEdit) htmlCodeView?.refresh();
  if (tab.id === 'tab-settings') loadSettings();
}

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener('click', () => activate(tab, true));
  tab.addEventListener('keydown', (event) => {
    const target = {
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    activate(tabs[target], true);
  });
}

function newTask(name, templateId) {
  return { id: crypto.randomUUID(), name, templateId, draft: '', turns: [] };
}

function startGameConversation(game, sourceTask) {
  const { filename } = game;
  const hasGame = (turn) => turn.result?.ok && !turn.result.deleted && turn.result.filename === filename;
  let task = sourceTask?.turns.some(hasGame) ? sourceTask
    : tasks.items.find((item) => item.turns.some((turn) => turn.htmlAction === 'library' && hasGame(turn)));
  if (!task) {
    const title = (gameNames[filename] ?? game.title).slice(0, 100);
    task = newTask(title, 'blank');
    task.turns.push({
      prompt: '从游戏库打开「' + title + '」',
      templateId: 'blank',
      templateName: '游戏库 HTML',
      htmlAction: 'library',
      result: { ok: true, title, filename, solution: [], savedToLibrary: true }
    });
    tasks.items.unshift(task);
  }
  task.revisionBase = filename;
  activate(byId('tab-generate'));
  openTask(task);
  saveTasks();
}

function restoreTasks() {
  const empty = { items: [], activeId: null };
  try {
    const saved = JSON.parse(localStorage.getItem('gameforge.tasks.v1'));
    if (!saved || !Array.isArray(saved.items)) return empty;
    const seen = new Set();
    const items = saved.items.filter((task) => {
      if (!task || typeof task !== 'object' || Array.isArray(task)) return false;
      if (typeof task.id !== 'string' || !task.id || task.id.length > 100 || seen.has(task.id)) return false;
      if (!Array.isArray(task.turns)) return false;
      seen.add(task.id);
      task.name = typeof task.name === 'string' ? task.name.slice(0, 80) : '';
      task.templateId = typeof task.templateId === 'string' ? task.templateId : 'blank';
      task.draft = typeof task.draft === 'string' ? task.draft : '';
      if (typeof task.revisionBase !== 'string') delete task.revisionBase;
      task.turns = task.turns
        .filter((turn) => turn && typeof turn === 'object' && !Array.isArray(turn) && typeof turn.prompt === 'string')
        .map((turn) => {
          let result = turn.result && typeof turn.result === 'object' && !Array.isArray(turn.result)
            ? turn.result
            : { ok: false, message: '上次生成已中断，可以重新发送。' };
          const chatReply = result.chat === true || result.needsHtml === false;
          const validResult = chatReply ? typeof result.reply === 'string'
            : typeof result.title === 'string' && typeof result.filename === 'string' && Array.isArray(result.solution);
          if (result.ok && !validResult) {
            result = { ok: false, message: '上次生成的记录不完整，可以重新发送。' };
          }
          return { ...turn, prompt: turn.prompt.slice(0, 500), result };
        });
      return true;
    });
    if (!items.length) return empty;
    const activeId = items.some((task) => task.id === saved.activeId) ? saved.activeId : items[0].id;
    return { items, activeId };
  } catch {
    return empty;
  }
}

let saveTimer;

function saveTasks(items = tasks.items, currentTask = activeTask, status = 'generation-notice') {
  clearScheduledSave();
  try {
    localStorage.setItem('gameforge.tasks.v1', JSON.stringify({ items, activeId: currentTask?.id ?? null }));
    return true;
  } catch {
    feedback(status, '无法保存任务到本地。', true);
    return false;
  }
}

function streamStore(mode, operation) {
  streamHistory ??= new Promise((resolve, reject) => {
    const opening = indexedDB.open('gameforge-stream-history', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('replies');
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  return streamHistory.then((database) => new Promise((resolve, reject) => {
    const transaction = database.transaction('replies', mode);
    const request = operation(transaction.objectStore('replies'));
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onabort = () => reject(transaction.error);
  }));
}

function saveStreamReplies(current) {
  if (!current.streamChanged || !tasks.items.includes(current.task)) return;
  current.streamChanged = false;
  streamStore('readwrite', (store) => store.put(current.streamReplies, current.requestId))
    .catch(() => feedback('generation-notice', '无法保存模型输出记录。', true));
}

function scheduleSaveTasks() {
  if (saveTimer !== undefined) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    saveTasks();
  }, 300);
}

function clearScheduledSave() {
  if (saveTimer === undefined) return;
  clearTimeout(saveTimer);
  saveTimer = undefined;
}

function flushScheduledSave() {
  if (saveTimer === undefined) return;
  clearScheduledSave();
  saveTasks();
}

window.addEventListener('pagehide', flushScheduledSave);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushScheduledSave();
});

function taskTitle(task) {
  if (task.name) return task.name;
  const first = task.turns[0]?.prompt.replace(/\s+/g, ' ');
  return first ? first.length > 26 ? first.slice(0, 26) + '…' : first : '新任务';
}

function gameOrigin(task, turn, version) {
  return turn.result?.origin ?? {
    taskId: task.id, taskName: taskTitle(task), templateName: turn.templateName || '空模板',
    templateId: turn.templateId, version
  };
}

function versionLabel(origin) {
  return 'V' + origin.version + (origin.baseVersion ? '（基于 V' + origin.baseVersion + '）' : '');
}

function revisionBase(task) {
  return task?.revisionBase
    ? task.turns.find((turn) => turn.result?.ok && !turn.result.deleted && turn.result.filename === task.revisionBase)
    : undefined;
}

function showRevision() {
  const base = revisionBase(activeTask);
  byId('revision-source').hidden = !base;
  template.disabled = Boolean(base);
  if (!base) return;
  let version = 0;
  for (const turn of activeTask.turns) {
    if (turn.result?.ok && turn.result.filename) version += 1;
    if (turn === base) break;
  }
  byId('revision-label').textContent = '基于 V' + gameOrigin(activeTask, base, version).version + ' 修改 · ' +
    (gameNames[base.result.filename] ?? base.result.title);
}

function renderTaskList() {
  byId('chat-tasks').replaceChildren(...tasks.items.map((task) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'chat-task';
    item.id = 'chat-task-' + task.id;
    item.setAttribute('aria-haspopup', 'menu');
    const running = taskBusy(task);
    const title = taskTitle(task);
    item.textContent = running ? title + ' · 生成中' : title;
    item.title = title;
    if (task === activeTask) item.setAttribute('aria-current', 'true');
    item.addEventListener('click', () => {
      openTask(task);
      saveTasks();
    });
    item.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      showTaskMenu(task, item, event.clientX, event.clientY);
    });
    item.addEventListener('keydown', (event) => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      event.preventDefault();
      const bounds = item.getBoundingClientRect();
      showTaskMenu(task, item, bounds.left, bounds.bottom);
    });
    return item;
  }));
  byId('chat-title').textContent = activeTask ? taskTitle(activeTask) : '生成';
}

function showTaskComposer() {
  form.hidden = !activeTask;
  byId('samples').hidden = !activeTask;
  byId('first-task').hidden = Boolean(activeTask);
  prompt.value = activeTask?.draft ?? '';
  const templateId = activeTask?.templateId;
  const base = revisionBase(activeTask);
  const selected = base?.result.htmlEdited ? 'blank' : base?.templateId || templateId;
  template.value = templates.some((item) => item.id === selected) ? selected : 'blank';
  showRevision();
  updateTemplateGuide();
  updateForm();
}

function selectTaskTemplate(id) {
  delete activeTask.revisionBase;
  activeTask.templateId = id;
  activeTask.draft = prompt.value;
  template.value = id;
  showRevision();
  updateTemplateGuide();
  updateForm();
  saveTasks();
}

function openTask(task) {
  activeTask = task;
  byId('page-generate').classList.remove('show-tasks');
  byId('show-tasks').setAttribute('aria-expanded', 'false');
  byId('template-info').open = false;
  renderTaskList();
  showTaskComposer();
  renderConversation();
  (task ? prompt : byId('first-task')).focus();
}

function scrollConversation() {
  const view = byId('chat-scroll');
  view.scrollTop = view.scrollHeight;
}

function renderConversation() {
  const turns = activeTask?.turns ?? [];
  let version = 0;
  byId('chat-welcome').hidden = turns.length > 0;
  byId('chat-messages').replaceChildren(...turns.map((turn) => {
    if (turn.result?.ok && turn.result.filename) version += 1;
    return renderTurn(turn, activeTask, version);
  }));
  scrollConversation();
}

function renderTurn(turn, task, version) {
  const node = byId('chat-turn').content.firstElementChild.cloneNode(true);
  node.querySelector('.chat-user p').textContent = turn.prompt;
  const summary = node.querySelector('.chat-reply-summary');
  const result = turn.result;
  const progress = node.querySelector('.chat-progress');
  showGenerationProgress(progress, turn);
  const current = generationFor(turn);
  if (current || result && turn.generation?.requestId) {
    const replies = progress.querySelector('.chat-stream-replies');
    if (current) {
      current.panel = progress;
      showStreamReplies(replies, current.streamReplies, current.streamReply);
    } else {
      streamStore('readonly', (store) => store.get(turn.generation.requestId))
        .then((saved) => {
          if (saved) showStreamReplies(replies, saved, replyFormatCodes.has(result.code) ? saved.at(-1) : undefined);
        })
        .catch(() => {
          replies.textContent = '无法读取模型输出记录。';
          replies.hidden = false;
        });
    }
  }
  if (!result) {
    if (current) {
      progress.querySelector('.chat-cancel-generation').addEventListener('click', () => cancelGeneration(current));
    }
    summary.textContent = turn.templateId === 'chat' ? '正在与模型对话…' : '正在生成游戏…';
    summary.classList.add('chat-pending');
    return node;
  }
  if (!result.ok) {
    const replyFormatIssue = replyFormatCodes.has(result.code);
    summary.textContent = replyFormatIssue
      ? '模型回复无法处理 · ' + result.message
      : result.message;
    summary.classList.add(replyFormatIssue || result.code === 'GENERATION_CANCELLED' ? 'chat-pending' : 'chat-failed');
    const issues = node.querySelector('.chat-issues');
    for (const issue of result.issues || []) {
      const item = document.createElement('li');
      item.textContent = issue.path ? issue.path + '　' + issue.message : issue.message;
      issues.append(item);
    }
    issues.hidden = !issues.childElementCount;
    return node;
  }
  const reply = node.querySelector('.chat-reply-text');
  reply.textContent = typeof result.reply === 'string' ? result.reply.trim() : '';
  reply.hidden = !reply.textContent;
  if (result.chat || result.needsHtml === false) {
    summary.textContent = '';
    summary.hidden = true;
    return node;
  }
  summary.hidden = false;
  summary.textContent = turn.htmlAction === 'library' ? '已选用游戏库中的 HTML。'
    : turn.htmlAction === 'import' ? 'HTML 已导入任务。'
    : turn.htmlAction === 'overwrite' ? 'HTML 已覆盖保存。'
    : turn.htmlAction === 'edit' ? 'HTML 已保存为新版本。'
    : turn.tuned ? '调参版本已保存到游戏库。'
    : result.modelMode === 'mock' ? '本地示例已生成。' : '已生成 HTML 游戏。';
  const card = node.querySelector('.chat-result');
  card.hidden = false;
  bindGameName(card, result.filename, result.title);
  const origin = gameOrigin(task, turn, version);
  if (result.deleted) {
    card.querySelector('.chat-result-meta').textContent = versionLabel(origin) + ' · 游戏文件已移入回收站';
    card.querySelector('.chat-result-actions').hidden = true;
    return node;
  }
  const hasSolution = result.solution.length > 0;
  card.querySelector('.chat-result-meta').textContent = versionLabel(origin) + ' · ' + origin.templateName +
    (hasSolution ? ' · 通关路线 ' + result.solution.length + ' 步' : ' · HTML 游戏');
  const steps = card.querySelector('.chat-solution');
  steps.hidden = !hasSolution;
  for (const step of result.solution) {
    const item = document.createElement('li');
    item.textContent = step;
    steps.querySelector('ol').append(item);
  }
  const play = card.querySelector('.chat-play');
  const library = card.querySelector('.chat-library');
  const save = card.querySelector('.chat-save');
  const status = card.querySelector('.chat-action-status');
  const edit = card.querySelector('.chat-edit-html');
  edit.addEventListener('click', () => runResultAction(edit, status, () => editHtmlDocument(
    () => window.forge.readHtml(result.filename),
    turn.htmlAction === 'library' ? { library: true, baseFilename: result.filename }
      : { task, baseFilename: result.filename, baseVersion: origin.version }, card.querySelector('h3').textContent
  )));
  card.querySelector('.chat-revise').addEventListener('click', () => {
    task.revisionBase = result.filename;
    showTaskComposer();
    saveTasks();
    prompt.focus();
  });
  play.addEventListener('click', () => runResultAction(play, status, () => window.forge.preview(previewRequest(card, result.filename))));
  library.dataset.filename = result.filename;
  setLibraryButton(library, result);
  library.addEventListener('click', async () => {
    await runResultAction(library, status, async () => {
      const response = await window.forge.saveGame(result.filename);
      if (response.ok) {
        result.savedToLibrary = true;
        saveTasks();
        if (!byId('page-games').hidden) refreshGames();
      }
      return response;
    }, '已保存到游戏库。');
    for (const control of document.querySelectorAll('.chat-library')) {
      if (control.dataset.filename === result.filename) setLibraryButton(control, result);
    }
  });
  save.addEventListener('click', () => runResultAction(save, status, () => window.forge.save(result.filename), 'HTML 已保存。'));
  return node;
}

function setLibraryButton(control, result) {
  const saved = result.savedToLibrary !== false;
  control.disabled = saved;
  control.textContent = saved ? '已保存到游戏库' : '保存到游戏库';
}

async function runResultAction(control, status, action, success = '') {
  control.disabled = true;
  status.textContent = '';
  try {
    const response = await action();
    status.textContent = response.ok ? response.canceled ? '' : success : response.message;
  } catch {
    status.textContent = '操作失败，请重试。';
  } finally {
    control.disabled = false;
  }
}

const htmlEditor = byId('html-editor-form');
const htmlEditorName = byId('html-editor-name');
const htmlEditorSource = byId('html-editor-source');
const previewHtmlEdit = byId('preview-html-edit');
const saveHtmlEdit = byId('save-html-edit');
const overwriteHtmlEdit = byId('overwrite-html-edit');
const cancelHtmlEdit = byId('cancel-html-edit');
const discardHtmlDialog = byId('discard-html-dialog');
const openWorkbenchHtml = byId('open-workbench-html');
const htmlEditorTask = byId('html-editor-task');
let htmlEdit;
let htmlCodeView;
let openingHtml = false;

function renderWorkbenchFiles(games) {
  workbenchFiles.replaceChildren(...games.map((game) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.filename = game.filename;
    button.textContent = gameNames[game.filename] ?? game.title;
    button.title = game.filename;
    button.addEventListener('click', () => runLibraryAction(() => editLibraryHtml(game), 'workbench-files-status'));
    item.append(button);
    return item;
  }));
  byId('workbench-files-empty').hidden = Boolean(games.length);
  markWorkbenchFile();
}

function markWorkbenchFile() {
  for (const button of workbenchFiles.querySelectorAll('button')) {
    if (htmlEdit?.baseFilename === button.dataset.filename) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
}

function editLibraryHtml({ filename, title, origin }) {
  return editHtmlDocument(
    () => window.forge.readHtml({ filename, library: true }),
    { library: true, task: origin && tasks.items.find((task) => task.id === origin.taskId),
      baseFilename: filename, baseVersion: origin?.version },
    gameNames[filename] ?? title
  );
}

function htmlSource() {
  return htmlCodeView?.getValue() ?? htmlEditorSource.value;
}

function htmlIsDirty() {
  return htmlEdit && (htmlEditorName.value !== htmlEdit.title || (htmlCodeView
    ? !htmlCodeView.isClean(htmlEdit.generation)
    : htmlEditorSource.value !== htmlEdit.source));
}

function showHtmlDirty() {
  byId('html-editor-dirty').hidden = !htmlIsDirty();
}

function confirmDiscardHtml() {
  if (!htmlIsDirty()) return true;
  discardHtmlDialog.returnValue = '';
  discardHtmlDialog.showModal();
  return new Promise((resolve) => discardHtmlDialog.addEventListener('close', () => {
    resolve(discardHtmlDialog.returnValue === 'discard');
  }, { once: true }));
}

function setHtmlDocument(context, title, source) {
  htmlEdit = { ...context, title, source, generation: htmlCodeView?.changeGeneration(true) };
  const { baseFilename, library, task, fileLabel } = context;
  htmlEditorName.value = title;
  const file = byId('html-editor-file');
  file.textContent = baseFilename ?? fileLabel ?? '本地 HTML';
  file.title = file.textContent;
  saveHtmlEdit.textContent = library ? (baseFilename ? '新建保存' : '保存到游戏库')
    : baseFilename ? '保存为新版本' : '保存到任务';
  overwriteHtmlEdit.hidden = !library || !baseFilename;
  htmlEditorTask.hidden = !task;
  showHtmlDirty();
  markWorkbenchFile();
}

function focusHtmlEditor() {
  if (htmlCodeView) htmlCodeView.focus();
  else htmlEditorSource.focus();
}

async function editHtmlDocument(load, context, title) {
  if (openingHtml || saveHtmlEdit.disabled || discardHtmlDialog.open) {
    return { ok: false, message: '工作台正在处理文件，请稍后重试。' };
  }
  if (context.baseFilename && context.baseFilename === htmlEdit?.baseFilename && context.library === htmlEdit.library) {
    activate(byId('tab-workbench'));
    focusHtmlEditor();
    return { ok: true };
  }
  openingHtml = true;
  try {
    const file = await load();
    if (!file.ok || file.canceled) return file;
    if (!await confirmDiscardHtml()) return { ok: true, canceled: true };
    openHtmlEditor((title ?? file.title).slice(0, 100), file.source, { ...context, fileLabel: file.filename });
    return file;
  } finally {
    openingHtml = false;
  }
}

function openHtmlEditor(title, source, context) {
  byId('workbench-empty').hidden = true;
  htmlEditor.hidden = false;
  feedback('html-editor-status', '');
  activate(byId('tab-workbench'));
  htmlEditorSource.value = source;
  if (window.htmlCodeEditor) {
    if (!htmlCodeView) {
      htmlCodeView = window.htmlCodeEditor.create(htmlEditorSource, byId('html-editor-issues-summary'), byId('html-editor-issues'));
      htmlCodeView.on('change', showHtmlDirty);
    }
    htmlCodeView.setValue(source);
    htmlCodeView.clearHistory();
    htmlCodeView.setCursor(0, 0);
    htmlCodeView.refresh();
    htmlCodeView.performLint();
  } else {
    htmlEditorSource.setSelectionRange(0, 0);
  }
  setHtmlDocument(context, title, source);
  focusHtmlEditor();
}

const openChatHtml = byId('open-chat-html');
openChatHtml.addEventListener('click', async () => {
  const task = activeTask;
  openChatHtml.disabled = true;
  try {
    await runLibraryAction(() => editHtmlDocument(window.forge.openHtml, { task }), 'generation-notice');
  } finally {
    openChatHtml.disabled = false;
  }
});
openWorkbenchHtml.addEventListener('click', () => runLibraryAction(
  () => editHtmlDocument(window.forge.openHtml, { library: true }), 'workbench-files-status'
));
htmlEditorName.addEventListener('input', showHtmlDirty);
htmlEditorSource.addEventListener('input', showHtmlDirty);
previewHtmlEdit.addEventListener('click', () => {
  if (!htmlEdit || openingHtml || discardHtmlDialog.open) return;
  return runResultAction(previewHtmlEdit, byId('html-editor-status'), () => window.forge.previewHtmlEdit({
    title: htmlEditorName.value.trim(), source: htmlSource(),
    baseFilename: htmlEdit.baseFilename, library: htmlEdit.library === true,
    theme: document.documentElement.dataset.theme
  }));
});
htmlEditorTask.addEventListener('click', () => {
  const task = htmlEdit?.task;
  if (!task || !tasks.items.includes(task)) return;
  activate(byId('tab-generate'));
  openTask(task);
  saveTasks();
});
cancelHtmlEdit.addEventListener('click', async () => {
  if (openingHtml || discardHtmlDialog.open || !await confirmDiscardHtml()) return;
  htmlEdit = undefined;
  htmlEditor.hidden = true;
  byId('workbench-empty').hidden = false;
  markWorkbenchFile();
  openWorkbenchHtml.focus();
});
htmlEditor.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!htmlEdit || openingHtml || discardHtmlDialog.open || saveHtmlEdit.disabled) return;
  const title = htmlEditorName.value.trim();
  const source = htmlSource();
  if (!title || !source.trim()) {
    feedback('html-editor-status', '请输入游戏名称和 HTML 源码。', true);
    return;
  }
  const { task: originatingTask, baseFilename, baseVersion, library } = htmlEdit;
  const existingTask = tasks.items.includes(originatingTask) ? originatingTask : undefined;
  if (!library && baseFilename && !existingTask) {
    feedback('html-editor-status', '来源任务已删除。请从游戏库打开文件。', true);
    return;
  }
  const mode = library ? event.submitter === overwriteHtmlEdit ? 'overwrite' : 'copy' : 'task';
  const task = existingTask ?? (library ? null : newTask(title, 'blank'));
  const origin = task && {
    taskId: task.id, taskName: taskTitle(task), baseVersion,
    version: Math.max(task.turns.filter((turn) => turn.result?.ok && turn.result.filename).length, baseVersion ?? 0) + 1
  };
  saveHtmlEdit.disabled = true;
  overwriteHtmlEdit.disabled = true;
  cancelHtmlEdit.disabled = true;
  htmlEditorName.readOnly = true;
  htmlEditorSource.readOnly = true;
  htmlCodeView?.setOption('readOnly', true);
  feedback('html-editor-status', '');
  try {
    const result = await window.forge.saveHtmlEdit({ source, title, baseFilename, origin, mode });
    if (!result.ok) {
      feedback('html-editor-status', result.message, true);
      return;
    }
    if (task) {
      if (mode === 'overwrite') {
        for (const turn of task.turns) {
          if (turn.result?.filename !== baseFilename) continue;
          Object.assign(turn.result, result, { origin: result.origin ?? turn.result.origin });
          turn.htmlAction = 'overwrite';
        }
      } else {
        task.turns.push({
          prompt: baseFilename ? '编辑 V' + baseVersion + ' 的 HTML' : '打开 ' + title,
          templateId: result.origin.templateId, templateName: result.origin.templateName,
          htmlAction: baseFilename ? 'edit' : 'import', result
        });
        if (!existingTask) tasks.items.unshift(task);
      }
    }
    setHtmlDocument({ task, library, baseFilename: result.filename,
      baseVersion: result.origin?.version ?? baseVersion }, title, source);
    const named = !library || storeGameName(result.filename, title, 'html-editor-status');
    const saved = !task || saveTasks(undefined, undefined, 'html-editor-status');
    if (task === activeTask) renderConversation();
    if (task && !existingTask) renderTaskList();
    if (library) await refreshGames();
    if (named && saved) feedback('html-editor-status', mode === 'overwrite' ? '游戏已覆盖保存。'
      : library ? '新游戏已保存到游戏库。' : 'HTML 已保存到任务。');
  } catch {
    feedback('html-editor-status', '无法保存 HTML，请重试。', true);
  } finally {
    saveHtmlEdit.disabled = false;
    overwriteHtmlEdit.disabled = false;
    cancelHtmlEdit.disabled = false;
    htmlEditorName.readOnly = false;
    htmlEditorSource.readOnly = false;
    htmlCodeView?.setOption('readOnly', false);
  }
});

const taskNameDialog = byId('task-name-dialog');
const taskNameInput = byId('task-name');
const taskMenu = byId('task-menu');
const taskMenuRename = byId('task-menu-rename');
const taskMenuDelete = byId('task-menu-delete');
const deleteTaskDialog = byId('delete-task-dialog');
let menuTask;
let taskToDelete;
let taskToRename;
let newTaskTemplate;

function showTaskMenu(task, item, clientX, clientY) {
  if (taskMenu.matches(':popover-open')) taskMenu.hidePopover();
  menuTask = task;
  taskMenuDelete.disabled = task.turns.some((turn) => !turn.result);
  item.focus({ preventScroll: true });
  taskMenu.showPopover();
  taskMenu.style.left = Math.max(4, Math.min(clientX, window.innerWidth - taskMenu.offsetWidth - 4)) + 'px';
  taskMenu.style.top = Math.max(4, Math.min(clientY, window.innerHeight - taskMenu.offsetHeight - 4)) + 'px';
  taskMenuRename.focus();
}

taskMenu.addEventListener('keydown', (event) => {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Tab'].includes(event.key)) return;
  if (event.key === 'Tab') {
    taskMenu.hidePopover();
    return;
  }
  event.preventDefault();
  const useDelete = event.key === 'End' ||
    (event.key !== 'Home' && document.activeElement === taskMenuRename);
  (useDelete && !taskMenuDelete.disabled ? taskMenuDelete : taskMenuRename).focus();
});
taskMenuRename.addEventListener('click', () => {
  taskMenu.hidePopover();
  openTaskNameDialog(menuTask);
});
taskMenuDelete.addEventListener('click', () => {
  taskMenu.hidePopover();
  taskToDelete = menuTask;
  byId('delete-task-description').textContent = '删除「' + taskTitle(taskToDelete) + '」及其对话记录？';
  feedback('delete-task-status', '');
  deleteTaskDialog.showModal();
});
byId('cancel-task-delete').addEventListener('click', () => deleteTaskDialog.close());
byId('delete-task-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const index = tasks.items.indexOf(taskToDelete);
  if (index === -1) return;
  const items = tasks.items.filter((task) => task !== taskToDelete);
  const deletingActive = taskToDelete === activeTask;
  const neighbour = items[index] ?? items[index - 1];
  const next = deletingActive ? neighbour : activeTask;
  if (!saveTasks(items, next ?? null, 'delete-task-status')) return;
  tasks.items = items;
  const requestIds = taskToDelete.turns.map((turn) => turn.generation?.requestId).filter(Boolean);
  if (requestIds.length) {
    streamStore('readwrite', (store) => {
      for (const requestId of requestIds) store.delete(requestId);
    }).catch(() => feedback('generation-notice', '无法删除模型输出记录。', true));
  }
  deleteTaskDialog.close();
  if (deletingActive) {
    openTask(next);
  } else {
    renderTaskList();
    byId('chat-task-' + neighbour.id).focus();
  }
});

function openTaskNameDialog(task, templateId = 'blank') {
  taskToRename = task;
  newTaskTemplate = templateId;
  byId('task-name-title').textContent = task ? '重命名任务' : '新建任务';
  byId('save-task-name').textContent = task ? '保存名称' : '创建任务';
  taskNameInput.value = task ? taskTitle(task) : '';
  feedback('task-name-status', '');
  taskNameDialog.showModal();
  taskNameInput.select();
}

byId('new-task').addEventListener('click', () => openTaskNameDialog());
byId('first-task').addEventListener('click', () => openTaskNameDialog());
byId('cancel-task-name').addEventListener('click', () => taskNameDialog.close());
taskNameInput.addEventListener('input', () => feedback('task-name-status', ''));
byId('task-name-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const name = taskNameInput.value.trim();
  if (!name || name.length > taskNameInput.maxLength) {
    feedback('task-name-status', '请输入 1 至 80 字的任务名称。', true);
    taskNameInput.focus();
    return;
  }

  if (taskToRename) {
    const updated = { ...taskToRename, name };
    const items = tasks.items.map((task) => task === taskToRename ? updated : task);
    if (!saveTasks(items, activeTask, 'task-name-status')) return;
    taskToRename.name = name;
    taskNameDialog.close();
    renderTaskList();
    byId('chat-task-' + taskToRename.id).focus();
    return;
  }

  const task = newTask(name, newTaskTemplate);
  if (!saveTasks([task, ...tasks.items], task, 'task-name-status')) return;
  tasks.items.unshift(task);
  taskNameDialog.close();
  openTask(task);
});

byId('show-tasks').addEventListener('click', (event) => {
  const shown = byId('page-generate').classList.toggle('show-tasks');
  event.currentTarget.setAttribute('aria-expanded', String(shown));
});

function showStreamReplies(container, replies, activeReply) {
  container.hidden = replies.length === 0;
  for (const [index, reply] of replies.entries()) {
    let details = container.children[index];
    if (!details) {
      details = document.createElement('details');
      details.className = 'chat-live-reply';
      details.open = reply === activeReply;
      const summary = document.createElement('summary');
      summary.textContent = reply.label + ' · 模型输出';
      const preview = document.createElement('pre');
      preview.tabIndex = 0;
      details.append(summary, preview);
      container.append(details);
    }
    const preview = details.lastElementChild;
    if (preview.textContent === reply.text) continue;
    const follow = preview.scrollHeight - preview.scrollTop - preview.clientHeight < 24;
    preview.textContent = reply.text;
    if (follow) preview.scrollTop = preview.scrollHeight;
  }
}

window.forge.onGenerationProgress(({ requestId, stage, delta }) => {
  const current = generations.get(requestId);
  if (!current) return;
  const { turn, panel, task } = current;
  const visible = panel?.isConnected && task === activeTask;
  if (stage === 'model_delta' && typeof delta === 'string' && delta) {
    if (!current.streamReply) {
      const label = generationStages[turn.generation.stage] ?? '模型回复';
      current.streamReply = { label: current.modelStatus === 'model_repair' ? label + ' · 自动修复' : label, text: '' };
      current.streamReplies.push(current.streamReply);
    }
    current.streamReply.text += delta;
    current.streamChanged = true;
    if (visible && !current.liveReplyFrame) {
      current.liveReplyFrame = requestAnimationFrame(() => {
        current.liveReplyFrame = undefined;
        if (generations.get(requestId) === current && current.panel?.isConnected && task === activeTask) {
          showStreamReplies(current.panel.querySelector('.chat-stream-replies'), current.streamReplies, current.streamReply);
        }
      });
    }
    return;
  }
  if (stage === 'model_request') {
    current.streamReply = undefined;
  }
  if (stage === 'model_replied') {
    turn.generation.replyCount += 1;
    saveStreamReplies(current);
    if (panel?.isConnected && task === activeTask) showGenerationTime(panel, turn);
    return;
  }
  if (current.cancelling) return;
  if (Object.hasOwn(modelProgressLabels, stage)) {
    if (current.modelStatus === 'model_repair') return;
    current.modelStatus = stage;
    if (stage === 'model_output') current.lastOutput = performance.now();
    if (panel?.isConnected && task === activeTask) showGenerationTime(panel, turn);
    return;
  }
  if (!Object.hasOwn(generationStageIndex, stage)) return;
  current.modelStatus = undefined;
  turn.generation.stage = generationStageIndex[stage];
  if (stage === 'local') turn.generation.local = true;
  if (panel?.isConnected && task === activeTask) showGenerationProgress(panel, turn);
});

async function cancelGeneration(current) {
  if (!current || current.cancelling || generations.get(current.requestId) !== current) return;
  current.cancelling = true;
  if (current.panel?.isConnected) showGenerationTime(current.panel, current.turn);
  try {
    const result = await window.forge.cancelGeneration(current.requestId);
    if (result.ok && result.cancelled) return;
  } catch {}
  if (generations.get(current.requestId) !== current) return;
  current.cancelling = false;
  if (current.panel?.isConnected) showGenerationTime(current.panel, current.turn);
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const description = prompt.value.trim();
  const task = activeTask;
  if (button.disabled || !description || !task || taskBusy(task)) return;
  const base = revisionBase(task);
  const templateId = base?.result.htmlEdited ? 'blank' : base?.templateId || template.value || 'blank';
  const completed = task.turns.filter((turn) => turn.result?.ok && turn.result.filename);
  const history = task.turns.filter((turn) =>
    turn.result?.ok && !turn.tuned && !turn.htmlAction && turn.templateId === templateId);
  const context = history.flatMap((turn) =>
    typeof turn.result.reply === 'string' && turn.result.reply
      ? ['用户：' + turn.prompt, '助手：' + turn.result.reply]
      : [turn.prompt])
    .slice(-4).map((message) => message.slice(0, 500));
  const turn = {
    prompt: description,
    templateId,
    templateName: templates.find((entry) => entry.id === templateId)?.name || base?.templateName || '空模板'
  };
  const origin = {
    taskId: task.id, taskName: taskTitle(task), templateName: turn.templateName.slice(0, 100), version: completed.length + 1
  };
  const revision = base && {
    filename: base.result.filename, title: base.result.title, library: base.htmlAction === 'library'
  };
  if (base) {
    origin.baseVersion = gameOrigin(task, base, completed.indexOf(base) + 1).version;
    origin.version = Math.max(origin.version, origin.baseVersion + 1);
  }
  task.turns.push(turn);
  task.draft = '';
  task.templateId = templateId;
  const requestId = crypto.randomUUID();
  turn.generation = { stage: -1, requestId, replyCount: 0 };
  const current = { requestId, task, turn, startedAt: performance.now(), streamReplies: [] };
  generations.set(requestId, current);
  prompt.value = '';
  saveTasks();
  updateForm();
  renderTaskList();
  byId('chat-welcome').hidden = true;
  const pending = renderTurn(turn, task, origin.version);
  byId('chat-messages').append(pending);
  const timer = setInterval(() => {
    if (current.panel?.isConnected) showGenerationTime(current.panel, turn);
    saveStreamReplies(current);
  }, 1000);
  scrollConversation();
  try {
    turn.result = await window.forge.generate({ prompt: description, templateId, context, origin, revision, requestId });
  } catch {
    turn.result = { ok: false, message: '生成失败，请重试。' };
  } finally {
    clearInterval(timer);
    saveStreamReplies(current);
    turn.generation.elapsedMs = performance.now() - current.startedAt;
    generations.delete(requestId);
    if (turn.result.code === 'GENERATION_CANCELLED' && !task.draft) task.draft = description;
    if (base && task.revisionBase === base.result.filename) {
      if (turn.result.ok && turn.result.filename && !task.draft) delete task.revisionBase;
      if (!turn.result.ok && !task.draft) task.draft = description;
    }
    saveTasks();
    renderTaskList();
    if (task === activeTask) {
      showTaskComposer();
      if (pending.isConnected) pending.replaceWith(renderTurn(turn, task, origin.version));
      else renderConversation();
      scrollConversation();
    }
    updateForm();
    if (templateDetails.open) renderTemplateDetails();
  }
});

byId('cancel-revision').addEventListener('click', () => {
  delete activeTask.revisionBase;
  showTaskComposer();
  saveTasks();
  prompt.focus();
});

prompt.addEventListener('input', () => {
  activeTask.draft = prompt.value;
  scheduleSaveTasks();
  updateForm();
});
prompt.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    if (!button.disabled) form.requestSubmit();
  }
});
template.addEventListener('change', () => selectTaskTemplate(template.value));
renderTaskList();
showTaskComposer();
renderConversation();
window.forge.onTunedGame((result) => {
  const origin = result.origin;
  const task = origin && tasks.items.find((entry) => entry.id === origin.taskId);
  if (task) {
    task.turns.push({
      prompt: '保存 V' + origin.baseVersion + ' 的调参结果',
      templateId: origin.templateId, templateName: origin.templateName, tuned: true, result
    });
    saveTasks();
    if (task === activeTask) renderConversation();
  }
  if (!byId('page-games').hidden || !byId('page-workbench').hidden) refreshGames();
});
loadTemplates();

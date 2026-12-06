const assert = require('node:assert/strict');
const { mkdtemp, mkdir, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const {
  createConfigStore, modelProfiles, activeProfileId, settings, profileFromInput
} = require('../desktop/config.cjs');
const { createGameLibrary, createGameVersions } = require('../desktop/games.cjs');
const { readTuning, tunedHtml, tuningValues } = require('../desktop/tuning.cjs');
const { filterLibraryGames, libraryTaskOptions } = require('../desktop/library-search.js');

async function temporary(context) {
  const directory = await mkdtemp(join(tmpdir(), 'gameforge-desktop-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('配置缺失时返回空对象，更新后可以读回并容忍 BOM', async (context) => {
  const home = await temporary(context);
  const store = createConfigStore(home);
  assert.deepEqual(await store.read(), {});
  await store.update((config) => {
    config.modelMode = 'online';
    config.enabledPlugins = ['a.jar'];
  });
  assert.equal(JSON.parse(await readFile(join(home, 'config.json'), 'utf8')).modelMode, 'online');
  await writeFile(join(home, 'config.json'), '\uFEFF{"modelMode":"mock"}', 'utf8');
  assert.deepEqual(await store.read(), { modelMode: 'mock' });
});

test('并发更新按顺序合并，不会互相覆盖', async (context) => {
  const home = await temporary(context);
  const store = createConfigStore(home);
  await Promise.all([
    store.update((config) => { config.first = 1; }),
    store.update((config) => { config.second = 2; }),
    store.update((config) => { config.third = 3; })
  ]);
  assert.deepEqual(await store.read(), { first: 1, second: 2, third: 3 });
});

test('损坏的配置对象会被拒绝', async (context) => {
  const home = await temporary(context);
  const store = createConfigStore(home);
  await writeFile(join(home, 'config.json'), '[]', 'utf8');
  await assert.rejects(store.read());
  await writeFile(join(home, 'config.json'), '{"enabledPlugins":"a.jar"}', 'utf8');
  await assert.rejects(store.read());
});

test('插件目录只列出 JAR 文件', async (context) => {
  const home = await temporary(context);
  const store = createConfigStore(home);
  await mkdir(store.pluginDirectory, { recursive: true });
  await writeFile(join(store.pluginDirectory, 'a.jar'), 'x');
  await writeFile(join(store.pluginDirectory, 'B.JAR'), 'x');
  await writeFile(join(store.pluginDirectory, 'notes.txt'), 'x');
  await mkdir(join(store.pluginDirectory, 'folder.jar'));
  assert.deepEqual((await store.pluginNames()).sort(), ['B.JAR', 'a.jar']);
});

test('模型配置校验地址、格式与密钥', () => {
  const base = {
    format: 'openai', name: '开发模型', modelBaseUrl: 'https://api.example.com/v1',
    modelName: 'test-model', apiKey: 'sk-test-123'
  };
  const profile = profileFromInput(base);
  assert.equal(profile.modelBaseUrl, 'https://api.example.com/v1');
  assert.equal(profile.apiKey, 'sk-test-123');
  assert.equal(profileFromInput({ ...base, format: 'ftp' }), null);
  assert.equal(profileFromInput({ ...base, modelBaseUrl: 'https://api.example.com/v1?key=1' }), null);
  assert.equal(profileFromInput({ ...base, modelBaseUrl: 'https://user:pass@api.example.com/v1' }), null);
  assert.equal(profileFromInput({ ...base, apiKey: '' }), null);
  assert.equal(profileFromInput({ ...base, apiKey: '' }, true).apiKey, '');
  assert.equal(profileFromInput({ ...base, name: '名'.repeat(81) }), null);
});

test('设置接口不回传明文密钥并过滤损坏的配置项', () => {
  const config = {
    modelMode: 'online',
    activeModelProfileId: 'one',
    modelProfiles: [
      { id: 'one', name: '可用', format: 'openai', modelBaseUrl: 'https://a.example/v1/', modelName: 'm', encryptedKey: 'cipher' },
      { id: 'broken', name: '损坏', format: 'unknown', modelBaseUrl: 'https://b.example/v1/', modelName: 'm' },
      null
    ]
  };
  assert.deepEqual(modelProfiles(config).map((profile) => profile.id), ['one']);
  assert.equal(activeProfileId(config), 'one');
  const view = settings(config);
  assert.equal(view.profiles.length, 1);
  assert.equal(view.profiles[0].hasApiKey, true);
  assert.equal('encryptedKey' in view.profiles[0], false);
  assert.equal(view.profiles[0].apiKey, undefined);
});

test('旧版配置仍以环境变量密钥生成一个配置项', () => {
  const config = { modelMode: 'online', modelFormat: 'anthropic', modelBaseUrl: 'https://a.example/v1', modelName: 'm' };
  const [profile] = modelProfiles(config);
  assert.equal(profile.id, 'legacy');
  assert.equal(profile.useEnvironmentKey, true);
  assert.equal(activeProfileId(config), 'legacy');
});

test('游戏库发布标题会净化成安全文件名并按修改时间排序', async (context) => {
  const directory = await temporary(context);
  const library = createGameLibrary(directory);
  const source = (name) => join(directory, '.draft-' + name + '.html');
  for (const [name, title] of [['a', '旧游戏'], ['b', '新游戏']]) {
    await writeFile(source(name), '<!doctype html><html></html>', 'utf8');
    await library.publish(source(name), title, null, null, null);
  }
  const games = await library.list();
  assert.equal(games.length, 2);
  assert.ok(games.every((game) => /^[^/\\:*?"<>|]+--[a-f0-9-]{36}\.html$/.test(game.filename)));
  assert.deepEqual(games.map((game) => game.title).sort(), ['新游戏', '旧游戏']);
  assert.ok(games[0].modifiedAt >= games[1].modifiedAt);

  await writeFile(source('c'), 'x', 'utf8');
  const path = await library.publish(source('c'), 'a/b:c*?"<>|.html', null, null, null);
  assert.ok(!/[\\/:*?"<>|]/.test(path.slice(directory.length + 1)));
});

test('游戏库拒绝目录穿越并支持把草稿保存到游戏库', async (context) => {
  const directory = await temporary(context);
  const drafts = createGameLibrary(join(directory, '.generated'));
  const library = createGameLibrary(join(directory, 'games'));
  assert.equal(await library.find('../config.json'), null);
  assert.equal(await library.find('missing.html'), null);

  await drafts.prepare();
  await writeFile(join(drafts.directory, 'draft.html'), '<!doctype html>', 'utf8');
  assert.equal(await library.saveDraft(drafts, 'draft.html'), true);
  assert.ok(await library.find('draft.html'));
  assert.equal(await library.saveDraft(drafts, 'draft.html'), true);
  assert.equal(await library.saveDraft(drafts, 'missing.html'), false);
});

test('游戏库忽略非 HTML 文件', async (context) => {
  const directory = await temporary(context);
  const library = createGameLibrary(directory);
  await library.prepare();
  await writeFile(join(directory, 'readme.txt'), 'x', 'utf8');
  await writeFile(join(directory, 'game.html'), '<!doctype html>', 'utf8');
  assert.deepEqual((await library.list()).map((game) => game.filename), ['game.html']);
});

const libraryEditions = [
  { filename: 'local.html', title: '本地迷宫' },
  { filename: 'v1.html', title: '夜间迷宫', origin: { taskId: 'a', taskName: '课堂作业', version: 1 } },
  { filename: 'v2.html', title: '夜间迷宫', displayTitle: 'Moon Gate',
    origin: { taskId: 'a', taskName: '课堂作业', version: 2 } },
  { filename: 'other.html', title: '夜间迷宫', origin: { taskId: 'b', taskName: '课堂作业', version: 2 } },
  { filename: 'v20.html', title: '夜间迷宫', origin: { taskId: 'a', taskName: '课堂作业', version: 20 } }
];

test('游戏库按展示名、原名和精确版本组合检索，清空后恢复完整列表', () => {
  assert.deepEqual(filterLibraryGames(libraryEditions, '  moon  V2 '), [libraryEditions[2]]);
  assert.deepEqual(filterLibraryGames(libraryEditions, '夜间迷宫 V2'), [libraryEditions[2], libraryEditions[3]]);
  assert.deepEqual(filterLibraryGames(libraryEditions, '课堂作业 V1'), [libraryEditions[1]]);
  assert.deepEqual(filterLibraryGames(libraryEditions, '未收录'), []);
  assert.deepEqual(filterLibraryGames(libraryEditions, '  '), libraryEditions);
});

test('搜索 V2 同时命中完整文件名、标题中的版本词和任务版本，并排除 V20', () => {
  const local = { filename: '迷宫 V2.html', displayTitle: '夜游' };
  const renamed = { filename: 'map.html', displayTitle: '迷宫（Ｖ２）' };
  const generated = { filename: 'generated.html', title: '迷宫', origin: { taskId: 'a', version: 2 } };
  const games = [local, renamed, generated, { filename: '迷宫 V20.html' }, { filename: 'previewV2.html' }];
  assert.deepEqual(filterLibraryGames(games, '迷宫 V2.html'), [local]);
  assert.deepEqual(filterLibraryGames(games, '迷宫 V2'), [local, renamed, generated]);
  assert.deepEqual(filterLibraryGames(games, 'V2', 'local'), [local, renamed]);
});

test('同名任务分别筛选，按版本号倒序显示，本地 HTML 可单独查找', () => {
  const options = libraryTaskOptions(libraryEditions);
  assert.deepEqual(options.map((option) => option.value).sort(), ['task:a', 'task:b']);
  assert.equal(new Set(options.map((option) => option.label)).size, 2);
  assert.deepEqual(filterLibraryGames(libraryEditions, '', 'task:a').map((game) => game.filename),
    ['v20.html', 'v2.html', 'v1.html']);
  assert.deepEqual(filterLibraryGames(libraryEditions, 'V2', 'task:b'), [libraryEditions[3]]);
  assert.deepEqual(filterLibraryGames(libraryEditions, '迷宫', 'local'), [libraryEditions[0]]);
  assert.deepEqual(filterLibraryGames(libraryEditions, 'V2', 'local'), []);
});

test('版本快照记录来源、关卡数据和递增版本号', async (context) => {
  const directory = await temporary(context);
  const versions = createGameVersions(directory);
  const htmlPath = join(directory, 'game.html');
  const levelPath = join(directory, 'level.json');
  const level = { title: '密室', tuning: [{ id: 'speed', default: 3 }] };
  await writeFile(htmlPath, '<!doctype html><html><body></body></html>', 'utf8');
  await writeFile(levelPath, JSON.stringify(level), 'utf8');

  await versions.record('game--00000000-0000-0000-0000-000000000000.html',
    { taskId: 'task', taskName: '任务', version: 2 }, levelPath);
  const filename = 'game--00000000-0000-0000-0000-000000000000.html';
  assert.deepEqual(await versions.origin(filename), { taskId: 'task', taskName: '任务', version: 2 });
  assert.deepEqual(await versions.revision(filename, htmlPath, '标题'), level);
  assert.equal(await versions.nextVersion('task', 1), 3);
  assert.equal(await versions.nextVersion('other', 1), 1);
  assert.equal(await versions.origin('../escape'), null);
  assert.deepEqual(await versions.origins([filename]), [{ taskId: 'task', taskName: '任务', version: 2 }]);
});

test('版本快照只接受合法文件名', async (context) => {
  const directory = await temporary(context);
  const versions = createGameVersions(directory);
  assert.equal(await versions.revision('../game.html', join(directory, 'game.html'), '标题'), null);
  assert.equal(await versions.revision('game.txt', join(directory, 'game.txt'), '标题'), null);
});

const manifestOpen = '&lt;script id=&quot;gameforge-tuning&quot; type=&quot;application/octet-stream&quot;&gt;';
const manifestClose = '&lt;/script&gt;';

function tuningHtml(parameters) {
  return '<!doctype html><html><body>' + manifestOpen +
    Buffer.from(JSON.stringify(parameters), 'utf8').toString('base64') + manifestClose + '</body></html>';
}

test('调参清单解析、校验并写回默认值', () => {
  const parameters = [
    { id: 'speed', label: '速度', min: 1, max: 10, step: 1, default: 5, apply: 'live' },
    { id: 'size', label: '尺寸', min: 0.5, max: 2, step: 0.5, default: 1, apply: 'nextRound', unit: '倍' }
  ];
  const html = tuningHtml(parameters);
  assert.deepEqual(readTuning(html), parameters);
  assert.equal(readTuning('<html></html>').length, 0);
  assert.deepEqual(tuningValues(parameters, { speed: 7, size: 1.5 }), { speed: 7, size: 1.5 });
  assert.equal(tuningValues(parameters, { speed: 7 }), null);
  assert.equal(tuningValues(parameters, { speed: 7, size: 1.5, extra: 1 }), null);
  assert.equal(tuningValues(parameters, { speed: 7.5, size: 1.5 }), null);

  const updated = readTuning(tunedHtml(html, parameters, { speed: 9, size: 2 }));
  assert.equal(updated[0].default, 9);
  assert.equal(updated[1].default, 2);
  assert.equal(readTuning(html)[0].default, 5);
});

test('调参清单拒绝非法参数', () => {
  const valid = { id: 'speed', label: '速度', min: 1, max: 10, step: 1, default: 5, apply: 'live' };
  const cases = [
    { ...valid, min: 10, max: 1 },
    { ...valid, default: 11 },
    { ...valid, default: 5.5 },
    { ...valid, step: 0 },
    { ...valid, id: '1bad' },
    { ...valid, apply: 'never' },
    { ...valid, label: '' }
  ];
  for (const parameter of cases) {
    assert.equal(readTuning(tuningHtml([parameter])).length, 0, JSON.stringify(parameter));
  }
  assert.equal(readTuning(tuningHtml([valid, valid])).length, 0);
});

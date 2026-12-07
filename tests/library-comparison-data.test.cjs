const assert = require('node:assert/strict');
const { mkdir, mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { createGameLibrary, createGameVersions } = require('../desktop/games.cjs');

const speed = { id: 'speed', label: '移动速度', unit: '格/秒', min: 1, max: 10, step: 1, default: 3, apply: 'live' };

async function fixture(context) {
  const root = await mkdtemp(join(tmpdir(), 'gameforge-comparison-'));
  context.after(() => rm(root, { recursive: true, force: true }));
  const library = createGameLibrary(join(root, 'games'));
  const versions = createGameVersions(join(library.directory, '.versions'));
  await library.prepare();
  return { root, library, versions };
}

test('对比读取试玩 HTML 中实际生效的参数，并兼容仅保存在关卡文件中的记录', async (context) => {
  const { library, versions } = await fixture(context);
  const filename = '迷宫.html';
  const path = join(library.directory, filename);
  const versionDirectory = join(library.directory, '.versions', filename);
  await mkdir(versionDirectory, { recursive: true });
  await writeFile(join(versionDirectory, 'level.json'), JSON.stringify({ tuning: [speed] }));
  const encoded = Buffer.from(JSON.stringify([{ ...speed, default: 5 }])).toString('base64');
  await writeFile(path, '&lt;script id=&quot;gameforge-tuning&quot; type=&quot;application/octet-stream&quot;&gt;' +
    encoded + '&lt;/script&gt;');
  assert.deepEqual(await library.comparisonParameters(filename, versions),
    [{ id: 'speed', label: '移动速度', unit: '格/秒', value: 5 }]);
  await writeFile(path, '<html></html>');
  assert.deepEqual(await library.comparisonParameters(filename, versions),
    [{ id: 'speed', label: '移动速度', unit: '格/秒', value: 3 }]);
});

test('没有参数记录的本地游戏返回空列表，游戏库外的文件不可用于对比', async (context) => {
  const { root, library, versions } = await fixture(context);
  await writeFile(join(library.directory, 'local.html'), '<html></html>');
  assert.deepEqual(await library.comparisonParameters('local.html', versions), []);
  await writeFile(join(root, 'outside.html'), '<html></html>');
  assert.equal(await library.comparisonParameters('../outside.html', versions), null);
  await versions.record('removed.html', { taskId: 'task', version: 2 });
  assert.equal(await library.comparisonParameters('removed.html', versions), null);
});

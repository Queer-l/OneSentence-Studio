const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const test = require('node:test');

const runtime = resolve(process.env.GAMEFORGE_TEST_RUNTIME || join(__dirname, '../runtime'));
const jar = join(runtime, 'gameforge.jar');
const java = process.env.GAMEFORGE_JAVA || 'java';

function fixture(context, enabledPlugins = []) {
  const home = mkdtempSync(join(tmpdir(), 'gameforge-test-'));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const out = join(home, 'out');
  const plugins = join(home, 'plugins');
  mkdirSync(plugins);
  const config = join(home, 'config.json');
  const enable = (names) => writeFileSync(config, JSON.stringify({ modelMode: 'mock', enabledPlugins: names }));
  enable(enabledPlugins);
  return {
    html: join(out, 'game.html'),
    plugins,
    enable,
    run(request) {
      const child = spawnSync(java, ['-jar', jar, '--home', home, '--out', out], {
        input: JSON.stringify(request), encoding: 'utf8', timeout: 20_000
      });
      if (child.error) throw child.error;
      assert.equal(child.status, 0, child.stderr);
      assert.ok(child.stdout.trim(), '引擎应输出 JSON 响应');
      return JSON.parse(child.stdout);
    }
  };
}

function exportedLevel(html) {
  const match = html.match(/<script id="level" type="application\/octet-stream">([A-Za-z0-9+/=]+)<\/script>/);
  assert.ok(match, 'HTML 应包含可离线读取的关卡数据');
  return JSON.parse(Buffer.from(match[1], 'base64').toString('utf8'));
}

test('内置密室输出 HTML 和求解步骤', (context) => {
  const engine = fixture(context);
  const result = engine.run({ action: 'generate', templateId: 'escape', prompt: '一间上锁的密室' });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.templateId, 'escape');
  assert.equal(result.modelMode, 'mock');
  assert.equal(result.htmlPath, 'game.html');
  assert.ok(result.solution.length > 0);
  const html = readFileSync(engine.html, 'utf8');
  assert.match(html, /<!doctype html>/i);
  assert.equal(exportedLevel(html).title, result.title);
});

test('空模板支持 500 字边界并生成完整 HTML', (context) => {
  const engine = fixture(context);
  const result = engine.run({ action: 'generate', prompt: '星'.repeat(500) });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.templateId, 'blank');
  assert.match(readFileSync(engine.html, 'utf8'), /<!doctype html>[\s\S]*<\/html>/i);
});

test('空白及超长描述返回错误且未输出 HTML', (context) => {
  const engine = fixture(context);
  for (const prompt of ['   ', '星'.repeat(501)]) {
    const result = engine.run({ action: 'generate', templateId: 'escape', prompt });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'INVALID_PROMPT');
    assert.equal(existsSync(engine.html), false);
  }
});

test('独立迷宫 JAR 可以接入、运行和停用', (context) => {
  const engine = fixture(context);
  const name = 'grid-maze.jar';
  const generate = { action: 'generate', templateId: 'grid-maze', prompt: '一座需要找到钥匙的迷宫' };
  copyFileSync(join(runtime, 'plugins', name), join(engine.plugins, name));
  assert.equal(engine.run(generate).code, 'TEMPLATE_NOT_FOUND');
  engine.enable([name]);
  const catalog = engine.run({ action: 'listTemplates' });
  assert.ok(catalog.templates.some((entry) => entry.id === 'grid-maze' && entry.pluginFile === name));
  const result = engine.run(generate);
  assert.equal(result.ok, true, result.message);
  assert.equal(result.templateId, 'grid-maze');
  assert.ok(result.solution.length > 0);
  const level = exportedLevel(readFileSync(engine.html, 'utf8'));
  assert.equal(level.title, result.title);
  assert.ok(level.grid.some((row) => row.includes('K')), '关卡应包含通关所需的钥匙');
  engine.enable([]);
  assert.equal(engine.run(generate).code, 'TEMPLATE_NOT_FOUND');
});

test('损坏的扩展产生告警且内置场景仍可用', (context) => {
  const engine = fixture(context, ['grid-maze.jar']);
  writeFileSync(join(engine.plugins, 'grid-maze.jar'), 'not a JAR');
  const catalog = engine.run({ action: 'listTemplates' });
  assert.equal(catalog.ok, true);
  assert.ok(catalog.warnings.some((warning) => warning.includes('grid-maze.jar')));
  assert.equal(catalog.templates.some((entry) => entry.id === 'grid-maze'), false);
  assert.equal(engine.run({ action: 'generate', templateId: 'escape', prompt: '密室' }).ok, true);
});

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { createServer } = require('node:http');
const { join, resolve } = require('node:path');
const { createInterface } = require('node:readline');
const test = require('node:test');
const { readTuning, tunedHtml, tuningValues } = require('../desktop/tuning.cjs');
const { readEditSource } = require('../desktop/games.cjs');
const { createLog } = require('../desktop/logs.cjs');

const runtime = resolve(process.env.GAMEFORGE_TEST_RUNTIME || join(__dirname, '../runtime'));
const jar = join(runtime, 'gameforge.jar');
const java = process.env.GAMEFORGE_JAVA || 'java';
const htmlRequirement = '\n要求生成一个可离线运行的单文件 HTML 游戏。';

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
    config,
    out,
    html: join(out, 'game.html'),
    level: join(out, 'game.level.json'),
    plugins,
    enable,
    runOnline(request, stages = [], onStage, onDelta) {
      return new Promise((resolve, reject) => {
        const child = spawn(java, ['-jar', jar, '--home', home, '--out', out], {
          env: { ...process.env, GAMEFORGE_MODEL_API_KEY: 'test-key' }, timeout: 25_000
        });
        let output = '';
        child.stdout.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
        createInterface({ input: child.stderr }).on('line', (line) => {
          const match = /^GAMEFORGE_PROGRESS (\w+)$/.exec(line);
          if (match) {
            stages.push(match[1]);
            onStage?.(match[1]);
          }
          const prefix = 'GAMEFORGE_MODEL_DELTA ';
          if (line.startsWith(prefix)) onDelta?.(JSON.parse(line.slice(prefix.length)));
        });
        child.on('error', reject);
        child.on('close', (code) => {
          try {
            assert.equal(code, 0);
            resolve(JSON.parse(output));
          } catch (error) {
            reject(error);
          }
        });
        child.stdin.on('error', reject);
        child.stdin.end(JSON.stringify(request));
      });
    },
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

test('模板封面随 JAR 导入，重新打包时可保留、替换和移除', (context) => {
  const engine = fixture(context);
  const imported = fixture(context);
  const cover = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1ioAAAAASUVORK5CYII=';
  const definition = { id: 'custom-cover', baseId: 'blank', name: '封面模板', description: '展示封面', defaults: '固定关卡' };
  const rejected = engine.run({ action: 'packageTemplate', definition: { ...definition, cover: 'aGVsbG8=' } });
  assert.equal(rejected.code, 'INVALID_TEMPLATE_COVER');
  const packaged = engine.run({ action: 'packageTemplate', definition: { ...definition, cover } });
  assert.equal(packaged.ok, true, packaged.message);
  const { filename } = packaged;
  const plugin = join(imported.plugins, filename);
  copyFileSync(join(engine.out, filename), plugin);
  const read = { action: 'readTemplateCover', filename };
  assert.equal(imported.run({ action: 'listTemplates' }).packages[filename].hasCover, true);
  assert.deepEqual(imported.run(read), { ok: true, mime: 'image/png', bytes: cover });

  const replace = (coverChange, keepCover) => {
    const rewritten = imported.run({ action: 'repackageTemplate', filename, definition: coverChange, keepCover });
    assert.equal(rewritten.ok, true, rewritten.message);
    copyFileSync(join(imported.out, filename), plugin);
  };
  replace(definition, true);
  assert.equal(imported.run(read).bytes, cover);
  const replacement = Buffer.concat([Buffer.from(cover, 'base64'), Buffer.from([0])]).toString('base64');
  replace({ ...definition, cover: replacement }, false);
  assert.equal(imported.run(read).bytes, replacement);
  replace(definition, false);
  assert.equal(imported.run({ action: 'listTemplates' }).packages[filename].hasCover, false);
  assert.equal(imported.run(read).code, 'TEMPLATE_COVER_UNAVAILABLE');
});

test('翻牌模板允许换画风和操作，可基于已有 HTML 续改', async (context) => {
  const filename = 'arcade-memory.jar';
  const engine = fixture(context, [filename]);
  copyFileSync(join(runtime, 'bundled-arcade', filename), join(engine.plugins, filename));
  const requests = [];
  const optimizedPrompt = '改成霓虹猫咪卡面，加入键盘操作，保留限时配对。';
  const previousHtml = engine.run({ action: 'generate', templateId: 'arcade-memory', prompt: '猫咪翻牌' });
  assert.equal(previousHtml.ok, true);
  const previousLevel = { title: previousHtml.title, html: readFileSync(engine.html, 'utf8') };
  const game = { title: '霓虹猫咪翻牌',
    html: '<!doctype html><html><head><style>body{background:#092155}</style></head><body>键盘翻牌</body></html>' };
  const draft = { ...game, html: game.html.replace('</body>', '<script src="cards.js"></script></body>') };
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const content = body.input[0].content[0].text;
    requests.push(JSON.parse(content.slice(content.indexOf('\n') + 1)));
    const level = Object.hasOwn(requests.at(-1), 'revision') ? { optimizedPrompt, needsHtml: true }
      : requests.length === 2 ? draft : game;
    response.end(JSON.stringify({ status: 'completed', output: [{ type: 'message',
      content: [{ type: 'output_text', text: JSON.stringify(level) }] }] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  writeFileSync(engine.config, JSON.stringify({
    modelMode: 'online', modelFormat: 'responses', modelName: 'test-model', enabledPlugins: [filename],
    modelBaseUrl: 'http://127.0.0.1:' + server.address().port + '/v1'
  }));
  const stages = [];
  const result = await engine.runOnline({
    action: 'generate', templateId: 'arcade-memory', prompt: '换成霓虹猫咪，支持键盘',
    context: ['猫咪咖啡馆的翻牌游戏'], previousLevel
  }, stages);
  assert.equal(result.ok, true, result.message);
  assert.equal(result.templateId, 'arcade-memory');
  assert.deepEqual(stages.filter((stage) => !stage.startsWith('MODEL_')), ['OPTIMIZE', 'GENERATE', 'EXPORT']);
  assert.equal(requests.length, 3);
  assert.equal(requests[0].prompt, '换成霓虹猫咪，支持键盘');
  assert.equal(requests[0].revision, true);
  assert.deepEqual(requests[0].previousRequests, ['猫咪咖啡馆的翻牌游戏']);
  assert.deepEqual(Object.keys(requests[0].templateRules).sort(), ['gameplay', 'outcome', 'settlement']);
  assert.match(requests[0].templateRules.outcome, /时间耗尽/);
  assert.equal(requests[0].referenceHtml, undefined);
  assert.deepEqual(requests[0].previousLevel, previousLevel);
  assert.deepEqual(requests[1].previousLevel, previousLevel);
  assert.deepEqual(exportedLevel(requests[1].referenceHtml),
    require('../plugins/arcade/templates/memory/definition.json').example);
  assert.equal(requests[2].referenceHtml, requests[1].referenceHtml);
  assert.deepEqual(requests[1].schema.required, ['title', 'html']);
  assert.equal(requests[1].exampleLevel, undefined);
  assert.deepEqual(requests[1].templateRules, requests[0].templateRules);
  assert.deepEqual(requests.slice(1).map(({ prompt }) => prompt), Array(2).fill(optimizedPrompt + htmlRequirement));
  assert.match(requests[2].validationIssues.find((issue) => issue.path === '/html').message, /script src/);
  const html = readFileSync(engine.html, 'utf8');
  assert.match(html, /#092155/);
  assert.equal(readEditSource(html).source, game.html);
  assert.equal(existsSync(engine.level), false);
  const second = await engine.runOnline({
    action: 'generate', templateId: 'arcade-memory', prompt: '改成纸牌风',
    previousLevel: { title: result.title, html: readEditSource(html).source }
  });
  assert.equal(second.ok, true, second.message);
  assert.deepEqual(requests.at(-1).previousLevel, game);
  assert.equal(requests.at(-1).referenceHtml, requests[1].referenceHtml);
});

function exportedLevel(html) {
  const match = html.match(/<script id="level" type="application\/octet-stream">([A-Za-z0-9+/=]+)<\/script>/);
  assert.ok(match, 'HTML 应包含可离线读取的关卡数据');
  return JSON.parse(Buffer.from(match[1], 'base64').toString('utf8'));
}

test('五个随附小游戏插件可独立加载和离线导出', (context) => {
  const games = ['runner', 'breakout', 'memory', 'snake', 'catch'];
  const filenames = games.map((game) => `arcade-${game}.jar`);
  const engine = fixture(context, filenames);
  for (const filename of filenames) {
    copyFileSync(join(runtime, 'bundled-arcade', filename), join(engine.plugins, filename));
  }
  const listing = engine.run({ action: 'listTemplates' });
  assert.equal(listing.ok, true);
  assert.deepEqual(listing.warnings, []);
  for (const game of games) {
    const definition = require(`../plugins/arcade/templates/${game}/definition.json`);
    const template = listing.templates.find((item) => item.id === definition.id);
    assert.equal(template.pluginFile, `${definition.id}.jar`);
    assert.equal(template.generationGuide.winCondition, definition.winCondition);
    const result = engine.run({ action: 'generate', templateId: definition.id, prompt: definition.examplePrompt });
    assert.equal(result.ok, true, result.message);
    assert.equal(result.title, definition.example.title);
    const html = readFileSync(engine.html, 'utf8');
    assert.deepEqual(exportedLevel(html), definition.example);
    assert.match(html, /<script>\s*const element/);
    assert.doesNotMatch(html, /__PLAY__|<script[^>]+src=/);
  }
});

test('全部随附模板与对话模式均可列出，模板可离线生成', (context) => {
  const arcade = ['runner', 'breakout', 'memory', 'snake', 'catch'].map((game) => `arcade-${game}.jar`);
  const filenames = [...arcade, 'grid-maze.jar'];
  const engine = fixture(context, filenames);
  for (const filename of arcade) {
    copyFileSync(join(runtime, 'bundled-arcade', filename), join(engine.plugins, filename));
  }
  copyFileSync(join(runtime, 'plugins', 'grid-maze.jar'), join(engine.plugins, 'grid-maze.jar'));

  const listing = engine.run({ action: 'listTemplates' });
  assert.equal(listing.ok, true);
  assert.deepEqual(listing.warnings, []);
  const ids = listing.templates.map((entry) => entry.id);
  for (const id of ['blank', 'escape', 'grid-maze', ...arcade.map((name) => name.replace('.jar', '')), 'chat']) {
    assert.ok(ids.includes(id), '缺少模板 ' + id);
  }
  const chat = listing.templates.find((entry) => entry.id === 'chat');
  assert.equal(chat.name, '对话模式');
  assert.equal(chat.onlineOnly, true);
  assert.equal(chat.chat, true);

  for (const id of ids.filter((id) => id !== 'chat')) {
    const result = engine.run({ action: 'generate', templateId: id, prompt: '集成检查：生成一个可玩的游戏' });
    assert.equal(result.ok, true, id + '：' + result.message);
    assert.equal(result.templateId, id);
    assert.equal(result.htmlPath, 'game.html');
    assert.ok(readFileSync(engine.html, 'utf8').length > 0, id + ' 应输出 HTML');
  }
  assert.equal(engine.run({ action: 'generate', templateId: 'chat', prompt: '你好' }).code, 'ONLINE_MODEL_REQUIRED');
});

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

test('离线生成仅写入 HTML，离线模式明确提示不能续改', (context) => {
  const engine = fixture(context);
  const request = { action: 'generate', templateId: 'escape', prompt: '密室' };
  assert.equal(engine.run({ ...request, keepLevel: true }).ok, true);
  const exported = readFileSync(engine.html, 'utf8');
  const previousLevel = { title: exportedLevel(exported).title, html: exported };
  assert.equal(existsSync(engine.level), false);
  assert.equal(engine.run({ ...request, previousLevel: exportedLevel(exported) }).code, 'INVALID_REVISION');
  assert.equal(engine.run({ ...request, previousLevel }).code, 'ONLINE_MODEL_REQUIRED');
  assert.equal(readFileSync(engine.html, 'utf8'), exported);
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

test('Responses 使用正确路径、请求格式和 SSE 或 JSON 响应', async (context) => {
  const engine = fixture(context);
  const requests = [];
  const game = { title: '跳跃测试', html: '<!doctype html><html><body>Jump test</body></html>' };
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    requests.push({ path: request.url, auth: request.headers.authorization, body });
    if (!/\bjson\b/i.test(body.input?.[0]?.content?.[0]?.text ?? '')) {
      response.writeHead(400, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'Response input messages must contain the word json.' } }));
      return;
    }
    const input = JSON.parse(body.input[0].content[0].text.split('\n')[1]);
    const result = input.test === 'connection' ? (body.model === 'bad-test-response' ? {} : { ok: true }) : Object.hasOwn(input, 'revision')
      ? { optimizedPrompt: '  ', needsHtml: true } : game;
    const output = [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(result) }] }];
    if (requests.length === 1) {
      response.setHeader('Content-Type', 'text/event-stream');
      response.end('data: ' + JSON.stringify({ type: 'response.completed', response: { output } }) + '\r\n\r\n');
    } else {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ status: 'completed', output }));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/api/codex';
  const model = { format: 'responses', modelBaseUrl: base, modelName: 'responses-test' };
  assert.deepEqual(await engine.runOnline({ action: 'testModel', ...model }), { ok: true });
  writeFileSync(engine.config, JSON.stringify({
    modelMode: 'online', modelFormat: model.format, modelBaseUrl: base + '/responses/', modelName: model.modelName
  }));
  const result = await engine.runOnline({ action: 'generate', prompt: '做一个跳跃测试游戏' });
  assert.equal(result.ok, true, result.message);
  assert.equal(result.title, game.title);
  assert.match(readFileSync(engine.html, 'utf8'), /Jump test/);
  assert.equal(requests.length, 3);
  const generateInput = requests[2].body.input[0].content[0].text;
  assert.equal(JSON.parse(generateInput.slice(generateInput.indexOf('\n') + 1)).prompt, '做一个跳跃测试游戏' + htmlRequirement);
  for (const { path, auth, body } of requests) {
    assert.equal(path, '/api/codex/responses');
    assert.equal(auth, 'Bearer test-key');
    assert.equal(body.model, model.modelName);
    assert.equal(body.stream, true);
    assert.equal(body.store, false);
    assert.equal(body.text.format.type, 'json_object');
    assert.equal(body.input[0].content[0].type, 'input_text');
  }
  requests.length = 0;
  const invalidTest = await engine.runOnline({ action: 'testModel', ...model, modelName: 'bad-test-response' });
  assert.equal(invalidTest.code, 'MODEL_INVALID_RESPONSE');
  requests.length = 0;
  const exact = base + '/custom/';
  assert.deepEqual(await engine.runOnline({
    action: 'testModel', ...model, modelBaseUrl: exact, useExactModelUrl: true
  }), { ok: true });
  writeFileSync(engine.config, JSON.stringify({
    modelMode: 'online', modelFormat: model.format, modelBaseUrl: exact,
    modelName: model.modelName, useExactModelUrl: true
  }));
  const exactResult = await engine.runOnline({ action: 'generate', prompt: '做一个跳跃测试游戏' });
  assert.equal(exactResult.ok, true, exactResult.message);
  assert.deepEqual(requests.map(({ path }) => path), Array(3).fill('/api/codex/custom/'));
});

test('对话模式由模型判断是否需要生成 HTML，并返回对话回复', async (context) => {
  const engine = fixture(context);
  const offline = fixture(context);
  const requests = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const input = JSON.parse(body.messages[1].content);
    requests.push(input);
    let result;
    if (input.prompt === '模拟优化 JSON 错误' && !input.optimizationIssue) {
      response.end(JSON.stringify({ choices: [{ message: { content: '{"needsHtml":' } }] }));
      return;
    } else if (input.prompt === '模拟优化 JSON 错误') {
      result = { needsHtml: false, reply: '优化重试成功。' };
    } else if (input.prompt.includes('缺少判断')) {
      result = { reply: '没有返回判断字段' };
    } else if (Object.hasOwn(input, 'revision')) {
      result = input.prompt.includes('随便聊聊')
        ? { optimizedPrompt: input.prompt, needsHtml: false, reply: '当然可以，想聊什么？' }
        : { optimizedPrompt: input.prompt, needsHtml: true, reply: '好的，正在为你生成跳跃游戏。' };
    } else if (input.prompt.includes('输出截断')) {
      response.end(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '{"html":' } }] }));
      return;
    } else if (input.prompt.includes('无效输出')) {
      response.end(JSON.stringify({ choices: [{ message: { content: '{"html":' } }] }));
      return;
    } else if (input.prompt.includes('响应格式错误')) {
      response.end('error: 模型返回了普通文本');
      return;
    } else if (input.prompt.includes('空回复')) {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.end('data: [DONE]\n\n');
      return;
    } else {
      result = { title: '跳跃对话', html: '<!doctype html><html><body>Chat jump</body></html>' };
    }
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  writeFileSync(engine.config, JSON.stringify({
    modelMode: 'online', modelFormat: 'openai', modelName: 'chat-test',
    modelBaseUrl: 'http://127.0.0.1:' + server.address().port + '/v1'
  }));

  const catalog = engine.run({ action: 'listTemplates' });
  assert.ok(catalog.templates.some((entry) => entry.id === 'chat' && entry.chat === true && entry.onlineOnly === true));
  assert.equal(offline.run({ action: 'generate', templateId: 'chat', prompt: '你好' }).code, 'ONLINE_MODEL_REQUIRED');

  const chat = await engine.runOnline({ action: 'generate', templateId: 'chat', prompt: '随便聊聊' });
  assert.equal(chat.ok, true, chat.message);
  assert.equal(chat.chat, true);
  assert.equal(chat.needsHtml, false);
  assert.equal(chat.reply, '当然可以，想聊什么？');
  assert.equal(chat.htmlPath, null);
  assert.equal(existsSync(engine.html), false);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].conversation, true);
  assert.equal(requests[0].prompt, '随便聊聊');
  assert.equal(requests[0].revision, false);

  const plain = await engine.runOnline({ action: 'generate', prompt: '随便聊聊' });
  assert.equal(plain.ok, true, plain.message);
  assert.equal(plain.chat, true, '普通模板在模型判断不需要 HTML 时也应只回复对话');
  assert.equal(plain.needsHtml, false);
  assert.equal(plain.reply, '当然可以，想聊什么？');
  assert.equal(requests[1].conversation, false);
  assert.equal(requests[1].prompt, '随便聊聊');

  const game = await engine.runOnline({ action: 'generate', templateId: 'chat', prompt: '做一个跳跃游戏' });
  assert.equal(game.ok, true, game.message);
  assert.equal(game.chat, false);
  assert.equal(game.needsHtml, true);
  assert.equal(game.reply, '好的，正在为你生成跳跃游戏。');
  assert.equal(game.htmlPath, 'game.html');
  assert.match(readFileSync(engine.html, 'utf8'), /Chat jump/);
  assert.equal(requests.length, 4);
  assert.equal(requests[2].conversation, true);
  assert.equal(requests[2].prompt, '做一个跳跃游戏');
  assert.equal(requests[3].prompt, '做一个跳跃游戏' + htmlRequirement);
  assert.equal(requests[3].conversation, undefined);
  const previousLevel = { title: game.title, html: '<!doctype html><html><body>终点距离 200 米。</body></html>' };
  const question = await engine.runOnline({
    action: 'generate', templateId: 'chat', prompt: '随便聊聊这版',
    previousLevel
  });
  assert.equal(question.needsHtml, false);
  assert.equal(requests[4].revision, true);
  assert.deepEqual(requests[4].previousLevel, previousLevel);
  assert.equal(requests.length, 5);
  const undecided = await engine.runOnline({ action: 'generate', templateId: 'chat', prompt: '缺少判断' });
  assert.equal(undecided.code, 'MODEL_INVALID_RESPONSE');
  assert.equal(requests.length, 7);
  assert.match(requests[6].optimizationIssue, /未返回是否需要生成 HTML/);
  assert.deepEqual(requests[6].invalidDraft, { reply: '没有返回判断字段' });
  const repairStages = [];
  const recovered = await engine.runOnline({ action: 'generate', templateId: 'chat', prompt: '模拟优化 JSON 错误' }, repairStages);
  assert.equal(recovered.reply, '优化重试成功。');
  assert.equal(requests.length, 9);
  assert.match(requests[8].optimizationIssue, /JSON/);
  assert.equal(requests[8].invalidDraft, '{"needsHtml":');
  assert.deepEqual(repairStages, ['OPTIMIZE', 'MODEL_REQUEST', 'MODEL_ACCEPTED', 'MODEL_REPLIED',
    'MODEL_REPAIR', 'MODEL_REQUEST', 'MODEL_ACCEPTED', 'MODEL_REPLIED']);
  for (const [prompt, expected, rawReply] of [
    ['做一个跳跃游戏，模拟输出截断', 'MODEL_OUTPUT_TRUNCATED', '{"html":'],
    ['做一个跳跃游戏，模拟无效输出', 'MODEL_INVALID_RESPONSE', '{"html":'],
    ['做一个跳跃游戏，模拟响应格式错误', 'MODEL_INVALID_RESPONSE', 'error: 模型返回了普通文本'],
    ['做一个跳跃游戏，模拟空回复', 'MODEL_INVALID_RESPONSE', '']
  ]) {
    const before = requests.length;
    const stages = [];
    const deltas = [];
    const failed = await engine.runOnline({ action: 'generate', templateId: 'chat', prompt, streamOutput: true },
      stages, undefined, (delta) => deltas.push(delta));
    assert.equal(failed.code, expected);
    assert.equal(requests.length, before + 5);
    assert.ok(requests.at(-1).validationIssues.length);
    assert.equal(requests.at(-1).invalidDraft, rawReply);
    assert.deepEqual(requests.at(-1).schema, requests.at(-2).schema);
    assert.equal(stages.filter((stage) => stage === 'MODEL_REPAIR').length, 3);
    assert.equal(stages.filter((stage) => stage === 'MODEL_REPLIED').length, 5);
    assert.deepEqual(deltas.slice(1), rawReply ? Array(4).fill(rawReply) : []);
  }
});

test('自由生成把离线依赖问题和原稿交给模型修复', async (context) => {
  const engine = fixture(context);
  const draft = {
    title: '跳跃测试',
    html: '<!doctype html><html><head><link REL="stylesheet" HREF="/game.css"></head>' +
      '<body><button>跳跃</button><script src=game.js></script></body></html>'
  };
  const repaired = {
    title: draft.title,
    html: '<!doctype html><html><head><style>button { color: purple }</style></head>' +
      '<body><!-- <script src="sample.js"></script> --><button>跳跃</button>' +
      '<script>const sample = \'<link rel="stylesheet" href="example.css">\'</script></body></html>'
  };
  repaired.tuning = [
    { id: 'jumpHeight', label: '跳跃高度', min: 50, max: 150, step: 10, default: 80, unit: 'px', apply: 'live' }
  ];
  draft.tuning = [{ ...repaired.tuning[0], default: 85 }];
  repaired.html = repaired.html.replace('</script></body>',
    ';const settings = window.gameForgeSettings; function height() { return settings["jumpHeight"]; }</script></body>');
  const prompts = [];
  const optimizations = [];
  const optimizedPrompt = '做一个单人跳跃游戏，通过跳跃越过障碍。';
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const input = JSON.parse(body.messages[1].content);
    let result;
    if (Object.hasOwn(input, 'revision')) {
      optimizations.push(input);
      result = { optimizedPrompt, needsHtml: true };
    } else {
      prompts.push(input);
      result = prompts.length === 2 ? repaired : draft;
    }
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  writeFileSync(engine.config, JSON.stringify({
    modelMode: 'online', modelFormat: 'openai', modelName: 'test-model',
    modelBaseUrl: 'http://127.0.0.1:' + server.address().port + '/v1'
  }));
  const request = { action: 'generate', prompt: '做一个跳跃游戏' };
  const result = await engine.runOnline(request);
  assert.equal(result.ok, true, result.message);
  assert.equal(optimizations[0].prompt, request.prompt);
  assert.equal(optimizations[0].revision, false);
  assert.deepEqual(prompts.map(({ prompt }) => prompt), Array(2).fill(optimizedPrompt + htmlRequirement));
  assert.equal(prompts[0].invalidDraft, undefined);
  assert.deepEqual(prompts[1].invalidDraft, draft);
  assert.equal(prompts[1].validationIssues.length, 2);
  assert.ok(prompts[1].validationIssues.some((issue) => issue.message.includes('script src')));
  assert.ok(prompts[1].validationIssues.some((issue) => issue.message.includes('外部样式表')));
  assert.equal(existsSync(engine.level), false);
  const exported = readFileSync(engine.html, 'utf8');
  const parameters = readTuning(exported);
  assert.deepEqual(parameters, repaired.tuning);
  assert.equal(tuningValues(parameters, { jumpHeight: 95 }), null);
  assert.equal(tuningValues(parameters, { jumpHeight: 160 }), null);
  const values = tuningValues(parameters, { jumpHeight: 100 });
  assert.equal(readTuning(tunedHtml(exported, parameters, values))[0].default, 100);
  assert.equal(readTuning(exported)[0].default, 80);
  const editor = readEditSource(exported);
  assert.equal(editor.source, repaired.html);
  const editedSource = repaired.html.replace('跳跃</button>', '重开 &amp; <span>继续</span></button>');
  const editedHtml = editor.render(editedSource);
  assert.deepEqual(readTuning(editedHtml), repaired.tuning);
  assert.match(editedHtml, /sandbox="allow-scripts"/);
  assert.equal(readEditSource(editedHtml).source, editedSource);

  const failedStages = [];
  const failure = await engine.runOnline(request, failedStages);
  assert.equal(failure.code, 'INVALID_GAME_HTML');
  assert.deepEqual(failedStages.filter((stage) => !stage.startsWith('MODEL_')), ['OPTIMIZE', 'GENERATE']);
  assert.equal(prompts.length, 6);
  assert.equal(optimizations.length, 2);
  assert.equal(readFileSync(engine.html, 'utf8'), exported);
});

test('连续无效回复会自动请求新的修复直到成功', async (context) => {
  const engine = fixture(context);
  const good = {
    title: '自动修复',
    html: '<!doctype html><html><head><style>button{color:purple}</style></head>' +
      '<body><button>开始</button><script>const speed = window.gameForgeSettings["speed"];</script></body></html>',
    tuning: [{ id: 'speed', label: '速度', min: 1, max: 10, step: 1, default: 5, apply: 'live' }]
  };
  const optimizedPrompt = '做一个最简单的点击游戏。';
  const prompts = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const input = JSON.parse(body.messages[1].content);
    let result;
    if (Object.hasOwn(input, 'revision')) {
      result = { optimizedPrompt, needsHtml: true };
    } else {
      prompts.push(input);
      if (prompts.length < 3) {
        response.end(JSON.stringify({ choices: [{ message: { content: '{"title":"未完成"' } }] }));
        return;
      }
      result = good;
    }
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  writeFileSync(engine.config, JSON.stringify({
    modelMode: 'online', modelFormat: 'openai', modelName: 'test-model',
    modelBaseUrl: 'http://127.0.0.1:' + server.address().port + '/v1'
  }));
  const stages = [];
  const result = await engine.runOnline({ action: 'generate', prompt: '做一个点击游戏' }, stages);
  assert.equal(result.ok, true, result.message);
  assert.equal(result.title, good.title);
  assert.equal(prompts.length, 3);
  assert.equal(prompts[1].invalidDraft, '{"title":"未完成"');
  assert.equal(prompts[2].invalidDraft, '{"title":"未完成"');
  assert.equal(stages.filter((stage) => stage === 'MODEL_REPAIR').length, 2);
  assert.equal(stages.filter((stage) => stage === 'MODEL_REPLIED').length, 4);
  assert.match(readFileSync(engine.html, 'utf8'), /自动修复/);
});

test('未被游戏脚本读取的调参项会自动剔除', async (context) => {
  const engine = fixture(context);
  const good = {
    title: '调参剔除',
    html: '<!doctype html><html><head><style>button{color:purple}</style></head>' +
      '<body><button>开始</button><script>const { speed } = window.gameForgeSettings;' +
      'document.body.dataset.speed = speed;</script></body></html>',
    tuning: [
      { id: 'speed', label: '速度', min: 1, max: 10, step: 1, default: 5, apply: 'live' },
      { id: 'unused', label: '未使用', min: 1, max: 10, step: 1, default: 5, apply: 'live' }
    ]
  };
  const optimizedPrompt = '做一个最简单的点击游戏。';
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const input = JSON.parse(body.messages[1].content);
    const result = Object.hasOwn(input, 'revision')
      ? { optimizedPrompt, needsHtml: true } : good;
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  writeFileSync(engine.config, JSON.stringify({
    modelMode: 'online', modelFormat: 'openai', modelName: 'test-model',
    modelBaseUrl: 'http://127.0.0.1:' + server.address().port + '/v1'
  }));
  const result = await engine.runOnline({ action: 'generate', prompt: '做一个点击游戏' });
  assert.equal(result.ok, true, result.message);
  const tuning = readTuning(readFileSync(engine.html, 'utf8'));
  assert.deepEqual(tuning.map((parameter) => parameter.id), ['speed']);
});

for (const format of ['responses', 'openai', 'anthropic']) {
test(format + ' 在响应结束前转发文本，鉴权失败无需重试', async (context) => {
  const engine = fixture(context);
  const stages = [];
  const payload = JSON.stringify({
    title: '流式进度', html: '<!doctype html><html><body>Streaming game</body></html>'
  });
  let finish;
  let deny = false;
  let deniedRequests = 0;
  const event = (value) => 'data: ' + JSON.stringify(value) + '\n\n';
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    if (deny) {
      deniedRequests += 1;
      response.writeHead(401).end();
      return;
    }
    const body = JSON.parse(Buffer.concat(chunks).toString());
    const input = JSON.parse(format === 'responses'
      ? body.input[0].content[0].text.split('\n')[1]
      : body.messages.at(-1).content);
    assert.equal(body.stream, true);
    if (Object.hasOwn(input, 'revision')) {
      const text = JSON.stringify({ optimizedPrompt: input.prompt, needsHtml: true });
      const envelope = format === 'responses' ? { output: [{ type: 'message', content: [{ type: 'output_text', text }] }] }
        : format === 'anthropic' ? { content: [{ type: 'text', text }] }
        : { choices: [{ message: { content: text } }] };
      response.end(JSON.stringify(envelope));
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const chunk = (text) => format === 'responses' ? { type: 'response.output_text.delta', delta: text }
      : format === 'anthropic' ? { type: 'content_block_delta', delta: { type: 'text_delta', text } }
      : { choices: [{ delta: { content: text } }] };
    finish = () => response.end(event(chunk(payload.slice(10))) +
      (format === 'openai' ? 'data: [DONE]\n\n' : format === 'anthropic'
        ? event({ type: 'message_stop' }) : event({ type: 'response.completed', response: {} })));
    const reasoning = format === 'responses'
      ? event({ type: 'response.reasoning_text.delta', delta: '推理'.repeat(200) }).repeat(10_000)
      : format === 'anthropic'
        ? event({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: '推理' } })
        : event({ choices: [{ delta: { reasoning_content: '推理' } }] });
    response.write(': keepalive\n\n' + reasoning + event(chunk(payload.slice(0, 10))));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  context.after(() => new Promise((resolve) => server.close(resolve)));
  writeFileSync(engine.config, JSON.stringify({
    modelMode: 'online', modelFormat: format, modelName: 'test-model',
    modelBaseUrl: 'http://127.0.0.1:' + server.address().port + '/v1'
  }));
  const request = { action: 'generate', prompt: '生成一个流式测试游戏', streamOutput: true };
  const deltas = [];
  const result = await engine.runOnline(request, stages, undefined, (delta) => {
    if (!stages.includes('GENERATE')) return;
    deltas.push(delta);
    if (deltas.length === 1) {
      assert.equal(stages.filter((stage) => stage === 'MODEL_REPLIED').length, 2);
      finish();
    }
  });
  assert.equal(result.ok, true, result.message);
  assert.deepEqual(deltas, [payload.slice(0, 10), payload.slice(10)]);
  assert.deepEqual(stages, ['OPTIMIZE', 'MODEL_REQUEST', 'MODEL_ACCEPTED', 'MODEL_REPLIED',
    'GENERATE', 'MODEL_REQUEST', 'MODEL_ACCEPTED', 'MODEL_OUTPUT', 'MODEL_REPLIED', 'EXPORT']);

  deny = true;
  stages.length = 0;
  const failure = await engine.runOnline(request, stages);
  assert.equal(failure.code, 'MODEL_AUTH');
  assert.match(failure.message, /401/);
  assert.equal(deniedRequests, 1);
  assert.deepEqual(stages, ['OPTIMIZE', 'MODEL_REQUEST']);
});
}

test('运行日志按顺序写入、读取最新内容并截断', async (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'gameforge-log-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const log = createLog(directory);
  for (let index = 0; index < 20; index += 1) {
    log.record('test.event', { index });
  }
  await log.flush();
  const first = await log.read();
  assert.equal(first.filename, 'gameforge.log');
  assert.equal(first.truncated, false);
  const lines = first.text.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(lines.length, 20);
  assert.deepEqual(lines.map((line) => line.index), Array.from({ length: 20 }, (_value, index) => index));

  log.record('test.large', { payload: 'x'.repeat(120 * 1024) });
  log.record('test.finish', { done: true });
  await log.flush();
  const latest = await log.read();
  assert.equal(latest.truncated, true);
  assert.match(latest.text, /test\.finish/);
  assert.ok(latest.text.length < 100 * 1024);
  assert.ok(Date.parse(JSON.parse(latest.text.trim().split('\n').at(-1)).time) > 0);

  const empty = createLog(join(directory, 'missing'));
  assert.deepEqual(await empty.read(), { filename: 'gameforge.log', text: '', truncated: false });
});

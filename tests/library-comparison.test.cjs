const test = require('node:test');
const assert = require('node:assert/strict');
const {
  comparisonCandidates, comparisonRequirement, comparisonParameterRows
} = require('../desktop/library-comparison.js');

test('任务版本只允许与同一任务的其他版本对比，单文件游戏可与另一份本地 HTML 对比', () => {
  const origin = (taskId, version) => ({ taskId, taskName: '课堂演示', version });
  const v1 = { filename: 'v1.html', origin: origin('a', 1) };
  const v2 = { filename: 'v2.html', origin: origin('a', 2) };
  const v3 = { filename: 'v3.html', origin: origin('a', 3) };
  const otherTask = { filename: 'other.html', origin: origin('b', 1) };
  const local = { filename: 'local.html' };
  const copy = { filename: 'local-copy.html' };
  const library = [v3, otherTask, local, v2, copy, v1];
  assert.deepEqual(comparisonCandidates(v1, library), [v2, v3]);
  assert.deepEqual(comparisonCandidates(otherTask, library), []);
  assert.deepEqual(comparisonCandidates(local, library), [copy]);
});

test('对比优先读取版本记录的需求，旧作品可读回成功生成时的原话', () => {
  const filename = 'maze.html';
  const result = { ok: true, filename };
  const game = { filename, origin: { taskId: 'a' } };
  const task = {
    id: 'a',
    turns: [
      { prompt: '未生成', result: { ...result, ok: false } },
      { prompt: '别的游戏', result: { ...result, filename: 'other.html' } },
      { prompt: '保存调参结果', tuned: true, result },
      { prompt: '编辑 HTML', htmlAction: 'library', result },
      { prompt: '增加一把钥匙', result }
    ]
  };
  assert.equal(comparisonRequirement(game, task), '增加一把钥匙');
  assert.equal(comparisonRequirement({ ...game, origin: { ...game.origin, prompt: '增加一条岔路' } }, task), '增加一条岔路');
  assert.equal(comparisonRequirement(game), '未记录生成需求');
  assert.equal(comparisonRequirement(game, { ...task, turns: task.turns.slice(0, 4) }), '未记录生成需求');
  const overwritten = { ...task.turns.at(-1), htmlAction: 'overwrite', generation: { elapsedMs: 500 } };
  assert.equal(comparisonRequirement(game, { ...task, turns: [overwritten] }), '增加一把钥匙');
});

test('调参按标识符对齐，保留零值并区分数值变化、单位变化与单侧记录', () => {
  const speed = { id: 'speed', label: '速度', value: 3 };
  const timer = { id: 'timer', label: '时间', value: 20, unit: '秒' };
  const bonus = { id: 'bonus', label: '加分', value: 0 };
  const limit = { id: 'limit', label: '上限', value: 5 };
  const lives = { id: 'lives', label: '生命', value: 2 };
  const fast = { ...speed, value: 5 };
  const minutes = { ...timer, unit: '分' };
  const rows = comparisonParameterRows([speed, timer, bonus, limit], [bonus, minutes, lives, fast]);
  assert.deepEqual(rows.map(({ id, change }) => [id, change]), [
    ['speed', '值有变化'], ['timer', '值有变化'], ['bonus', ''], ['limit', '仅左侧记录'], ['lives', '仅右侧记录']
  ]);
  assert.equal(rows[0].left.value, 3);
  assert.equal(rows[0].right.value, 5);
  assert.equal(rows[2].right.value, 0);
  assert.equal(rows[3].right, undefined);
  assert.equal(rows[4].left, undefined);
  assert.deepEqual(comparisonParameterRows([], []), []);
});


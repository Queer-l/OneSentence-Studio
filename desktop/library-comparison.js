'use strict';

function comparisonCandidates(game, games) {
  const taskId = game.origin?.taskId;
  const others = games.filter((other) => other.filename !== game.filename && other.origin?.taskId === taskId);
  return taskId ? others.sort((a, b) => a.origin.version - b.origin.version) : others;
}

function comparisonRequirement(game, task) {
  if (game.origin?.prompt) return game.origin.prompt;
  const turn = task?.turns.find((item) => item.result?.ok && item.result.filename === game.filename &&
    !item.tuned && (!item.htmlAction || (item.htmlAction === 'overwrite' && item.generation)));
  return turn?.prompt || '未记录生成需求';
}

function comparisonParameterRows(left, right) {
  const leftById = new Map(left.map((item) => [item.id, item]));
  const rightById = new Map(right.map((item) => [item.id, item]));
  return Array.from(new Set([...leftById.keys(), ...rightById.keys()]), (id) => {
    const a = leftById.get(id);
    const b = rightById.get(id);
    let change = '';
    if (!a) change = '仅右侧记录';
    else if (!b) change = '仅左侧记录';
    else if (a.value !== b.value || (a.unit || '') !== (b.unit || '')) change = '值有变化';
    return { id, label: (b ?? a).label, left: a, right: b, change };
  });
}

function openLibraryComparison(game, candidates, task) {
  const dialog = byId('game-comparison');
  const other = byId('compare-other');
  const parameters = byId('compare-parameters');
  const status = byId('compare-status');
  const title = (item) => item.origin ? 'V' + item.origin.version + ' · ' + item.displayTitle
    : item.displayTitle === item.title ? item.filename : item.displayTitle + ' · ' + item.filename;
  other.replaceChildren(...candidates.map((item) => new Option(title(item), item.filename)));
  if (game.origin) {
    const initial = candidates.find((item) => item.origin.version > game.origin.version)
      ?? candidates.find((item) => item.origin.version === game.origin.baseVersion) ?? candidates.at(-1);
    other.value = initial.filename;
  }

  function showParameterNote(text) {
    const row = document.createElement('tr');
    const cell = row.insertCell();
    cell.colSpan = 3;
    cell.className = 'hint';
    cell.textContent = text;
    parameters.replaceChildren(row);
  }

  async function readParameters(item) {
    try {
      return await window.forge.gameComparison(item.filename);
    } catch {
      return { ok: false, message: '读取调参记录失败。' };
    }
  }

  const baseline = readParameters(game);
  let latestRequest = 0;
  async function render() {
    const request = ++latestRequest;
    const selected = other.selectedOptions[0];
    const target = candidates.find((item) => item.filename === selected.value);
    const pair = [game, target];
    for (const [index, item] of pair.entries()) {
      const side = index === 0 ? 'left' : 'right';
      byId('compare-' + side + '-title').textContent = title(item);
      const play = byId('compare-play-' + side);
      play.setAttribute('aria-label', '试玩 ' + title(item));
      play.onclick = () => runLibraryAction(() => window.forge.playGame({
        filename: item.filename, title: item.displayTitle, theme: document.documentElement.dataset.theme
      }), status);
      const origin = item.origin;
      byId('compare-origins').cells[index + 1].textContent = origin?.baseVersion ? '基于 V' + origin.baseVersion
        : origin ? '未指定基础版本' : '本地 HTML';
      byId('compare-requirements').cells[index + 1].textContent = comparisonRequirement(item, task);
    }

    feedback(status, '');
    showParameterNote('正在读取调参记录…');
    const [a, b] = await Promise.all([baseline, readParameters(target)]);
    if (!dialog.open || request !== latestRequest || other.selectedOptions[0] !== selected) return;
    const results = [a, b];
    const errors = results.flatMap((result, index) => result.ok ? [] : [title(pair[index]) + '：' + result.message]);
    if (errors.length) feedback(status, errors.join(' '), true);
    const rows = comparisonParameterRows(a.parameters ?? [], b.parameters ?? []);
    if (!rows.length) {
      showParameterNote(errors.length ? '调参记录读取不完整。' : '两个作品均无调参记录。');
      return;
    }
    parameters.replaceChildren(...rows.map((entry) => {
      const row = document.createElement('tr');
      const label = document.createElement('th');
      label.scope = 'row';
      label.textContent = entry.label;
      label.title = entry.id;
      row.append(label);
      if (!errors.length && entry.change) {
        const change = document.createElement('span');
        change.className = 'change-label';
        change.textContent = entry.change;
        label.append(change);
      }
      for (const [index, value] of [entry.left, entry.right].entries()) {
        const cell = row.insertCell();
        if (value) cell.textContent = String(value.value) + (value.unit ? ' ' + value.unit : '');
        else cell.textContent = results[index].ok ? '未记录' : '读取失败';
        if (!errors.length && entry.change && value) cell.className = 'value-changed';
      }
      return row;
    }));
  }

  other.onchange = render;
  dialog.showModal();
  render();
}

if (typeof module !== 'undefined') module.exports = { comparisonCandidates, comparisonRequirement, comparisonParameterRows };

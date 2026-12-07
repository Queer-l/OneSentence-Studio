'use strict';

function filterLibraryGames(games, query = '', source = '') {
  const terms = query.normalize('NFKC').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = games.filter((game) => {
    const taskId = game.origin?.taskId;
    if (source && source !== (taskId ? 'task:' + taskId : 'local')) return false;
    const names = [game.displayTitle, game.title, game.filename].join('\n').normalize('NFKC').toLowerCase();
    const taskText = [game.taskName, game.origin?.taskName, game.origin?.templateName]
      .join('\n').normalize('NFKC').toLowerCase();
    return terms.every((term) => {
      if (/^v\d+$/.test(term)) {
        return Number(term.slice(1)) === game.origin?.version || names.split(/[^a-z0-9]+/).includes(term);
      }
      return names.includes(term) || taskText.includes(term);
    });
  });
  if (source.startsWith('task:')) {
    matches.sort((left, right) => (right.origin.version ?? 0) - (left.origin.version ?? 0));
  }
  return matches;
}

function libraryTaskOptions(games) {
  const tasks = new Map();
  const counts = new Map();
  for (const game of games) {
    const id = game.origin?.taskId;
    if (!id || tasks.has(id)) continue;
    const name = game.taskName || game.origin.taskName || '未命名任务';
    tasks.set(id, name);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return Array.from(tasks, ([id, name]) => ({
    value: 'task:' + id,
    label: counts.get(name) > 1 ? name + ' · ' + id : name
  })).sort((left, right) => left.label.localeCompare(right.label, 'zh-CN'));
}

if (typeof module !== 'undefined') module.exports = { filterLibraryGames, libraryTaskOptions };

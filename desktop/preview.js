'use strict';

const title = document.getElementById('preview-title');
const status = document.getElementById('preview-status');
const issues = document.getElementById('preview-issues');
const reload = document.getElementById('reload-preview');

window.gamePreview.onState((state) => {
  document.documentElement.dataset.theme = state.theme;
  title.textContent = state.title;
  title.title = state.title;
  reload.disabled = state.loading;
  status.textContent = state.issues.length
    ? '已记录 ' + state.issues.length + ' 条问题'
    : state.loading ? '正在加载…' : '暂未检测到控制台错误或资源加载失败。';
  issues.replaceChildren(...state.issues.map(({ type, text }) => {
    const item = document.createElement('li');
    item.textContent = type + ' · ' + text;
    return item;
  }));
});

reload.addEventListener('click', () => window.gamePreview.reload());

'use strict';

const title = document.getElementById('preview-title');
const status = document.getElementById('preview-status');
const issues = document.getElementById('preview-issues');
const reload = document.getElementById('reload-preview');
const tuning = document.getElementById('preview-tuning');
const controls = document.getElementById('preview-parameters');
const save = document.getElementById('save-tuning');
const reset = document.getElementById('reset-tuning');
const tuningStatus = document.getElementById('tuning-status');
let sliders = [];
let loaded = false;
let saving = false;
let updateFrame;

function currentValues() {
  return Object.fromEntries(sliders.map(({ parameter, slider }) => [parameter.id, slider.valueAsNumber]));
}

function updateButtons() {
  const changed = sliders.some(({ parameter, slider }) => slider.valueAsNumber !== parameter.default);
  save.disabled = !loaded || saving || !changed;
  reset.disabled = !loaded || !changed;
}

function sendTuning() {
  updateButtons();
  tuningStatus.textContent = '';
  if (updateFrame !== undefined) return;
  updateFrame = requestAnimationFrame(async () => {
    updateFrame = undefined;
    try {
      if (await window.gamePreview.tune(currentValues())) return;
    } catch {}
    tuningStatus.textContent = '无法应用数值，请重新加载试玩。';
  });
}

function buildSliders(parameters) {
  sliders = parameters.map((parameter) => {
    const field = document.createElement('div');
    field.className = 'tuning-parameter';
    const label = document.createElement('label');
    const slider = document.createElement('input');
    const output = document.createElement('output');
    const hint = document.createElement('p');
    slider.id = 'tuning-' + parameter.id;
    slider.type = 'range';
    slider.min = parameter.min;
    slider.max = parameter.max;
    slider.step = parameter.step;
    slider.value = parameter.default;
    label.htmlFor = slider.id;
    label.append(parameter.label, output);
    hint.id = slider.id + '-hint';
    hint.className = 'hint';
    hint.textContent = [parameter.min + '–' + parameter.max + (parameter.unit || ''),
      parameter.apply === 'nextRound' ? '下一局生效' : '实时生效'].join(' · ');
    slider.setAttribute('aria-describedby', hint.id);
    const update = () => { output.value = slider.value + (parameter.unit || ''); };
    update();
    slider.addEventListener('input', () => {
      update();
      sendTuning();
    });
    field.append(label, slider, hint);
    controls.append(field);
    return { parameter, slider, update };
  });
  tuning.hidden = !sliders.length;
}

window.gamePreview.onState((state) => {
  document.documentElement.dataset.theme = state.theme;
  title.textContent = state.title;
  title.title = state.title;
  reload.disabled = state.loading;
  loaded = !state.loading;
  if (!sliders.length && state.parameters.length) buildSliders(state.parameters);
  for (const { slider } of sliders) slider.disabled = !loaded;
  updateButtons();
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

reset.addEventListener('click', () => {
  for (const { parameter, slider, update } of sliders) {
    slider.value = parameter.default;
    update();
  }
  sendTuning();
});

save.addEventListener('click', async () => {
  saving = true;
  updateButtons();
  try {
    const result = await window.gamePreview.saveTuning(currentValues());
    tuningStatus.textContent = result?.ok ? '已保存到游戏库' + (result.origin ? ' · V' + result.origin.version : '') + '。'
      : result?.message || '无法保存当前数值。';
  } catch {
    tuningStatus.textContent = '无法保存当前数值。';
  } finally {
    saving = false;
    updateButtons();
  }
});

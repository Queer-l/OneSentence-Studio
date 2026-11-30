import CodeMirror from 'codemirror';
import 'codemirror/lib/codemirror.css';
import 'codemirror/mode/htmlmixed/htmlmixed';
import 'codemirror/addon/edit/matchbrackets';
import 'codemirror/addon/selection/active-line';
import 'codemirror/addon/lint/lint';
import { htmlDiagnostics } from './html-diagnostics.mjs';

export function create(textarea, summary, list) {
  const editor = CodeMirror.fromTextArea(textarea, {
    mode: 'htmlmixed',
    lineNumbers: true,
    gutters: ['CodeMirror-linenumbers', 'CodeMirror-lint-markers'],
    styleActiveLine: true,
    matchBrackets: true,
    indentUnit: 2,
    tabSize: 2,
    spellcheck: false,
    screenReaderLabel: 'HTML 源码',
    lint: {
      delay: 400,
      selfContain: true,
      getAnnotations(source, _options, view) {
        return htmlDiagnostics(source).map(({ from, to, message }) => ({
          from: view.posFromIndex(from),
          to: view.posFromIndex(Math.max(from + 1, to)),
          severity: 'error', message
        }));
      },
      onUpdateLinting(issues, _lines, view) {
        summary.textContent = issues.length ? `发现 ${issues.length}${issues.length === 50 ? '+' : ''} 处语法问题` : '未发现语法问题';
        summary.dataset.error = String(Boolean(issues.length));
        list.hidden = !issues.length;
        list.replaceChildren(...issues.map(({ from, to, message }) => {
          const item = document.createElement('li');
          const jump = document.createElement('button');
          jump.type = 'button';
          jump.textContent = `第 ${from.line + 1} 行，第 ${from.ch + 1} 列 · ${message}`;
          jump.addEventListener('click', () => {
            view.setSelection(from, to, { scroll: false });
            view.scrollIntoView(from, 30);
            view.focus();
          });
          item.append(jump);
          return item;
        }));
      }
    }
  });
  textarea.required = false;
  summary.parentElement.hidden = false;
  editor.getWrapperElement().id = 'html-code-source';
  return editor;
}

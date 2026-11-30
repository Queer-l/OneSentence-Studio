import { parse as parseScript } from 'acorn';
import { parser as cssParser } from '@lezer/css';
import { parser as htmlParser } from '@lezer/html';

const optionalEndTags = new Set([
  'html', 'head', 'body', 'li', 'dt', 'dd', 'p', 'rt', 'rp', 'optgroup', 'option',
  'colgroup', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th'
]);
const javascriptType = /^(?:application\/(?:ecmascript|(?:x-)?javascript)|text\/(?:ecmascript|(?:x-)?javascript(?:1\.[0-5])?|jscript|livescript))$/;

function textOf(source, node) {
  return node ? source.slice(node.from, node.to) : '';
}

function attributesOf(source, tag) {
  return new Map(tag?.getChildren('Attribute').map((attribute) => {
    const name = textOf(source, attribute.getChild('AttributeName')).toLowerCase();
    const value = textOf(source, attribute.getChild('AttributeValue') ?? attribute.getChild('UnquotedAttributeValue'));
    return [name, value.replace(/^(['"])([\s\S]*)\1$/, '$2').trim().toLowerCase()];
  }));
}

export function htmlDiagnostics(source) {
  const issues = [];
  const report = (from, to, message) => {
    if (issues.length < 50) issues.push({ from, to, message });
  };
  htmlParser.parse(source).iterate({
    enter({ name, type, from, to, node }) {
      if (issues.length >= 50) return false;
      if (type.isError) {
        report(from, to, 'HTML 标签或属性语法有误');
      } else if (name === 'MismatchedCloseTag') {
        report(from, to, 'HTML 结束标签与开始标签不匹配');
      } else if (name === 'Element') {
        const tag = node.getChild('OpenTag');
        const tagName = tag?.getChild('TagName');
        const last = node.lastChild;
        if (tagName && tag.getChild('EndTag') && last.name !== 'CloseTag' && !last.type.isError) {
          const label = textOf(source, tagName);
          if (!optionalEndTags.has(label.toLowerCase())) {
            report(tagName.from, tagName.to, `HTML 缺少 </${label}> 结束标签`);
          }
        }
      } else if (name === 'StyleText') {
        const type = attributesOf(source, node.prevSibling).get('type');
        if (type && type !== 'text/css') return;
        cssParser.parse(source.slice(from, to)).iterate({
          enter(cssNode) {
            if (cssNode.type.isError) {
              report(from + cssNode.from, from + cssNode.to, 'CSS 声明或规则语法有误');
            } else if (cssNode.name === 'Declaration' && cssNode.node.lastChild?.name === ':' &&
                cssNode.node.getChild('PropertyName')) {
              report(from + cssNode.from, from + cssNode.to, 'CSS 属性缺少值');
            }
          }
        });
      } else if (name === 'ScriptText') {
        const attributes = attributesOf(source, node.prevSibling);
        const type = attributes.get('type')?.split(';', 1)[0].trim();
        if (attributes.has('src') || (type && type !== 'module' && !javascriptType.test(type))) return;
        try {
          parseScript(source.slice(from, to), { ecmaVersion: 'latest', sourceType: type === 'module' ? 'module' : 'script' });
        } catch (error) {
          const position = from + (error.pos ?? 0);
          const message = error instanceof SyntaxError ? error.message.replace(/ \(\d+:\d+\)$/, '') : '脚本嵌套过深';
          report(position, Math.min(position + 1, to), 'JavaScript ' + message);
        }
      }
    }
  });
  return issues.sort((left, right) => left.from - right.from);
}

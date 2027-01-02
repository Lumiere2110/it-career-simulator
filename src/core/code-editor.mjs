// コードの入力欄。行番号、色分け、字下げ、検索と置換、エラー行への移動。日本語入力の途中では、キーの働きを変えない。
const WORDS = 'break case catch const continue default do else finally for function if in let new of return switch throw try typeof while true false null undefined'.split(' ');
const TOKENS = new RegExp(String.raw`(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^'\\\n]|\\.)*'?|"(?:[^"\\\n]|\\.)*"?|\x60(?:[^\x60\\]|\\.)*\x60?)|(\b\d[\d_]*(?:\.\d+)?\b)|(\b(?:${WORDS.join('|')})\b)|(^<{7}.*$|^={7}$|^>{7}.*$)`, 'gm');
const SQL_WORDS = 'select from where group by having order limit offset join left right inner outer cross on using as distinct and or not in is null like between exists case when then else end union all except intersect with insert into values update set delete create table view index unique trigger alter add column rename to drop primary key foreign references check default constraint cascade restrict begin commit rollback savepoint release explain query plan over partition rows range asc desc returning if for'.split(' ');
const SQL_TOKENS = new RegExp(String.raw`(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^']|'')*'?|"[^"\n]*"?)|(\b\d[\d.]*\b)|(\b(?:${SQL_WORDS.join('|')})\b)`, 'gmi');
const KINDS = ['comment', 'text', 'number', 'word', 'conflict'];

export function createEditor(parent, { node, button, label, value, lines = 18, plain = false, tools = true, language = 'js' }) {
  const frame = node(parent, 'div');
  frame.className = 'code-frame';
  const gutter = node(frame, 'div');
  gutter.className = 'code-gutter';
  gutter.setAttribute('aria-hidden', 'true');
  const body = node(frame, 'div');
  body.className = 'code-body';
  const paint = node(body, 'pre');
  paint.className = 'code-paint';
  paint.setAttribute('aria-hidden', 'true');
  const area = node(body, 'textarea');
  area.className = 'code-area';
  area.setAttribute('aria-label', label);
  area.spellcheck = false;
  area.wrap = 'off';
  area.autocapitalize = 'off';
  area.rows = lines;
  area.value = value;
  area.title = 'Tab で字下げ。Tab で次の部品へ移るときは、先に Esc を押します。';
  let marked = null;
  let changed = () => {};

  function colour() {
    const text = area.value;
    paint.replaceChildren();
    if (plain || text.length > 60_000) paint.textContent = text + '\n';
    else {
      let at = 0;
      for (const match of text.matchAll(language === 'sql' ? SQL_TOKENS : TOKENS)) {
        if (match.index > at) paint.append(text.slice(at, match.index));
        const part = node(paint, 'span', match[0]);
        part.className = 'code-' + KINDS[match.slice(1).findIndex(item => item !== undefined)];
        at = match.index + match[0].length;
      }
      paint.append(text.slice(at) + '\n');
    }
    const count = text.split('\n').length;
    if (gutter.childElementCount !== count) gutter.replaceChildren(...Array.from({ length: count }, (_, i) => { const item = document.createElement('span'); item.textContent = i + 1; return item; }));
    [...gutter.children].forEach((item, i) => { item.className = i + 1 === marked ? 'bad' : ''; });
  }
  const scroll = () => { paint.scrollTop = area.scrollTop; paint.scrollLeft = area.scrollLeft; gutter.scrollTop = area.scrollTop; };
  // 元に戻す（Ctrl+Z）が効くように、できるだけブラウザーの入力として入れる。
  function insert(text) {
    area.focus();
    if (!document.execCommand('insertText', false, text)) { area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end'); area.dispatchEvent(new Event('input', { bubbles: true })); }
  }
  let leave = false;
  area.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { leave = true; return; }
    if (event.key === 'Tab' && !leave && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      const from = area.value.lastIndexOf('\n', area.selectionStart - 1) + 1;
      if (event.shiftKey || area.value.slice(area.selectionStart, area.selectionEnd).includes('\n')) {
        const block = area.value.slice(from, area.selectionEnd);
        const next = block.split('\n').map(line => event.shiftKey ? line.replace(/^ {1,2}/, '') : '  ' + line).join('\n');
        area.setSelectionRange(from, area.selectionEnd);
        insert(next);
        area.setSelectionRange(from, from + next.length);
      } else insert('  ');
    } else if (event.key === 'Enter' && !event.ctrlKey && !event.shiftKey) {
      const before = area.value.slice(area.value.lastIndexOf('\n', area.selectionStart - 1) + 1, area.selectionStart);
      const indent = /^ */.exec(before)[0] + (/[{[(]\s*$/.test(before) ? '  ' : '');
      if (indent) { event.preventDefault(); insert('\n' + indent); }
    }
    leave = false;
  });
  area.addEventListener('input', () => { marked = null; colour(); changed(); });
  area.addEventListener('scroll', scroll);

  const editor = {
    element: area,
    value: () => area.value,
    set(text) { area.value = text; marked = null; colour(); },
    onChange(handler) { changed = handler; },
    mark(line) { marked = line; colour(); },
    goto(line) {
      const rows = area.value.split('\n');
      const from = rows.slice(0, line - 1).reduce((sum, row) => sum + row.length + 1, 0);
      marked = line;
      colour();
      area.focus();
      area.setSelectionRange(from, from + (rows[line - 1]?.length ?? 0));
      area.scrollTop = Math.max(0, (line - 4) * parseFloat(getComputedStyle(area).lineHeight));
      scroll();
    },
  };
  if (tools) {
    const bar = node(parent, 'details');
    bar.className = 'code-find';
    node(bar, 'summary', '検索と置換');
    const find = node(node(bar, 'label', '探す文字 '), 'input');
    const swap = node(node(bar, 'label', '置き換える文字 '), 'input');
    const note = node(bar, 'span');
    note.setAttribute('role', 'status');
    button(bar, '次を探す', () => {
      if (!find.value) return;
      const at = area.value.indexOf(find.value, area.selectionEnd);
      const found = at >= 0 ? at : area.value.indexOf(find.value);
      note.textContent = found < 0 ? '見つかりません。' : `${area.value.split(find.value).length - 1} か所あります。`;
      if (found < 0) return;
      editor.goto(area.value.slice(0, found).split('\n').length);
      marked = null;
      area.setSelectionRange(found, found + find.value.length);
    });
    button(bar, 'すべて置き換える', () => {
      if (!find.value) return;
      const count = area.value.split(find.value).length - 1;
      if (count) { const next = area.value.replaceAll(find.value, () => swap.value); area.setSelectionRange(0, area.value.length); insert(next); }
      note.textContent = count ? `${count} か所を置き換えました。Ctrl+Z で戻せます。` : '見つかりません。';
    });
  }
  colour();
  return editor;
}

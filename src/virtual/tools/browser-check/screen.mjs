// 研修を画面の操作で確かめるための、共通の部品。画面は確認専用で、ゲームの画面ではない（ゲームの画面は Antigravity と Codex が作る）。
const LABELS = { next: '次へ', skip: '飛ばす', hint: 'ヒント', restart: 'やり直す', check: '動作確認', submit: '提出', review: 'レビューを受ける' };

// 文字は必ず textContent で入れる。
export const add = (parent, tag, text = '', props = {}) => { const node = Object.assign(document.createElement(tag), props); node.textContent = text; parent.append(node); return node; };
export const field = (parent, label, tag, props) => add(add(parent, 'label', label + ' '), tag, '', props);

// 研修を1つの画面にする。body が、作業の欄を足す。save には、操作のたびに保存データ（JSON）が渡る。
function mount(root, { create, title, body }, saved, save) {
  const lesson = create();
  let state = saved ? JSON.parse(saved) : lesson.create();
  if (!lesson.valid(state)) throw new Error('INVALID_SAVE');
  let result = null;
  const act = async action => {
    result = await lesson.act(state, action);
    ({ state } = result);
    save(JSON.stringify(state));
    draw();
    root.dispatchEvent(new Event('drawn'));
  };
  function draw() {
    root.replaceChildren();
    const view = lesson.view(state);
    const training = ['demo', 'guided'].includes(view.stage);
    add(root, 'h2', title(training), { id: 'title' });
    add(root, 'p', view.stage, { id: 'stage' });
    add(root, 'p', view.prompt ?? '', { id: 'prompt' });
    const say = add(root, 'div', '', { id: 'say' });
    say.setAttribute('aria-live', 'polite');
    for (const text of (result?.events ?? []).map(item => item.text).filter(Boolean)) add(say, 'p', text);
    for (const name of view.actions.filter(item => item !== 'operate')) add(root, 'button', LABELS[name], { type: 'button', onclick: () => act({ type: name }) });
    body(root, { state, result, training, working: view.actions.includes('operate'), operate: (name, ...args) => act({ type: 'operate', name, args }) });
  }
  draw();
}

// 利用者にできる操作だけを行う。
export function drive(screen) {
  let saved = null;
  let root;
  const find = name => { const node = root.querySelector(`[name="${name}"]`); if (!node) throw new Error(`${name} の欄がありません`); return node; };
  const button = text => [...root.querySelectorAll('button')].find(node => node.textContent === text);
  const show = id => root.querySelector('#' + id).textContent;
  return {
    get root() { return root; }, find, button, show,
    // 画面を作り直す。2回目からは、保存したデータの続きになる。
    open() { root?.remove(); root = add(document.body, 'section'); mount(root, screen, saved, text => { saved = text; }); },
    close() { root?.remove(); },
    type(name, text) { const node = find(name); node.focus(); node.value = text; node.dispatchEvent(new Event('input', { bubbles: true })); },
    key(name, key) { find(name).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); },
    select(name, value) { const node = find(name); node.value = value; if (node.value !== value) throw new Error(`${value} を選べません`); node.dispatchEvent(new Event('change', { bubbles: true })); },
    async press(text) {
      const target = button(text);
      if (!target) throw new Error(`「${text}」のボタンがありません`);
      const drawn = new Promise((resolve, reject) => { root.addEventListener('drawn', resolve, { once: true }); setTimeout(() => reject(new Error(`「${text}」の後、画面が変わりません`)), 3000); });
      target.click();
      await drawn;
    },
    says(pattern, id = 'say') { if (!pattern.test(show(id))) throw new Error(`${pattern} が表示されません: ${show(id).slice(0, 200)}`); },
  };
}

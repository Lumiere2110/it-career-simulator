// CT-10 の補助演習を、画面の操作で確かめる。ここの画面は確認専用で、ゲームの画面ではない（ゲームの画面は Antigravity と Codex が作る）。
// 研修が返すデータだけで画面を作れること、利用者にできる操作（入力、選択、ボタン）だけで合格まで進めることを調べる。
import { incidentView } from '../../business/records.mjs';
import { LABS } from '../../training/labs.mjs';
import { recordsKind } from '../../training/lesson-records.mjs';
import { createLesson } from '../../training/lesson.mjs';
import { confirmed, PRIMERS } from '../../training/primer.mjs';

const LAB = LABS['CT-10-LAB'];
const LABELS = { next: '次へ', skip: '飛ばす', hint: 'ヒント', restart: 'やり直す', check: '動作確認', submit: '提出', review: 'レビューを受ける' };
const add = (parent, tag, text = '', props = {}) => { const node = Object.assign(document.createElement(tag), props); node.textContent = text; parent.append(node); return node; };

// 研修を1つの画面にする。save には、操作のたびに保存データ（JSON）が渡る。
function mount(root, saved, save) {
  const lesson = createLesson({ ...LAB, kinds: { 'virtual.records': recordsKind }, primer: PRIMERS['CT-10-LAB'], confirmed });
  let state = saved ? JSON.parse(saved) : lesson.create();
  if (!lesson.valid(state)) throw new Error('INVALID_SAVE');
  let messages = [];
  const act = async action => {
    const result = await lesson.act(state, action);
    state = result.state;
    messages = result.events.map(item => item.text).filter(Boolean);
    save(JSON.stringify(state));
    draw();
    root.dispatchEvent(new Event('drawn'));
  };
  function draw() {
    root.replaceChildren();
    const view = lesson.view(state);
    const training = ['demo', 'guided'].includes(view.stage);
    const definition = training ? LAB.task.lesson.practice : LAB.cases.definition;
    const report = incidentView(JSON.parse(training ? state.practice : state.work), definition, definition.incidents[0].id);
    add(root, 'h2', report.title, { id: 'title' });
    add(root, 'p', view.stage, { id: 'stage' });
    add(root, 'p', view.prompt ?? '', { id: 'prompt' });
    const say = add(root, 'div', '', { id: 'say' });
    say.setAttribute('aria-live', 'polite');
    for (const text of messages) add(say, 'p', text);
    for (const name of view.actions.filter(item => item !== 'operate')) add(root, 'button', LABELS[name], { type: 'button', onclick: () => act({ type: name }) });
    const list = add(root, 'ul', '', { id: 'findings' });
    for (const item of report.findings) add(list, 'li', item.text);
    if (!view.actions.includes('operate')) return;

    const label = (parent, text) => add(parent, 'label', text + ' ');
    const input = (name, text, value = '') => add(label(root, text), 'input', '', { name, value });
    const choose = (name, text, options, value) => { const select = add(label(root, text), 'select', '', { name }); for (const [id, title] of [['', '選んでください'], ...options]) add(select, 'option', title, { value: id }); select.value = value ?? ''; return select; };
    const button = (text, action) => add(root, 'button', text, { type: 'button', onclick: () => { const { type, ...extra } = action(); act({ type: 'operate', name: 'act', args: [{ type: 'incident.' + type, ...extra }] }); } });
    const finding = input('finding', '分かった事実');
    const source = choose('source', '元の記録', report.evidenceList.map(item => [item.id, item.title]));
    button('事実を残す', () => ({ type: 'finding', text: finding.value, ...(source.value && { evidence: source.value }) }));
    const temporary = input('temporary', '暫定対応', report.temporary?.text);
    button('暫定対応を記録', () => ({ type: 'mitigate', text: temporary.value }));
    const cause = choose('cause', '原因', report.causes.map(item => [item.id, item.text]), report.cause);
    const boxes = report.evidenceList.map(item => add(label(root, item.title), 'input', '', { type: 'checkbox', name: 'evidence', value: item.id, checked: report.evidence.includes(item.id) }));
    button('原因を決める', () => ({ type: 'cause', cause: cause.value, evidence: boxes.filter(box => box.checked).map(box => box.value) }));
    const permanent = input('permanent', '恒久対応', report.permanent?.text);
    const recovery = input('recovery', '復旧確認', report.recovery?.text);
    button('解決にする', () => ({ type: 'resolve', text: permanent.value, recovery: recovery.value }));
    const prevention = input('prevention', '再発防止', report.prevention?.text);
    button('報告を閉じる', () => ({ type: 'close', prevention: prevention.value }));
    // 解決や終了の後は、これがないと直せない。
    if (['mitigated', 'resolved', 'closed'].includes(report.status)) button('再調査に戻す', () => ({ type: 'reopen' }));
  }
  draw();
}

export async function checkRecordsScreen({ check, expect }) {
  let saved = null;
  let root;
  const open = () => { root?.remove(); root = add(document.body, 'section'); mount(root, saved, text => { saved = text; }); };
  const show = id => root.querySelector('#' + id).textContent;
  const field = name => { const node = root.querySelector(`[name="${name}"]`); if (!node) throw new Error(`${name} の欄がありません`); return node; };
  const type = (name, text) => { const node = field(name); node.focus(); node.value = text; node.dispatchEvent(new Event('input', { bubbles: true })); };
  const select = (name, value) => { const node = field(name); node.value = value; if (node.value !== value) throw new Error(`${value} を選べません`); node.dispatchEvent(new Event('change', { bubbles: true })); };
  const evidence = ids => { for (const box of root.querySelectorAll('[name="evidence"]')) if (box.checked !== ids.includes(box.value)) box.click(); };
  const has = text => [...root.querySelectorAll('button')].find(node => node.textContent === text);
  const press = async text => {
    const button = has(text);
    if (!button) throw new Error(`「${text}」のボタンがありません`);
    const drawn = new Promise((resolve, reject) => { root.addEventListener('drawn', resolve, { once: true }); setTimeout(() => reject(new Error(`「${text}」の後、画面が変わりません`)), 3000); });
    button.click();
    await drawn;
  };
  const says = pattern => { if (!pattern.test(show('say'))) throw new Error(`${pattern} が表示されません: ${show('say').slice(0, 200)}`); };
  const cause = async (id, ids) => { select('cause', id); evidence(ids); await press('原因を決める'); };
  const resolve = async (text, recovery) => { type('permanent', text); type('recovery', recovery); await press('解決にする'); };
  const close = async text => { type('prevention', text); await press('報告を閉じる'); };

  await check('CT-10 の補助演習（確認用の画面）: 実演と誘導を、入力とボタンで進める', async () => {
    open();
    expect([show('stage'), show('title')], ['demo', '朝、印刷ができなかった']);
    await press('次へ');
    expect([show('stage'), show('findings')], ['demo', 'プリンターの LAN のランプが消えている'], '先輩の操作が画面に出る');
    for (let i = 1; i < LAB.task.lesson.demo.length; i += 1) await press('次へ');
    expect([show('stage'), show('findings')], ['guided', ''], '誘導は、白紙の報告書から始まる');
    await cause('paper', ['lamp']);
    says(/記録はないね/);
    await cause('cable', ['move', 'lamp']);
    await resolve('線を差し直した', '総務の PC から印刷できた');
    await close('移した後の試し刷りを手順に加える');
    expect([show('stage'), show('title'), show('findings')], ['solo', '問い合わせ画面で画像を添付できない', '']);
  });
  await check('CT-10 の補助演習（確認用の画面）: 差し戻しの後、再調査に戻して合格する', async () => {
    await press('動作確認');
    says(/暫定対応、原因/);
    await press('原因を決める');
    says(/記録を1つ以上/);
    const html = '<img src=x onerror=alert(1)> 413 が31件';
    type('finding', html); select('source', 'error'); await press('事実を残す');
    expect([show('findings'), root.querySelectorAll('img').length], [html, 0], '入力した文字は、HTML として扱わない');
    type('temporary', '前の設定に戻した'); await press('暫定対応を記録');
    await cause('disk-full', ['error', 'mail']);
    await resolve('上限を 5MB に直した', '4MB の画像を付けて送れた');
    await close('設定の単位を、反映の前に検査する');
    await press('動作確認');
    says(/全部の欄が埋まっている/);
    await press('提出');
    await press('レビューを受ける');
    expect(show('stage'), 'revision');
    says(/記録を説明できません[^]*関係のない記録/);
    // 画面を閉じ、保存したデータから開き直しても、続きから直せる。
    open();
    expect([show('stage'), field('permanent').value, field('cause').value], ['revision', '上限を 5MB に直した', 'disk-full']);
    await cause('limit', ['config', 'error']);
    says(/再調査に戻す/);
    await press('再調査に戻す');
    expect([field('recovery').value, Boolean(has('再調査に戻す'))], ['4MB の画像を付けて送れた', false]);
    await cause('limit', ['config', 'error']);
    await press('提出');
    await press('レビューを受ける');
    expect([show('stage'), show('say'), root.querySelectorAll('button, input, select').length], ['approved', LAB.task.review.approved, 0]);
  });
  root?.remove();
}

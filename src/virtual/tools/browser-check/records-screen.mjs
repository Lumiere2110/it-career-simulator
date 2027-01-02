// CT-10 の補助演習を、画面の操作で確かめる。ここの画面は確認専用で、ゲームの画面ではない（ゲームの画面は Antigravity と Codex が作る）。
// 研修が返すデータだけで画面を作れること、利用者にできる操作（入力、選択、ボタン）だけで合格まで進めることを調べる。
import { incidentView } from '../../business/records.mjs';
import { LABS } from '../../training/labs.mjs';
import { recordsKind } from '../../training/lesson-records.mjs';
import { createLesson } from '../../training/lesson.mjs';
import { confirmed, PRIMERS } from '../../training/primer.mjs';
import { add, drive, field } from './screen.mjs';

const LAB = LABS['CT-10-LAB'];
const definitionOf = training => training ? LAB.task.lesson.practice : LAB.cases.definition;
const SCREEN = {
  create: () => createLesson({ ...LAB, kinds: { 'virtual.records': recordsKind }, primer: PRIMERS['CT-10-LAB'], confirmed }),
  title: training => definitionOf(training).incidents[0].title,
  body(root, { state, training, working, operate }) {
    const definition = definitionOf(training);
    const report = incidentView(JSON.parse(training ? state.practice : state.work), definition, definition.incidents[0].id);
    const list = add(root, 'ul', '', { id: 'findings' });
    for (const item of report.findings) add(list, 'li', item.text);
    if (!working) return;

    const input = (name, text, value = '') => field(root, text, 'input', { name, value });
    const choose = (name, text, options, value) => { const select = field(root, text, 'select', { name }); for (const [id, title] of [['', '選んでください'], ...options]) add(select, 'option', title, { value: id }); select.value = value ?? ''; return select; };
    const button = (text, action) => add(root, 'button', text, { type: 'button', onclick: () => { const { type, ...extra } = action(); operate('act', { type: 'incident.' + type, ...extra }); } });
    const finding = input('finding', '分かった事実');
    const source = choose('source', '元の記録', report.evidenceList.map(item => [item.id, item.title]));
    button('事実を残す', () => ({ type: 'finding', text: finding.value, ...(source.value && { evidence: source.value }) }));
    const temporary = input('temporary', '暫定対応', report.temporary?.text);
    button('暫定対応を記録', () => ({ type: 'mitigate', text: temporary.value }));
    const cause = choose('cause', '原因', report.causes.map(item => [item.id, item.text]), report.cause);
    const boxes = report.evidenceList.map(item => field(root, item.title, 'input', { type: 'checkbox', name: 'evidence', value: item.id, checked: report.evidence.includes(item.id) }));
    button('原因を決める', () => ({ type: 'cause', cause: cause.value, evidence: boxes.filter(box => box.checked).map(box => box.value) }));
    const permanent = input('permanent', '恒久対応', report.permanent?.text);
    const recovery = input('recovery', '復旧確認', report.recovery?.text);
    button('解決にする', () => ({ type: 'resolve', text: permanent.value, recovery: recovery.value }));
    const prevention = input('prevention', '再発防止', report.prevention?.text);
    button('報告を閉じる', () => ({ type: 'close', prevention: prevention.value }));
    // 解決や終了の後は、これがないと直せない。
    if (['mitigated', 'resolved', 'closed'].includes(report.status)) button('再調査に戻す', () => ({ type: 'reopen' }));
  },
};

export async function checkRecordsScreen({ check, expect }) {
  const ui = drive(SCREEN);
  const { open, close: end, show, find, type, select, press, says } = ui;
  const evidence = ids => { for (const box of ui.root.querySelectorAll('[name="evidence"]')) if (box.checked !== ids.includes(box.value)) box.click(); };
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
    expect([show('findings'), ui.root.querySelectorAll('img').length], [html, 0], '入力した文字は、HTML として扱わない');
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
    expect([show('stage'), find('permanent').value, find('cause').value], ['revision', '上限を 5MB に直した', 'disk-full']);
    await cause('limit', ['config', 'error']);
    says(/再調査に戻す/);
    await press('再調査に戻す');
    expect([find('recovery').value, Boolean(ui.button('再調査に戻す'))], ['4MB の画像を付けて送れた', false]);
    await cause('limit', ['config', 'error']);
    await press('提出');
    await press('レビューを受ける');
    expect([show('stage'), show('say'), ui.root.querySelectorAll('button, input, select').length], ['approved', LAB.task.review.approved, 0]);
  });
  end();
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCatalog } from './support/catalog.mjs';
import { ANSWERS } from './support/code-answers.mjs';
import { available, checkWorkspace, createGame, curriculumFor, dispatch, restore, scopedTasks, serialize } from '../src/core/game.mjs';
import { codePath } from '../src/programmer/code/workspace.mjs';

const catalog = await buildCatalog();
const pack = catalog.practical;
function play(setup = () => {}) {
  let state = createGame({ mode: 'player', pack: catalog });
  setup(state);
  const act = (type, extra = {}, code = 'OK') => {
    const result = dispatch(state, { type, ...extra, expectedRevision: state.revision }, catalog);
    assert.equal(result.code, code, `${type} ${JSON.stringify(extra).slice(0, 200)}`);
    state = result.state;
    return result;
  };
  return { act, get state() { return state; }, reload() { state = restore(serialize(state), catalog); } };
}

test('新しいゲームは実際に操作する教材を使い、希望職種と案内の記録を保存できる', () => {
  const game = play();
  assert.equal(game.state.programmerCurriculum, 3);
  assert.equal(curriculumFor(game.state, catalog), pack);
  game.act('setGoal', { role: 'programmer' });
  game.act('setGoal', { role: 'boss' }, 'INVALID_ROLE');
  game.act('tour', { place: pack.tour[0].id });
  game.reload();
  assert.equal(game.state.goal, 'programmer');
  assert.equal(game.state.role, null);
  const broken = JSON.parse(serialize(game.state));
  broken.state.tour = ['nowhere'];
  assert.throws(() => restore(JSON.stringify(broken), catalog), /INVALID_SAVE/);
});

test('実演、練習、導入、振り返りは、提出する作業を変えない', async () => {
  for (const [id, lesson] of pack.practice) {
    const frames = await lesson.frames();
    assert.ok(frames.length >= 2, id);
    for (const frame of frames) assert.ok(frame.text, id + JSON.stringify(frame));
    assert.ok(lesson.valid(lesson.create()), id);
  }
  const lesson = pack.practice.get('CT-03');
  const game = play(state => { state.phase = 'common'; state.attempts['CT-02'] = { status: 'approved', workspace: '', virtualState: pack.workspace.get('CT-02').create(), guidance: 0, dialogue: [], snapshots: [], submissions: 1, report: { passed: true } }; });
  game.act('start', { taskId: 'CT-03' });
  const before = game.state.attempts['CT-03'].virtualState;
  game.act('study', { taskId: 'CT-03', page: 2 });
  game.act('study', { taskId: 'CT-03', page: 99 }, 'INVALID_ACTION');
  let practice = lesson.create();
  practice = (await lesson.act(practice, { type: 'skip' })).state;
  const bad = await lesson.act(practice, { type: 'code', text: 'function add(input) { return input.a - input.b; }', run: true });
  assert.equal(bad.state.step, 0);
  practice = (await lesson.act(bad.state, { type: 'code', text: 'function add(input) { return input.a + input.b; }', run: true })).state;
  assert.equal(practice.step, 1);
  game.act('updatePractice', { taskId: 'CT-03', practice });
  game.reload();
  assert.deepEqual(game.state.attempts['CT-03'].practice, practice);
  assert.equal(game.state.attempts['CT-03'].virtualState, before);
});

test('CT-05 と CT-07 の実演は、写しの構成で本当に動く', async () => {
  const shown = async id => (await pack.practice.get(id).frames()).map(frame => frame.output);
  const five = await shown('CT-05');
  assert.notEqual(five[0], five[3]);
  assert.notEqual(five[4], five[6]);
  const seven = await shown('CT-07');
  assert.notEqual(seven[1], seven[4]);
  assert.equal(seven[0], seven[5]);
});

test('報告書は、推奨の選択肢の有無では不合格にならず、不適切な選択では差し戻される', () => {
  for (const [id, form] of pack.forms) {
    const right = Object.fromEntries(form.fields.map(field => [field.id, field.type === 'one' ? field.right[0] : field.need]));
    assert.ok(form.evaluate(JSON.stringify(right)).passed, id);
    const all = Object.fromEntries(form.fields.map(field => [field.id, field.type === 'one' ? field.right[0] : field.options.map(([value]) => value).filter(value => !(field.avoid ?? []).includes(value))]));
    assert.ok(form.evaluate(JSON.stringify(all)).passed, id);
    assert.ok(!form.evaluate('{}').passed);
    for (const field of form.fields) for (const [value] of field.options) {
      if (field.type === 'one' ? field.right.includes(value) : !field.avoid?.includes(value)) continue;
      const wrong = { ...right, [field.id]: field.type === 'one' ? value : [...field.need, value] };
      assert.ok(!form.evaluate(JSON.stringify(wrong)).passed, `${id} ${field.id} ${value}`);
    }
    for (const text of ['', '[]', '{"x":"y"}', '{"__proto__":1}']) assert.ok(!form.evaluate(text).passed);
  }
});

test('プログラマーは、部門別研修から PG-15 まで、誤答と再提出と読み込み直しを挟んで進める', () => {
  const game = play(state => { state.phase = 'specialty'; state.role = 'programmer'; });
  const form = pack.forms.get('PG-D01');
  game.act('start', { taskId: 'PG-S01' }, 'TASK_LOCKED');
  game.act('start', { taskId: 'PG-D01' });
  game.act('edit', { taskId: 'PG-D01', text: JSON.stringify(Object.fromEntries(form.fields.map(field => [field.id, field.type === 'one' ? field.right[0] : field.need]))) });
  game.act('submit', { taskId: 'PG-D01' });
  game.act('review', { taskId: 'PG-D01' });
  const work = id => {
    const spec = pack.code.get(id).spec;
    const run = line => game.act('command', { taskId: id, line });
    const write = source => game.act('writeVirtualFile', { taskId: id, path: codePath(spec), text: source + '\n' });
    game.act('start', { taskId: id });
    if (spec.conflict) run('git merge main');
    write(ANSWERS[id].wrong[0]);
    run('git add .');
    run("git commit -m '途中'");
    game.act('submit', { taskId: id });
    game.act('review', { taskId: id });
    assert.equal(game.state.attempts[id].status, 'revision', id);
    game.reload();
    write(ANSWERS[id].right[0]);
    assert.ok(checkWorkspace(pack.tasks.find(task => task.id === id), game.state.attempts[id], pack, true).passed, id);
    game.act('submit', { taskId: id });
    game.act('review', { taskId: id });
    assert.equal(game.state.attempts[id].status, 'revision', id + ' はコミットなしでは通らない');
    run('git add .');
    run("git commit -m '修正'");
    game.act('submit', { taskId: id });
    game.act('review', { taskId: id });
    assert.equal(game.state.attempts[id].status, 'approved', id + game.state.attempts[id].report.comments);
    game.reload();
  };
  work('PG-S01');
  game.act('reflect', { taskId: 'PG-S01', answer: 0 });
  game.act('advance');
  const ids = Array.from({ length: 15 }, (_, i) => 'PG-' + String(i + 1).padStart(2, '0'));
  for (const [i, id] of ids.entries()) {
    for (const later of ids.slice(i + 1)) assert.ok(!available(game.state, pack.tasks.find(task => task.id === later), catalog), later);
    work(id);
  }
  assert.ok(serialize(game.state).length < 1_500_000, String(serialize(game.state).length));
});

test('前の版のセーブは、元の教材のまま読める', () => {
  const state = createGame({ mode: 'player', pack: catalog });
  state.programmerCurriculum = 2;
  state.phase = 'work';
  state.role = 'programmer';
  const loaded = restore(serialize(state), catalog);
  assert.equal(curriculumFor(loaded, catalog), catalog.programmerRevision);
  assert.equal(scopedTasks(loaded, catalog).find(task => task.id === 'PG-02').evaluator, 'fee');
});

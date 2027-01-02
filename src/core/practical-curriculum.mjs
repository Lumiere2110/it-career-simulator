// 新しいゲームで使う教材（programmerCurriculum: 3）。業務の ID は変えず、中身だけを実際に操作する形にする。
// 前の版（1・2）のセーブは、そのときの教材のまま続けられる。
import { CODE_LESSONS } from '../programmer/code/lessons.mjs';
import { createCodeWorkspace } from '../programmer/code/workspace.mjs';
import { STUDY as COMMON_STUDY, TOUR } from '../content/study.mjs';
import { STUDY_DB } from '../content/study-db.mjs';
import { createContinuous } from './continuous.mjs';
import { createReportForm } from './report-form.mjs';
import { createCodePractice, createStepPractice } from './step-practice.mjs';
import { createProjectWork } from './project-work.mjs';
import { createSqlTask, sqlEnvironment } from './sql-task.mjs';

const STUDY = { ...COMMON_STUDY, ...STUDY_DB };
const JOINT_PAGES = [
  { kind: 'background', text: 'ほかの職種の人たちと、1つのシステムを作る業務だよ。担当するのは自分の職種の分だけ。ほかの分は、担当者が作って、社内メールで届けてくれる。' },
  { kind: 'background', text: '資料は、書かれた時期も人も違う。食い違いを見つけたら、自分で決めずに、担当者に確かめよう。作業の途中で、変更の依頼が届くこともある。' },
  { kind: 'term', term: '結合試験', text: '別々に作った部分をつないで、全体として正しく動くかを確かめる試験。' },
];
const JOINT_REFLECTION = { question: '業務仕様書と API 仕様書の内容が違っていた。どうする？', options: ['新しそうな方に合わせて、そのまま作る', '書いた人に確かめて、決まったことを関係者に伝える', '両方に対応できるように、複雑に作る'], right: 1, why: '自分の判断で決めると、つないだときに初めて食い違いが見つかります。早く確かめて、資料も直してもらいます。' };
const careerOnly = { tracks: ['career'] };
const hints = list => list.map((text, i) => ({ mode: i === list.length - 1 ? 'independent' : 'pair', text }));

// 前からある研修（lesson.mjs）の実演を、全部の場面として取り出す。
export function withFrames(lesson) {
  if (lesson.frames) return lesson;
  return {
    ...lesson,
    async frames() {
      const frames = [];
      let state = lesson.create();
      while (lesson.view(state).stage === 'demo') {
        const result = await lesson.act(state, { type: 'next' });
        if (result.code !== 'OK') break;
        const shown = result.events.find(event => event.type === 'demo');
        frames.push({ text: result.events[0].text, command: shown?.line ?? null, output: shown ? shown.output : null, file: shown?.operate ?? null });
        state = result.state;
      }
      return frames;
    },
  };
}

function networkEnvironment(pack, id) {
  const job = pack.networkJobs.get(id);
  const start = pack.tasks.find(task => task.id === id).starter;
  return {
    start,
    set(text, changes) {
      const config = JSON.parse(text);
      for (const [device, change] of Object.entries(changes)) {
        const target = config.devices[device];
        if (change.rule) target.acl.rules.find(rule => rule.id === change.rule).enabled = change.enabled;
        else Object.assign(target, change);
      }
      return JSON.stringify(config);
    },
    command(text, line) {
      const result = job.command(text, line);
      return result.stdout ?? (result.code === 'OK' ? '' : `このコマンドは、ここでは使えません（${result.code}）。使えるコマンドは help で見られます。`);
    },
  };
}

// records は DB 業務の教材と評価ケース、engine は SQLite WASM のエンジン。
export function addPracticalCurriculum(pack, { records, engine }) {
  const from = pack.programmerRevision ?? pack;
  const workspace = new Map(from.workspace);
  const practice = new Map([...from.practice].map(([id, lesson]) => [id, withFrames(lesson)]));
  const study = new Map();
  const forms = new Map();
  const code = new Map();
  const cases = { ...from.cases };
  const changed = new Map();
  for (const lesson of CODE_LESSONS) {
    const app = createCodeWorkspace(lesson);
    workspace.set(lesson.id, app);
    practice.set(lesson.id, createCodePractice(lesson));
    code.set(lesson.id, { spec: lesson, app });
    delete cases[lesson.id];
    changed.set(lesson.id, {
      title: lesson.title, instructions: lesson.instructions, starter: '', evaluator: 'programmer.code', allowedOperations: undefined,
      guidance: hints(lesson.hints), dialogue: [],
    });
  }
  const sql = new Map(from.sql);
  const sqlWork = new Map();
  for (const task of from.tasks) {
    if (!/^(?:CT-06|DBE-\d\d)$/.test(task.id) || !records.has(task.id)) continue;
    const work = createSqlTask(task, records.get(task.id), engine);
    sqlWork.set(task.id, work);
    sql.set(task.id, work.evaluate);
    changed.set(task.id, work.task);
  }
  const joint = createProjectWork(engine);
  for (const [id, item] of joint.work) {
    if (!from.tasks.some(task => task.id === id)) continue;
    changed.set(id, item.change);
    if (item.code) { workspace.set(id, item.app); code.set(id, { spec: item.code, app: item.app }); delete cases[id]; }
    if (item.sql) { sqlWork.set(id, item.sql); sql.set(id, item.sql.evaluate); }
  }
  const tasks = [];
  for (const task of from.tasks) {
    const change = changed.get(task.id);
    const lesson = STUDY[task.id];
    let next = change ? { ...task, ...change } : task;
    if (lesson?.form) {
      forms.set(task.id, createReportForm({ fields: lesson.form }));
      delete cases[task.id];
      next = { ...task, title: lesson.title ?? task.title, instructions: lesson.instructions, starter: '{}', evaluator: 'report.form', allowedOperations: undefined, guidance: hints(lesson.guidance), dialogue: [] };
    }
    // 部門別研修は、専門研修の前に置く。
    if (/^(PG|NE|DBE)-S01$/.test(task.id)) {
      const id = task.id.replace('S01', 'D01');
      const first = STUDY[id];
      forms.set(id, createReportForm({ fields: first.form }));
      tasks.push({ id, title: first.title, role: first.role, phase: 'specialty', ...careerOnly, prerequisites: [], instructions: first.instructions, starter: '{}', evaluator: 'report.form', guidance: hints(first.guidance), dialogue: [] });
      next = { ...next, prerequisites: [id] };
    }
    tasks.push(next);
  }
  // 基本業務は番号の順に並べる。ほかの業務の位置は変えない。
  for (const pattern of [/^CT-\d\d$/, /^(?:PG|NE|DBE)-\d\d$/]) {
    const numbered = tasks.filter(task => pattern.test(task.id)).sort((a, b) => a.id < b.id ? -1 : 1);
    tasks.forEach((task, i) => { if (pattern.test(task.id)) tasks[i] = numbered.shift(); });
  }
  for (const task of tasks) if (task.title.startsWith(task.id)) tasks[tasks.indexOf(task)] = { ...task, title: task.title.slice(task.id.length).replace(/^[：:\s]+/, '') };
  for (const task of tasks) {
    const lesson = STUDY[task.id] ?? {};
    const spec = code.get(task.id)?.spec;
    const terms = lesson.terms ?? spec?.terms ?? [];
    const pages = [...(lesson.background ?? []).map(text => ({ kind: 'background', text })), ...terms.map(([term, text]) => ({ kind: 'term', term, text }))];
    if (pages.length || lesson.reflection) study.set(task.id, { pages, reflection: lesson.reflection ?? null, approved: lesson.approved ?? spec?.approved ?? null });
    else if (joint.work.has(task.id)) study.set(task.id, { pages: JOINT_PAGES, reflection: JOINT_REFLECTION, approved: joint.work.get(task.id).approved ?? null });
    if (lesson.demo) practice.set(task.id, createStepPractice(lesson, lesson.db ? sqlEnvironment(engine, lesson.db) : from.networkJobs?.has(task.id) ? networkEnvironment(from, task.id) : null));
  }
  return { ...pack, practical: { ...from, programmerRevision: undefined, projects: from.projects.map(project => joint.projects.find(item => item.id === project.id) ?? project), tasks, cases, workspace, practice, study, forms, code, sql, sqlWork, continuous: createContinuous(engine), tour: TOUR } };
}

// 承認された業務の数だけで決まる、今の段階。経験値や能力値ではない。
export const STAGES = [['新人業務', 1, 5], ['専門業務', 6, 10], ['プロ業務', 11, 15]];
export const stageOf = id => { const number = Number(/^(?:PG|NE|DBE)-(\d\d)$/.exec(id)?.[1]); return STAGES.find(([, from, to]) => number >= from && number <= to)?.[0] ?? null; };

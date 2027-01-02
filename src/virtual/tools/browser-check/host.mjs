// ブラウザーでの確認に使う、手元だけの配信。ゲーム本体に近い CSP を付ける。Node.js で作った期待値も渡す。
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname } from 'node:path';
import { createWorkspaceAdapter, evaluateSqlTask } from '../../adapter.mjs';
import { createContinuousWork } from '../../jobs/continuous.mjs';
import { createJobChecks } from '../../jobs/sql-checks.mjs';
import { DB_TEMPLATES } from '../../jobs/db/templates.mjs';
import { GIT_TEMPLATES } from '../../jobs/git/templates.mjs';
import { OS_TEMPLATES } from '../../jobs/os/templates.mjs';
import { linux } from '../../os/kernel.mjs';
import { DEFINITIONS } from '../../projects/index.mjs';
import { createProjects } from '../../projects/kit.mjs';
import { digest, play } from './jobs.mjs';
import { databaseExtension } from '../../training/evaluate-database.mjs';
import { createWasmEngine } from '../../db/engine-wasm.mjs';
import { submissions } from '../../../../test/virtual/support/submissions.mjs';

const source = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, source));
const load = (kind, id) => JSON.parse(read(`training/${kind}/${id}.json`));
const engine = await createWasmEngine({ wasm: read('db/vendor/sqlite3.wasm'), now: () => performance.now() });

// 追加実務は、シード 1 の模範解答と誤答を Node.js で動かし、その結果と比べる。
const extension = createJobChecks(engine);
const terminal = templates => templates.map(template => {
  const { task, cases, solution } = template.generate(1);
  const adapter = createWorkspaceAdapter(task, cases, { system: linux });
  return { task, cases, plays: [solution.answer, ...solution.mistakes].map(steps => { const state = play(adapter, steps); return { steps, state: digest(state), report: adapter.evaluate(state) }; }) };
});
const projects = createProjects(DEFINITIONS, { engine, system: linux });
const projectPlays = projects.list().map(({ key, steps }) => {
  const artifacts = projects.npcArtifacts(key, 1);
  return { project: key, seed: 1, steps: steps.map(step => {
    const { data: job } = projects.open(key, step.key, artifacts, 1);
    const { answer } = job.solution;
    const { data } = projects.deliver(key, step.key, artifacts, job.kind === 'sql' ? answer : play(projects.adapterFor(job), answer), 1);
    artifacts.push(data.artifact);
    return { step: step.key, answer, artifact: data.artifact.data };
  }) };
});

const GRANTS = 'CREATE ROLE order_app; CREATE ROLE report_reader; GRANT SELECT, INSERT, UPDATE ON orders TO order_app; GRANT SELECT ON customers TO order_app; GRANT SELECT ON orders TO report_reader; GRANT SELECT (customer_id, city) ON customers TO report_reader;';
const queue = createContinuousWork({ engine, seed: 'browser' });
const expected = JSON.stringify({
  work: [0, 1, 2, 3, 4, 5, 6].map(number => digest(JSON.stringify(queue.at(number)))),
  roles: { task: load('tasks', 'DBE-08'), cases: load('cases', 'DBE-08'), right: [GRANTS], wrong: [[''], [GRANTS + 'GRANT ALL ON orders TO order_app;'], [GRANTS + 'GRANT SELECT ON customers TO report_reader;']] },
  terminal: { 'OS・運用': terminal(OS_TEMPLATES), Git: terminal(GIT_TEMPLATES) },
  sqlJobs: DB_TEMPLATES.map(template => { const { cases, solution } = template.generate(1); return { cases, submissions: [solution.answer, ...solution.mistakes].map(submission => ({ submission, report: evaluateSqlTask(cases, submission, engine, false, extension) })) }; }),
  projects: projectPlays,
  sql: Object.entries(submissions).map(([id, { right, wrong }]) => {
    const cases = load('cases', id);
    return { id, cases, submissions: [...right, ...wrong.map(item => item[0])].map(submission => ({ submission, report: evaluateSqlTask(cases, submission, engine, false, databaseExtension) })) };
  }),
  training: ['CT-01', 'CT-02', 'CT-08'].map(id => ({ task: load('tasks', id), cases: load('cases', id) })),
  lesson: { task: load('tasks', 'CT-06'), cases: load('cases', 'CT-06'), answers: submissions['CT-06'].right[0] },
  workspace: { task: load('tasks', 'CT-02'), cases: load('cases', 'CT-02'), lines: ['grep ERROR /srv/app/logs/app.log > errors.txt', 'mkdir review',
    'cp /srv/app/conf/web.conf /srv/app/conf/batch/night.conf review', 'chmod u+x /srv/app/scripts/backup.sh'] },
});

const TYPES = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm' };
const served = new Set(readdirSync(source, { recursive: true }).map(name => '/src/virtual/' + name.replaceAll('\\', '/')).filter(name => extname(name) in TYPES));
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'";

let finish;
export const finished = new Promise(resolve => { finish = resolve; });
const server = createServer((request, response) => {
  const headers = { 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff' };
  if (request.method === 'POST' && request.url === '/report') {
    const chunks = [];
    request.on('data', chunk => chunks.push(chunk)).on('end', () => { response.writeHead(204).end(); finish(JSON.parse(Buffer.concat(chunks))); });
  } else if (request.url === '/expected.json') response.writeHead(200, { ...headers, 'Content-Type': 'application/json' }).end(expected);
  else if (served.has(request.url)) response.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(request.url)] }).end(read(request.url.replace('/src/virtual/', '')));
  else response.writeHead(404).end();
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

export const url = `http://127.0.0.1:${server.address().port}/src/virtual/tools/browser-check/index.html`;
export const giveUp = () => finish(null);
export const close = () => server.close();
export function show(report) {
  console.log(report.agent);
  for (const { name, passed, error, ms } of report.results) console.log(`${passed ? '成功' : '失敗'} ${name} ${ms}ms${error ? '\n     ' + error : ''}`);
  return report.results.every(item => item.passed);
}

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const routes = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/main.mjs', ['main.mjs', 'text/javascript; charset=utf-8']],
  ['/src/core/network-training.mjs', ['src/core/network-training.mjs', 'text/javascript; charset=utf-8']],
  ['/src/virtual/network.mjs', ['src/virtual/network.mjs', 'text/javascript; charset=utf-8']],
  ['/fixtures/network-lessons.json', ['fixtures/network-lessons.json', 'application/json; charset=utf-8']],
  ['/src/core/terminal.mjs', ['src/core/terminal.mjs', 'text/javascript; charset=utf-8']],
  ['/fixtures/terminal-lessons.json', ['fixtures/terminal-lessons.json', 'application/json; charset=utf-8']],
  ['/src/core/game.mjs', ['src/core/game.mjs', 'text/javascript; charset=utf-8']],
  ['/src/programmer/evaluate.mjs', ['src/programmer/evaluate.mjs', 'text/javascript; charset=utf-8']],
  ['/fixtures/foundation-pack.json', ['fixtures/foundation-pack.json', 'application/json; charset=utf-8']],
]);

routes.set('/assets/ui/desktop-ui.css', ['assets/ui/desktop-ui.css', 'text/css; charset=utf-8']);
routes.set('/assets/ui/career-office.css', ['assets/ui/career-office.css', 'text/css; charset=utf-8']);
routes.set('/assets/ui/workbench.css', ['assets/ui/workbench.css', 'text/css; charset=utf-8']);
routes.set('/assets/ui/npc-dialogues.json', ['assets/ui/npc-dialogues.json', 'application/json; charset=utf-8']);

routes.set('/assets/ui/visual-learning.css', ['assets/ui/visual-learning.css', 'text/css; charset=utf-8']);
for (const name of ['index', 'prog-variables-ref', 'algo-binary-search', 'git-branch-merge', 'os-process-memory', 'net-arp-routing', 'net-vlan-trunk', 'net-acl-return', 'net-nat-dns-dhcp', 'db-index-join']) {
  const path = 'assets/ui/visual-lessons/' + name + '.json';
  routes.set('/' + path, [path, 'application/json; charset=utf-8']);
}
routes.set('/src/ui/vendor/THREE-LICENSE.txt', ['src/ui/vendor/THREE-LICENSE.txt', 'text/plain; charset=utf-8']);
const modules = [
  'src/ui/vendor/three.core.min.mjs', 'src/ui/vendor/three.module.min.mjs',
  'src/ui/office3d/config.mjs', 'src/ui/office3d/textures.mjs', 'src/ui/office3d/models.mjs',
  'src/ui/office3d/npc.mjs', 'src/ui/office3d/audio.mjs', 'src/ui/office3d/settings-ui.mjs',
  'src/ui/visual-learning/catalog.mjs', 'src/ui/visual-learning/schema.mjs',
  'src/ui/visual-learning/engine.mjs', 'src/ui/visual-learning/renderer.mjs',
  'src/ui/career-shell.mjs', 'src/ui/office-3d.mjs', 'src/ui/window-manager.mjs', 'src/ui/mentor-demo.mjs',
  'src/core/practical-curriculum.mjs', 'src/core/report-form.mjs', 'src/core/step-practice.mjs', 'src/core/study-view.mjs', 'src/core/sql-task.mjs', 'src/core/sql-desk.mjs', 'src/core/library-view.mjs', 'src/core/continuous.mjs', 'src/core/continuous-params.mjs', 'src/content/continuous-pg.mjs', 'src/content/continuous-db.mjs', 'src/content/glossary.mjs', 'src/content/handbook.mjs', 'src/core/messages.mjs', 'src/core/project-work.mjs', 'src/content/projects.mjs', 'src/content/study-db.mjs',
  'src/core/code-editor.mjs', 'src/core/workbench.mjs', 'src/core/save-store.mjs', 'src/content/study.mjs',
  'src/programmer/code/interpreter.mjs', 'src/programmer/code/lessons.mjs', 'src/programmer/code/parser.mjs', 'src/programmer/code/pattern.mjs',
  'src/programmer/code/run.mjs', 'src/programmer/code/tools.mjs', 'src/programmer/code/workspace.mjs',
  'src/core/advanced-dbe.mjs', 'src/core/trial-curriculum.mjs', 'src/programmer/career-rules.mjs', 'src/network/generator.mjs', 'src/core/network-career.mjs', 'src/network/cli-adapter.mjs', 'src/network/ipv4.mjs',
  'src/network/model.mjs', 'src/network/simulator.mjs', 'src/network/jobs/index.mjs',
  'src/network/jobs/advanced-jobs.mjs', 'src/network/jobs/common-training.mjs',
  'src/network/jobs/pilot-jobs.mjs', 'src/network/jobs/project-network.mjs',
  'src/core/virtual-pack.mjs', 'src/core/ct-practice.mjs', 'src/core/dbe-plans.mjs', 'src/virtual/adapter.mjs', 'src/virtual/runtime.mjs',
  'src/virtual/commands.mjs', 'src/virtual/conditions.mjs', 'src/virtual/fs.mjs',
  'src/virtual/git.mjs', 'src/virtual/lexer.mjs', 'src/virtual/pattern.mjs',
  'src/virtual/save.mjs', 'src/virtual/textdiff.mjs', 'src/virtual/training/evaluate.mjs',
  'src/virtual/db/compare.mjs', 'src/virtual/db/database.mjs',
  'src/virtual/db/er.mjs', 'src/virtual/db/locks.mjs', 'src/virtual/db/engine-wasm.mjs',
  'src/virtual/db/vendor/sqlite3.mjs', 'src/virtual/training/evaluate-database.mjs', 'src/virtual/training/lesson.mjs', 'src/virtual/training/advice.mjs',
  'src/virtual/db/engine-sqljs.mjs', 'src/virtual/db/statements.mjs',
  // 自主練習（src/core/practice-lab.mjs）と、その Worker
  'src/core/practice-lab.mjs', 'src/virtual/browser/practice-worker.mjs', 'src/virtual/browser/sql-client.mjs',
  'src/virtual/browser/workbench-worker.mjs', 'src/virtual/business/records.mjs', 'src/virtual/completion.mjs',
  'src/virtual/db/catalog.mjs', 'src/virtual/db/csv.mjs', 'src/virtual/db/design.mjs', 'src/virtual/db/diagnose.mjs',
  'src/virtual/db/impact.mjs', 'src/virtual/db/roles.mjs', 'src/virtual/db/workbench.mjs',
  'src/virtual/evaluators.mjs', 'src/virtual/jobs/continuous.mjs', 'src/virtual/jobs/db/changes.mjs',
  'src/virtual/jobs/db/queries.mjs', 'src/virtual/jobs/db/repairs.mjs', 'src/virtual/jobs/db/templates.mjs',
  'src/virtual/jobs/git/templates.mjs', 'src/virtual/jobs/index.mjs', 'src/virtual/jobs/kit.mjs',
  'src/virtual/jobs/os/templates.mjs', 'src/virtual/jobs/sql-checks.mjs', 'src/virtual/jobs/workspace.mjs',
  'src/virtual/os/accounts.mjs', 'src/virtual/os/archive.mjs', 'src/virtual/os/awk.mjs', 'src/virtual/os/budget.mjs',
  'src/virtual/os/encoding-tools.mjs', 'src/virtual/os/file-tools.mjs', 'src/virtual/os/kernel.mjs',
  'src/virtual/os/machine.mjs', 'src/virtual/os/manual.mjs', 'src/virtual/os/options.mjs', 'src/virtual/os/regex.mjs',
  'src/virtual/os/sed.mjs', 'src/virtual/os/shell.mjs', 'src/virtual/os/syntax.mjs',
  'src/virtual/os/system-tools.mjs', 'src/virtual/os/text-tools.mjs', 'src/virtual/os/time.mjs',
  'src/virtual/projects/database.mjs', 'src/virtual/projects/index.mjs', 'src/virtual/projects/kit.mjs',
  'src/virtual/projects/operations.mjs', 'src/virtual/training/briefs.mjs', 'src/virtual/training/diagnosis.mjs',
  'src/virtual/training/evaluate-postgres.mjs',
];
for (const file of modules) routes.set('/' + file, [file, 'text/javascript; charset=utf-8']);
for (const id of ['CT-01', 'CT-02', 'CT-06', 'CT-08', 'DBE-01', 'DBE-02', 'DBE-03', 'DBE-04', 'DBE-05', 'DBE-06', 'DBE-07', 'DBE-09', 'DBE-10', 'DBE-11', 'DBE-12', 'DBE-13', 'DBE-14', 'DBE-15']) {
  for (const kind of ['tasks', 'cases']) {
    const file = 'src/virtual/training/' + kind + '/' + id + '.json';
    routes.set('/' + file, [file, 'application/json; charset=utf-8']);
  }
}
routes.set('/fixtures/programmer-curriculum.json', ['fixtures/programmer-curriculum.json', 'application/json; charset=utf-8']);
routes.set('/fixtures/trial-lessons.json', ['fixtures/trial-lessons.json', 'application/json; charset=utf-8']);
routes.set('/fixtures/dbe-variants.json', ['fixtures/dbe-variants.json', 'application/json; charset=utf-8']);
routes.set('/src/virtual/db/vendor/sqlite3.wasm', ['src/virtual/db/vendor/sqlite3.wasm', 'application/wasm']);
routes.set('/sqlite/sql-wasm.js', ['node_modules/sql.js/dist/sql-wasm.js', 'text/javascript; charset=utf-8']);
routes.set('/sqlite/sql-wasm.wasm', ['node_modules/sql.js/dist/sql-wasm.wasm', 'application/wasm']);

createServer(async (request, response) => {
  if (request.method === 'GET' && request.url === '/favicon.ico') {
    response.writeHead(204).end();
    return;
  }
  // Free-form SQL stays off unless whoever starts the server opts in (ADR-001).
  if (request.method === 'GET' && request.url === '/lab-config.json') {
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff' })
      .end(JSON.stringify({ freeSql: process.env.IT_CAREER_FREE_SQL === '1' }));
    return;
  }
  const entry = request.method === 'GET' && routes.get(request.url);
  if (!entry) { response.writeHead(404).end(); return; }
  try {
    const bytes = await readFile(new URL(entry[0], import.meta.url));
    response.writeHead(200, {
      'Content-Type': entry[1],
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
    }).end(bytes);
  } catch {
    response.writeHead(500).end();
  }
}).listen(4173, '127.0.0.1', () => process.stdout.write('http://127.0.0.1:4173/\n'));

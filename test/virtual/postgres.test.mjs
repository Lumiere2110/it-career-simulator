// DBE-08 の評価。教材用の権限モデルで必ず確かめ、PGlite（ブラウザーでも動く本物の PostgreSQL）があれば、同じ提出物で同じ結果になることも確かめる。
// PGlite はリポジトリに含めていない。使い方: PGLITE を、@electric-sql/pglite の dist/index.js の URL にして実行する。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createRoleServer } from '../../src/virtual/db/roles.mjs';
import { evaluatePostgresTask } from '../../src/virtual/training/evaluate-postgres.mjs';

const cases = JSON.parse(readFileSync(new URL('../../src/virtual/training/cases/DBE-08.json', import.meta.url), 'utf8'));
const ROLES = 'CREATE ROLE order_app; CREATE ROLE report_reader;';
const APP = 'GRANT SELECT, INSERT, UPDATE ON orders TO order_app; GRANT SELECT ON customers TO order_app;';
const READER = 'GRANT SELECT ON orders TO report_reader; GRANT SELECT (customer_id, city) ON customers TO report_reader;';

test('DBE-08：必要な権限だけのロールは合格し、多すぎても少なすぎても不合格になる（教材用のモデル）', () => check(async () => createRoleServer()));
test('DBE-08：本物の PostgreSQL でも、同じ提出物が同じ結果になる', { skip: process.env.PGLITE ? false : 'PGLITE の指定がない' }, async t => {
  const { PGlite } = await import(process.env.PGLITE);
  // 起動に時間がかかるので、1つのサーバーを毎回初期化して使う。管理者に昇格できるロールも消す。
  const server = await PGlite.create();
  t.after(() => server.close());
  const open = async () => {
    await server.exec(`DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO PUBLIC;
      DO $$ DECLARE r text; BEGIN FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('order_app', 'report_reader') LOOP
        EXECUTE 'DROP OWNED BY ' || r; EXECUTE 'DROP ROLE ' || r; END LOOP; END $$`);
    return { exec: sql => server.exec(sql), close: async () => {} };
  };
  await check(open);
});
async function check(open) {
  const evaluate = (sql, publicOnly) => evaluatePostgresTask(cases, sql, open, publicOnly);
  const right = [ROLES + APP + READER, `BEGIN; ${ROLES} GRANT ALL ON orders TO order_app; REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON orders FROM order_app; GRANT SELECT ON customers TO order_app; ${READER} COMMIT;`];
  const wrong = [['', 1], [ROLES, 1], [ROLES + READER, 1], [ROLES + APP, 1], [ROLES + APP + READER + 'GRANT ALL ON orders TO order_app;', 1],
    [ROLES + APP + READER + 'GRANT SELECT ON customers TO report_reader;', 1], [ROLES + APP + READER + 'GRANT TRUNCATE ON orders TO order_app;', 0],
    [ROLES + APP + READER + 'GRANT UPDATE ON customers TO order_app;', 0], [ROLES + APP + READER + 'GRANT CREATE ON SCHEMA public TO report_reader;', 0],
    [ROLES + APP + READER + 'ALTER ROLE order_app CREATEROLE;', 0], [ROLES + APP + READER + 'GRANT SELECT ON orders TO report_reader WITH GRANT OPTION;', 0],
    ['CREATE ROLE order_app SUPERUSER; CREATE ROLE report_reader;' + APP + READER, 1], ['BEGIN;' + ROLES + APP + READER, 1], ['CREATE ROL x', 1]];
  for (const sql of right) assert.deepEqual(await evaluate(sql), { passed: true, code: 'EVALUATED', cases: [{ id: 'sample', public: true, passed: true }], hiddenFailures: 0, comments: [] });
  for (const [sql, visible] of wrong) {
    const report = await evaluate(sql);
    assert.equal(report.passed, false, sql);
    assert.equal(report.cases[0].passed, !visible, sql);
    assert.ok(report.comments.length > 0);
  }
  assert.equal((await evaluate(ROLES + APP + READER + 'GRANT TRUNCATE ON orders TO order_app;', true)).passed, true);
}

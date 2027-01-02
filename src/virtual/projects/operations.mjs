// 障害の復旧と、運用の改善の長期プロジェクト。端末・DB・書類の工程を組み合わせる。
import { feedback as fb, insert, pad } from '../jobs/kit.mjs';
import { change, probe, sameRows } from '../jobs/db/changes.mjs';
import { both, write } from '../jobs/workspace.mjs';

const MB = 1024 ** 2;
const MIO = { name: 'mio', uid: 1000, groups: ['sudo'] };
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const shell = (run, rest = {}) => ({ kind: 'probe', run, ...rest });
const join = (...parts) => parts.map(part => part.trim().replace(/;?$/, ';')).join('\n');
const only = (...roots) => ({ kind: 'only_changed_within', roots });
const people = [{ id: 'trainee', name: 'あなた' }, { id: 'npc:lead', name: '主任' }, { id: 'npc:support', name: '問い合わせ担当' }];

// 5. DB 障害の復旧 -----------------------------------------------------
const clock = seconds => `2026-12-10 ${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
const RESTORE = `BEGIN;
UPDATE orders SET
  amount = COALESCE((SELECT c.amount FROM change_log c WHERE c.order_id = orders.id AND c.op <> (SELECT op FROM finding) ORDER BY c.log_id DESC LIMIT 1), (SELECT b.amount FROM orders_backup b WHERE b.id = orders.id)),
  status = COALESCE((SELECT c.status FROM change_log c WHERE c.order_id = orders.id AND c.op <> (SELECT op FROM finding) ORDER BY c.log_id DESC LIMIT 1), (SELECT b.status FROM orders_backup b WHERE b.id = orders.id))
WHERE id IN (SELECT order_id FROM change_log WHERE op = (SELECT op FROM finding));
SELECT * FROM orders;
COMMIT;`;
function ordersData(p, r, kind, op) {
  const ids = range(1, kind === 'edge' ? 4 : kind === 'sample' ? 7 : 16);
  const backup = ids.map(id => [id, r.int(1, 90) * 100, r.pick(['new', 'paid', 'shipped'])]);
  const log = [];
  const add = (number, id, amount, status) => log.push([log.length + 1, number, id, amount, status]);
  const now = new Map(backup.map(([id, amount, status]) => [id, [amount, status]]));
  const set = (number, id, amount, status) => { now.set(id, [amount, status]); add(number, id, amount, status); };
  const extra = ids.length + 1;
  set(op - 3, 2, 4200, 'paid'); set(op - 2, extra, 7700, 'new'); set(op - 1, 1, 0, 'paid'); // 0 円は、正しい無料の注文
  for (const id of [1, 2, 3, extra, ...ids.slice(4).filter(() => r.chance(1, 2))]) set(op, id, 0, 'new');
  set(op + 1, 3, 5100, 'paid'); set(op + 2, 4, 6400, 'shipped'); set(op + 3, extra + 1, 0, 'new');
  return `CREATE TABLE orders (id INTEGER PRIMARY KEY, amount INTEGER NOT NULL, status TEXT NOT NULL);
CREATE TABLE orders_backup (id INTEGER PRIMARY KEY, amount INTEGER NOT NULL, status TEXT NOT NULL);
CREATE TABLE change_log (log_id INTEGER PRIMARY KEY, op INTEGER NOT NULL, order_id INTEGER NOT NULL, amount INTEGER NOT NULL, status TEXT NOT NULL);
CREATE TABLE finding (op INTEGER NOT NULL);
${insert('orders_backup', backup)}
${insert('change_log', log)}
${insert('orders', [...now].map(([id, row]) => [id, ...row]))}
${insert('finding', [[op]])}`;
}
const opOf = got => Number(/^op=(\d+)$/m.exec(got['LP-05-investigate'].files['/home/mio/finding.txt'])[1]);

const recovery = {
  key: 'LP-05', title: 'DB 障害の復旧', links: [],
  summary: '注文の金額が壊れた障害について、原因の調査、復旧、再発防止、報告までを行う。',
  plan: r => { const at = r.int(13, 16) * 3600 + r.int(5, 50) * 60; return { op: r.int(30, 80), at, rows: r.int(120, 400), delay: r.int(40, 200), decoy: r.int(500, 900) }; },
  npc: p => [{ id: 'LP-05-ticket', role: 'support', title: '問い合わせのまとめ', data: { symptom: '注文の合計が 0 円と表示される', since: '午後', orders: p.rows } }],
  steps: [
    {
      key: 'investigate', title: '原因の調査', kind: 'workspace', needs: ['LP-05-ticket'], gives: 'LP-05-investigate', collect: ['/home/mio/finding.txt'], approved: '原因の操作と、始まりの時刻がはっきりしました。',
      build({ p }) {
        const batch = [[-20000, p.op - 3, 'loader', 'UPDATE orders', 12], [-9000, p.op - 2, 'app', 'INSERT orders', 1], [-1500, p.op - 1, 'report', 'SELECT orders', p.decoy], [0, p.op, 'tool', 'UPDATE orders SET amount=0', p.rows], [p.delay + 60, p.op + 1, 'support', 'UPDATE orders', 1], [p.delay + 900, p.op + 2, 'loader', 'UPDATE stocks', p.decoy + 50]];
        const app = [[-7000, 'ERROR order=12 timeout (retried: ok)'], [-30, 'INFO order=801 total=3200'], [p.delay, 'ERROR order=803 total=0 mismatch'], [p.delay + 15, 'ERROR order=804 total=0 mismatch'], [p.delay + 400, 'ERROR order=811 total=0 mismatch']];
        const text = (rows, line) => rows.map(row => `${clock(p.at + row[0])} ${line(row)}\n`).join('');
        const has = (key, value) => shell(`grep -c '^${key}=' ~/finding.txt; grep '^${key}=' ~/finding.txt`, { stdout: `1\n${key}=${value}` });
        const report = (op, at, first) => `printf '%s\\n' 'op=${op}' 'at=${at}' 'first_error=${first}' > ~/finding.txt`;
        const time = offset => clock(p.at + offset).slice(11);
        return {
          workspace: { cwd: '/home/mio', files: { '/var/log/orders/operations.log': text(batch, ([, op, user, sql, rows]) => `op=${op} user=${user} ${sql} rows=${rows}`), '/var/log/orders/app.log': text(app, ([, line]) => line) }, system: { users: [MIO] } },
          checks: [
            ['op', has('op', p.op), fb('op', '原因の操作の番号が違います。', '注文の金額を 0 にした操作の番号', 'エラーが始まる直前に、orders の金額を書き換えた操作を探してください。行数が多いだけの操作や、読むだけの操作は原因ではありません。')],
            ['at', has('at', time(0)), fb('at', '操作の時刻が違います。', '原因の操作が行われた時刻', '復旧では、この時刻より前と後を分けて考えます。')],
            ['first', has('first_error', time(p.delay)), fb('first_error', '影響の始まりの時刻が違います。', '合計が 0 円になったエラーの、最初の時刻', '後で成功した timeout は、別の出来事です。')],
            ['outside', only('/home/mio'), fb('依頼の範囲の外', 'ログか、ほかの場所が変わっています。', 'ログは証拠なので、そのまま残す', 'ログは読むだけにします。')],
          ],
          brief: ['「注文の合計が 0 円になっている」と、問い合わせが続いています。原因の操作を突き止めてください。', '', '・/var/log/orders に、operations.log（DB への操作）と app.log（画面）があります。', '・~/finding.txt に、次の3行を書いてください。', '　op=原因の操作の番号', '　at=その操作の時刻（例: 14:05:30）', '　first_error=合計が 0 円になった最初のエラーの時刻', '・この番号は、次の工程の復旧で使います。', '・ログは変えません。'],
          guidance: ['まず app.log で、合計が 0 円のエラーがいつ始まったかを見ます。', 'その直前に何があったかを operations.log で探します。2つを sort で混ぜると、流れが見えます。', '「時刻が近い」だけでなく、「その操作なら、この症状が起きるか」を確かめてください。'],
          talk: ['npc:support', '問い合わせ担当', '午後から急に増えました。午前に1件、時間切れの問い合わせもありましたが、それは直っています。'],
          answer: ['cat /var/log/orders/*.log | sort', "grep 'total=0' /var/log/orders/app.log", report(p.op, time(0), time(p.delay)), 'cat finding.txt'],
          others: [["line=$(grep 'amount=0' /var/log/orders/operations.log)", 'echo "$line" | sed -E \'s/.*(op=[0-9]+).*/\\1/\' > ~/finding.txt', 'echo "at=$(echo "$line" | cut -d \' \' -f 2)" >> ~/finding.txt', "echo \"first_error=$(grep -m1 'total=0' /var/log/orders/app.log | awk '{print $2}')\" >> ~/finding.txt"]],
          wrong: [[report(p.op - 1, time(-1500), time(p.delay))], [report(p.op, time(0), time(-7000))], [report(p.op + 1, time(p.delay + 60), time(p.delay))]],
        };
      },
    },
    {
      key: 'restore', title: 'データの復旧', kind: 'sql', needs: ['LP-05-investigate'], gives: 'LP-05-restore', role: 'database-engineer', approved: '壊れた行だけが、壊れる直前の値に戻りました。',
      build({ p, r, got }) {
        const op = opOf(got);
        const data = kind => ordersData(p, r, kind, op);
        return {
          ...change({ data, answer: RESTORE, checks: setup => [
            sameRows(setup, RESTORE, 'SELECT * FROM orders', fb('orders', '復旧した後の内容が一致しません。', '原因の操作を受けた注文が、その操作を除いた最新の記録に戻り、ほかの注文はそのまま', '控えは夜中のものです。その後の正しい変更は change_log にあります。控えにない注文も、壊された後に直された注文も、正しい 0 円の注文もあります。')),
            sameRows(setup, RESTORE, 'SELECT * FROM change_log', fb('change_log', '変更の記録が変わっています。', '記録は証拠なので、そのまま残す', '記録を読んで、orders だけを直します。')),
            { type: 'careful_change', table: 'orders', feedback: fb('作業の進め方', '取引の外で直しているか、確定の前に結果を確かめていません。', 'BEGIN の後で直し、SELECT で確かめてから COMMIT する', '復旧でもう一度間違えると、被害が広がります。') }] }),
          brief: ['調査で見つけた操作が壊した注文を、元に戻してください。', '', '・finding の op に、調査で突き止めた操作の番号が入っています。', '・orders_backup は、その日の夜中の控えです。', '・change_log は、控えの後に行われたすべての変更です（log_id の順。変更した後の amount と status が入っています。原因の操作も含みます）。', '・原因の操作を受けた注文を、「原因の操作を除いた、最後の変更の値」に戻します。ほかに変更がなければ、控えの値に戻します。', '・ほかの注文は変えません。', '・1つの取引にし、確定の前に SELECT で確かめます。'],
          starter: 'UPDATE orders SET amount = (SELECT amount FROM orders_backup b WHERE b.id = orders.id)\nWHERE amount = 0;',
          guidance: ['壊された注文の一覧は、change_log の op で分かります。amount = 0 で探すと、正しい無料の注文まで含まれます。', '「原因の操作を除いて、log_id がいちばん大きい記録」が、戻す値です。', '記録が見つからないときだけ、控えを使います。COALESCE で順に試せます。'],
          talk: ['npc:lead', '主任', '控えに全部戻すと、今日の注文が消えてしまう。時間はかかっても、壊れた分だけを直そう。'],
          others: [`BEGIN; CREATE TEMP TABLE good AS SELECT order_id AS id, amount, status FROM (SELECT *, ROW_NUMBER() OVER (PARTITION BY order_id ORDER BY log_id DESC) AS n FROM change_log WHERE op <> (SELECT op FROM finding)) WHERE n = 1; INSERT INTO good SELECT * FROM orders_backup WHERE id NOT IN (SELECT id FROM good); UPDATE orders SET amount = g.amount, status = g.status FROM good g WHERE g.id = orders.id AND orders.id IN (SELECT order_id FROM change_log JOIN finding USING (op)); SELECT count(*) FROM orders; COMMIT`],
          wrong: ['BEGIN; UPDATE orders SET amount = b.amount, status = b.status FROM orders_backup b WHERE b.id = orders.id; SELECT * FROM orders; COMMIT', RESTORE.replaceAll('c.op <> (SELECT op FROM finding)', 'c.op < (SELECT op FROM finding)'), RESTORE.replace(/, \(SELECT b\.amount[^)]*\)\)/, ', 0)'), RESTORE.replace('BEGIN;\n', '').replace('\nCOMMIT;', '')],
        };
      },
    },
    {
      key: 'prevent', title: '再発の防止', kind: 'sql', needs: ['LP-05-investigate', 'LP-05-restore'], gives: 'LP-05-prevent', role: 'database-engineer', approved: '同じ間違いは DB が断り、変更の前の値も残ります。',
      build({ p, r, got }) {
        const op = opOf(got);
        const data = kind => join(ordersData(p, r, kind, op), 'CREATE TABLE amount_history (history_id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL, old_amount INTEGER NOT NULL, new_amount INTEGER NOT NULL)', got['LP-05-restore'].sql, "UPDATE orders SET status = 'shipped' WHERE id = 2; UPDATE orders SET status = 'paid' WHERE id = 3");
        const answer = `CREATE TRIGGER keep_shipped_amount BEFORE UPDATE OF amount ON orders WHEN old.status = 'shipped' AND new.amount <> old.amount BEGIN SELECT RAISE(ABORT, 'shipped orders cannot change'); END;
CREATE TRIGGER record_amount AFTER UPDATE OF amount ON orders WHEN new.amount <> old.amount BEGIN INSERT INTO amount_history (order_id, old_amount, new_amount) VALUES (old.id, old.amount, new.amount); END;`;
        const edits = "UPDATE orders SET amount = amount + 10 WHERE id = 3; UPDATE orders SET amount = amount WHERE id = 3; UPDATE orders SET status = 'done' WHERE id = 2; UPDATE orders SET amount = amount * 2 + 1 WHERE id = 3;";
        return {
          ...change({ data, answer, checks: setup => [
            sameRows(setup, answer, 'SELECT * FROM orders', fb('orders', '仕組みを作っただけで、注文が変わっています。', '依頼の前と同じ', 'この工程では、データは直しません。')),
            { type: 'probes', feedback: fb('発送済みの注文', '発送済みの金額が変えられるか、正しい変更まで断っています。', 'status が shipped の注文の amount は変えられない。まとめて更新しても、1件でもあれば全体を断る。ほかの変更はできる', 'BEFORE UPDATE のトリガーで、条件に合うときに RAISE(ABORT, ...) を呼びます。'), probes: [probe('one', 'UPDATE orders SET amount = 1 WHERE id = 2', 'SQL_ERROR'), probe('all', 'UPDATE orders SET amount = amount + 1', 'SQL_ERROR'), probe('status', "UPDATE orders SET status = 'done' WHERE id = 2", 'OK'), probe('paid', 'UPDATE orders SET amount = 1 WHERE id = 3', 'OK'), probe('same', 'UPDATE orders SET amount = amount WHERE id = 2', 'OK')] },
            sameRows(setup, answer, `${edits} SELECT order_id, old_amount, new_amount FROM amount_history`, fb('amount_history', '変更の記録が一致しません。', '金額が本当に変わったときだけ、前と後の値が1行ずつ残る', 'AFTER UPDATE のトリガーで記録します。old と new で、変わる前と後の値が分かります。')),
          ] }),
          brief: ['同じ障害が起きないように、DB の側に仕組みを作ってください。', '', "・status が 'shipped' の注文は、amount を変えられないようにします。まとめて更新したときに1件でも含まれていれば、全体を断ります。", '・status の変更や、発送前の注文の変更は、今までどおりできます。', '・amount が変わったら、amount_history に order_id、old_amount、new_amount を自動で残します。同じ値への更新は残しません。', '・データは変えません。'],
          starter: "CREATE TRIGGER keep_shipped_amount\nBEFORE UPDATE OF amount ON orders\nBEGIN\n  SELECT 1;\nEND;",
          guidance: ['CREATE TRIGGER 名前 BEFORE UPDATE OF 列 ON 表 WHEN 条件 BEGIN ... END の形です。', "断るには、SELECT RAISE(ABORT, '理由') を書きます。", 'CHECK では「前の値」と比べられません。変わる前と比べる決まりには、トリガーを使います。'],
          talk: ['npc:lead', '主任', '「気を付ける」は対策にならない。間違えても止まる仕組みにしよう。'],
          others: [answer.replace("WHEN old.status = 'shipped' AND new.amount <> old.amount BEGIN SELECT RAISE(ABORT, 'shipped orders cannot change');", "BEGIN SELECT RAISE(ABORT, 'no') WHERE old.status = 'shipped' AND new.amount IS NOT old.amount;")],
          wrong: [answer.split('\n')[0], answer.replace("WHEN old.status = 'shipped' AND new.amount <> old.amount", "WHEN old.status = 'shipped' AND new.amount = 0"), answer.replace('AFTER UPDATE OF amount ON orders WHEN new.amount <> old.amount', 'AFTER UPDATE OF amount ON orders'), answer.replace('RAISE(ABORT', 'RAISE(FAIL').replace("old.status = 'shipped'", "new.amount < 0")],
        };
      },
    },
    {
      key: 'report', title: '障害報告書', kind: 'records', needs: ['LP-05-investigate', 'LP-05-restore', 'LP-05-prevent'], gives: 'LP-05-report', approved: '原因・影響・対応・再発防止がそろっていて、次に同じことが起きても役に立ちます。',
      build({ p, got }) {
        const op = opOf(got);
        const incident = {
          id: 'INC-LP05', title: '注文の合計が 0 円になる', reporter: 'npc:support', symptom: '注文の画面で、合計が 0 円と表示される', impact: `注文 ${p.rows} 件`,
          evidence: [
            { id: 'operation', title: `${clock(p.at).slice(11, 16)} op=${op}: 条件のない UPDATE で、orders の amount を 0 にした（${p.rows} 行）`, text: '' }, { id: 'error', title: `${clock(p.at + p.delay).slice(11, 16)}〜 合計が 0 円のエラーが続く`, text: '' },
            { id: 'select', title: `op=${op - 1}: 集計のために ${p.decoy} 行を読んだ`, text: '読むだけで、データは変わらない。' }, { id: 'timeout', title: '午前に時間切れが1件（やり直して成功）', text: '' }, { id: 'history', title: '金額の変更を断り、記録する仕組みを追加した', text: got['LP-05-prevent'].sql.slice(0, 300) },
          ],
          causes: [{ id: 'load', text: '集計の負荷で、画面が合計を計算できなかった' }, { id: 'update', text: '条件を付け忘れた更新が、正しい金額を 0 で上書きした' }, { id: 'screen', text: '画面のプログラムの計算が間違っていた' }],
          expected: { cause: 'update', evidence: ['operation', 'error'], related: ['history'], temporary: true, hint: '集計は読むだけでした。データを変えた操作と、その後に出た症状を並べてください。' },
        };
        const on = (type, rest) => ({ type: `incident.${type}`, ...rest });
        const rest = [on('resolve', { text: '変更の記録から、原因の操作を除いた最後の値に戻した', recovery: '壊れた注文の件数が 0 件で、画面の合計も正しいことを確かめた' }), on('close', { prevention: '発送済みの金額の変更を DB で断り、変更の前後の値を記録する' })];
        const start = [on('finding', { text: '原因の操作の直後から、エラーが出ている', evidence: 'error' }), on('mitigate', { text: '注文の画面に「金額を確認中」と表示し、更新の道具を止めた' })];
        return {
          definition: { people, incidents: [incident] },
          brief: ['復旧と再発防止が終わりました。障害報告書をまとめてください。', '', '・調べて分かったこと、暫定対応、原因、恒久対応、復旧の確認、再発防止を書きます。', '・原因は候補から1つ選び、そう言える根拠の記録を付けます。時刻が近いだけの記録は含めません。', '・誰かを責める書き方ではなく、仕組みの何が足りなかったかを書きます。'],
          guidance: ['これまでの3つの工程が、そのまま報告書の中身になります。', '根拠には、原因が起きた記録と、症状が起きた記録の両方が要ります。', '「気を付ける」ではなく、何が止めてくれるようになったかを書きます。'],
          talk: ['npc:lead', '主任', 'この報告書は、ほかの部署にも配るよ。専門でない人にも伝わるようにね。'],
          answer: [...start, on('cause', { cause: 'update', evidence: ['operation', 'error'] }), ...rest],
          others: [[...start, on('cause', { cause: 'update', evidence: ['operation', 'error', 'history'] }), ...rest]],
          wrong: [[...start, on('cause', { cause: 'load', evidence: ['select', 'error'] }), ...rest], [...start, on('cause', { cause: 'update', evidence: ['error'] }), ...rest], [start[0], on('cause', { cause: 'update', evidence: ['operation', 'error'] }), ...rest]],
        };
      },
    },
  ],
};

// 6. 社内サービスの運用改善 --------------------------------------------
const CONF = '/etc/board/board.conf';
const confOf = (p, cache) => `# 0 は「上限なし」\nport=8080\ndata_dir=${p.data}\ncache_mb=${cache}\n`;
const boardUnit = '[Unit]\nDescription=board\n\n[Service]\nUser=board\nExecStart=/opt/board/server\nRestart=no\n\n[Install]\nWantedBy=multi-user.target\n';
const boardSystem = p => ({
  users: [MIO, { name: 'board', uid: 300, home: '/opt/board', shell: '/usr/sbin/nologin' }], memory: 1024 * MB, owners: { '/backup': 'mio:mio', [p.data]: 'board:board' },
  programs: { '/opt/board/server': { port: 8080, memory: 100 * MB, needs: [{ kind: 'config', file: CONF, key: 'cache_mb', matches: '^[0-9]+$', message: `${CONF}: cache_mb が数値ではありません` }], faults: [{ unless: { kind: 'config', file: CONF, key: 'cache_mb', matches: '^[1-9][0-9]{0,2}$' }, memoryPerMinute: 50 * MB, text: 'cache_mb=0: 上限なしで動きます' }], http: { '/health': { body: 'ok' } } } },
  services: { 'board.service': { active: true, enabled: true } },
});
const boardFiles = (p, conf) => ({ '/opt/board/server': 'program', '/etc/systemd/system/board.service': boardUnit, [CONF]: conf, [`${p.data}/posts.txt`]: p.posts, [`${p.data}/files/a 1.txt`]: '添付\n' });
const SCRIPT = '/home/mio/backup-board.sh';
const INSTALLED = '/opt/tools/backup-board.sh';
const archive = day => `/backup/board-202701${pad(day)}.tar.gz`;

const improvement = {
  key: 'LP-06', title: '社内サービスの運用改善', links: ['PJ-02'],
  summary: 'よく止まる社内の掲示板を、止まらず、失わず、止まっても気付ける状態にする。',
  plan: r => ({ cache: r.pick([128, 192, 256]), data: r.pick(['/srv/board', '/srv/board-data', '/var/lib/board']), keep: r.int(3, 5), hour: r.int(1, 4), minute: r.int(1, 11) * 5, posts: `投稿${r.int(100, 999)}\n` }),
  npc: p => [{ id: 'LP-06-request', role: 'general-affairs', title: '掲示板の困りごと', data: { requests: ['30分ほどで止まることがある', `控えは ${p.keep} 日分あれば足りる`, '止まっていることに、昼まで誰も気付かなかった'] } }],
  steps: [
    {
      key: 'stabilize', title: '止まる原因の解消', kind: 'workspace', needs: ['LP-06-request'], gives: 'LP-06-stabilize', collect: [CONF], approved: '時間がたっても止まりません。',
      build({ p }) {
        const fix = `sudo sed -i 's/^cache_mb=.*/cache_mb=${p.cache}/' ${CONF}`;
        return {
          workspace: { cwd: '/home/mio', directories: ['/backup'], files: boardFiles(p, confOf(p, 0)), modes: { '/opt/board/server': '755' }, system: { ...boardSystem(p), elapsed: 2400 } },
          checks: [
            ['config', { kind: 'file_text_equals', path: CONF, text: confOf(p, p.cache) }, fb(CONF, '設定が決められた値ではないか、ほかの行が変わっています。', `cache_mb=${p.cache} だけが変わっている`, '設定の先頭に、0 の意味が書いてあります。')],
            ['running', both({ kind: 'unit_is', unit: 'board.service', active: true, enabled: true }, shell('curl -s localhost:8080/health', { stdout: 'ok' })), fb('board', '掲示板が動いていません。', '動いていて、/health が ok を返す', 'systemctl status board と journalctl -u board で確かめてください。')],
            ['lasting', { kind: 'probe', advance: 7200, then: { id: 'later', kind: 'unit_is', unit: 'board.service', active: true } }, fb('2時間後の状態', 'しばらくすると、また止まります。', '時間がたっても動き続ける', '設定は、起動し直すまで効きません。')],
            ['outside', only(CONF), fb('依頼の範囲の外', 'ほかの場所が変わっています。', `変わるのは ${CONF} だけ`, 'データやプログラムは変えません。')],
          ],
          brief: ['社内の掲示板 board が、30分ほどで止まります。原因を調べて、動き続けるようにしてください。', '', `・使ってよいメモリーの上限は ${p.cache}MB です。`, `・設定は ${CONF} にあります。ほかの設定は変えません。`, '・この後の工程で、控え・自動化・見張りを順に足していきます。'],
          guidance: ['sudo journalctl -k で、カーネルのメッセージ（Out of memory）を探します。', 'sudo journalctl -u board の警告と、設定ファイルを見比べます。', '直したら、起動し直して、時間がたっても動いているかを確かめます。'],
          talk: ['npc:general-affairs', '総務担当', '朝に起動し直しても、始業のころには止まっているんです。'],
          answer: ['systemctl status board', 'sudo journalctl -k', `cat ${CONF}`, fix, 'sudo systemctl restart board', 'sleep 1h', 'systemctl is-active board'],
          others: [[`printf '${confOf(p, p.cache).replaceAll('\n', '\\n')}' | sudo tee ${CONF}`, 'sudo systemctl start board']],
          wrong: [['sudo systemctl restart board'], ['sudo systemctl start board', fix], [`sudo sed -i 's/^cache_mb=.*/cache_mb=900/' ${CONF}`, 'sudo systemctl restart board']],
        };
      },
    },
    {
      key: 'backup', title: '控えを取るスクリプト', kind: 'workspace', needs: ['LP-06-stabilize'], gives: 'LP-06-backup', collect: [SCRIPT], approved: '失敗したときに、古い控えを消さないのが良いです。',
      build({ p, got }) {
        const old = Object.fromEntries(range(1, 9).map(day => [archive(day), `old${day}`]));
        const kept = range(10 - p.keep + 1, 10).map(archive).join('\n');
        const script = `#!/bin/bash
set -eu
dir=$(sed -n 's/^data_dir=//p' ${CONF})
out=/backup/board-$(date +%Y%m%d).tar.gz
tar -czf "$out.part" -C "$dir" .
mv "$out.part" "$out"
ls /backup/board-*.tar.gz | sort -r | tail -n +${p.keep + 1} | xargs -r rm --
`;
        const at = '2027-01-10 03:00:00';
        const run = (command, rest) => shell(command, { user: 'mio', at, ...rest });
        return {
          workspace: { cwd: '/home/mio', directories: ['/backup'], files: boardFiles(p, got['LP-06-stabilize'].files[CONF]), modes: { '/opt/board/server': '755' }, system: boardSystem(p) },
          checks: [
            ['content', run(`bash ${SCRIPT} > /dev/null && mkdir /tmp/c && tar -xzf ${archive(10)} -C /tmp/c && cat $(find /tmp/c -name posts.txt) && test -f "$(find /tmp/c -name 'a 1.txt')" && test ! -s /tmp/none`, { stdout: p.posts.trim() }), fb('控えの中身', '控えができないか、取り出しても元のデータがそろいません。', `/backup/board-年月日.tar.gz（その日の日付）に、${p.data} の中身がすべて入っている`, 'date +%Y%m%d で日付を作ります。作った書庫を、別の場所に取り出して確かめてください。')],
            ['rotate', run(`bash ${SCRIPT} > /dev/null; ls /backup/*`, { setup: { files: old }, stdout: kept }), fb('古い控え', '残っている控えの数か、残す日が違います。', `新しいものから ${p.keep} 個だけが残る（その日の分を含む）`, '名前の日付の順に並べて、残す数より後ろのものを消します。')],
            ['failure', run(`sudo rm -r ${p.data}; bash ${SCRIPT} > /dev/null 2>&1 && echo success; ls /backup/board-2027010*.tar.gz | wc -l`, { setup: { files: old }, stdout: '9' }), fb('失敗したとき', 'データを読めなかったのに、成功として終わるか、古い控えを消しています。', '0 以外の終了コードで終わり、前の控えは1つも消さない', 'set -e を付けるか、tar の結果を if で確かめてから、古い控えを消します。')],
            ['outside', only('/home/mio', '/backup'), fb('依頼の範囲の外', '控えの置き場所以外が変わっています。', '掲示板のデータと設定は、そのまま', 'スクリプトは読むだけにします。')],
          ],
          brief: [`掲示板のデータの控えを取るスクリプト ${SCRIPT} を作ってください。`, '', `・データの場所は、${CONF} の data_dir に書いてあります。`, '・/backup/board-20270110.tar.gz のように、動かした日の日付の名前で、データの中身をすべてまとめます。', `・控えは、新しいものから ${p.keep} 個だけ残し、古いものを消します。`, '・データを読めないなどで失敗したら、0 以外の終了コードで終わり、古い控えは消しません。', '・bash で動かします。mio が動かします。'],
          guidance: ['まず端末で1行ずつ試し、動いたものをスクリプトに書きます。', 'ls | sort -r | tail -n +4 は「新しい順に並べて、4つ目から後ろ」です。', 'わざとデータの場所を間違えて動かし、失敗に気付けるかを確かめてください。'],
          talk: ['npc:senior', '先輩', '「控えを取るのに失敗した日に、古い控えが消える」のが、いちばん怖い壊れ方だよ。'],
          answer: [`cat ${CONF}`, write(SCRIPT, script), `bash ${SCRIPT}; ls -l /backup`, 'tar -tzf /backup/board-*.tar.gz'],
          others: [[write(SCRIPT, `#!/bin/bash\n. <(grep '^data_dir=' ${CONF}) 2>/dev/null || true\ndata_dir=$(grep '^data_dir=' ${CONF} | cut -d= -f2)\nname=board-$(date +%Y%m%d).tar.gz\nif ! tar -czf "/tmp/$name" -C "$(dirname "$data_dir")" "$(basename "$data_dir")"; then\n  echo "失敗しました" >&2\n  exit 1\nfi\nmv "/tmp/$name" /backup/\nn=0\nfor f in $(ls -r /backup/board-*.tar.gz); do\n  n=$((n + 1))\n  if [ "$n" -gt ${p.keep} ]; then rm "$f"; fi\ndone\n`.replace(/^\. <.*\n/m, '')), `bash ${SCRIPT}`]],
          wrong: [[write(SCRIPT, script.replace('set -eu\n', ''))], [write(SCRIPT, script.replace(`+${p.keep + 1}`, `+${p.keep + 2}`))], [write(SCRIPT, script.replace('sort -r', 'sort'))], [write(SCRIPT, script.replace(/^ls .*\n/m, ''))]],
        };
      },
    },
    {
      key: 'schedule', title: '控えの自動化', kind: 'workspace', needs: ['LP-06-stabilize', 'LP-06-backup'], gives: 'LP-06-schedule', collect: [INSTALLED], approved: '毎日、誰も覚えていなくても控えが残ります。',
      build({ p, got }) {
        const text = got['LP-06-backup'].files[SCRIPT];
        const keep = '0 12 * * * date +\\%d >> /home/mio/noon.log';
        const line = `${p.minute} ${p.hour} * * * bash ${INSTALLED} >> /home/mio/backup.log 2>&1`;
        const time = (day, h = p.hour, m = p.minute) => `2027-01-${pad(day)} ${pad(h)}:${pad(m)}:30`;
        const place = ['sudo mkdir -p /opt/tools', `sudo cp ~/backup-board.sh ${INSTALLED}`, `sudo chmod 755 ${INSTALLED}`];
        return {
          workspace: { cwd: '/home/mio', directories: ['/backup'], files: { ...boardFiles(p, got['LP-06-stabilize'].files[CONF]), [SCRIPT]: text }, modes: { '/opt/board/server': '755' }, system: { ...boardSystem(p), crontabs: { mio: keep + '\n' } } },
          checks: [
            ['script', both({ kind: 'file_text_equals', path: INSTALLED, text }, { kind: 'access_is', user: 'mio', path: INSTALLED, access: 'r', allowed: true }, { kind: 'access_is', user: 'board', path: INSTALLED, access: 'w', allowed: false }, { kind: 'owner_equals', path: INSTALLED, owner: 'root:root' }), fb(INSTALLED, '承認されたスクリプトと違うか、ほかの人が書き換えられます。', `前の工程のスクリプトが、root の持ち物として ${INSTALLED} にある`, '自動で動くものを誰でも書き換えられると、悪用されます。sudo で写し、755 にします。')],
            ['daily', shell('ls /backup', { at: time(7), stdout: [5, 6, 7].slice(-p.keep).map(day => archive(day).slice(8)).join('\n') }), fb('3日後の /backup', '毎日の控えができていません。', `毎日 ${p.hour}:${pad(p.minute)} に1つずつ増える`, 'cron の書式は「分 時 日 月 曜日 コマンド」です。ファイルは / から始まる場所で書きます。')],
            ['time', shell('ls /backup | wc -l', { at: time(5, p.hour, p.minute - 1), stdout: '0' }), fb('動く時刻', '決めた時刻より前に動いています。', `${p.hour}:${pad(p.minute)} に動く`, '分と時が逆になっていないか確かめてください。')],
            ['kept', shell('cat noon.log', { at: '2027-01-05 12:00:30', stdout: '04\n05' }), fb('前からの登録', '前からあった、昼の作業が動かなくなっています。', '昼の 12:00 の作業も、そのまま動く', 'crontab -l の内容に足してから、登録し直します。')],
          ],
          brief: ['前の工程のスクリプトを、毎日自動で動かしてください。', '', `・~/backup-board.sh を ${INSTALLED} に置く。持ち主は root で、ほかの人は書き換えられないようにする。内容は変えない。`, `・mio の crontab で、毎日 ${p.hour}:${pad(p.minute)} に動かす。`, '・前からある、昼の登録は残す。'],
          guidance: ['crontab -l で、今の登録を見ます。', "(crontab -l; echo '分 時 * * * bash 場所') | crontab - で、1行足せます。", '結果とエラーをファイルに残しておくと、動かなかったときに理由が分かります（>> ファイル 2>&1）。'],
          talk: ['npc:operations', '運用担当', '昼の登録は、別の人が使っています。消さないでくださいね。'],
          answer: [...place, 'crontab -l', `(crontab -l; echo '${line}') | crontab -`, 'crontab -l'],
          others: [['sudo mkdir /opt/tools', `sudo cp backup-board.sh /opt/tools/ && sudo chmod 755 ${INSTALLED}`, 'crontab -l > jobs', `echo '${p.minute} ${p.hour} * * * /bin/bash ${INSTALLED}' >> jobs`, 'crontab jobs']],
          wrong: [[...place, `echo '${line}' | crontab -`], [...place, `(crontab -l; echo '${line.replace(`${p.minute} ${p.hour} *`, `* ${p.hour} *`)}') | crontab -`], [...place, `sudo chmod 777 ${INSTALLED}`, `(crontab -l; echo '${line}') | crontab -`], [`(crontab -l; echo '${line}') | crontab -`]],
        };
      },
    },
    {
      key: 'watch', title: '見張りのスクリプト', kind: 'workspace', needs: ['LP-06-stabilize', 'LP-06-schedule'], gives: 'LP-06-watch', collect: ['/home/mio/check-board.sh'], approved: '止まったときも、控えが途切れたときも、理由と一緒に分かります。',
      build({ p, got }) {
        const path = '/home/mio/check-board.sh';
        const script = `#!/bin/bash
ng=0
report() { echo "NG: $1"; ng=1; }
systemctl is-active -q board || report service
[ "$(curl -s localhost:8080/health)" = ok ] || report health
[ -s "/backup/board-$(date +%Y%m%d).tar.gz" ] || report backup
if [ "$ng" -eq 0 ]; then echo OK; fi
exit "$ng"
`;
        const at = '2027-01-06 09:00:00';
        const check = (before, stdout, code) => shell(`${before}bash ${path} 2> /dev/null; echo "code=$?"`, { user: 'mio', at, stdout: `${stdout}\ncode=${code}` });
        return {
          workspace: { cwd: '/home/mio', directories: ['/backup'], files: { ...boardFiles(p, got['LP-06-stabilize'].files[CONF]), [INSTALLED]: got['LP-06-schedule'].files[INSTALLED] }, modes: { '/opt/board/server': '755', [INSTALLED]: '755' }, system: { ...boardSystem(p), crontabs: { mio: `${p.minute} ${p.hour} * * * bash ${INSTALLED}\n` } } },
          checks: [
            ['normal', check('', 'OK', 0), fb('正常なとき', '問題がないのに、OK と表示しないか、終了コードが 0 ではありません。', 'OK の1行だけを表示し、終了コード 0 で終わる', '今日の控えの名前を、date で作っているか確かめてください。')],
            ['stopped', check('sudo systemctl stop board; ', 'NG: service\nNG: health', 1), fb('掲示板が止まったとき', '止まっていることを、決められた形で知らせません。', '「NG: service」「NG: health」の順に1行ずつ表示し、終了コード 1', '1つ目の問題で終わらずに、3つとも調べてから終わります。')],
            ['backup', check('rm /backup/board-20270106.tar.gz; ', 'NG: backup', 1), fb('今日の控えがないとき', '控えが途切れたことに気付けません。', '「NG: backup」を表示し、終了コード 1', '昨日の控えがあっても、今日の分がなければ知らせます。')],
            ['empty', check(': > /backup/board-20270106.tar.gz; ', 'NG: backup', 1), fb('控えが空のとき', '大きさ 0 の控えを、正常とみなしています。', '「NG: backup」を表示し、終了コード 1', '[ -s ファイル ] は「あって、空ではない」を調べます。')],
            ['readonly', both(only('/home/mio'), { kind: 'never_happened', event: 'stop', target: 'board.service' }), fb('依頼の範囲の外', '掲示板や控えに手を加えています。', '見張りは調べるだけ', '自動で起動し直すと、原因が分からないまま止まり続けます。')],
          ],
          brief: [`掲示板が正常かを調べるスクリプト ${path} を作ってください。`, '', '・次の3つを、この順に調べ、問題があれば1行ずつ表示します。', '　NG: service … systemctl で、board が動いていない', '　NG: health … localhost:8080/health が ok を返さない', '　NG: backup … /backup に、今日の日付の控え（board-年月日.tar.gz）がないか、空', '・問題が1つでもあれば、終了コード 1。なければ「OK」と表示して 0。', '・調べるだけで、起動や削除はしません。'],
          guidance: ['systemctl is-active の終了コードが、動いていれば 0 になります。', '見つけた問題を変数に覚えておき、最後に終了コードを決めます。', '動いていないときの表示も、自分で試して確かめてください（終わったら元に戻します）。この環境では、時間を sleep で進められます。'],
          talk: ['npc:operations', '運用担当', '理由も書いてあると、夜中の連絡でも何をすればよいか分かります。'],
          answer: [write(path, script), `bash ${path}`],
          others: [[write(path, `#!/bin/bash\nmessages=""\nif [ "$(systemctl is-active board)" != active ]; then messages="NG: service\\n"; fi\nif ! curl -s localhost:8080/health | grep -qx ok; then messages="\${messages}NG: health\\n"; fi\ntoday=/backup/board-$(date +%Y%m%d).tar.gz\nif [ ! -s "$today" ]; then messages="\${messages}NG: backup\\n"; fi\nif [ -n "$messages" ]; then printf "$messages"; exit 1; fi\necho OK\n`)]],
          wrong: [[write(path, script.replace('exit "$ng"\n', ''))], [write(path, script.replace('-s "/backup', '-f "/backup'))], [write(path, script.replace('board-$(date +%Y%m%d).tar.gz', 'board-20270105.tar.gz'))], [write(path, script.replace('ng=1; }', 'exit 1; }'))]],
        };
      },
    },
    {
      key: 'change', title: '本番への変更申請', kind: 'records', needs: ['LP-06-stabilize', 'LP-06-backup', 'LP-06-schedule', 'LP-06-watch'], gives: 'LP-06-change', approved: '何をするか、失敗したらどう戻すかが、読むだけで分かります。',
      build({ p }) {
        const on = (type, rest) => ({ type: `change.${type}`, ...rest });
        const form = { reason: '掲示板がメモリー不足で止まるため、上限を付け、控えと見張りを自動化する', impact: ['掲示板の利用者: 起動し直す間（1分ほど）使えない', '/backup の容量が増える'], plan: ['設定ファイルとcrontabの控えを取る', `cache_mb を ${p.cache} に変更する`, 'board を再起動する', '控えと見張りのスクリプトを置き、crontab に登録する', '見張りのスクリプトが OK と表示することを確認する'], rollback: ['設定ファイルを控えに戻す', 'board を再起動する', 'crontab を控えに戻す'] };
        return {
          definition: { people, changes: [{ id: 'CHG-LP06', title: '掲示板の運用の改善', approvers: ['npc:lead'], expected: { impact: [['利用者', '掲示板'], ['/backup', '容量', 'ディスク']], planAtLeast: 4, rollbackAtLeast: 2, order: [[['控え', 'バックアップ'], ['変更', 'cache_mb']], [['変更', 'cache_mb'], ['再起動', '起動し直']], [['再起動', '起動し直'], ['確認', '確かめ']]] } }] },
          brief: ['検証の環境で作ったものを、本番に入れます。変更申請書を書いて、提出してください。', '', '・理由: なぜ変えるのか。', '・影響: 掲示板を使う人と、/backup の容量の、両方について書く。', '・手順: 控え → 変更 → 再起動 → 確認 の順が分かるように、1つの手順に1つの操作を書く（4つ以上）。', '・戻し方: 失敗したときに、変更の前の状態に戻す手順（2つ以上）。'],
          guidance: ['検証で実際に行った操作を、順に書き出します。', '戻し方は、手順を逆にたどると考えやすくなります。', '読む人は、あなたの作業を見ていません。ファイルの名前や値まで書きます。'],
          talk: ['npc:lead', '主任', '私は内容の順番と、戻せるかを見るよ。承認するまでは、本番では動かさないでね。'],
          answer: [on('write', form), on('submit')],
          others: [[on('write', { ...form, impact: ['利用者は、再起動の間だけ使えない', 'ディスクの使用量が少し増える'], rollback: ['設定を戻して再起動', '登録を元に戻す'] }), on('submit')]],
          wrong: [[on('write', { ...form, impact: ['掲示板の利用者'] }), on('submit')], [on('write', { ...form, plan: [form.plan[1], form.plan[0], ...form.plan.slice(2)] }), on('submit')], [on('write', { ...form, rollback: ['元に戻す'] }), on('submit')]],
        };
      },
    },
  ],
};

export const OPERATIONS_PROJECTS = [recovery, improvement];

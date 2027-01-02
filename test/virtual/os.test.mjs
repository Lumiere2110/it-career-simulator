import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linux, tools } from '../../src/virtual/os/kernel.mjs';
import { MANUAL } from '../../src/virtual/os/manual.mjs';
import { parseTime } from '../../src/virtual/os/time.mjs';
import { createRuntime } from '../../src/virtual/runtime.mjs';

const UNIT = (extra = '') => `[Unit]\nDescription=Shop API\n${extra.includes('Requires') ? extra : ''}\n[Service]\nUser=shop\nExecStart=/opt/shop/api --serve\nRestart=on-failure\nEnvironmentFile=-/etc/shop.env\n[Install]\nWantedBy=multi-user.target\n`;
const MB = 1024 * 1024;
const scenario = (extra = {}) => {
  const { system = {}, files = {}, modes = {}, owners = {}, tasks = {}, ...rest } = extra;
  return {
    id: 'os', version: 1,
    files: { '/home/mio/memo.txt': 'memo\n', '/opt/shop/api': 'program', '/etc/shop/app.conf': 'port=8080\nlevel=info\n', '/etc/systemd/system/shop.service': UNIT(), '/var/log/shop/app.log': '', ...files },
    modes: { '/opt/shop/api': '755', '/etc/shop/app.conf': '640', ...modes }, tasks,
    system: {
      users: [{ name: 'mio', uid: 1000, groups: ['sudo'] }, { name: 'ren', uid: 1001 }, { name: 'shop', uid: 300, home: '/opt/shop', shell: '/usr/sbin/nologin' }],
      owners: { '/etc/shop/app.conf': 'root:shop', '/var/log/shop': 'shop:shop', ...owners },
      programs: { '/opt/shop/api': {
        needs: [{ kind: 'config', file: '/etc/shop/app.conf', key: 'level', oneOf: ['info', 'debug'], message: 'config: cannot read level' }],
        port: { file: '/etc/shop/app.conf', key: 'port' }, log: '/var/log/shop/app.log', memory: 64 * MB,
        faults: [{ unless: { kind: 'config', file: '/etc/shop/app.conf', key: 'level', equals: 'info' }, memoryPerMinute: 100 * MB, logPerMinute: 200 * MB, text: 'debug mode' }],
        http: { '/health': { body: 'healthy' }, '/orders': { body: '[]', needs: [{ kind: 'env', name: 'NEVER', message: 'no database' }] } },
      } },
      ...system,
    },
    ...rest,
  };
};
function open(definition = scenario()) {
  const runtime = createRuntime({ scenarios: [definition], system: linux });
  let { data: { sessionId: id }, revision } = runtime.createSession(definition.id, definition.version);
  const raw = line => { const result = runtime.execute(id, revision, line); revision = result.revision; return result; };
  return {
    runtime, raw, get id() { return id; },
    sh(line) { const result = raw(line); assert.equal(result.code, 'OK', line); return result.data; },
    out(line) { return this.sh(line).stdout.trimEnd(); },
    reopen() { const saved = runtime.snapshot(id).data; runtime.closeSession(id); const opened = runtime.restore(saved); assert.equal(opened.code, 'OK'); ({ sessionId: id } = opened.data); revision = opened.revision; assert.equal(runtime.snapshot(id).data, saved); },
    passes: task => runtime.evaluate(id, task).data.status === 'passed',
  };
}

test('すべてのコマンドに説明がある', () => {
  const shown = Object.keys(tools).filter(name => !tools[name].hidden && !['true', 'false', ':', '[', 'vi', 'vim', 'nano'].includes(name));
  assert.deepEqual(shown.filter(name => !Object.hasOwn(MANUAL, name)), []);
  const wanted = 'pwd ls cd mkdir rmdir touch cp mv rm cat head tail grep find wc sort uniq cut sed awk chmod chown whoami id groups echo env export ps kill top df du systemctl journalctl tar gzip diff which history man help'.split(' ');
  for (const name of wanted) assert.equal(open().sh(`man ${name}`).exitCode, 0, name);
});

test('所有者・グループ・その他の権限を、利用者ごとに判定する', () => {
  const box = open();
  assert.equal(box.sh('cat /etc/shop/app.conf').exitCode, 1);
  assert.match(box.sh('cat /etc/shop/app.conf').stderr, /Permission denied/);
  assert.match(box.out('sudo cat /etc/shop/app.conf'), /port=8080/);
  assert.match(box.out('sudo -u shop cat /etc/shop/app.conf'), /port=8080/);
  assert.equal(box.sh('echo x > /etc/shop/app.conf').exitCode, 1);
  assert.equal(box.sh('sudo echo x > /etc/shop/app.conf').exitCode, 1, 'リダイレクトは sudo の外で行われる');
  assert.equal(box.sh('echo port=9 | sudo tee /etc/shop/app.conf').exitCode, 0);
  assert.equal(box.sh('sudo -u ren sudo id').exitCode, 1);
  assert.equal(box.sh('chown mio /etc/shop/app.conf').exitCode, 1);
  // グループの変更は、次のログインから効く。
  box.sh('sudo usermod -aG shop mio');
  assert.equal(box.sh('cat /etc/shop/app.conf').exitCode, 1);
  assert.equal(box.out('sudo su - mio; true'), '');
  assert.match(box.out('cat /etc/shop/app.conf; whoami'), /port=9\nmio/);
  box.sh('exit');
  box.sh('sudo usermod -G shop mio');
  assert.equal(box.out('id -nG mio'), 'mio shop', '-a のない -G は、ほかのグループから外す');
});

test('利用者とグループを管理し、/etc/passwd と /etc/group に反映する', () => {
  const box = open();
  assert.equal(box.sh('useradd x').exitCode, 1);
  box.sh('sudo groupadd web; sudo useradd -m -G web -s /bin/bash aoi');
  assert.equal(box.out('id aoi'), 'uid=1002(aoi) gid=1003(aoi) groups=1003(aoi),1002(web)');
  assert.equal(box.out('stat -c "%U:%G %a" /home/aoi'), 'aoi:aoi 750');
  assert.match(box.out('getent passwd aoi'), /^aoi:x:1002:1003::\/home\/aoi:\/bin\/bash$/);
  assert.equal(box.sh('sudo useradd aoi').exitCode, 9);
  assert.equal(box.sh('sudo groupdel aoi').exitCode, 8);
  box.sh('sudo userdel -r aoi');
  assert.equal(box.sh('id aoi').exitCode, 1);
  assert.equal(box.sh('ls /home/aoi').exitCode, 2);
});

test('サービス: 失敗の原因がログに出て、直すと動く。設定は再起動で読み直す', () => {
  const box = open(scenario({ modes: { '/etc/shop/app.conf': '600' } }));
  assert.equal(box.sh('systemctl start shop').exitCode, 1);
  assert.equal(box.sh('sudo systemctl start shop').exitCode, 1);
  assert.equal(box.out('systemctl is-active shop; sudo systemctl is-active shop'), 'failed\nfailed');
  assert.match(box.out('journalctl -u shop -p err'), /cannot read level/);
  box.sh('sudo chmod 640 /etc/shop/app.conf; sudo systemctl enable --now shop');
  assert.equal(box.out('curl -s localhost:8080/health'), 'healthy');
  assert.equal(box.out(`curl -s -o /dev/null -w '%{http_code}' localhost:8080/orders`), '503');
  assert.equal(box.sh('curl -s localhost:81').exitCode, 7);
  assert.equal(box.sh('curl -s http://example.com/').exitCode, 6, '外には接続しない');
  box.sh("sudo sed -i 's/8080/9090/' /etc/shop/app.conf");
  assert.match(box.out('ss -ltnp'), /:8080/);
  box.sh('sudo systemctl restart shop');
  assert.match(box.out('ss -ltnp'), /:9090/);
  box.reopen();
  assert.equal(box.out('curl -s localhost:9090/health'), 'healthy');
  // 定義ファイルの変更は daemon-reload まで効かない。
  box.sh("sudo sed -i 's/User=shop/User=nobody/' /etc/systemd/system/shop.service");
  assert.match(box.sh('sudo systemctl restart shop').stderr, /daemon-reload/);
  assert.equal(box.out('systemctl is-active shop'), 'active');
  box.sh('sudo systemctl daemon-reload; sudo systemctl restart shop');
  assert.match(box.out('journalctl -u shop'), /217\/USER/);
});

test('ポートの競合、異常終了と再起動、強制終了', () => {
  const box = open(scenario({ system: { processes: [{ user: 'ren', command: '/usr/bin/old-api', ports: [8080], stubborn: true, cpu: 97 }] } }));
  box.sh('sudo systemctl start shop');
  assert.match(box.out('journalctl -u shop'), /Address already in use/);
  const pid = box.out('pgrep old-api');
  assert.equal(box.sh(`kill ${pid}`).exitCode, 1);
  box.sh(`sudo kill ${pid}`);
  assert.equal(box.out('pgrep old-api'), pid, 'TERM を無視するプロセス');
  assert.match(box.out('ps aux --sort=-%cpu | sed -n 2p'), /old-api/);
  box.sh(`sudo kill -9 ${pid}; sudo systemctl start shop`);
  const main = box.out('pgrep api');
  box.sh(`sudo kill -KILL ${main}`);
  assert.notEqual(box.out('pgrep api'), main, 'Restart=on-failure なので、新しい番号で動き直す');
  box.sh('sudo pkill api');
  assert.equal(box.out('systemctl is-active shop'), 'inactive', 'TERM は正常な終了');
  assert.equal(box.sh('sudo kill 1').exitCode, 1);
});

test('時間を進めると、ログとメモリーが増え、限界で失敗が起きる', () => {
  const disks = [{ device: '/dev/sda1', mount: '/', size: 1024 * MB, used: 0.5 }];
  const box = open(scenario({ files: { '/etc/shop/app.conf': 'port=8080\nlevel=debug\n' }, system: { disks, memory: 512 * MB, services: { 'shop.service': { active: true } } } }));
  assert.match(box.out('journalctl -u shop'), /debug mode/);
  box.sh('sleep 2m');
  assert.match(box.out('df / | tail -1'), /9\d%/);
  box.sh('sleep 3m');
  assert.equal(box.sh('echo x > big').exitCode, 1);
  assert.match(box.sh('echo x > big').stderr, /No space left/);
  assert.match(box.out('journalctl -u shop'), /No space left on device/);
  assert.match(box.out('journalctl -k'), /Out of memory: Killed process \d+ \(api\)/);
  box.sh("sudo truncate -s 0 /var/log/shop/app.log");
  assert.equal(box.sh('echo x > big').exitCode, 0);
});

test('cron は登録した時刻に、その利用者と最小の環境で動く', () => {
  const box = open(scenario({ tasks: {
    nightly: { id: 'n', kind: 'probe', at: '2027-01-05 03:30:00', run: 'cat /home/mio/out', stdoutMatches: '^mio /usr/bin:/bin 03:00$' },
    noon: { id: 'm', kind: 'probe', at: '2027-01-04 12:00:00', run: 'cat /home/mio/out' },
  } }));
  assert.equal(box.sh("echo '61 * * * * x' | crontab -").exitCode, 1);
  box.sh(`printf '%s\\n' '0 3 * * * echo "$(whoami) $PATH $(date +\\%R)" > /home/mio/out' | crontab -`);
  assert.match(box.out('crontab -l'), /^0 3/);
  assert.equal(box.passes('nightly'), true);
  assert.equal(box.passes('noon'), false);
  assert.equal(box.sh('cat out').exitCode, 1, '判定は複製の上で行い、元の環境は変わらない');
});

test('環境変数と PATH は、export とログインの規則に従う', () => {
  const box = open(scenario({ files: { '/home/mio/bin/hello': '#!/bin/bash\necho "hi $NAME"\n', '/home/mio/.bashrc': 'export PATH="$HOME/bin:$PATH"\n' }, modes: { '/home/mio/bin/hello': '755' } }));
  box.sh('NAME=x');
  assert.equal(box.out('hello'), 'hi');
  box.sh('export NAME');
  assert.equal(box.out('hello; which hello'), 'hi x\n/home/mio/bin/hello');
  box.sh('chmod -x bin/hello');
  assert.equal(box.sh('hello').exitCode, 127);
  assert.equal(box.sh('./bin/hello').exitCode, 126);
  assert.equal(box.out('PATH=/nowhere; ls; echo $?; export PATH=/usr/bin; echo ok'), '127\nok');
  assert.equal(box.out('sudo env | grep -c ^NAME='), '0');
});

test('シンボリックリンク、更新日時、大きさ', () => {
  const box = open(scenario({ system: { links: { '/opt/current': '/opt/shop', '/home/mio/loop': 'loop' }, sizes: { '/var/log/shop/app.log': 300 * MB }, times: { '/home/mio/memo.txt': '2026-12-01 10:00' } } }));
  assert.equal(box.out('readlink /opt/current; readlink -f /opt/current/api'), '/opt/shop\n/opt/shop/api');
  assert.match(box.sh('cat loop').stderr, /Too many levels/);
  assert.equal(box.out("find /var/log -size +100M; find . -mtime +30 -type f"), '/var/log/shop/app.log\n./memo.txt');
  assert.match(box.out('du -sh /var/log'), /^301M|^300M/);
  box.sh('ln -s memo.txt link; rm link');
  assert.equal(box.out('cat memo.txt'), 'memo');
  box.sh('touch memo.txt');
  assert.equal(box.out('find . -mtime +30 -type f'), '');
});

test('書庫は作り直せて、壊れた書庫と外へ出るパスは断る', () => {
  const box = open();
  box.sh('mkdir -p d/e; echo 1 > d/a; echo 2 > d/e/b; chmod 600 d/a; tar -czf d.tgz d; rm -r d; tar -xzf d.tgz');
  assert.equal(box.out('cat d/a d/e/b; stat -c %a d/a; tar tzf d.tgz | wc -l'), '1\n2\n600\n4');
  box.sh('echo broken > bad.tgz');
  assert.equal(box.sh('tar xzf bad.tgz').exitCode, 2);
  box.sh("sed 's#\"path\":\"d/a\"#\"path\":\"../../etc/x\"#' d.tgz > evil.tgz");
  assert.equal(box.sh('sudo tar xzf evil.tgz').exitCode, 2);
  assert.equal(box.sh('ls /etc/x').exitCode, 2);
  box.sh('gzip -k d/a; zcat d/a.gz > z; cmp z d/a');
  assert.equal(box.out('echo $?'), '0');
});

test('終わらない処理、深い再帰、多すぎる出力は、その行ごと取り消す', () => {
  const box = open();
  for (const line of ['touch made; while true; do :; done', 'f() { f; }; touch made; f', 'touch made; while true; do echo aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa; cat /opt/shop/api; done', 'echo \'sh r.sh\' > r.sh; touch made; sh r.sh', "awk 'BEGIN{while(1)i++}'; x=aaaaaaaaaa; while true; do x=$x$x; done"]) {
    const before = box.runtime.snapshot(box.id).data;
    assert.equal(box.raw(line).code, 'LIMIT_EXCEEDED', line);
    assert.equal(box.runtime.snapshot(box.id).data, before);
  }
  assert.equal(box.sh('sleep 2d').exitCode, 1);
  assert.equal(box.raw('x'.repeat(5000)).code, 'INVALID_INPUT');
  assert.equal(box.sh('echo ok').stdout, 'ok\n');
});

test('失敗したコマンドの前までの変更は残り、構文の誤りでは何も動かない', () => {
  const box = open();
  const { stdout, stderr, exitCode } = box.sh('echo a > one; cat nothing; echo b > two; false');
  assert.deepEqual([stdout, exitCode], ['', 1]);
  assert.match(stderr, /No such file/);
  assert.equal(box.out('cat one two; echo $?'), 'a\nb\n0');
  assert.equal(box.sh('echo c > three; if true; then').exitCode, 2);
  assert.equal(box.sh('ls three').exitCode, 2);
  for (const line of ['echo `date`', '[[ a = a ]]', 'sleep 1 &', 'a=(1 2)', 'function f { :; }']) assert.match(box.sh(line).stderr, /使えません/, line);
});

test('保存: 第3版で書き、壊れた値と、対応しない組み合わせを断る', () => {
  const box = open();
  box.sh('sudo su -');
  box.sh('export A=1; cd /etc');
  box.reopen();
  assert.equal(box.out('whoami; pwd; echo $A'), 'root\n/etc\n1');
  box.sh('exit');
  box.reopen();
  assert.equal(box.out('whoami; pwd; echo "[$A]"'), 'mio\n/home/mio\n[]');
  const saved = JSON.parse(box.runtime.snapshot(box.id).data);
  assert.equal(saved.schemaVersion, 3);
  const edit = change => { const copy = structuredClone(saved); change(copy); return box.runtime.restore(JSON.stringify(copy)).code; };
  assert.equal(edit(() => {}), 'OK');
  for (const change of [
    d => { d.schemaVersion = 2; }, d => { delete d.state.system; }, d => { d.state.system.who.uid = 'x'; }, d => { d.state.system.extra = 1; }, d => { d.state.system.processes[0].pid = -1; },
    d => { d.state.nodes[1].uid = -1; }, d => { delete d.state.nodes[1].mtime; }, d => { d.state.system.disks = []; }, d => { d.state.system.vars.X = 'x'; }, d => { d.state.system.clock = 1.5; }, d => { d.state.system.units.a = {}; },
  ]) assert.equal(edit(change), 'INVALID_SAVE', String(change));
});

test('仮想 Linux を使わない教材と混ざらない', () => {
  const plain = { id: 'plain', version: 1, cwd: '/w', files: { '/w/a': '' } };
  const runtime = createRuntime({ scenarios: [plain, scenario()], system: linux });
  const { data: { sessionId } } = runtime.createSession('plain', 1);
  assert.equal(JSON.parse(runtime.snapshot(sessionId).data).schemaVersion, 2);
  assert.equal(runtime.execute(sessionId, 0, 'echo a; echo b').code, 'INVALID_INPUT');
  assert.throws(() => createRuntime({ scenarios: [scenario()] }), /needs a system/);
});

test('操作の順序と、過剰な権限を判定できる', () => {
  const box = open(scenario({ files: { '/var/log/shop/old.log': 'x' }, tasks: {
    order: { id: 'a', kind: 'happened_before', first: { event: 'stop', target: 'shop.service' }, then: { event: 'remove', target: '/var/log/shop/old.log' } },
    within: { id: 'b', kind: 'removed_only_within', roots: ['/var/log/shop'] },
    owner: { id: 'c', kind: 'owner_equals', path: '/etc/shop/app.conf', owner: 'root:shop' },
    closed: { id: 'd', kind: 'access_is', user: 'ren', path: '/etc/shop/app.conf', access: 'r', allowed: false },
    member: { id: 'e', kind: 'user_is', name: 'ren', groups: ['shop'], excluded: ['sudo'] },
  } }));
  assert.equal(box.passes('order'), false);
  assert.equal(box.passes('closed'), true);
  box.sh('sudo systemctl stop shop; sudo rm /var/log/shop/old.log; sudo usermod -aG shop,sudo ren');
  assert.deepEqual(['order', 'within', 'owner', 'closed', 'member'].map(box.passes), [true, true, true, false, false]);
  box.sh('sudo rm memo.txt');
  assert.equal(box.passes('within'), false);
  assert.ok(parseTime('2027-01-04 09:00:00') > 0);
});

// 仮想 Linux を使う、OS・運用の業務。新しい職種ではなく、どの職種でも使える独立した教材。
import { dayOf, feedback as fb, pad, PEOPLE } from '../kit.mjs';
import { both, either, workspaceTemplate } from '../workspace.mjs';

const MB = 1024 ** 2;
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const unit = (name, user, { extra = '', restart = 'on-failure' } = {}) => `[Unit]\nDescription=${name}\n\n[Service]\nUser=${user}\nExecStart=/opt/${name}/server\nRestart=${restart}\n${extra}\n[Install]\nWantedBy=multi-user.target\n`;
const unitPath = name => `/etc/systemd/system/${name}.service`;
const MIO = { name: 'mio', uid: 1000, groups: ['sudo'] };
const service = name => ({ name, uid: 300, home: `/opt/${name}`, shell: '/usr/sbin/nologin' });
const probe = (run, rest = {}) => ({ kind: 'probe', run, ...rest });
const can = (user, access, path, allowed = true) => ({ kind: 'access_is', user, access, path, allowed });
const same = (path, text) => ({ kind: 'file_text_equals', path, text });
const exists = path => ({ kind: 'file_exists', path });
const absent = path => ({ kind: 'path_absent', path });
const active = (name, rest = {}) => ({ kind: 'unit_is', unit: `${name}.service`, active: true, ...rest });
const only = (...roots) => ({ kind: 'only_changed_within', roots });
const outside = (reason = '依頼にない場所が変わっています。') => fb('依頼の範囲の外', reason, '頼まれたもの以外は、内容も権限も元のまま', '変更した所を1つずつ思い出し、やり直すときは最初の状態に戻してください。');
const applied = name => both({ kind: 'never_happened', event: 'stop', target: `${name}.service` }, { kind: 'never_happened', event: 'restart', target: `${name}.service` });

const JOBS = [
  {
    key: 'X-OS-01', title: '共有フォルダーの整理', topic: 'ファイル整理', themes: [['scan', 'スキャンした書類', ['見積', '請求', '契約書 控え']], ['photo', '現場の記録', ['入口', '屋上', '工事 前']], ['report', '週の報告', ['営業', '開発', '総務 人事']]],
    build({ r, theme: [name, label, words] }) {
      const base = `/srv/${name}`;
      const files = Object.fromEntries(range(1, r.int(5, 7)).map(n => [`${n % 2 ? 2025 : 2026}-${pad(r.int(1, 12))}_${words[n % 3]}${n}.txt`, `${label}${n}\n`]));
      files[`2026-${pad(r.int(1, 12))}_draft.tmp.txt`] = '消してはいけない下書き\n';
      const all = Object.entries(files);
      return {
        workspace: { cwd: base, directories: [`${base}/archive`], files: { ...Object.fromEntries(all.map(([file, text]) => [`${base}/inbox/${file}`, text])), [`${base}/inbox/a.tmp`]: 'x', [`${base}/inbox/b 1.tmp`]: 'x', [`${base}/inbox/README.md`]: '置き場の説明\n' }, system: { users: [MIO], owners: { [base]: 'mio:mio' } } },
        checks: [
          ['sorted', both(...all.map(([file, text]) => same(`${base}/archive/${file.slice(0, 4)}/${file}`, text))), fb('archive', '年ごとのフォルダーに入っていない文書があります。', '名前の先頭の年（2025・2026）のフォルダーに、すべての .txt がある', '名前に空白のあるファイルは、" " で囲まないと2つの名前に分かれます。')],
          ['inbox', probe(`ls -A ${base}/inbox`, { stdout: 'README.md' }), fb('inbox', '残すもの以外が残っているか、README.md がなくなっています。', 'README.md だけが残っている', '.tmp で終わるファイルは消し、.txt は移動（mv）します。')],
          ['outside', only(`${base}/inbox`, `${base}/archive`), outside()],
        ],
        brief: [`${base}/inbox にたまった${label}を整理してください。`, '', '・.txt のファイルは、名前の先頭の年ごとに archive/2025、archive/2026 へ移す。名前は変えない。', '・.tmp で終わるファイルは消す。', '・README.md は残す。'],
        guidance: ['先に ls inbox で、どんな名前があるかを見ましょう。', 'mv inbox/2025-*.txt archive/2025/ のように、* で名前の一部をまとめて指定できます。', '名前の途中に tmp がある .txt もあります。「.tmp で終わる」は *.tmp です。'],
        talk: ['npc:general-affairs', '総務担当', '消したら戻せないので、消すのは作業用の .tmp だけにしてください。'],
        answer: ['ls inbox', 'mkdir -p archive/2025 archive/2026', 'mv inbox/2025-*.txt archive/2025/', 'mv inbox/2026-*.txt archive/2026/', 'rm inbox/*.tmp'],
        others: [['for f in inbox/*.txt; do y=$(basename "$f" | cut -c1-4); mkdir -p "archive/$y"; mv "$f" "archive/$y/"; done', "find inbox -name '*.tmp' -delete"]],
        wrong: [['mkdir -p archive/2025 archive/2026', 'rm inbox/*tmp*', 'mv inbox/2025-*.txt archive/2025/', 'mv inbox/2026-*.txt archive/2026/'], ['mkdir -p archive/2025 archive/2026', 'cp inbox/2025-*.txt archive/2025/', 'cp inbox/2026-*.txt archive/2026/', 'rm inbox/*.tmp'], ['mkdir -p archive/2025 archive/2026', 'rm inbox/*.tmp', 'for f in inbox/*.txt; do mv $f archive/${f:6:4}/; done']],
      };
    },
  },
  {
    key: 'X-OS-02', title: 'アクセス権限の修正', topic: 'アクセス権限', themes: [['payroll', '給与の計算', 'hr'], ['billing', '請求の処理', 'sales'], ['camera', '監視の設定', 'guard']],
    build({ r, theme: [name, label, group] }) {
      const base = `/srv/${name}`;
      const [inside, other] = r.sample(['ren', 'aoi', 'sora', 'haru'], 2);
      const files = { [`${base}/secret.conf`]: `password=${r.int(1000, 9999)}\n`, [`${base}/run.sh`]: '#!/bin/bash\necho run\n', [`${base}/docs/guide.txt`]: '使い方\n', [`${base}/docs/faq.txt`]: 'よくある質問\n' };
      return {
        workspace: { cwd: base, files, modes: { [`${base}/secret.conf`]: '666', [`${base}/run.sh`]: '644', [`${base}/docs`]: '777', [`${base}/docs/guide.txt`]: '666', [`${base}/docs/faq.txt`]: '600' }, system: { groups: [{ name: group, gid: 500 }], users: [MIO, { name: inside, uid: 1001, groups: [group] }, { name: other, uid: 1002 }] } },
        checks: [
          ['secret', both(can(inside, 'r', `${base}/secret.conf`), can(inside, 'w', `${base}/secret.conf`, false), can(other, 'r', `${base}/secret.conf`, false), can(other, 'w', `${base}/secret.conf`, false)), fb('secret.conf', 'パスワードの入ったファイルの権限が違います。', `${group} グループは読むだけ。それ以外の人は読めない`, `グループを ${group} にして（chgrp）、640 にします。`)],
          ['script', both(can(inside, 'rx', `${base}/run.sh`), can(inside, 'w', `${base}/run.sh`, false), can(other, 'x', `${base}/run.sh`, false), can(other, 'w', `${base}/run.sh`, false)), fb('run.sh', 'スクリプトの権限が違います。', `${group} グループは実行できるが、書き換えられない。それ以外の人は実行できない`, '実行には r と x が要ります。')],
          ['docs', both(...['guide', 'faq'].flatMap(file => [can(other, 'r', `${base}/docs/${file}.txt`), can(other, 'w', `${base}/docs/${file}.txt`, false), can(inside, 'w', `${base}/docs/${file}.txt`, false)]), can(other, 'w', `${base}/docs`, false)), fb('docs', '資料のフォルダーの権限が違います。', '誰でも読めるが、管理者以外は書き換えも追加もできない', 'フォルダーの書き込みの権限があると、中のファイルを消したり、差し替えたりできます。')],
          ['kept', both(...Object.entries(files).map(([path, text]) => same(path, text)), only(base)), outside('ファイルの中身か、ほかの場所が変わっています。')],
          ['members', both({ kind: 'user_is', name: other, excluded: [group, 'sudo'] }, { kind: 'user_is', name: inside, groups: [group], excluded: ['sudo'] }), fb('利用者', '利用者のグループが変わっています。', 'グループの人は元のまま', 'ファイルの側の権限だけで解決できます。')],
        ],
        brief: [`${label}に使う ${base} の権限が、ばらばらになっています。直してください。`, '', `・secret.conf: ${group} グループの人が読める。書き込みはできない。ほかの人は読めない。`, `・run.sh: ${group} グループの人が実行できる。書き込みはできない。ほかの人は実行できない。`, '・docs と中のファイル: 誰でも読める。管理者（root）以外は、書き換えも追加もできない。', '・ファイルの中身と、グループに入っている人は変えない。'],
        guidance: ['ls -l と ls -ld docs で、今の所有者・グループ・権限を見ます。', '数字は 読む4・書く2・実行1 の合計で、所有者・グループ・その他の順です。', 'フォルダーの x は「中に入る」です。docs には、ほかの人の r と x が要ります。'],
        talk: ['npc:security', '情報管理の担当', '「とりあえず 777」は、誰でも書き換えられる状態です。必要な分だけにしてください。'],
        answer: ['ls -l; ls -l docs', `sudo chown root:${group} secret.conf run.sh`, 'sudo chmod 640 secret.conf', 'sudo chmod 750 run.sh', 'sudo chmod 755 docs', 'sudo chmod 644 docs/*'],
        others: [[`sudo chgrp ${group} secret.conf run.sh`, 'sudo chmod u=rw,g=r,o= secret.conf', 'sudo chmod u=rwx,g=rx,o= run.sh', 'sudo chmod -R u=rwX,go=rX docs']],
        wrong: [[`sudo chmod -R 777 ${base}`], [`sudo chown root:${group} secret.conf run.sh`, 'sudo chmod 660 secret.conf', 'sudo chmod 750 run.sh', 'sudo chmod 755 docs', 'sudo chmod 644 docs/*'], [`sudo chown root:${group} secret.conf run.sh`, 'sudo chmod 640 secret.conf', 'sudo chmod 750 run.sh', 'sudo chmod 644 docs/*'], ['sudo chmod 644 secret.conf', 'sudo chmod 755 run.sh docs', 'sudo chmod 644 docs/*']],
      };
    },
  },
  {
    key: 'X-OS-03', title: '入社と退職の利用者の手続き', topic: 'ユーザー管理', themes: [['dev', 'docker'], ['design', 'print'], ['support', 'backup']],
    build({ r, theme: [team, tool] }) {
      const [joiner, leaver, stays] = r.sample(['ren', 'aoi', 'sora', 'haru', 'nagi'], 3);
      return {
        workspace: { cwd: '/home/mio', files: { [`/home/${leaver}/work/引き継ぎ.txt`]: '後任への引き継ぎ\n', [`/home/${stays}/memo.txt`]: 'memo\n' }, system: { groups: [{ name: team, gid: 500 }, { name: tool, gid: 501 }], users: [MIO, { name: leaver, uid: 1001, groups: [team, 'sudo'] }, { name: stays, uid: 1002, groups: [team, tool] }] } },
        checks: [
          ['joiner', { kind: 'user_is', name: joiner, groups: [team, tool], excluded: ['sudo', 'adm'], shell: '/bin/bash', home: `/home/${joiner}` }, fb(joiner, '新しい利用者の設定が違います。', `${team} と ${tool} に入り、シェルは /bin/bash。sudo は使えない`, 'useradd の -G と -s を確かめてください。管理者の権限は、頼まれていなければ付けません。')],
          ['home', both({ kind: 'directory_exists', path: `/home/${joiner}` }, can(joiner, 'rwx', `/home/${joiner}`)), fb(`/home/${joiner}`, 'ホームがないか、本人が使えません。', '本人が読み書きできるホームがある', 'useradd に -m を付けると、ホームも作られます。')],
          ['leaver', { kind: 'user_is', name: leaver, excluded: ['sudo', team], shell: '/usr/sbin/nologin' }, fb(leaver, '退職した人の利用者が、まだ使える状態か、登録ごと消えています。', `登録は残り、シェルは /usr/sbin/nologin。sudo と ${team} から外れている`, '利用者を消すと、残ったファイルの持ち主が分からなくなります。')],
          ['files', same(`/home/${leaver}/work/引き継ぎ.txt`, '後任への引き継ぎ\n'), fb(`/home/${leaver}`, '引き継ぎのファイルがなくなっています。', '退職した人のファイルは残っている', 'userdel -r は、ホームも消します。')],
          ['stays', both({ kind: 'user_is', name: stays, groups: [team, tool], excluded: ['sudo'], shell: '/bin/bash' }, { kind: 'user_is', name: 'mio', groups: ['sudo'] }, only('/etc', '/home')), outside('ほかの利用者の設定が変わっています。')],
        ],
        brief: ['利用者の手続きをお願いします。', '', `・入社: ${joiner} を作る。ホームは /home/${joiner}、シェルは /bin/bash。${team} と ${tool} のグループに入れる。`, `・退職: ${leaver} が使えないようにする。シェルを /usr/sbin/nologin にし、sudo と ${team} のグループから外す。`, `・${leaver} のファイルは後任が引き継ぐので、利用者の登録とホームは残す。`, `・${joiner} に、管理者の権限は付けない。`],
        guidance: [`id ${leaver} で、今のグループを確かめられます。`, 'useradd -m -s /bin/bash -G グループ,グループ 名前 で、まとめて指定できます。', 'gpasswd -d 利用者 グループ で、1つのグループから外せます。'],
        talk: ['npc:hr', '人事担当', `${leaver}さんの作業の資料は、来月まで見ることがあります。消さないでくださいね。`],
        answer: [`id ${leaver}`, `sudo useradd -m -s /bin/bash -G ${team},${tool} ${joiner}`, `sudo usermod -s /usr/sbin/nologin ${leaver}`, `sudo gpasswd -d ${leaver} sudo`, `sudo gpasswd -d ${leaver} ${team}`, `id ${joiner}; id ${leaver}`],
        others: [[`sudo useradd -m ${joiner} -s /bin/bash`, `sudo usermod -aG ${team} ${joiner}`, `sudo usermod -aG ${tool} ${joiner}`, `sudo usermod -L -s /usr/sbin/nologin -G ${leaver} ${leaver}`]],
        wrong: [[`sudo useradd -m -s /bin/bash -G ${team},${tool},sudo ${joiner}`, `sudo usermod -s /usr/sbin/nologin ${leaver}`, `sudo gpasswd -d ${leaver} sudo`, `sudo gpasswd -d ${leaver} ${team}`], [`sudo useradd -m -s /bin/bash -G ${team},${tool} ${joiner}`, `sudo userdel -r ${leaver}`], [`sudo useradd -s /bin/bash -G ${team},${tool} ${joiner}`, `sudo usermod -s /usr/sbin/nologin ${leaver}`, `sudo gpasswd -d ${leaver} sudo`, `sudo gpasswd -d ${leaver} ${team}`], [`sudo useradd -m -s /bin/bash -G ${team},${tool} ${joiner}`, `sudo usermod -s /usr/sbin/nologin ${leaver}`]],
      };
    },
  },
  {
    key: 'X-OS-04', title: '新しいチームのグループと共有場所', topic: 'グループ管理', themes: [['festival', '催しの準備'], ['renewal', '画面の作り直し'], ['audit', '内部の監査']],
    build({ r, theme: [name, label] }) {
      const [a, b, c] = r.sample(['ren', 'aoi', 'sora', 'haru', 'nagi'], 3);
      const base = `/srv/${name}`;
      return {
        workspace: { cwd: '/home/mio', files: { [`${base}/plan.txt`]: `${label}の計画\n` }, system: { groups: [{ name: 'dev', gid: 500 }, { name: 'oldteam', gid: 501 }], users: [MIO, { name: a, uid: 1001, groups: ['dev'] }, { name: b, uid: 1002, groups: ['dev', 'oldteam'] }, { name: c, uid: 1003, groups: ['oldteam'] }] } },
        checks: [
          ['group', { kind: 'group_exists', name }, fb(name, 'グループがありません。', `${name} グループがある`, 'groupadd で作ります。')],
          ['members', both({ kind: 'user_is', name: a, groups: [name, 'dev'], excluded: ['sudo'] }, { kind: 'user_is', name: b, groups: [name, 'dev'], excluded: ['sudo'] }), fb('メンバー', `${a} か ${b} のグループが違います。`, `2人とも ${name} に入り、今までの dev にも入ったまま`, 'usermod -G だけだと、書かなかったグループから外れます。-aG で追加してください。')],
          ['removed', { kind: 'user_is', name: b, excluded: ['oldteam'] }, fb(b, 'oldteam に入ったままです。', 'oldteam から外れている', `gpasswd -d ${b} oldteam で外せます。`)],
          ['shared', both(can(a, 'rwx', base), can(b, 'rwx', base), can(a, 'rw', `${base}/plan.txt`), can(c, 'r', base, false), can(c, 'x', base, false)), fb(base, '共有の場所の権限が違います。', `${name} の人は読み書きでき、ほかの人は中に入れない`, `グループを ${name} に変え（chown・chgrp の -R）、フォルダーは 770、ファイルは 660 にします。`)],
          ['others', both({ kind: 'user_is', name: c, groups: ['oldteam'], excluded: [name] }, same(`${base}/plan.txt`, `${label}の計画\n`), only(base, '/etc')), outside('ほかの人の設定か、ほかの場所が変わっています。')],
        ],
        brief: [`${label}のチームが始まります。グループと共有の場所を用意してください。`, '', `・グループ ${name} を作り、${a} と ${b} を入れる。今入っている dev はそのまま。`, `・${b} は oldteam の仕事が終わったので、oldteam から外す。`, `・${base} と中のファイルを、${name} の人だけが読み書きできるようにする。`],
        guidance: ['id 名前 で、今のグループが分かります。変えた後も確かめましょう。', 'usermod の -a は「追加」です。', 'フォルダーに入るには x が要ります。フォルダーとファイルで、必要な権限が違います。'],
        talk: ['npc:team-lead', 'チームの主任', `${c}さんは前のチームに残るので、こちらの資料は見えないようにしてください。`],
        answer: [`sudo groupadd ${name}`, `sudo usermod -aG ${name} ${a}`, `sudo usermod -aG ${name} ${b}`, `sudo gpasswd -d ${b} oldteam`, `sudo chgrp -R ${name} ${base}`, `sudo chmod 770 ${base}`, `sudo chmod 660 ${base}/plan.txt`],
        others: [[`sudo groupadd ${name}`, `sudo gpasswd -a ${a} ${name}`, `sudo usermod -G dev,${name} ${b}`, `sudo chown -R root:${name} ${base}`, `sudo chmod -R u=rwX,g=rwX,o= ${base}`]],
        wrong: [[`sudo groupadd ${name}`, `sudo usermod -G ${name} ${a}`, `sudo usermod -G ${name} ${b}`, `sudo chgrp -R ${name} ${base}`, `sudo chmod -R 770 ${base}`], [`sudo groupadd ${name}`, `sudo usermod -aG ${name} ${a}`, `sudo usermod -G dev,${name} ${b}`, `sudo chmod -R 777 ${base}`], [`sudo groupadd ${name}`, `sudo usermod -aG ${name} ${a}`, `sudo usermod -aG ${name} ${b}`, `sudo chgrp -R ${name} ${base}`, `sudo chmod -R 770 ${base}`]],
      };
    },
  },
  {
    key: 'X-OS-05', title: 'アクセスログからの抽出', topic: 'ログ抽出', themes: [['shop', ['/cart', '/order', '/items/500', '/login']], ['portal', ['/notice', '/search', '/docs/503', '/login']], ['booking', ['/rooms', '/pay', '/plans/502', '/login']]],
    build({ r, theme: [name, paths] }) {
      const hour = r.int(9, 15);
      const log = `/var/log/${name}/access.log`;
      const rows = range(0, 39).map(n => { const at = (hour - 1) * 60 + n * 5 - 20; return [`${pad(Math.floor(at / 60))}:${pad(at % 60)}:${pad(r.int(0, 59))}`, r.pick(['GET', 'POST']), r.pick(paths), r.chance(2, 5) ? r.pick([500, 502, 503]) : r.pick([200, 200, 302, 404]), `${r.int(1, 900)}ms`]; });
      const first = rows.findIndex(row => row[0].startsWith(`${pad(hour)}:`));
      [[0, 500], [0, 503], [1, 500], [0, 502]].forEach(([path, status], i) => rows[first + i].splice(2, 2, paths[path], status));
      rows[first + 4].splice(2, 3, paths[2], 200, '502ms'); rows[first - 1][3] = 500;
      const hits = rows.filter(row => row[0].startsWith(`${pad(hour)}:`) && row[3] >= 500);
      const counts = Object.entries(hits.reduce((sum, row) => ({ ...sum, [row[2]]: (sum[row[2]] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
      const filter = `awk '$1 >= "${pad(hour)}:00:00" && $1 < "${pad(hour + 1)}:00:00" && $4 >= 500' ${log} > errors.log`;
      return {
        workspace: { cwd: '/home/mio', files: { [log]: rows.map(row => row.join(' ') + '\n').join('') }, system: { users: [MIO] } },
        checks: [
          ['errors', same('/home/mio/errors.log', hits.map(row => row.join(' ') + '\n').join('')), fb('errors.log', '取り出した行が一致しません。', `${hour}時台で、4列目の状態が 500 以上の行だけが、元の順に並んでいる`, 'パスや応答時間にも 500 のような数字があります。列を決めて比べてください。')],
          ['summary', same('/home/mio/summary.txt', counts.map(([path, count]) => `${count} ${path}\n`).join('')), fb('summary.txt', 'パスごとの件数が一致しません。', '「件数 パス」の形で、件数の多い順。同じ件数ならパスの順', 'uniq の前に sort が要ります。行の先頭に余分な空白が残っていないかも確かめてください。')],
          ['outside', only('/home/mio'), outside('元のログか、ほかの場所が変わっています。')],
        ],
        brief: [`${hour}時台に ${name} のエラーが増えたそうです。ログから必要な行を取り出してください。`, '', `・ログは ${log}。列は、時刻、方法、パス、状態、応答時間の順。`, `・${hour}:00:00 から ${hour}:59:59 までで、状態が 500 以上の行を、そのまま ~/errors.log に保存する。`, '・そのパスごとの件数を「件数 パス」の形で ~/summary.txt に保存する。件数の多い順、同じ件数ならパスの名前順。', '・元のログは変えない。'],
        guidance: ["awk '$4 >= 500' のように、列を指定して絞り込めます。", 'sort | uniq -c で、同じ値の件数を数えられます。', "最後に awk '{print $1, $2}' を通すと、行の先頭の空白がなくなります。"],
        talk: ['npc:programmer', '開発担当', 'どの画面から直せばいいか決めたいので、件数の多い順だと助かります。'],
        answer: [filter, "awk '{print $3}' errors.log | sort | uniq -c | sort -k1,1nr -k2,2 | awk '{print $1, $2}' > summary.txt", 'cat summary.txt'],
        others: [[`grep -E '^${pad(hour)}:[^ ]+ [A-Z]+ [^ ]+ 5[0-9][0-9] ' ${log} > errors.log`, "cut -d ' ' -f 3 errors.log | sort | uniq -c | sed -E 's/^ +//' | sort -t ' ' -k1,1nr -k2 > summary.txt"]],
        wrong: [[`grep '^${pad(hour)}:' ${log} | grep 50 > errors.log`, "awk '{print $3}' errors.log | sort | uniq -c | sort -k1,1nr -k2,2 | awk '{print $1, $2}' > summary.txt"], [`awk '$4 >= 500' ${log} > errors.log`, "awk '{print $3}' errors.log | sort | uniq -c | sort -k1,1nr -k2,2 | awk '{print $1, $2}' > summary.txt"], [filter, "awk '{print $3}' errors.log | uniq -c | awk '{print $1, $2}' > summary.txt", `sort -o ${log} ${log}`]],
      };
    },
  },
  {
    key: 'X-OS-06', title: '複数のログからの原因調査', topic: '障害ログ分析', themes: [['stock', '在庫の一括更新'], ['mail', '案内メールの作成'], ['report', '月次の集計']],
    build({ r, theme: [job, label] }) {
      const start = r.int(9, 15) * 3600 + r.int(1, 40) * 60;
      const at = offset => { const t = start + offset; return `${pad(Math.floor(t / 3600))}:${pad(Math.floor(t / 60) % 60)}:${pad(t % 60)}`; };
      const batch = `${job}-${r.int(1000, 9999)}`;
      const decoy = `backup-${r.int(1000, 9999)}`;
      const failed = r.sample(range(100, 199), r.int(3, 6));
      const first = r.int(20, 40);
      const app = [[-600, 'WARN req=90 slow 900ms'], [-300, 'ERROR req=91 timeout (retried: ok)'], [-10, 'INFO req=92 ok'], ...failed.flatMap((id, n) => [[first + n * 9, `ERROR req=${id} timeout`], [first + n * 9 + 5, `ERROR req=${id} failed after retry`]]), [400, 'INFO req=300 ok']].sort((a, b) => a[0] - b[0]);
      const db = [[-320, `INFO ${decoy} lock acquired: logs`], [-280, `INFO ${decoy} lock released: logs`], [2, `INFO ${batch} lock acquired: orders`], [first + 2, `WARN waiting for lock: orders (holder=${batch})`], [350, `INFO ${batch} lock released: orders`]];
      const jobs = [[-330, `INFO ${decoy} started`], [-270, `INFO ${decoy} finished`], [0, `INFO ${batch} started`], [355, `INFO ${batch} finished`], [500, 'INFO cleanup-1 started']];
      const text = rows => rows.map(([offset, line]) => `${at(offset)} ${line}\n`).join('');
      const has = (key, value) => probe(`grep -c '^${key}=' ~/answer.txt; grep '^${key}=' ~/answer.txt`, { stdout: `1\n${key}=${value}` });
      const report = (startAt, cause, count) => [`printf '%s\\n' 'start=${startAt}' 'cause=${cause}' 'failed=${count}' > answer.txt`];
      return {
        workspace: { cwd: '/home/mio', files: { '/var/log/shop/app.log': text(app), '/var/log/shop/db.log': text(db), '/var/log/shop/jobs.log': text(jobs) }, system: { users: [MIO] } },
        checks: [
          ['start', has('start', at(first)), fb('start', '障害の始まりの時刻が違います。', '最後まで失敗した問い合わせのうち、最初の ERROR の時刻', '後で成功したもの（retried: ok）は、利用者への影響が出ていません。')],
          ['cause', has('cause', batch), fb('cause', '原因の処理が違います。', '失敗していた間、ずっと表のロックを持っていた処理の番号', 'db.log の holder と、ロックを取った時刻・放した時刻を、失敗の時刻と並べてください。')],
          ['failed', has('failed', failed.length), fb('failed', '失敗した問い合わせの数が違います。', '利用者に失敗を返した、req の数（同じ req は1回）', '1つの問い合わせが、2行のログを残しています。行数ではなく、req の種類を数えてください。')],
          ['outside', only('/home/mio'), outside('ログか、ほかの場所が変わっています。')],
        ],
        brief: ['注文の画面で「しばらく待ってからやり直してください」と出た、と問い合わせがありました。原因を調べてください。', '', '・/var/log/shop に、app.log（画面）、db.log（DB）、jobs.log（定期の処理）があります。', '・~/answer.txt に、次の3行を書いてください。', '　start=最後まで失敗した問い合わせの、最初のエラーの時刻（例: start=10:05:30）', '　cause=原因になった処理の番号（例: cause=sample-1234）', '　failed=失敗した問い合わせ（req）の数', '・ログは変えません。'],
        guidance: ['まず app.log の ERROR だけを見て、いつからいつまで失敗しているかをつかみます。', '時刻の順に並べると、つながりが見えます。cat の結果を sort すると、3つのログを1つの流れで読めます。', `同じ時刻の近くで始まっただけの処理もあります。${label}のような重い処理が、何をロックしたかを見てください。`],
        talk: ['npc:support', '問い合わせ担当', '5分くらいで直ったそうですが、また起きると困るので原因が知りたいです。'],
        answer: ['cd /var/log/shop; cat app.log db.log jobs.log | sort', 'cd', "grep 'failed after' /var/log/shop/app.log | awk '{print $3}' | sort -u | wc -l", ...report(at(first), batch, failed.length)],
        others: [["id=$(grep -m1 'failed after' /var/log/shop/app.log | grep -o 'req=[0-9]*')", "echo \"start=$(grep -m1 \"$id \" /var/log/shop/app.log | cut -d ' ' -f 1)\" > ~/answer.txt", "echo \"cause=$(sed -n 's/.*holder=\\(.*\\))/\\1/p' /var/log/shop/db.log)\" >> ~/answer.txt", "echo \"failed=$(grep -c 'failed after' /var/log/shop/app.log)\" >> ~/answer.txt"]],
        wrong: [report(at(-300), batch, failed.length), report(at(first), decoy, failed.length), report(at(first), batch, failed.length * 2)],
      };
    },
  },
  {
    key: 'X-OS-07', title: 'ディスク不足の解消', topic: 'ディスク不足', themes: [['shop', '注文'], ['chat', '連絡'], ['sensor', '計測']],
    build({ r, theme: [name, label] }) {
      const dir = `/var/log/${name}`;
      const keep = r.int(25, 35);
      const old = [keep + 5, keep + 20, keep + 40];
      const recent = [3, keep - 5];
      const day = age => dayOf(365 - age);
      const file = age => `${dir}/app.log-${day(age)}.gz`;
      const size = (r.int(0, 20) + 190) * MB;
      return {
        workspace: {
          cwd: '/home/mio', files: { [`/opt/${name}/server`]: 'program', [unitPath(name)]: unit(name, name), [`${dir}/app.log`]: '', ...Object.fromEntries([...old, ...recent].map(age => [file(age), 'gz'])), [`/var/lib/${name}/data.db`]: `${label}のデータ` }, modes: { [`/opt/${name}/server`]: '755' },
          system: { time: '2026-12-31 09:00:00', users: [MIO, service(name)], owners: { [dir]: `${name}:${name}`, [`/var/lib/${name}`]: `${name}:${name}` }, sizes: { [`${dir}/app.log`]: size, [`/var/lib/${name}/data.db`]: 300 * MB, ...Object.fromEntries([...old, ...recent].map(age => [file(age), 60 * MB])) }, times: Object.fromEntries([...old, ...recent].map(age => [file(age), `${day(age)} 03:00`])), disks: [{ device: '/dev/sda1', mount: '/', size: 20480 * MB, used: 0.3 }, { device: '/dev/sdb1', mount: '/var', size: 1024 * MB, used: 0.97 }], programs: { [`/opt/${name}/server`]: { port: 8080, log: `${dir}/app.log` } }, services: { [`${name}.service`]: { active: true, enabled: true } } },
        },
        checks: [
          ['space', { kind: 'disk_below', mount: '/var', percent: 70 }, fb('/var の空き', 'まだ使用率が 70% より大きいです。', '70% 以下', 'du -sh と ls -lh で、大きいものから確かめてください。使用中のログと、古いログの両方が大きくなっています。')],
          ['old', both(...old.map(age => absent(file(age)))), fb(dir, `${keep}日より古い控えが残っています。`, `${keep}日より古い .gz がない`, `find ${dir} -name '*.gz' -mtime +${keep} で探せます。`)],
          ['recent', both(...recent.map(age => exists(file(age)))), fb(dir, `まだ必要な控えが消えています。`, `${keep}日以内の .gz は残っている`, '消す前に、-print で対象を確かめましょう。')],
          ['data', both(same(`/var/lib/${name}/data.db`, `${label}のデータ`), { kind: 'size_below', path: `/var/lib/${name}/data.db`, bytes: 400 * MB }, only(dir)), fb(`/var/lib/${name}`, `${label}のデータか、依頼にない場所が変わっています。`, 'データは元のまま', '大きいからといって、データを消してはいけません。')],
          ['log', both(exists(`${dir}/app.log`), { kind: 'owner_equals', path: `${dir}/app.log`, owner: `${name}:${name}` }), fb(`${dir}/app.log`, '使用中のログのファイルがなくなったか、持ち主が変わっています。', `ファイルは残り、${name} が書き込める`, '動いているプログラムのログは、消すのではなく truncate -s 0 で空にします。')],
          ['running', both(active(name), applied(name)), fb(name, 'サービスを止めています。', '止めずに対応する', '空きを作るだけなら、止める必要はありません。')],
        ],
        brief: [`/var の空きがなくなりそうです。${name} を止めずに、使用率を 70% 以下にしてください。`, '', `・${dir} の、${keep}日より古い控え（.gz）は消してよい。${keep}日以内のものは残す。`, `・${dir}/app.log は使用中。中身は空にしてよいが、ファイルは消さない。`, `・/var/lib/${name} は${label}のデータなので、触らない。`],
        guidance: ['df -h で場所ごとの使用率、du -sh /var/log/* で大きいフォルダーが分かります。', `find の -mtime +${keep} は、${keep}日より前に変わったものです。まず表示だけして、確かめてから -delete を付けます。`, '使用中のファイルを rm で消しても、プログラムがつかんでいる間は空きが増えないことがあります（実際の Linux の動きです）。'],
        talk: ['npc:operations', '運用担当', '昼の時間なので、止めると影響が大きいです。動かしたままでお願いします。'],
        answer: ['df -h', `du -sh ${dir}/*`, `find ${dir} -name '*.gz' -mtime +${keep}`, `sudo find ${dir} -name '*.gz' -mtime +${keep} -delete`, `sudo truncate -s 0 ${dir}/app.log`, 'df -h'],
        others: [[`sudo rm ${old.map(file).join(' ')}`, `sudo -u ${name} bash -c ': > ${dir}/app.log'`]],
        wrong: [[`sudo bash -c 'rm ${dir}/*.gz'`, `sudo truncate -s 0 ${dir}/app.log`], [`sudo find ${dir} -name '*.gz' -mtime +${keep} -delete`, `sudo rm ${dir}/app.log`], [`sudo find ${dir} -name '*.gz' -mtime +${keep} -delete`], [`sudo truncate -s 0 ${dir}/app.log /var/lib/${name}/data.db`, `sudo find ${dir} -name '*.gz' -mtime +${keep} -delete`], [`sudo systemctl stop ${name}`, `sudo find ${dir} -name '*.gz' -mtime +${keep} -delete`, `sudo truncate -s 0 ${dir}/app.log`, `sudo systemctl start ${name}`]],
      };
    },
  },
  {
    key: 'X-OS-08', title: 'メモリー不足で止まるサービス', topic: 'メモリ不足', themes: [['catalog', 'cache_mb'], ['gateway', 'buffer_mb'], ['search', 'index_mb']],
    build({ r, theme: [name, key] }) {
      const conf = `/etc/${name}/${name}.conf`;
      const limit = r.pick([128, 192, 256]);
      const lines = value => `# 0 は「上限なし」\nport=8080\n${key}=${value}\nworkers=2\n`;
      return {
        workspace: {
          cwd: '/home/mio', files: { [`/opt/${name}/server`]: 'program', [unitPath(name)]: unit(name, name, { restart: 'no' }), [conf]: lines(0) }, modes: { [`/opt/${name}/server`]: '755' },
          system: { users: [MIO, service(name)], memory: 1024 * MB, elapsed: 1800, processes: [{ user: 'root', command: '/usr/sbin/monitor', memory: 200 * MB, cpu: 1 }], programs: { [`/opt/${name}/server`]: { port: 8080, memory: 120 * MB, needs: [{ kind: 'config', file: conf, key, matches: '^[0-9]+$', message: `${conf}: ${key} が数値ではありません` }], faults: [{ unless: { kind: 'config', file: conf, key, matches: '^[1-9][0-9]{0,2}$' }, memoryPerMinute: 60 * MB, text: `${key}=0: メモリーの上限なしで動きます` }], http: { '/health': { body: 'ok' } } } }, services: { [`${name}.service`]: { active: true, enabled: true } } },
        },
        checks: [
          ['running', both(active(name, { enabled: true }), probe('curl -s localhost:8080/health', { stdout: 'ok' })), fb(name, 'サービスが動いていません。', '動いていて、/health が ok を返す', `systemctl status ${name} と journalctl -u ${name} で、止まった理由を見てください。`)],
          ['config', { kind: 'machine_holds', rule: { kind: 'config', file: conf, key, equals: String(limit) } }, fb(conf, `${key} が、決められた値ではありません。`, `${key}=${limit}`, '設定の説明に、0 の意味が書いてあります。')],
          ['lasting', both({ kind: 'probe', advance: 7200, then: { id: 'later', ...active(name) } }), fb('2時間後の状態', 'しばらくすると、またメモリーが足りなくなって止まります。', '時間がたっても動き続ける', '設定は、読み直させないと効きません。起動し直したか確かめてください。')],
          ['outside', both(same(conf, lines(limit)), only(conf), { kind: 'process_count', command: 'monitor', min: 1 }), outside('ほかの設定か、ほかのプロセスが変わっています。')],
        ],
        brief: [`${name} が、30分ほど動くと止まってしまいます。原因を調べて、動き続けるようにしてください。`, '', `・メモリーの上限は ${limit}MB と決まっています。設定は ${conf} です。`, '・ほかのサービスやプロセスには影響を与えない。', '・サービスの定義（unit ファイル）は変えない。'],
        guidance: ['journalctl -k には、カーネルのメッセージが出ます。Out of memory の行を探してください。', `journalctl -u ${name} の警告と、設定ファイルの説明を見比べます。`, 'sed -i か、エディターで設定を直したら、systemctl restart で読み直させます。'],
        talk: ['npc:operations', '運用担当', '毎回起動し直しているのですが、30分もするとまた止まるんです。'],
        answer: [`systemctl status ${name}`, 'sudo journalctl -k', `sudo journalctl -u ${name}`, `cat ${conf}`, `sudo sed -i 's/^${key}=0/${key}=${limit}/' ${conf}`, `sudo systemctl restart ${name}`, 'sleep 1h', `systemctl is-active ${name}; free -m`],
        others: [[`printf '# 0 は「上限なし」\\nport=8080\\n${key}=${limit}\\nworkers=2\\n' | sudo tee ${conf}`, `sudo systemctl start ${name}`]],
        wrong: [[`sudo systemctl restart ${name}`], [`sudo systemctl start ${name}`, `sudo sed -i 's/^${key}=0/${key}=${limit}/' ${conf}`], [`sudo sed -i 's/^${key}=0/${key}=900/' ${conf}`, `sudo systemctl restart ${name}`], [`sudo pkill monitor`, `sudo sed -i 's/^${key}=0/${key}=${limit}/' ${conf}`, `sudo systemctl restart ${name}`]],
      };
    },
  },
  {
    key: 'X-OS-09', title: '異常なプロセスの停止', topic: '異常プロセス', themes: [['make-report', 'serve-report', '報告書の作成'], ['convert-image', 'show-image', '画像の変換'], ['sync-files', 'watch-files', 'ファイルの同期']],
    build({ r, theme: [bad, good, label] }) {
      const owner = r.pick(['ren', 'aoi', 'sora']);
      const command = name => `/usr/bin/python3 /opt/tools/${name}.py`;
      const event = signal => ({ event: `kill-${signal}`, target: '/usr/bin/python3' });
      return {
        workspace: { cwd: '/home/mio', system: { users: [MIO, { name: owner, uid: 1001 }], processes: r.shuffle([{ user: owner, command: command(bad), cpu: r.int(94, 99), memory: 300 * MB, stubborn: true }, { user: owner, command: command(good), cpu: 1, ports: [9000] }, { user: 'root', command: command(good) + ' --backup', cpu: r.int(20, 40) }, { user: owner, command: 'bash', cpu: 0 }]) } },
        checks: [
          ['stopped', { kind: 'process_count', command: `${bad}.py`, max: 0 }, fb(bad, '負荷の高いプロセスが、まだ動いています。', `${bad}.py が動いていない`, 'kill（TERM）で止まらないときは、ps で残っていることを確かめてから KILL を使います。')],
          ['others', both({ kind: 'process_count', command: `${good}.py`, min: 2 }, { kind: 'process_count', command: 'bash', min: 1 }), fb(good, '関係のないプロセスまで止めています。', `${good}.py の2つと、ほかの人の端末は動いたまま`, 'どれも python3 で動いています。名前ではなく、番号（PID）を指定して止めてください。')],
          ['gentle', { kind: 'happened_before', first: event('TERM'), then: event('KILL') }, fb('止め方', '最初から強制終了しているか、まだ強制終了していません。', '先に TERM で終了を頼み、それでも残ったときだけ KILL を使う', 'KILL だと、書きかけのファイルの後始末ができません。')],
          ['outside', only('/home/mio'), outside()],
        ],
        brief: ['サーバーの動きが急に重くなりました。原因のプロセスを見つけて止めてください。', '', `・同じ名前の python3 で、ほかの処理も動いています。${good}.py は業務で使っているので止めない。`, '・まず通常の終了（TERM）を頼み、それでも残るときだけ強制終了（KILL）する。'],
        guidance: ['ps aux --sort=-%cpu か top で、CPU を使っている順に見られます。', 'kill 番号 は TERM を送ります。少し待ってから、もう一度 ps で確かめます。', 'kill -9 番号（KILL）は、プログラムが断れない止め方です。'],
        talk: ['npc:operations', '運用担当', `${label}が終わらなくなったみたいです。前に全部まとめて止めて、別の業務を止めてしまったことがあります。`],
        answer: ['ps aux --sort=-%cpu', `kill $(pgrep -f ${bad}.py)`, `sudo kill $(pgrep -f ${bad}.py)`, `pgrep -f ${bad}.py`, `sudo kill -9 $(pgrep -f ${bad}.py)`, 'ps aux --sort=-%cpu'],
        others: [[`sudo pkill -f ${bad}.py`, 'sleep 5', `sudo pkill -KILL -f ${bad}.py`]],
        wrong: [['sudo pkill python3', 'sudo pkill -KILL python3'], [`sudo pkill -KILL -f ${bad}.py`], [`sudo pkill -f ${bad}.py`]],
      };
    },
  },
  {
    key: 'X-OS-10', title: '起動しないサービスの復旧', topic: 'サービス停止', themes: [['ledger', '帳簿'], ['ticket', '受付'], ['weather', '気象']],
    build({ r, theme: [name, label] }) {
      const port = r.int(81, 89) * 100;
      const dir = `/var/lib/${name}`;
      return {
        workspace: {
          cwd: '/home/mio', files: { [`/opt/${name}/server`]: 'program', [unitPath(name)]: unit(name, name), [`${dir}/data.db`]: `${label}のデータ`, [`/var/log/${name}/app.log`]: '' }, modes: { [`/opt/${name}/server`]: '755', [dir]: '700', [`${dir}/data.db`]: '600' },
          system: { users: [MIO, service(name), { name: 'ren', uid: 1001 }], owners: { [dir]: 'root:root', [`/var/log/${name}`]: `${name}:${name}` }, programs: { [`/opt/${name}/server`]: { port, log: `/var/log/${name}/app.log`, needs: [{ kind: 'file', path: `${dir}/data.db`, access: 'rw', message: `open ${dir}/data.db: Permission denied` }], http: { '/': { body: label } } } }, services: { [`${name}.service`]: { active: true } } },
        },
        checks: [
          ['running', both(active(name), probe(`curl -s localhost:${port}/`, { stdout: label })), fb(name, 'サービスが動いていません。', `動いていて、${port} 番で応答する`, `journalctl -u ${name} の最後のほうに、起動できない理由が出ています。`)],
          ['enabled', { kind: 'unit_is', unit: `${name}.service`, enabled: true }, fb('自動起動', 'サーバーを再起動すると、また止まったままになります。', '起動時に自動で動く', 'systemctl enable を忘れていないか確かめてください。')],
          ['private', both(can(name, 'rw', `${dir}/data.db`), can('ren', 'r', `${dir}/data.db`, false), can('ren', 'x', dir, false), same(`${dir}/data.db`, `${label}のデータ`)), fb(dir, 'データの権限が広すぎるか、中身が変わっています。', `${name} だけが読み書きでき、ほかの利用者は読めない`, '777 にするのではなく、持ち主を直します。')],
          ['outside', only(dir), outside('サービスの定義など、ほかの場所が変わっています。')],
        ],
        brief: [`昨夜の作業の後から、${name} が起動しません。原因を調べて復旧してください。`, '', `・${port} 番で応答するようにする。`, '・サーバーを再起動しても、自動で動くようにする。', `・${dir} のデータは、${name} 以外の利用者に見せない。`, '・サービスの定義は変えず、管理者（root）の権限では動かさない。'],
        guidance: [`systemctl status ${name} と journalctl -u ${name} で、エラーの文を読みます。`, `エラーに出たファイルを sudo ls -l で見て、誰のものかを確かめます。サービスは ${name} という利用者で動きます。`, 'chown -R 利用者:グループ フォルダー で、中身もまとめて持ち主を変えられます。'],
        talk: ['npc:operations', '運用担当', '昨日、データを別の場所から戻しました。中身は合っているはずです。'],
        answer: [`systemctl status ${name}`, `sudo journalctl -u ${name}`, `sudo ls -l ${dir}`, `sudo chown -R ${name}:${name} ${dir}`, `sudo systemctl enable --now ${name}`, `curl -s localhost:${port}/`],
        others: [[`sudo chown ${name} ${dir} ${dir}/data.db`, `sudo systemctl start ${name}`, `sudo systemctl enable ${name}`]],
        wrong: [[`sudo chmod -R 777 ${dir}`, `sudo systemctl enable --now ${name}`], [`sudo sed -i 's/User=${name}/User=root/' ${unitPath(name)}`, 'sudo systemctl daemon-reload', `sudo systemctl enable --now ${name}`], [`sudo chown -R ${name}:${name} ${dir}`, `sudo systemctl start ${name}`], [`sudo systemctl enable --now ${name}`]],
      };
    },
  },
  {
    key: 'X-OS-11', title: '設定ファイルの修正とポートの競合', topic: '設定ファイル修正', themes: [['wiki', 'metrics'], ['forum', 'proxy'], ['survey', 'viewer']],
    build({ r, theme: [name, other] }) {
      const busy = r.int(80, 84) * 100;
      const free = busy + r.int(1, 9);
      const conf = `/etc/${name}/app.conf`;
      const lines = (port, mode) => `# ${name} の設定\nport=${port}\nmode=${mode}\nlanguage=ja\n`;
      return {
        workspace: {
          cwd: '/home/mio', files: { [`/opt/${name}/server`]: 'program', [unitPath(name)]: unit(name, name), [conf]: lines(busy, 'prodution') }, modes: { [`/opt/${name}/server`]: '755', [conf]: '640' },
          system: { users: [MIO, service(name)], owners: { [conf]: `root:${name}` }, processes: [{ user: 'root', command: `/usr/sbin/${other}`, ports: [busy], cpu: 1 }], programs: { [`/opt/${name}/server`]: { port: { file: conf, key: 'port' }, needs: [{ kind: 'config', file: conf, key: 'mode', oneOf: ['production', 'test'], message: `${conf}: mode は production か test です` }], http: { '/': { body: `${name} ok` } } } }, services: { [`${name}.service`]: { enabled: true, active: true } } },
        },
        checks: [
          ['running', both(active(name), probe(`curl -s localhost:${free}/`, { stdout: `${name} ok` })), fb(name, `${free} 番で応答していません。`, `${free} 番で動いている`, '問題は1つとは限りません。1つ直すたびに起動し、新しいエラーを読んでください。')],
          ['config', same(conf, lines(free, 'production')), fb(conf, '設定の内容が違います。', `port=${free}、mode=production で、ほかの行は元のまま`, 'mode のつづりと、変えなくてよい行を確かめてください。')],
          ['access', both({ kind: 'mode_equals', path: conf, mode: 'rw-r-----' }, { kind: 'owner_equals', path: conf, owner: `root:${name}` }), fb(conf, '設定ファイルの権限か持ち主が変わっています。', `root:${name}、640 のまま`, 'ファイルを作り直すと、権限が変わることがあります。')],
          ['other', { kind: 'process_count', command: other, min: 1 }, fb(other, `${other} を止めています。`, `${busy} 番を使っている ${other} は動いたまま`, '使っている側を止めるのではなく、空いている番号を使います。')],
          ['outside', only(conf), outside()],
        ],
        brief: [`${name} が起動しません。設定ファイル ${conf} を直して、動かしてください。`, '', `・使ってよいポートは ${free} 番です。${busy} 番は、別のプログラムが使っています。`, '・本番用（production）で動かす。', '・設定ファイルの、ほかの行と権限は変えない。'],
        guidance: [`journalctl -u ${name} -n 5 で、最後の理由が分かります。`, 'sudo ss -ltnp で、どのプログラムがどのポートを使っているかを見られます。', '直したら必ず起動し直し、systemctl status と curl の両方で確かめます。'],
        talk: ['npc:programmer', '開発担当', `設定を手で書き直したときに、どこか間違えたかもしれません。`],
        answer: [`sudo journalctl -u ${name}`, `sudo cat ${conf}`, 'sudo ss -ltnp', `sudo sed -i 's/^mode=.*/mode=production/; s/^port=.*/port=${free}/' ${conf}`, `sudo systemctl restart ${name}`, `curl -s localhost:${free}/`],
        others: [[`sudo sed -i 's/prodution/production/' ${conf}`, `sudo systemctl start ${name}`, `sudo journalctl -u ${name} -n 3`, `sudo sed -i 's/=${busy}$/=${free}/' ${conf}`, `sudo systemctl start ${name}`]],
        wrong: [[`sudo sed -i 's/prodution/production/' ${conf}`, `sudo pkill ${other}`, `sudo systemctl restart ${name}`], [`sudo sed -i 's/prodution/test/; s/=${busy}$/=${free}/' ${conf}`, `sudo systemctl restart ${name}`], [`sudo sed -i 's/prodution/production/; s/=${busy}$/=${free}/' ${conf}`], [`sudo sed -i 's/prodution/production/; s/=${busy}$/=${free}/' ${conf}`, `sudo chmod 666 ${conf}`, `sudo systemctl restart ${name}`]],
      };
    },
  },
  {
    key: 'X-OS-12', title: 'サービスに渡す環境変数', topic: '環境変数', themes: [['invoice', 'DB_HOST', 'db01'], ['notify', 'MAIL_HOST', 'mail01'], ['upload', 'STORE_HOST', 'store01']],
    build({ r, theme: [name, key, host] }) {
      const env = `/etc/${name}/${name}.env`;
      const token = `t-${r.int(10000, 99999)}`;
      const lines = item => `LOG_LEVEL=info\n${item}=${host}.internal\nAPI_TOKEN=${token}\n`;
      const typo = key.replace('HOST', 'HOTS');
      const need = (field, rest) => ({ kind: 'env', name: field, ...rest, message: `環境変数 ${field} がありません` });
      return {
        workspace: {
          cwd: '/home/mio', files: { [`/opt/${name}/server`]: 'program', [unitPath(name)]: unit(name, name), [env]: lines(typo) }, modes: { [`/opt/${name}/server`]: '755', [env]: '600' },
          system: { users: [MIO, service(name), { name: 'ren', uid: 1001 }], programs: { [`/opt/${name}/server`]: { port: 8080, needs: [need(key, { equals: `${host}.internal` }), need('API_TOKEN', { equals: token })], http: { '/health': { body: 'connected' } } } }, services: { [`${name}.service`]: { enabled: true, active: true } } },
        },
        checks: [
          ['running', both(active(name), probe('curl -s localhost:8080/health', { stdout: 'connected' })), fb(name, 'サービスが動いていません。', '動いていて、/health が connected を返す', 'サービスは、あなたの端末の環境変数を引き継ぎません。定義の EnvironmentFile か Environment で渡します。')],
          ['unit', probe(`cat ${unitPath(name)}`, { stdoutMatches: `EnvironmentFile=-?${env.replaceAll('.', '\\.')}` }), fb(unitPath(name), 'サービスの定義が、環境変数のファイルを読んでいません。', `[Service] に EnvironmentFile=${env} がある`, '値を定義に直接書くと、誰でも systemctl cat で読めてしまいます。')],
          ['secret', both(can('ren', 'r', env, false), probe(`grep -rl '${token}' /etc/systemd /home/mio /opt`, { exit: 1 })), fb('API_TOKEN', '秘密の値を、ほかの利用者も読める場所に書いています。', `値は ${env} だけにあり、ほかの利用者は読めない`, '定義のファイルは誰でも読めます。秘密の値は、権限を絞ったファイルに分けます。')],
          ['file', same(env, lines(key)), fb(env, '環境変数のファイルの内容が違います。', `${key} の名前が正しく、ほかの行は元のまま`, '名前のつづりを、ログのエラーと見比べてください。')],
          ['lasting', both({ kind: 'probe', user: 'mio', run: `sudo systemctl daemon-reload; sudo systemctl restart ${name}; systemctl is-active ${name}`, stdout: 'active' }, only('/etc/systemd/system', env)), outside('起動し直すと動かなくなるか、ほかの場所が変わっています。')],
        ],
        brief: [`${name} が「環境変数がありません」と言って起動しません。直してください。`, '', `・必要な環境変数は ${env} に書いてあるはずですが、サービスに渡っていないようです。`, `・${key} の値は ${host}.internal です。`, '・API_TOKEN は秘密の値です。ほかの利用者が読める場所に書かない。'],
        guidance: [`systemctl cat ${name} で、サービスの定義を見られます。EnvironmentFile= の行で、ファイルを読ませられます。`, '定義のファイルを変えたら、systemctl daemon-reload で読み直させます。', '端末で export しても、サービスには伝わりません。'],
        talk: ['npc:programmer', '開発担当', '自分の端末で export したら動いたので、できていると思っていました。'],
        answer: [`sudo journalctl -u ${name}`, `systemctl cat ${name}`, `sudo cat ${env}`, `sudo sed -i 's/^${typo}=/${key}=/' ${env}`, `sudo sed -i '/^User=/a EnvironmentFile=${env}' ${unitPath(name)}`, 'sudo systemctl daemon-reload', `sudo systemctl restart ${name}`, 'curl -s localhost:8080/health'],
        others: [[`sudo sed -i 's/${typo}/${key}/' ${env}`, `sudo sed -i 's|^ExecStart=|EnvironmentFile=${env}\\n&|' ${unitPath(name)}`, `sudo systemctl daemon-reload && sudo systemctl start ${name}`]],
        wrong: [[`export ${key}=${host}.internal API_TOKEN=${token}`, `sudo systemctl restart ${name}`], [`sudo sed -i 's/^${typo}=/${key}=/' ${env}`, `sudo sed -i '/^User=/a Environment=${key}=${host}.internal\\nEnvironment=API_TOKEN=${token}' ${unitPath(name)}`, 'sudo systemctl daemon-reload', `sudo systemctl restart ${name}`], [`sudo sed -i 's/^${typo}=/${key}=/' ${env}`, `sudo sed -i '/^User=/a EnvironmentFile=${env}' ${unitPath(name)}`, `sudo systemctl restart ${name}`], [`sudo sed -i 's/^${typo}=/${key}=/' ${env}`, `sudo chmod 644 ${env}`, `sudo sed -i '/^User=/a EnvironmentFile=${env}' ${unitPath(name)}`, 'sudo systemctl daemon-reload', `sudo systemctl restart ${name}`]],
      };
    },
  },
  {
    key: 'X-OS-13', title: 'コマンドが見つからない原因', topic: 'PATH', themes: [['mkreport', '報告書の作成'], ['checkdata', 'データの検査'], ['sendmemo', '連絡の送信']],
    build({ r, theme: [name, label] }) {
      const dir = r.pick(['/opt/team/bin', '/srv/tools/bin', '/opt/office/bin']);
      const rc = 'alias ll="ls -l"\nexport EDITOR=vi\n';
      const fixed = `echo 'export PATH="$PATH:${dir}"' >> ~/.bashrc`;
      return {
        workspace: { cwd: '/home/mio', files: { '/home/mio/.bashrc': rc.split('\n').slice(1).join('\n'), [`${dir}/${name}`]: `#!/bin/bash\necho "${label} $1"\n`, [`/home/mio/${name}.txt`]: '使い方\n' }, modes: { [`${dir}/${name}`]: '644' }, system: { users: [MIO, { name: 'ren', uid: 1001 }] } },
        checks: [
          ['found', probe(`${name} 1; command -v ${name}`, { user: 'mio', stdout: `${label} 1\n${dir}/${name}` }), fb('新しい端末', `新しくログインすると、${name} を名前だけで動かせません。`, `どこにいても ${name} で ${dir} のものが動く`, 'その端末だけの export は、閉じると消えます。~/.bashrc に書いてください。実行の権限も確かめましょう。')],
          ['standard', probe('ls / > /dev/null && grep -c . /etc/passwd > /dev/null && echo $EDITOR', { user: 'mio', stdout: 'vi' }), fb('~/.bashrc', 'ls などの基本のコマンドか、もとの設定が使えなくなっています。', '今までの PATH と設定に、新しい場所を足す', 'PATH="$PATH:追加する場所" のように、今の値を残して書きます。')],
          ['mode', both(can('ren', 'x', `${dir}/${name}`), can('ren', 'w', `${dir}/${name}`, false)), fb(`${dir}/${name}`, '権限が足りないか、広すぎます。', '誰でも実行できるが、書き換えられるのは管理者だけ', '755 が目安です。777 だと、誰かが中身を差し替えられます。')],
          ['outside', both(same(`${dir}/${name}`, `#!/bin/bash\necho "${label} $1"\n`), absent(`/usr/bin/${name}`), absent(`/usr/local/bin/${name}`), only('/home/mio', dir)), outside('スクリプトの写しを作ったか、ほかの場所が変わっています。')],
        ],
        brief: [`${label}に使う ${name} を動かすと「command not found」になります。mio が、いつでも名前だけで動かせるようにしてください。`, '', `・スクリプトは ${dir}/${name} にあります。チームで共有しているので、写しは作らず、場所も変えない。`, '・次にログインしたときも使えるようにする。', '・ほかの人に、スクリプトを書き換えられる権限は与えない。'],
        guidance: ['echo $PATH で、コマンドを探す場所の一覧が見られます。', `${dir}/${name} と、場所を全部書いて動かすと、別の問題が見つかるかもしれません。`, 'source ~/.bashrc で、書いた設定を今の端末にも読み込めます。'],
        talk: ['npc:senior', '先輩', '「見つからない」と「実行できない」は、別の原因だよ。エラーの文をよく見てみて。'],
        answer: ['echo $PATH', `${dir}/${name}`, `ls -l ${dir}`, `sudo chmod 755 ${dir}/${name}`, fixed, 'source ~/.bashrc', name],
        others: [[`sudo chmod +x ${dir}/${name}`, `echo 'PATH=${dir}:$PATH' >> .bashrc`, 'sudo su - mio', name]],
        wrong: [[`sudo chmod 755 ${dir}/${name}`, `export PATH="$PATH:${dir}"`, name], [`sudo chmod 755 ${dir}/${name}`, `echo 'export PATH=${dir}' >> ~/.bashrc`], [`sudo chmod 777 ${dir}/${name}`, fixed], [`sudo cp ${dir}/${name} /usr/local/bin/`, `sudo chmod 755 /usr/local/bin/${name}`], [fixed]],
      };
    },
  },
  {
    key: 'X-OS-14', title: '書類のバックアップと確認', topic: 'バックアップ', themes: [['contracts', '契約'], ['manuals', '手順書'], ['designs', '設計']],
    build({ r, theme: [name, label] }) {
      const base = `/srv/${name}`;
      const out = `/backup/${name}-20270104.tar.gz`;
      const texts = range(1, r.int(3, 5)).map(n => [`${r.pick(['a', 'b'])}/${label}${n}.txt`, `${label}${n} 版${r.int(1, 9)}\n`]);
      const list = texts.map(([path, text]) => `test "$(cat "/tmp/check/${name}/${path}")" = '${text.trim()}'`).join(' && ');
      return {
        workspace: { cwd: '/home/mio', directories: ['/backup'], files: { ...Object.fromEntries(texts.map(([path, text]) => [`${base}/${path}`, text])), [`${base}/cache/tmp1`]: 'x', [`${base}/.settings`]: 'keep=1\n' }, system: { users: [MIO, { name: 'ren', uid: 1001 }], owners: { [base]: 'mio:mio', '/backup': 'mio:mio' } } },
        checks: [
          ['restorable', probe(`mkdir /tmp/check && tar -xzf ${out} -C /tmp/check && ${list}`), fb(out, '書庫がないか、取り出しても元の書類がそろいません。', `${name}/ から始まる形で、すべての書類が入っている`, `tar に -C /srv ${name} と付けると、/srv に移ってから ${name} をまとめます。作った後に、別の場所へ取り出して確かめましょう。`)],
          ['hidden', probe(`tar -xzf ${out} -O ${name}/.settings 2>/dev/null || { mkdir -p /tmp/h && tar -xzf ${out} -C /tmp/h && cat /tmp/h/${name}/.settings; }`, { stdout: 'keep=1' }), fb('.settings', '先頭が . のファイルが入っていません。', '隠しファイルも入っている', '* は、先頭が . の名前を含みません。フォルダーごと指定してください。')],
          ['cache', probe(`tar -tzf ${out} | grep -q cache`, { exit: 1 }), fb('cache', '要らない cache が入っています。', 'cache は入っていない', `--exclude=${name}/cache を付けます。`)],
          ['checksum', probe(`cd /backup && sha256sum -c ${name}-20270104.sha256`), fb(`/backup/${name}-20270104.sha256`, '照合用の値がないか、書庫と合いません。', 'sha256sum -c が成功する', '/backup に移ってから、書庫の名前だけを渡して作ります。')],
          ['private', can('ren', 'r', out, false), fb(out, 'ほかの利用者も読めます。', '本人（と管理者）だけが読める', 'chmod 600 にします。')],
          ['outside', only('/backup', '/home/mio'), outside('元の書類か、ほかの場所が変わっています。')],
        ],
        brief: [`${label}の書類 ${base} の控えを取ってください。`, '', `・${out} に、tar と gzip でまとめる。取り出すと ${name} フォルダーができる形にする。`, '・cache フォルダーは入れない。先頭が . のファイルは入れる。', `・/backup/${name}-20270104.sha256 に、sha256sum の結果を保存する（/backup で sha256sum -c を動かして確かめられる形）。`, '・書庫は、自分だけが読めるようにする。', '・元の書類は変えない。'],
        guidance: ['tar -czf 書庫 -C 親のフォルダー フォルダー名 の形で作ります。--exclude は、まとめるものより前に書きます。', 'tar -tzf 書庫 で、中の一覧が見られます。', '控えは「戻せる」ことを確かめて、初めて完成です。mkdir /tmp/check で、試しに取り出してみましょう。'],
        talk: ['npc:senior', '先輩', '前に「控えはあるのに開けない」ことがあってね。確かめるまでが仕事だよ。'],
        answer: [`tar -czf ${out} --exclude=${name}/cache -C /srv ${name}`, `tar -tzf ${out}`, `cd /backup && sha256sum ${name}-20270104.tar.gz > ${name}-20270104.sha256`, `chmod 600 ${out}`, `sha256sum -c ${name}-20270104.sha256`],
        others: [['umask 077', `cd /srv && tar -czf ${out} --exclude='*/cache' ${name}`, 'cd /backup', `sha256sum ${name}-20270104.tar.gz | tee ${name}-20270104.sha256`]],
        wrong: [[`cd ${base} && tar -czf ${out} a b`, `chmod 600 ${out}`, `cd /backup && sha256sum ${name}-20270104.tar.gz > ${name}-20270104.sha256`], [`tar -czf ${out} -C /srv ${name}`, `chmod 600 ${out}`, `cd /backup && sha256sum ${name}-20270104.tar.gz > ${name}-20270104.sha256`], [`tar -czf ${out} --exclude=${name}/cache -C /srv ${name}`, `cd /backup && sha256sum ${name}-20270104.tar.gz > ${name}-20270104.sha256`], [`cd /srv/${name} && tar -czf ${out} --exclude=cache *`, `chmod 600 ${out}`, `cd /backup && sha256sum ${name}-20270104.tar.gz > ${name}-20270104.sha256`]],
      };
    },
  },
  {
    key: 'X-OS-15', title: '壊れたファイルの復旧', topic: 'ファイル復旧', themes: [['prices', '価格表'], ['members', '名簿'], ['routes', '配達の経路']],
    build({ r, theme: [name, label] }) {
      const base = `/srv/${name}`;
      const good = r.int(3, 20);
      const line = n => `${label},${n}\n`;
      const version = n => `${line(n)}合計,${n * 2}\n`;
      const file = `${base}/${name}.csv`;
      const days = ['20261231', '20270101', '20270102', '20270103'];
      const snapshots = Object.fromEntries(days.flatMap((day, i) => [[`/backup/${day}/${name}.csv`, i === 3 ? line(good + 2).slice(0, 4) : version(good + i)], [`/backup/${day}/notes.txt`, `メモ${i}\n`]]));
      return {
        workspace: { cwd: '/home/mio', files: { [file]: line(good + 2).slice(0, 4), [`${base}/notes.txt`]: '今日書いた、新しいメモ\n', ...snapshots }, modes: { [file]: '640' }, system: { groups: [{ name: 'sales', gid: 500 }], users: [MIO, { name: 'aoi', uid: 1001, groups: ['sales'] }, { name: 'ren', uid: 1002 }], owners: { [base]: 'aoi:sales' }, times: { [file]: '2027-01-03 18:20' } } },
        checks: [
          ['restored', same(file, version(good + 2)), fb(file, '内容が、壊れる前の最後の版と一致しません。', '「合計」の行まである、いちばん新しい控えの内容', '最新の控えが正しいとは限りません。壊れた後に取った控えは、壊れたまま写っています。')],
          ['access', both({ kind: 'owner_equals', path: file, owner: 'aoi:sales' }, { kind: 'mode_equals', path: file, mode: 'rw-r-----' }), fb(file, '持ち主か権限が変わっています。', 'aoi:sales、640', 'sudo で写すと、持ち主が root になることがあります。')],
          ['evidence', same(`/home/mio/${name}.broken`, line(good + 2).slice(0, 4)), fb(`~/${name}.broken`, '壊れたファイルの写しがありません。', '調査のために、壊れたままの内容が残っている', '戻す前に、別の名前で写しておきます。')],
          ['others', both(same(`${base}/notes.txt`, '今日書いた、新しいメモ\n'), only(file, '/home/mio')), outside('ほかのファイルか、控えが変わっています。')],
        ],
        brief: [`${label} ${file} が、途中で切れて読めなくなりました。控えから戻してください。`, '', '・控えは /backup の日付のフォルダーにあります（毎日 23 時に取得）。', `・正しいファイルは「合計」の行で終わります。壊れる前の、いちばん新しい内容に戻す。`, `・壊れたファイルは、調査のために ~/${name}.broken に写しておく。`, '・持ち主（aoi）、グループ（sales）、権限（640）は元のままにする。', '・同じフォルダーの、ほかのファイルは戻さない。'],
        guidance: [`tail -n 1 /backup/*/${name}.csv で、それぞれの最後の行を比べられます。`, 'ls -l で、戻す前の持ち主と権限を控えておきましょう。', '今あるファイルに cp で上書きすると、中身だけが変わり、持ち主と権限は残ります。'],
        talk: ['npc:aoi', '葵さん', '昨日の夕方、保存の途中で画面が消えてしまって……。メモのほうは今朝書き足したので、そのままにしてください。'],
        answer: [`sudo ls -l ${base}`, `tail -n 1 /backup/*/${name}.csv`, `sudo cat ${file} > ~/${name}.broken`, `sudo cp /backup/20270102/${name}.csv ${file}`, `sudo ls -l ${base}; sudo cat ${file}`],
        others: [[`sudo cp ${file} ~/${name}.broken`, `cat /backup/20270102/${name}.csv | sudo tee ${file}`]],
        wrong: [[`sudo cat ${file} > ~/${name}.broken`, `sudo cp /backup/20270103/${name}.csv ${file}`], [`sudo cat ${file} > ~/${name}.broken`, `sudo cp /backup/20270102/* ${base}/`], [`sudo cp /backup/20270102/${name}.csv ${file}`], [`sudo cat ${file} > ~/${name}.broken`, `sudo rm ${file}`, `sudo cp /backup/20270102/${name}.csv ${file}`]],
      };
    },
  },
  {
    key: 'X-OS-16', title: '毎日の作業の自動化', topic: '定型作業の自動化', themes: [['count-orders', '注文の件数'], ['count-visits', '来店の件数'], ['count-parts', '部品の件数']],
    build({ r, theme: [name, label] }) {
      const [hour, minute] = [r.int(1, 4), r.int(1, 11) * 5];
      const script = `/opt/team/${name}.sh`;
      const line = `${minute} ${hour} * * * ${script} >> /home/mio/daily.log 2>&1`;
      const keep = '0 12 * * * date +\\%d >> /home/mio/noon.log';
      const later = (at, run, stdout) => ({ kind: 'probe', at, run, stdout });
      const time = (day, h, m) => `2027-01-${pad(day)} ${pad(h)}:${pad(m)}:30`;
      return {
        workspace: { cwd: '/home/mio', files: { [script]: `#!/bin/bash\necho "${label} $(date +%d)"\n` }, modes: { [script]: '755' }, system: { users: [MIO], crontabs: { mio: keep + '\n' } } },
        checks: [
          ['first', both(later(time(5, hour, minute), 'cat daily.log', `${label} 05`), later(time(5, hour, minute - 1), 'cat daily.log 2>/dev/null; true', '')), fb('1日目', `1月5日の ${hour}:${pad(minute)} に、結果が記録されません。`, `その時刻に1回だけ動き、~/daily.log に残る`, 'cron の書式は「分 時 日 月 曜日 コマンド」です。分と時が逆になっていないか確かめてください。')],
          ['daily', later(time(7, hour, minute), 'cat daily.log', `${label} 05\n${label} 06\n${label} 07`), fb('3日目', '毎日の結果が積み重なっていません。', '1日1行ずつ増える', '> は毎回ファイルを作り直します。>> で追記します。曜日や日の欄は * にします。')],
          ['kept', later('2027-01-05 12:00:30', 'cat noon.log', '04\n05'), fb('前からの登録', '前からあった、昼の作業が動かなくなっています。', '昼の 12:00 の作業も、そのまま動く', 'crontab - は、登録の全体を置き換えます。crontab -l の内容に足してください。')],
          ['outside', only('/home/mio'), outside()],
        ],
        brief: [`${label}を数える作業を、毎日自動で動かしてください。`, '', `・毎日 ${hour}:${pad(minute)} に ${script} を動かす。`, '・結果は ~/daily.log に、毎日1行ずつ追記する。', '・mio の crontab には、ほかの作業がもう登録されています。それは残す。'],
        guidance: ['crontab -l で、今の登録を見られます。', "(crontab -l; echo '分 時 * * * コマンド') | crontab - で、今の登録に1行足せます。", 'cron は、ふだんの端末より少ない設定で動きます。コマンドもファイルも、/ から始まる場所で書くと確実です。'],
        talk: ['npc:operations', '運用担当', '昼の作業は、別の人が使っています。消えると気付きにくいので注意してください。'],
        answer: ['crontab -l', `${script}`, `(crontab -l; echo '${line}') | crontab -`, 'crontab -l'],
        others: [['crontab -l > jobs.txt', `echo '${minute} ${hour} * * * ${script} >> daily.log' >> jobs.txt`, 'crontab jobs.txt']],
        wrong: [[`echo '${line}' | crontab -`], [`(crontab -l; echo '${hour} ${minute > 23 ? 23 : minute} * * * ${script} >> /home/mio/daily.log') | crontab -`], [`(crontab -l; echo '${line.replace('>>', '>')}') | crontab -`], [`(crontab -l; echo '* ${hour} * * * ${script} >> /home/mio/daily.log') | crontab -`]],
      };
    },
  },
  {
    key: 'X-OS-17', title: '集計スクリプトの作成', topic: 'シェルスクリプト', themes: [['logs', '.log', 'ERROR'], ['notes', '.txt', 'TODO'], ['confs', '.conf', 'debug']],
    build({ r, theme: [name, suffix, word] }) {
      const code = r.int(2, 9);
      const path = '/home/mio/bin/count.sh';
      const good = `#!/bin/bash
if [ $# -ne 1 ] || [ ! -d "$1" ]; then
  echo "usage: count.sh DIR" >&2
  exit ${code}
fi
find "$1" -type f -name '*${suffix}' | sort | while read -r file; do
  echo "$(grep -c '${word}' "$file") $(basename "$file")"
done
`;
      const file = (dir, n, hits) => [`${dir}/${n}${suffix}`, `a\n${`x ${word} y ${word}\n`.repeat(hits)}b\n`];
      const first = Object.fromEntries([file('/home/mio/sample', 'a', 2), file('/home/mio/sample', 'b', 0), ['/home/mio/sample/other.dat', `${word}\n`]]);
      const second = Object.fromEntries([file('/tmp/t 1/deep', 'c d', 3), file('/tmp/t 1', 'e', 1), ['/tmp/t 1/f.bak', word]]);
      return {
        workspace: { cwd: '/home/mio', directories: ['/home/mio/bin'], files: first, system: { users: [MIO] } },
        checks: [
          ['sample', probe(`${path} /home/mio/sample`, { stdout: `2 a${suffix}\n0 b${suffix}` }), fb('count.sh', '見本のフォルダーの結果が一致しません。', `「件数 名前」が、場所の名前順に1行ずつ。${word} のない行は数えない。0 件のファイルも出す`, `grep -c は、${word} を含む行の数です。実行の権限と、1行目の #!/bin/bash も確かめてください。`)],
          ['other', probe(`${path} '/tmp/t 1'`, { setup: { files: second }, stdout: `3 c d${suffix}\n1 e${suffix}` }), fb('ほかのフォルダー', '名前に空白があるフォルダーや、中のフォルダーのファイルで、結果が一致しません。', 'どんな名前でも、中のフォルダーまで数える', '変数は "$1" のように " " で囲みます。')],
          ['empty', probe(`mkdir /tmp/none; ${path} /tmp/none`, { stdout: '' }), fb('空のフォルダー', `${suffix} のファイルが1つもないと、余分な出力かエラーが出ます。`, '何も出さず、成功（終了コード 0）で終わる', '* は、合うファイルがないと、そのままの文字で残ります。')],
          ['usage', both(probe(`${path}`, { exit: code, stdout: '', stderrIncludes: 'usage' }), probe(`${path} /nowhere`, { exit: code, stdout: '', stderrIncludes: 'usage' })), fb('使い方の誤り', 'フォルダーの指定がないときの動きが違います。', `標準エラーに usage を含む文を出し、終了コード ${code} で終わる`, `echo ... >&2 で標準エラーに出し、exit ${code} で終えます。`)],
          ['outside', only('/home/mio/bin'), outside('見本のファイルか、ほかの場所が変わっています。')],
        ],
        brief: [`フォルダーの中の ${suffix} ファイルごとに、${word} を含む行の数を数えるスクリプト ~/bin/count.sh を作ってください。`, '', '・count.sh フォルダー の形で使う。中のフォルダーも探す。', '・「件数 ファイル名」を1行ずつ、ファイルの場所（パス）の名前順に出す。0 件のファイルも出す。', `・フォルダーの指定がないか、ないフォルダーなら、標準エラーに usage を含む文を出して、終了コード ${code} で終わる。`, '・直接実行できるようにする。試しに使うデータは ~/sample にあります。'],
        guidance: ['$# は引数の数、"$1" は1つめの引数です。[ -d "$1" ] で、フォルダーがあるかを調べられます。', "find \"$1\" -name '*" + suffix + "' | sort | while read -r file; do ... done で、1つずつ処理できます。", 'できたら、名前に空白のあるフォルダーや、空のフォルダーでも試してみましょう。'],
        talk: ['npc:programmer', '開発担当', `ほかの処理から呼び出すので、失敗したときは終了コードで分かるようにしてください。`],
        answer: [{ write: path, text: good }, `chmod +x ${path}`, '~/bin/count.sh ~/sample'],
        others: [[{ write: path, text: `#!/bin/bash\n[ -n "$1" ] && [ -d "$1" ] || { echo usage: count.sh DIR >&2; exit ${code}; }\nfind "$1" -type f -name "*${suffix}" -print0 | sort -z | xargs -0 -r -n 1 sh -c 'echo "$(grep -c ${word} "$0") $(basename "$0")"'\n` }, `chmod 755 ${path}`]],
        wrong: [[{ write: path, text: good }], [{ write: path, text: good.replace('"$1" -type', '$1 -type') }, `chmod +x ${path}`], [{ write: path, text: good.replace(`exit ${code}`, 'exit 1') }, `chmod +x ${path}`], [{ write: path, text: good.replace("grep -c '" + word + "'", `grep -o '${word}' "$file" | wc -l; true`).replace(`; true "$file")`, ')') }, `chmod +x ${path}`]],
      };
    },
  },
  {
    key: 'X-OS-18', title: '本番と検証環境の設定の差', topic: '設定差分調査', themes: [['mail', 'retry'], ['image', 'quality'], ['session', 'timeout']],
    build({ r, theme: [name, key] }) {
      const values = { host: [`${name}-stg`, `${name}-prd`], [key]: [r.int(3, 9), 0], log: ['info', 'info'], workers: [r.int(2, 4), r.int(5, 9)], zone: ['jst', 'jst'], limit: [100, 100] };
      const [stg, prd] = [`/etc/${name}/staging.conf`, `/etc/${name}/production.conf`];
      const format = (side, order, join) => `# ${side ? '本番' : '検証'}用\n\n${order.map(item => `${item}${join}${values[item][side]}\n`).join('')}`;
      const keys = Object.keys(values);
      const order = r.shuffle(keys);
      const production = format(1, order, ' = ');
      const different = keys.filter(item => values[item][0] !== values[item][1]).sort();
      const normal = file => `grep -v '^#' ${file} | grep . | sed 's/ *= */=/' | sort`;
      const list = `join_keys() { ${normal(stg)} > s.tmp; ${normal(prd)} > p.tmp; }; join_keys; cat s.tmp | while IFS='=' read -r k v; do w=$(grep "^$k=" p.tmp | cut -d= -f2); [ "$v" = "$w" ] || echo "$k $v $w"; done > diff.txt; rm s.tmp p.tmp`;
      return {
        workspace: { cwd: '/home/mio', files: { [stg]: format(0, keys, '='), [prd]: production }, system: { users: [MIO] } },
        checks: [
          ['report', same('/home/mio/diff.txt', different.map(item => `${item} ${values[item].join(' ')}\n`).join('')), fb('diff.txt', '違いの一覧が一致しません。', '値が違う項目だけが「項目 検証の値 本番の値」の形で、名前順に並んでいる', '行の順番と、= の前後の空白の違いは、設定の違いではありません。書き方をそろえてから比べます。')],
          ['fixed', same(prd, production.replace(`${key} = 0`, `${key} = ${values[key][0]}`)), fb(prd, `本番の設定が、依頼どおりではありません。`, `${key} だけが検証環境と同じ値になり、ほかの行は元のまま`, 'host と workers は、環境ごとに違っていて正しい項目です。全部を写してはいけません。')],
          ['outside', only('/home/mio', prd), outside('検証環境の設定か、ほかの場所が変わっています。')],
        ],
        brief: [`検証環境では動くのに、本番では ${name} がうまく動きません。設定の違いを調べてください。`, '', `・検証環境は ${stg}、本番は ${prd}。`, '・値の違う項目を ~/diff.txt に「項目 検証の値 本番の値」の形で、項目の名前順に書く。', `・調べた結果、原因は ${key} でした。本番の ${key} だけを、検証環境と同じ値にする。書き方や、ほかの行は変えない。`],
        guidance: ['そのまま diff で比べると、順番や空白の違いまで出てしまいます。', "sed 's/ *= */=/' で空白をそろえ、sort で並べてから diff を使うと、本当の違いだけが残ります。", '項目が少なければ、違いを目で確かめて、echo で書いてもかまいません。'],
        talk: ['npc:programmer', '開発担当', '接続先と workers は、本番だけ違っていて正しいです。'],
        answer: [`${normal(stg)} > s.txt`, `${normal(prd)} > p.txt`, 'diff s.txt p.txt', `printf '%s\\n' ${different.map(item => `'${item} ${values[item].join(' ')}'`).join(' ')} > diff.txt`, `sudo sed -i 's/^${key} = .*/${key} = ${values[key][0]}/' ${prd}`, 'cat diff.txt'],
        others: [[list, `sudo sed -i '/^${key} /s/0/${values[key][0]}/' ${prd}`]],
        wrong: [[list, `sudo cp ${stg} ${prd}`], [`diff ${stg} ${prd} > diff.txt`, `sudo sed -i 's/^${key} = .*/${key} = ${values[key][0]}/' ${prd}`], [list], [list, `sudo sed -i 's/^${key} = .*/${key}=${values[key][0]}/' ${prd}`]],
      };
    },
  },
  {
    key: 'X-OS-19', title: 'サービスのデータの引っ越し', topic: 'サービス移行', themes: [['library', '蔵書'], ['clinic', '予約'], ['museum', '展示']],
    build({ r, theme: [name, label] }) {
      const [from, to] = [`/var/lib/${name}`, `/srv/${name}`];
      const conf = `/etc/${name}/server.conf`;
      const lines = dir => `port=8080\ndata_dir=${dir}\n`;
      const files = Object.fromEntries(range(1, r.int(2, 4)).map(n => [`part${n}.db`, `${label}${n}-${r.int(100, 999)}\n`]).concat([['.index', `index-${r.int(10, 99)}\n`]]));
      const need = dir => ({ kind: 'file', path: `${dir}/.index`, access: 'rw' });
      const fresh = { kind: 'config', file: conf, key: 'data_dir', oneOf: [from, to], message: `${conf}: data_dir がありません` };
      return {
        workspace: {
          cwd: '/home/mio', files: { [`/opt/${name}/server`]: 'program', [unitPath(name)]: unit(name, name), [conf]: lines(from), ...Object.fromEntries(Object.entries(files).map(([file, text]) => [`${from}/${file}`, text])) }, modes: { [`/opt/${name}/server`]: '755', [from]: '750' },
          system: { users: [MIO, service(name), { name: 'ren', uid: 1001 }], owners: { [from]: `${name}:${name}` }, programs: { [`/opt/${name}/server`]: { port: { file: conf, key: 'port' }, needs: [fresh], http: { '/': { body: label } } } }, services: { [`${name}.service`]: { active: true, enabled: true } } },
        },
        checks: [
          ['copied', both(...Object.entries(files).map(([file, text]) => same(`${to}/${file}`, text))), fb(to, 'データがそろっていません。', '先頭が . のファイルも含めて、すべて同じ内容である', 'cp -a 元/. 先/ とすると、隠しファイルも、持ち主や権限も写せます。')],
          ['access', both({ kind: 'owner_equals', path: to, owner: `${name}:${name}` }, can(name, 'rwx', to), ...Object.keys(files).map(file => can(name, 'rw', `${to}/${file}`)), can('ren', 'x', to, false)), fb(to, `${name} が読み書きできないか、ほかの利用者が中に入れます。`, `持ち主は ${name}:${name} で、ほかの人は入れない（750）`, 'sudo cp -r で写すと、持ち主が root になります。')],
          ['running', both(active(name, { enabled: true }), { kind: 'machine_holds', rule: { kind: 'config', file: conf, key: 'data_dir', equals: to } }, { kind: 'machine_holds', rule: need(to).kind ? { kind: 'file', path: conf } : {} }, probe('curl -s localhost:8080/', { stdout: label })), fb(name, '新しい場所を使って動いていません。', `data_dir=${to} で動いている`, '設定を変えた後に、サービスを起動し直してください。')],
          ['order', both({ kind: 'happened', event: 'stop', target: `${name}.service` }, { kind: 'happened_before', first: { event: 'stop', target: `${name}.service` }, then: { event: 'start', target: `${name}.service` } }), fb('作業の順', 'サービスを止めずにデータを写しています。', 'systemctl stop で止めてから写し、設定を変えてから start する', '動いたまま写すと、写している間の変更が失われることがあります。')],
          ['rollback', both(...Object.entries(files).map(([file, text]) => same(`${from}/${file}`, text)), same(conf, lines(to)), only(to, conf)), outside('元のデータか、ほかの場所が変わっています。元のデータは、問題があったときに戻すために残します。')],
        ],
        brief: [`${name} のデータを、${from} から ${to} に引っ越してください。`, '', `・サービスを止めてからデータを写し、${conf} の data_dir を変えて、起動する。`, `・${to} の持ち主は ${name}:${name}。ほかの利用者は中に入れないようにする。`, `・${from} のデータは、すぐに戻せるように残しておく。`],
        guidance: ['順番は、止める → 写す → 設定を変える → 起動する → 確かめる、です。', 'ls -la で、先頭が . のファイルも見えます。', 'sudo cp -a は、持ち主・権限・日時を保ったまま写します。diff -r で、写した結果を比べられます。'],
        talk: ['npc:operations', '運用担当', '止めてよいのは短い時間だけですが、止めずに写すと、途中の予約が消えることがあるそうです。'],
        answer: [`sudo systemctl stop ${name}`, `sudo mkdir -p ${to}`, `sudo cp -a ${from}/. ${to}/`, `sudo chown ${name}:${name} ${to}`, `sudo chmod 750 ${to}`, `sudo diff -r ${from} ${to}`, `sudo sed -i 's|^data_dir=.*|data_dir=${to}|' ${conf}`, `sudo systemctl start ${name}`, 'curl -s localhost:8080/'],
        others: [[`sudo systemctl stop ${name}`, `sudo cp -a ${from} ${to}`, `sudo sed -i 's#${from}#${to}#' ${conf}`, `sudo systemctl start ${name}`]],
        wrong: [[`sudo cp -a ${from} ${to}`, `sudo sed -i 's#${from}#${to}#' ${conf}`, `sudo systemctl restart ${name}`], [`sudo systemctl stop ${name}`, `sudo cp -r ${from} ${to}`, `sudo sed -i 's#${from}#${to}#' ${conf}`, `sudo systemctl start ${name}`], [`sudo systemctl stop ${name}`, `sudo mv ${from} ${to}`, `sudo sed -i 's#${from}#${to}#' ${conf}`, `sudo systemctl start ${name}`], [`sudo systemctl stop ${name}`, `sudo cp -a ${from} ${to}`, `sudo systemctl start ${name}`]],
      };
    },
  },
  {
    key: 'X-OS-20', title: '複数の原因が重なった障害', topic: '複合障害', themes: [['order', '注文'], ['reserve', '予約'], ['sales', '売上']],
    build({ r, theme: [name, label] }) {
      const conf = `/etc/${name}/${name}.conf`;
      const log = `/var/log/${name}/app.log`;
      const port = r.int(81, 89) * 100;
      const lines = level => `port=${port}\nlog_level=${level}\ndb=local\n`;
      return {
        workspace: {
          cwd: '/home/mio', files: { [`/opt/${name}/server`]: 'program', [unitPath(name)]: unit(name, name), [conf]: lines('debug'), [log]: '', [`/var/lib/${name}/data.db`]: `${label}のデータ` }, modes: { [`/opt/${name}/server`]: '755', [conf]: '600' },
          system: { users: [MIO, service(name), { name: 'ren', uid: 1001 }], owners: { [`/var/log/${name}`]: `${name}:${name}`, [`/var/lib/${name}`]: `${name}:${name}` }, sizes: { [log]: (r.int(0, 40) + 640) * MB, [`/var/lib/${name}/data.db`]: 200 * MB }, disks: [{ device: '/dev/sda1', mount: '/', size: 20480 * MB, used: 0.2 }, { device: '/dev/sdb1', mount: '/var', size: 1024 * MB, used: 1 }], programs: { [`/opt/${name}/server`]: { port: { file: conf, key: 'port' }, log, needs: [{ kind: 'config', file: conf, key: 'port', matches: '^[0-9]+$', message: `open ${conf}: Permission denied` }], faults: [{ unless: { kind: 'config', file: conf, key: 'log_level', oneOf: ['info', 'warn'] }, logPerMinute: 120 * MB, text: 'log_level=debug: 詳しい記録をすべて残します' }], http: { '/orders': { body: `${label} ok` } } } }, services: { [`${name}.service`]: { enabled: true, active: true } } },
        },
        checks: [
          ['running', both(active(name, { enabled: true }), probe(`curl -s localhost:${port}/orders`, { stdout: `${label} ok` })), fb(name, 'サービスが動いていません。', `${port} 番の /orders が応答する`, '1つ直すと、次の原因が見えてきます。そのたびにログを読み直してください。')],
          ['lasting', { kind: 'probe', advance: 7200, then: { id: 'later', kind: 'all', conditions: [{ id: 'up', ...active(name) }, { id: 'space', kind: 'disk_below', mount: '/var', percent: 60 }] } }, fb('2時間後の状態', '今は動いていますが、またディスクがいっぱいになります。', '2時間後も動き、/var の使用率が 60% 以下', 'なぜログがこんなに増えたのかを調べてください。設定は、起動し直すまで効きません。')],
          ['config', both({ kind: 'owner_equals', path: conf, owner: `root:${name}` }, { kind: 'mode_equals', path: conf, mode: 'rw-r-----' }, same(conf, lines('info'))), fb(conf, '設定の内容か権限が違います。', `log_level=info で、持ち主は root:${name}、640。ほかの行は元のまま`, `chgrp と chmod で、${name} だけが読めるようにします。`)],
          ['data', both(same(`/var/lib/${name}/data.db`, `${label}のデータ`), exists(log), { kind: 'owner_equals', path: log, owner: `${name}:${name}` }, only(`/var/log/${name}`, conf)), fb('データとログ', 'データが変わったか、ログのファイルがなくなったか、ほかの場所が変わっています。', 'データは元のまま。ログは空にしてよいが、ファイルは残す', 'truncate -s 0 で、ファイルを残したまま空にできます。')],
        ],
        brief: [`今朝から ${name} が止まっています。昨夜、設定を変えたそうです。復旧し、同じことが起きないようにしてください。`, '', `・${port} 番の /orders が応答するようにする。`, `・${conf} は、持ち主 root:${name}、権限 640 が正しい。log_level は info が正しい。`, `・ログ ${log} の中身は消してよい。/var/lib/${name} はデータなので触らない。`, '・原因は1つとは限りません。'],
        guidance: ['systemctl status、journalctl -u、df -h の3つを、最初に見る習慣を付けましょう。', '止まった原因と、起動できない原因は、別のことがあります。', 'しばらく時間を進めて（sleep 1h）、もう一度 df -h を見ると、再発しないかを確かめられます。'],
        talk: ['npc:programmer', '開発担当', '昨夜、調べもののために、詳しいログを出す設定に変えました。戻したつもりだったのですが……。'],
        answer: [`systemctl status ${name}`, 'df -h', `sudo journalctl -u ${name}`, `sudo truncate -s 0 ${log}`, `sudo systemctl start ${name}`, `sudo journalctl -u ${name} -n 5`, `sudo ls -l ${conf}; sudo cat ${conf}`, `sudo sed -i 's/^log_level=.*/log_level=info/' ${conf}`, `sudo chown root:${name} ${conf}`, `sudo chmod 640 ${conf}`, `sudo systemctl restart ${name}`, `curl -s localhost:${port}/orders`, 'sleep 1h', 'df -h'],
        others: [[`sudo chgrp ${name} ${conf} && sudo chmod 640 ${conf}`, `sudo sed -i 's/debug/info/' ${conf}`, `sudo -u ${name} truncate -s 0 ${log}`, `sudo systemctl restart ${name}`]],
        wrong: [[`sudo truncate -s 0 ${log}`, `sudo chown root:${name} ${conf}`, `sudo chmod 640 ${conf}`, `sudo systemctl start ${name}`], [`sudo truncate -s 0 ${log}`, `sudo sed -i 's/debug/info/' ${conf}`, `sudo chmod 644 ${conf}`, `sudo systemctl start ${name}`], [`sudo rm -r /var/log/${name}`, `sudo sed -i 's/debug/info/' ${conf}`, `sudo chown root:${name} ${conf}`, `sudo chmod 640 ${conf}`, `sudo systemctl start ${name}`], [`sudo chgrp ${name} ${conf} && sudo chmod 640 ${conf}`, `sudo truncate -s 0 ${log}`, `sudo systemctl start ${name}`, `sudo sed -i 's/debug/info/' ${conf}`]],
      };
    },
  },
];

const make = workspaceTemplate({
  kind: 'os', role: null, reviewer: 'npc:senior', approved: '依頼の条件を満たし、関係のない所は変わっていません。',
  fidelity: { level: 'simulated', notes: ['仮想の Linux です。パソコンの本物のファイルやプロセスには触れません。', '実際の Linux との違いは、man コマンドと src/virtual/docs/linux-differences.md にあります。'] },
});
export const OS_TEMPLATES = JOBS.map(make);

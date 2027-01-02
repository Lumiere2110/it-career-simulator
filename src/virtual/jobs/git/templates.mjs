// Git の業務。本物の Git は動かさず、同じ結果になるように作った仮想の Git を使う。
import { feedback as fb } from '../kit.mjs';
import { both, either, workspaceTemplate, write } from '../workspace.mjs';

const HOME = '/home/mio';
const USERS = { users: [{ name: 'mio', uid: 1000, groups: ['sudo'] }] };
const probe = (run, rest = {}) => ({ kind: 'probe', run, ...rest });
const on = (branch, path, text, remote) => ({ kind: 'branch_text_equals', branch, path, text, ...(remote && { remote }) });
const has = (branch, path, text, remote) => ({ kind: 'branch_contains', branch, path, text, ...(remote && { remote }) });
const lacks = (branch, path, text, remote) => ({ kind: 'branch_lacks', branch, path, text, ...(remote && { remote }) });
const history = (branch, rest) => ({ kind: 'history_is', branch, ...rest });
const clean = { kind: 'work_tree_clean' };
const settled = { kind: 'git_settled' };
const pullIs = (source, status, target = 'main') => ({ kind: 'pull_status', source, target, status });
const commit = message => `git commit -m '${message}'`;
const cleanCheck = ['clean', both(clean, settled), fb('作業フォルダー', 'コミットしていない変更か、途中の作業が残っています。', 'git status が clean', 'git status を見て、残っているものを片付けてください。')];

// 履歴を書く。files は前の版からの変更で、null は削除。parents を書かなければ、1つ前に続ける。
function commitsOf(list) {
  const trees = {};
  return list.map(([key, author, message, files, parents], i) => {
    const from = parents ?? (i ? [list[i - 1][0]] : []);
    trees[key] = { ...trees[from[0]], ...files };
    for (const [path, text] of Object.entries(files)) if (text === null) delete trees[key][path];
    return { key, parents: from, author, message, files: trees[key] };
  });
}

const JOBS = [
  {
    key: 'X-GIT-01', title: '既存のフォルダーの管理を始める', topic: 'リポジトリ初期化', themes: [['menu', '献立', '.env'], ['guide', '案内', 'secret.key'], ['tools', '道具', 'token.txt']],
    build({ r, theme: [name, label, secret] }) {
      const root = `${HOME}/${name}`;
      const password = `pass-${r.int(1000, 9999)}`;
      const files = { 'README.md': `# ${label}\n`, 'src/main.txt': `${label}の本文\n`, 'src/sub/part.txt': '部品\n' };
      const at = path => `${root}/${path}`;
      return {
        workspace: { cwd: root, files: { ...Object.fromEntries(Object.entries(files).map(([path, text]) => [at(path), text])), [at(secret)]: password + '\n', [at('logs/a.log')]: 'log\n', [at('src/debug.log')]: 'log\n' }, system: USERS },
        checks: [
          ['repository', { kind: 'branch_exists', branch: 'main' }, fb(name, 'まだコミットがありません。', `${name} が Git のリポジトリになり、main に最初のコミットがある`, 'git init の後に、add と commit をします。')],
          ['files', both(...Object.entries(files).map(([path, text]) => on('main', at(path), text))), fb('最初のコミット', '必要なファイルが入っていません。', 'README.md と src の中の .txt が、すべて入っている', 'git status と git ls-files で確かめてください。')],
          ['secret', both({ kind: 'never_committed', branch: 'main', path: at(secret) }, { kind: 'ignored', path: at(secret) }, { kind: 'file_text_equals', path: at(secret), text: password + '\n' }), fb(secret, '秘密のファイルが履歴に入っているか、管理の対象のままか、消えています。', '履歴のどこにも入っておらず、.gitignore で除かれ、手元には残っている', '1度でもコミットすると、後から消しても履歴に残ります。.gitignore を先に書いてください。')],
          ['logs', both(...['logs/a.log', 'src/debug.log'].flatMap(path => [{ kind: 'never_committed', branch: 'main', path: at(path) }, { kind: 'ignored', path: at(path) }])), fb('.log', 'ログが管理の対象になっています。', 'どのフォルダーの .log も除かれている', '.gitignore に *.log と書くと、すべてのフォルダーに効きます。')],
          ['shared', { kind: 'tracked', path: at('.gitignore') }, fb('.gitignore', '.gitignore がコミットされていません。', 'チームの全員に同じ決まりが効く', '.gitignore も git add します。')],
          cleanCheck,
        ],
        brief: [`${label}のフォルダー ${root} を、Git で管理し始めてください。`, '', '・ブランチの名前は main にする。', `・${secret} は秘密の情報なので、履歴に1度も入れない。ファイルは消さない。`, '・.log で終わるファイルは、どのフォルダーにあっても管理しない。', '・残りのファイルは、すべて最初のコミットに入れる。'],
        guidance: ['git init -b main で、リポジトリを作ります。', '.gitignore に、管理しないファイルの名前を1行ずつ書きます。add の前に作りましょう。', 'git add . の後、git status で「コミットされる予定のもの」を必ず確かめます。'],
        talk: ['npc:senior', '先輩', '秘密の情報を公開の場所に push してしまう事故は、本当に多いんだ。最初が肝心だよ。'],
        answer: ['ls -A', 'git init -b main', write('.gitignore', `${secret}\n*.log\n`), 'git add .', 'git status', commit('最初の版'), 'git status'],
        others: [[`printf '%s\\n' '/${secret}' '*.log' > .gitignore`, 'git init -b main', 'git add .gitignore README.md src', commit('開始')]],
        wrong: [['git init -b main', 'git add .', commit('最初'), write('.gitignore', `${secret}\n*.log\n`), `git rm --cached ${secret} logs/a.log src/debug.log`, 'git add .gitignore', commit('除外')], ['git init -b main', write('.gitignore', `${secret}\nlogs/\n`), 'git add .', commit('最初')], [`rm ${secret}`, 'git init -b main', write('.gitignore', '*.log\n'), 'git add .', commit('最初')]],
      };
    },
  },
  {
    key: 'X-GIT-02', title: '混ざった変更を分けてコミット', topic: '変更管理', themes: [['料金', 'price', '連絡先', 'contact'], ['営業時間', 'hours', '地図', 'map'], ['部品表', 'parts', '手順', 'steps']],
    build({ r, theme: [first, a, second, b] }) {
      const root = `${HOME}/site`;
      const at = path => `${root}/${path}`;
      const [old, now] = [r.int(10, 40), r.int(50, 90)];
      const base = { [`${a}.txt`]: `${first}=${old}\n`, [`${b}.txt`]: `${second}=旧\n`, 'draft.txt': '下書き\n' };
      const changed = { [`${a}.txt`]: `${first}=${now}\n`, [`${b}.txt`]: `${second}=新\n` };
      return {
        workspace: { cwd: root, files: { [at(`${a}.txt`)]: changed[`${a}.txt`], [at(`${b}.txt`)]: changed[`${b}.txt`], [at('draft.txt')]: '下書き（まだ途中）\n' }, git: { root, commits: commitsOf([['a', '佐藤', '最初の版', base]]), branches: { main: 'a' } }, system: USERS },
        checks: [
          ['first', { kind: 'commit_touches', branch: 'main', message: first, paths: [at(`${a}.txt`)] }, fb(`${first}のコミット`, `${first}の変更だけのコミットがありません。`, `件名に「${first}」を含み、${a}.txt だけが変わっている`, `git add ${a}.txt のように、ファイルを選んで add します。`)],
          ['second', { kind: 'commit_touches', branch: 'main', message: second, paths: [at(`${b}.txt`)] }, fb(`${second}のコミット`, `${second}の変更だけのコミットがありません。`, `件名に「${second}」を含み、${b}.txt だけが変わっている`, '1つのコミットに、1つの目的の変更を入れます。')],
          ['result', both(on('main', at(`${a}.txt`), changed[`${a}.txt`]), on('main', at(`${b}.txt`), changed[`${b}.txt`]), history('main', { includes: ['最初の版'], maxCommits: 3 })), fb('main', 'コミットした内容か、履歴の数が違います。', '最初の版の後に、2つのコミットがある', 'git log --stat で、それぞれの変更を確かめてください。')],
          ['draft', both(on('main', at('draft.txt'), '下書き\n'), { kind: 'file_text_equals', path: at('draft.txt'), text: '下書き（まだ途中）\n' }), fb('draft.txt', '途中の下書きをコミットしたか、変更を消しています。', '手元の変更は残っていて、まだコミットされていない', 'git add . や git commit -a は、すべての変更を入れてしまいます。')],
        ],
        brief: ['手元に、目的の違う変更が混ざっています。レビューしやすいように、分けてコミットしてください。', '', `・${a}.txt の変更は、件名に「${first}」を入れたコミットにする。`, `・${b}.txt の変更は、件名に「${second}」を入れた、別のコミットにする。`, '・draft.txt はまだ途中なので、コミットせずに変更を残しておく。'],
        guidance: ['git status で変わったファイル、git diff で変わった中身を見ます。', 'git add には、入れるファイルの名前だけを書きます。', 'git diff --staged で、次のコミットに入る内容を確かめられます。'],
        talk: ['npc:sato', '佐藤さん', '分かれていると、片方だけ取り消すこともできるので助かります。'],
        answer: ['git status', 'git diff', `git add ${a}.txt`, commit(`${first}を${now}に変更`), `git add ${b}.txt`, commit(`${second}を新しくする`), 'git status'],
        others: [[`git commit -m '${second}の更新' ${b}.txt`, `git commit -m '${first}の更新' ${a}.txt`], ['git add .', 'git restore --staged draft.txt ' + `${b}.txt`, commit(first), `git add ${b}.txt`, commit(second)]],
        wrong: [[`git add ${a}.txt ${b}.txt`, commit(`${first}と${second}`)], [`git add ${a}.txt`, commit(first), 'git add .', commit(second)], ['git restore draft.txt', `git add ${a}.txt`, commit(first), `git add ${b}.txt`, commit(second)]],
      };
    },
  },
  {
    key: 'X-GIT-03', title: 'ブランチを分けた開発', topic: 'ブランチ開発', themes: [['color', '色', 'blue', 'green'], ['size', '大きさ', 'small', 'large'], ['lang', '言語', 'ja', 'en']],
    build({ r, theme: [key, label, old, now] }) {
      const root = `${HOME}/app`;
      const file = `${root}/config.txt`;
      const port = r.int(80, 99) * 100;
      const text = value => `port=${port}\n${key}=${value}\n`;
      const branch = `feature/${key}`;
      return {
        workspace: { cwd: root, git: { root, commits: commitsOf([['a', '佐藤', '最初の版', { 'config.txt': text(old) }], ['b', '佐藤', '説明を追加', { 'README.md': '説明\n' }]]), branches: { main: 'a' }, remote: { main: 'b' }, tracking: { main: 'a' }, protected: ['main'] }, system: USERS },
        checks: [
          ['pushed', on(branch, file, text(now), true), fb(branch, 'push されたブランチに、頼まれた変更がありません。', `リモートの ${branch} で ${key}=${now} になり、ほかの行は元のまま`, 'commit の後に push をしたか確かめてください。git push -u origin ブランチ名 です。')],
          ['latest', history(branch, { remote: true, includes: ['説明を追加'] }), fb('始める場所', '古い main から枝分かれしています。', '最新の main の変更を含んでいる', 'ブランチを作る前に、main で git pull をします。')],
          ['main', both(on('main', file, text(old)), history('main', { maxCommits: 2 }), on('main', file, text(old), true)), fb('main', 'main が直接変わっています。', '変更は作業用のブランチだけにある', 'git switch -c でブランチを作ってから、変更をコミットします。')],
          cleanCheck,
        ],
        brief: [`${label}の設定を変えます。main を直接変えずに、作業用のブランチで進めてください。`, '', `・最新の main から、ブランチ ${branch} を作る。`, `・config.txt の ${key} を ${now} に変えて、コミットし、push する。`, '・main には、まだ入れない。'],
        guidance: ['git switch main、git pull の順で、手元の main を最新にします。', `git switch -c ${branch} で、作って切り替えます。`, '初めて push するときは -u origin ブランチ名 を付けます。次からは git push だけで済みます。'],
        talk: ['npc:sato', '佐藤さん', 'さっき main に説明を足しました。始める前に取り込んでくださいね。'],
        answer: ['git pull', `git switch -c ${branch}`, `sed -i 's/${key}=${old}/${key}=${now}/' config.txt`, 'git diff', 'git add config.txt', commit(`${label}を変更`), `git push -u origin ${branch}`],
        others: [['git fetch', `git switch -c ${branch} origin/main`, write('config.txt', text(now)), `git commit -am '${label}'`, `git push origin ${branch}`]],
        wrong: [[`git switch -c ${branch}`, `sed -i 's/${old}/${now}/' config.txt`, `git commit -am '${label}'`, `git push -u origin ${branch}`], ['git pull', `sed -i 's/${old}/${now}/' config.txt`, `git commit -am '${label}'`, `git switch -c ${branch}`, `git push -u origin ${branch}`], ['git pull', `git switch -c ${branch}`, `sed -i 's/${old}/${now}/' config.txt`, `git commit -am '${label}'`]],
      };
    },
  },
  {
    key: 'X-GIT-04', title: 'PR を出してレビューを受ける', topic: 'PR 作成', themes: [['検索', 'search'], ['印刷', 'print'], ['通知', 'notice']],
    build({ r, theme: [label, name] }) {
      const root = `${HOME}/portal`;
      const at = path => `${root}/${path}`;
      const limit = r.int(2, 9) * 10;
      const branch = `feature/${name}`;
      const base = { 'settings.txt': `${name}=off\n`, 'CHANGELOG.md': '- 公開\n' };
      return {
        workspace: { cwd: root, git: { root, commits: commitsOf([['a', '高橋', '最初の版', base]]), branches: { main: 'a' }, remote: { main: 'a' }, protected: ['main'] }, system: USERS },
        review: { reviewer: 'npc:takahashi', rules: [
          { condition: { id: 'r-on', ...has(branch, at('settings.txt'), `${name}=on\n`, true) }, comment: `settings.txt: ${name} が on になっていません。` },
          { condition: { id: 'r-limit', ...has(branch, at('settings.txt'), `${name}_limit=${limit}\n`, true) }, comment: `settings.txt: 一度に扱う件数の上限がありません。${name}_limit=${limit} の行を足してください。` },
          { condition: { id: 'r-log', ...has(branch, at('CHANGELOG.md'), label, true) }, comment: `CHANGELOG.md: 変更の説明がありません。「${label}」を含む1行を足してください。` },
        ] },
        checks: [
          ['merged', pullIs(branch, 'merged'), fb('PR', 'まだ main に統合されていません。', `${branch} から main への PR が、承認されて統合されている`, 'PR を作り、レビューを頼み、指摘を直して push し、もう一度頼みます。')],
          ['setting', on('main', at('settings.txt'), `${name}=on\n${name}_limit=${limit}\n`, true), fb('settings.txt', '統合された設定が違います。', `${name}=on と ${name}_limit=${limit} の2行`, 'レビューの指摘をもう一度読んでください。')],
          ['log', both(has('main', at('CHANGELOG.md'), '- 公開\n', true), has('main', at('CHANGELOG.md'), label, true)), fb('CHANGELOG.md', '変更の説明がないか、前の説明が消えています。', `前の行を残し、「${label}」を含む行がある`, '> ではなく >> で追記します。')],
        ],
        brief: [`${label}の機能を有効にします。PR を出して、レビューを受けてから main に入れてください。`, '', `・ブランチ ${branch} で、settings.txt の ${name} を on にする。`, '・push し、main に向けた PR を作り、レビューを頼む。', '・レビューで指摘があれば直し、もう一度頼む。', '・承認されたら main に統合する。'],
        guidance: ['PR は、push したブランチから作ります。', '指摘を直したら、同じブランチに commit して push します。PR を作り直す必要はありません。', '指摘は1つとは限りません。すべて直してから、もう一度頼みましょう。'],
        talk: ['npc:takahashi', '高橋さん', 'レビューは私がします。気付いたことは書きますね。'],
        answer: [`git switch -c ${branch}`, write('settings.txt', `${name}=on\n`), `git commit -am '${label}を有効にする'`, `git push -u origin ${branch}`, { pull: { title: `${label}を有効にする`, source: branch, target: 'main' } }, { request: 1 }, `echo '${name}_limit=${limit}' >> settings.txt`, `echo '- ${label}を有効にした' >> CHANGELOG.md`, `git commit -am '指摘を反映'`, 'git push', { request: 1 }, { merge: 1 }],
        others: [[`git switch -c ${branch}`, write('settings.txt', `${name}=on\n${name}_limit=${limit}\n`), `echo '- ${label}' >> CHANGELOG.md`, `git commit -am '${label}'`, `git push -u origin ${branch}`, { pull: { title: label, source: branch, target: 'main' } }, { request: 1 }, { merge: 1 }]],
        wrong: [[`git switch -c ${branch}`, write('settings.txt', `${name}=on\n`), `git commit -am '${label}'`, `git push -u origin ${branch}`, { pull: { title: label, source: branch, target: 'main' } }, { request: 1 }, { merge: 1 }], [write('settings.txt', `${name}=on\n${name}_limit=${limit}\n`), `echo '- ${label}' >> CHANGELOG.md`, `git commit -am '${label}'`, 'git push']],
      };
    },
  },
  {
    key: 'X-GIT-05', title: '同僚の PR のコードレビュー', topic: 'コードレビュー', themes: [['割引の計算', 'discount'], ['送料の計算', 'shipping'], ['税の計算', 'tax']],
    build({ r, theme: [label, name] }) {
      const root = `${HOME}/shop`;
      const at = path => `${root}/${path}`;
      const border = r.int(3, 9) * 1000;
      const branch = `feature/${name}`;
      const secret = `key-${r.int(10000, 99999)}`;
      const script = (token, compare) => `#!/bin/bash\n# ${label}: ${border} 円以上で有効\ntotal=$1\ntoken=${token}\nif [ "$total" ${compare} ${border} ]; then\n  echo on\nelse\n  echo off\nfi\n`;
      const comment = (line, text) => ({ path: at(`${name}.sh`), line, comment: text });
      const found = [comment(4, '秘密の値を直接書かず、環境変数から読んでください。'), comment(5, `${border} 円ちょうども有効なので、-ge にしてください。`)];
      return {
        workspace: { cwd: root, git: {
          root, commits: commitsOf([['a', '青木', '最初の版', { 'README.md': '店\n' }], ['b', '青木', label, { [`${name}.sh`]: script(secret, '-gt') }]]), branches: { main: 'a' }, remote: { main: 'a', [branch]: 'b' }, tracking: { main: 'a' }, protected: ['main'],
          events: [{ id: 'open', after: 'fetch', actions: [{ pull: { title: label, body: `${border} 円以上で有効にする`, source: branch, target: 'main', author: '青木' } }] },
            { id: 'fix', after: 'request-changes', actions: [{ commit: { branch, author: '青木', message: '指摘を反映', files: { [`${name}.sh`]: script('$SHOP_TOKEN', '-ge') } } }] }],
        }, system: USERS },
        checks: [
          ['secret', { kind: 'review_given', source: branch, verdict: 'changes_requested', points: [{ path: at(`${name}.sh`), lines: [4] }], extra: 2 }, fb(`${name}.sh の4行目`, '秘密の値が書かれていることを、指摘していません。', '秘密の値の行に、修正の依頼がある', '鍵やパスワードが、そのまま書かれていないかを見ます。')],
          ['border', { kind: 'review_given', source: branch, verdict: 'changes_requested', points: [{ path: at(`${name}.sh`), lines: [5] }], extra: 2 }, fb(`${name}.sh の5行目`, '仕様との違いを、指摘していません。', `「${border} 円以上」と、条件の違いについて、修正の依頼がある`, '説明の「以上」と、-gt（より大きい）を見比べてください。')],
          ['focused', { kind: 'review_given', source: branch, verdict: 'changes_requested', points: [{ path: at(`${name}.sh`), lines: [4, 5] }], extra: 1 }, fb('指摘の数', '問題のない行にも、修正を求めています。', '問題のある行だけを指摘している', '好みの違いではなく、仕様と安全に関わることに絞ります。')],
          ['merged', both(pullIs(branch, 'merged'), on('main', at(`${name}.sh`), script('$SHOP_TOKEN', '-ge'), true)), fb('PR', '直った内容が main に入っていません。', '修正を確かめてから承認し、統合している', '指摘の後に青木さんが直します。もう一度差分を見て、承認してから統合してください。')],
        ],
        brief: [`青木さんが「${label}」の PR を出しました（git fetch の後に見られます）。レビューしてください。`, '', `・仕様: 合計が ${border} 円以上なら on、それより少なければ off。`, '・秘密の値（鍵やパスワード）は、プログラムに直接書かない決まりです。', '・問題のある行に、理由を書いて修正を頼む。問題のない行には付けない。', '・直ったことを確かめたら、承認して main に統合する。'],
        guidance: ['git fetch の後、PR の画面で差分を見ます。git diff main origin/ブランチ名 でも見られます。', '仕様の言葉（以上・より大きい）と、プログラムの条件を1つずつ照らし合わせます。', '直った後の差分も、最初と同じように全部見ます。'],
        talk: ['npc:aoki', '青木さん', '初めて書いたので、気になる所があれば何でも教えてください。'],
        answer: ['git fetch', `git diff main origin/${branch}`, { review: [1, found] }, 'git fetch', `git diff main origin/${branch}`, { review: [1, []] }, { merge: 1 }],
        others: [['git fetch', { review: [1, [found[1]]] }, { review: [1, [found[0], comment(5, '確認しました')]] }, { review: [1, []] }, { merge: 1 }]].slice(0, 0).concat([['git fetch', `git show origin/${branch}:${name}.sh`, { review: [1, [found[1], found[0]]] }, { review: [1, []] }, { merge: 1 }]]),
        wrong: [['git fetch', { review: [1, []] }, { merge: 1 }], ['git fetch', { review: [1, [found[0]]] }, { review: [1, []] }, { merge: 1 }], ['git fetch', { review: [1, [...found, comment(3, '名前が気になります'), comment(6, '好みではありません')]] }, { review: [1, []] }, { merge: 1 }], ['git fetch', { review: [1, found] }]],
      };
    },
  },
  {
    key: 'X-GIT-06', title: '競合の解消', topic: '競合解決', themes: [['menu', '昼', '夜'], ['plan', '午前', '午後'], ['team', '受付', '会計']],
    build({ r, theme: [name, a, b] }) {
      const root = `${HOME}/${name}`;
      const file = `${root}/${name}.txt`;
      const [x, y, z] = r.sample(['青木', '井上', '上田', '江口', '小川'], 3);
      const text = (first, second, extra = '') => `# 担当\n${a}=${first}\n${b}=${second}\n備考=なし\n${extra}`;
      const branch = 'feature/mine';
      return {
        workspace: { cwd: root, git: { root, commits: commitsOf([['a', '佐藤', '最初の版', { [`${name}.txt`]: text(x, x) }], ['mine', 'mio', `${a}の担当を変更`, { [`${name}.txt`]: text(y, x) }], ['theirs', '佐藤', `${b}の担当を変更`, { [`${name}.txt`]: text(x, z, '更新=佐藤\n') }, ['a']]]), head: branch, branches: { main: 'a', [branch]: 'mine' }, remote: { main: 'theirs', [branch]: 'mine' }, tracking: { main: 'a', [branch]: 'mine' }, protected: ['main'] }, system: USERS },
        checks: [
          ['both', on(branch, file, text(y, z, '更新=佐藤\n'), true), fb(`${name}.txt`, '2人の変更がそろっていません。', `${a}は${y}、${b}は${z}、「更新」の行もある。競合の印はない`, '<<<<<<< から ======= までが自分、======= から >>>>>>> までが相手の変更です。片方を選ぶのではなく、両方の意図を残します。')],
          ['included', history(branch, { remote: true, includes: [`${a}の担当を変更`, `${b}の担当を変更`] }), fb('履歴', 'main の変更を、履歴ごと取り込んでいません。', '佐藤さんのコミットが、ブランチの履歴に入っている', '内容を手で写すだけだと、次の統合でまた競合します。git pull origin main で取り込んでください。')],
          ['main', history('main', { remote: true, excludes: [`${a}の担当を変更`] }), fb('main', 'main に直接入れています。', '変更は作業用のブランチだけに push されている', 'PR を通す決まりです。')],
          cleanCheck,
        ],
        brief: [`作業中のブランチ ${branch} に、最新の main を取り込もうとすると、${name}.txt で競合します。解消して push してください。`, '', `・自分の変更: ${a}の担当を ${y} にした。`, `・佐藤さんの変更: ${b}の担当を ${z} にし、「更新」の行を足した。`, '・両方の変更を残す。main には直接入れない。'],
        guidance: ['git pull origin main で、競合した場所が分かります。git status にも、競合したファイルが出ます。', 'エディターで、印の行を消しながら、両方の変更が入った正しい内容に直します。', '直したら git add、git commit の順に進めると、統合が完了します。やり直すときは git merge --abort です。'],
        talk: ['npc:sato', '佐藤さん', `${b}は、${z}さんに代わってもらうことになりました。`],
        answer: ['git pull origin main', 'git status', `cat ${name}.txt`, write(`${name}.txt`, text(y, z, '更新=佐藤\n')), `git add ${name}.txt`, 'git commit --no-edit', 'git push'],
        others: [['git fetch', 'git merge origin/main', `sed -i -e '/^<<<<<<</d;/^=======$/d;/^>>>>>>>/d' ${name}.txt`, write(`${name}.txt`, text(y, z, '更新=佐藤\n')), `git commit -am '統合'`, 'git push']],
        wrong: [['git pull origin main', `git checkout --ours ${name}.txt`, write(`${name}.txt`, text(y, x)), `git add ${name}.txt`, 'git commit --no-edit', 'git push'], ['git pull origin main', `git add ${name}.txt`, 'git commit --no-edit', 'git push'], [write(`${name}.txt`, text(y, z, '更新=佐藤\n')), `git commit -am '手で写した'`, 'git push']],
      };
    },
  },
  {
    key: 'X-GIT-07', title: 'push 前の誤ったコミットの修正', topic: '誤コミット修正', themes: [['report', '報告書', 'password.txt'], ['invoice', '請求書', 'key.pem'], ['roster', '名簿', 'personal.csv']],
    build({ r, theme: [name, label, secret] }) {
      const root = `${HOME}/${name}`;
      const at = path => `${root}/${path}`;
      const page = r.int(2, 9);
      const text = `${label} ${page}ページ\n`;
      const good = `${label}を更新`;
      return {
        workspace: { cwd: root, git: { root, commits: commitsOf([['a', '佐藤', '最初の版', { [`${name}.txt`]: `${label}\n` }], ['b', 'mio', `${label}を更斬`, { [`${name}.txt`]: text, [secret]: `秘密${page}\n` }]]), branches: { main: 'b' }, remote: { main: 'a' }, tracking: { main: 'a' } }, system: USERS },
        checks: [
          ['secret', both({ kind: 'never_committed', branch: 'main', path: at(secret) }, { kind: 'never_committed', branch: 'main', remote: true, path: at(secret) }), fb(secret, '秘密のファイルが、履歴のどこかに残っています。', 'main のどのコミットにも入っていない', '次のコミットで消しても、前のコミットから取り出せます。まだ push していないので、コミットそのものを作り直せます。')],
          ['message', both(history('main', { remote: true, includes: [good], excludes: ['更斬'], maxCommits: 2 })), fb('コミットの件名', '件名が直っていないか、余分なコミットがあるか、push されていません。', `「最初の版」と「${good}」の2つだけが、リモートの main にある`, 'git commit --amend で、直前のコミットを作り直せます。')],
          ['content', on('main', at(`${name}.txt`), text, true), fb(`${name}.txt`, `${label}の変更が失われています。`, '変更の内容はそのまま', 'git reset --hard は、手元の変更まで消します。')],
          ['kept', { kind: 'file_text_equals', path: at(secret), text: `秘密${page}\n` }, fb(secret, '手元のファイルまで消えています。', 'ファイルは手元に残り、Git の管理からは外れている', 'git rm --cached なら、手元のファイルは残ります。')],
        ],
        brief: ['さっきのコミットに、2つの間違いがありました。まだ push していません。直してから push してください。', '', `・秘密のファイル ${secret} を入れてしまった。履歴から完全に除く。手元のファイルは消さない。`, `・件名が「${label}を更斬」になっている。「${good}」に直す。`, `・${name}.txt の変更は残す。コミットの数は増やさない。`],
        guidance: ['git show --stat で、直前のコミットの中身を見られます。', `git rm --cached ${secret} の後に git commit --amend をすると、直前のコミットを作り直します。`, 'もう push したコミットを作り直すと、ほかの人が困ります。push の前だからできる方法です。'],
        talk: ['npc:senior', '先輩', 'push の前に気付いてよかった。push した後だったら、秘密の情報は「漏れたもの」として取り替えが必要だったよ。'],
        answer: ['git log --oneline', 'git show --stat', `git rm --cached ${secret}`, `git commit --amend -m '${good}'`, 'git status', 'git push'],
        others: [['git reset --soft HEAD~1', `git restore --staged ${secret}`, commit(good), 'git push'], ['git reset HEAD~1', `git add ${name}.txt`, commit(good), 'git push']],
        wrong: [[`git rm --cached ${secret}`, commit('秘密を除く'), 'git push'], ['git reset --hard HEAD~1', write(`${name}.txt`, text), `git commit -am '${good}'`, 'git push'], [`git commit --amend -m '${good}'`, 'git push']],
      };
    },
  },
  {
    key: 'X-GIT-08', title: '公開済みの変更の取り消し', topic: 'revert を使った復旧', themes: [['rate', '割引率'], ['stock', '在庫の上限'], ['seat', '座席の数']],
    build({ r, theme: [name, label] }) {
      const root = `${HOME}/web`;
      const at = path => `${root}/${path}`;
      const [good, bad] = [r.int(10, 40), r.int(200, 900)];
      const text = value => `title=店\n${name}=${value}\ntheme=light\n`;
      return {
        workspace: { cwd: root, git: { root, commits: commitsOf([['a', '佐藤', '最初の版', { 'config.txt': text(good) }], ['bad', '青木', `${label}を変更`, { 'config.txt': text(bad), 'note.txt': `${label}の覚え書き\n` }], ['c', '佐藤', '案内を追加', { 'guide.txt': '案内\n' }], ['d', '高橋', '問い合わせ先を追加', { 'contact.txt': '連絡先\n' }]]), branches: { main: 'd' }, remote: { main: 'd' } }, system: USERS },
        checks: [
          ['restored', both(on('main', at('config.txt'), text(good), true), lacks('main', at('note.txt'), label, true)), fb('main', `問題の変更が、リモートで取り消されていません。`, `${label}が元に戻り、一緒に足された note.txt もない`, 'git log --oneline で問題のコミットを探し、git revert に渡します。push も忘れずに。')],
          ['others', both(on('main', at('guide.txt'), '案内\n', true), on('main', at('contact.txt'), '連絡先\n', true)), fb('ほかの変更', 'その後の正しい変更まで消えています。', '案内と問い合わせ先は残っている', 'revert は、指定したコミットの変更だけを打ち消します。')],
          ['history', history('main', { remote: true, includes: ['最初の版', `${label}を変更`, '案内を追加', '問い合わせ先を追加'] }), fb('履歴', '公開済みの履歴が書き換わっています。', '元のコミットはすべて残り、打ち消すコミットが後ろに足されている', 'push 済みのコミットは、reset や rebase で消さずに、revert で打ち消します。')],
          cleanCheck,
        ],
        brief: [`本番で、${label}がおかしいという連絡がありました。原因の変更だけを取り消して、復旧してください。`, '', `・原因は、青木さんの「${label}を変更」というコミットです。`, '・その後に入った、ほかの人の変更は残す。', '・main はみんなが使っているので、履歴は書き換えない。取り消したことも記録に残す。', '・直したら push する。'],
        guidance: ['git log --oneline で、コミットの番号（英数字）を確かめます。', 'git revert 番号 で、その変更を打ち消す新しいコミットができます。', '取り消した後、git show で、思ったとおりの変更だけが戻ったかを見ます。'],
        talk: ['npc:aoki', '青木さん', 'すみません、桁を間違えたみたいです……。'],
        answer: ['git log --oneline', `git revert --no-edit HEAD~2`, 'git show', 'git push'],
        others: [[`id=$(git log --oneline | grep '${label}' | cut -d ' ' -f 1); git revert --no-edit $id`, 'git push'], [write('config.txt', text(good)), 'git rm -q note.txt', `git commit -am '${label}を元に戻す'`, 'git push']],
        wrong: [['git reset --hard HEAD~3', 'git push --force'], ['git revert --no-edit HEAD~2'], [write('config.txt', text(good)), `git commit -am '戻す'`, 'git push'], ['git revert --no-edit HEAD', 'git revert --no-edit HEAD~2', 'git revert --no-edit HEAD~4', 'git push']],
      };
    },
  },
  {
    key: 'X-GIT-09', title: '作業の途中で入った緊急の修正', topic: 'stash', themes: [['banner', '見出し'], ['footer', '下の案内'], ['form', '入力欄']],
    build({ r, theme: [name, label] }) {
      const root = `${HOME}/web`;
      const at = path => `${root}/${path}`;
      const [bad, good] = [`0766-${r.int(1000, 4999)}`, `0766-${r.int(5000, 9999)}`];
      const branch = `feature/${name}`;
      const wip = `${label}=新しい案（途中）\n`;
      const base = { [`${name}.txt`]: `${label}=今の案\n`, 'contact.txt': `電話=${bad}\n` };
      return {
        workspace: { cwd: root, files: { [at(`${name}.txt`)]: wip, [at('idea.txt')]: '思い付き\n' }, git: { root, commits: commitsOf([['a', '佐藤', '最初の版', base], ['b', 'mio', `${label}の準備`, { 'plan.txt': '計画\n' }]]), head: branch, branches: { main: 'a', [branch]: 'b' }, remote: { main: 'a' }, tracking: { main: 'a' }, protected: ['main'] }, system: USERS },
        checks: [
          ['hotfix', on('hotfix/phone', at('contact.txt'), `電話=${good}\n`, true), fb('hotfix/phone', '急ぎの修正が push されていません。', `リモートの hotfix/phone で、電話が ${good} になっている`, 'main から hotfix/phone を作って直し、push します。')],
          ['separate', both(history('hotfix/phone', { remote: true, excludes: [`${label}の準備`], maxCommits: 2 }), on('hotfix/phone', at(`${name}.txt`), `${label}=今の案\n`, true), { kind: 'never_committed', branch: 'hotfix/phone', remote: true, path: at('idea.txt') }), fb('hotfix/phone', '途中の作業が、急ぎの修正に混ざっています。', '電話番号の修正だけが入っている', `${branch} からではなく、main から分けてください。途中の変更は、先に git stash でしまいます。`)],
          ['resumed', both({ kind: 'current_branch', branch }, { kind: 'file_text_equals', path: at(`${name}.txt`), text: wip }, { kind: 'file_text_equals', path: at('idea.txt'), text: '思い付き\n' }, on(branch, at(`${name}.txt`), `${label}=今の案\n`)), fb(branch, '途中の作業に戻っていません。', `${branch} に戻り、途中の変更と、まだ管理していない idea.txt が、コミットされずに手元にある`, 'git switch で戻り、git stash pop で取り出します。')],
          ['stash', { kind: 'stash_empty' }, fb('stash', 'しまった変更が、まだ残っています。', 'stash は空', 'apply だけだと、しまった側にも残ります。pop を使うか、drop で消します。')],
        ],
        brief: [`${label}の作業の途中ですが、急ぎの修正が入りました。電話番号が間違っているそうです。`, '', `・main から hotfix/phone を作り、contact.txt の電話を ${good} に直して、push する。`, `・途中の作業（${name}.txt の変更と idea.txt）は、急ぎの修正に混ぜない。コミットもしない。`, `・終わったら ${branch} に戻り、途中の作業を元の状態にして再開できるようにする。`],
        guidance: ['git stash -u で、管理していないファイルも一緒にしまえます。', 'しまった後に git status を見て、きれいになったことを確かめてから切り替えます。', '元のブランチに戻ってから git stash pop をします。'],
        talk: ['npc:support', '問い合わせ担当', 'お客様が別の家に電話をかけてしまっているそうです。すぐお願いします！'],
        answer: ['git status', 'git stash -u', 'git switch main', 'git switch -c hotfix/phone', `sed -i 's/${bad}/${good}/' contact.txt`, `git commit -am '電話番号を修正'`, 'git push -u origin hotfix/phone', `git switch ${branch}`, 'git stash pop', 'git status'],
        others: [['git stash push -u -m 途中', 'git switch -c hotfix/phone main', write('contact.txt', `電話=${good}\n`), 'git add contact.txt', commit('電話'), 'git push origin hotfix/phone', `git switch ${branch}`, 'git stash apply', 'git stash drop']],
        wrong: [['git switch -c hotfix/phone', `sed -i 's/${bad}/${good}/' contact.txt`, `git commit -m 電話 contact.txt`, 'git push -u origin hotfix/phone', `git switch ${branch}`], ['git stash -u', 'git switch -c hotfix/phone main', `sed -i 's/${bad}/${good}/' contact.txt`, `git commit -am 電話`, 'git push -u origin hotfix/phone', `git switch ${branch}`], ['git add .', commit('途中'), 'git switch -c hotfix/phone main', `sed -i 's/${bad}/${good}/' contact.txt`, `git commit -am 電話`, 'git push -u origin hotfix/phone', `git switch ${branch}`]],
      };
    },
  },
  {
    key: 'X-GIT-10', title: '取り込む前のリモートの差分調査', topic: 'リモートとの差分確認', themes: [['api', 'route'], ['batch', 'schedule'], ['mail', 'template']],
    build({ r, theme: [name, file] }) {
      const root = `${HOME}/${name}`;
      const names = r.shuffle(['a', 'b', 'c', 'd', 'e', 'f']);
      const theirs = r.int(2, 4);
      const ours = r.int(1, 2);
      const base = Object.fromEntries([...names.map(item => [`${item}.txt`, `${item}\n`]), [`${file}.txt`, 'v1\n']]);
      const remote = Array.from({ length: theirs }, (_, i) => [`t${i}`, '佐藤', `更新${i + 1}`, i === theirs - 1 ? { [`${names[0]}.txt`]: 'x1\n', [`${names[i + 1]}.txt`]: 'y\n' } : { [`${names[i]}.txt`]: `x${i}\n` }, i ? undefined : ['a']]);
      const local = Array.from({ length: ours }, (_, i) => [`m${i}`, 'mio', `手元${i + 1}`, { [`${file}.txt`]: `v${i + 2}\n` }, i ? undefined : ['a']]);
      const touched = [...new Set(remote.flatMap(item => Object.keys(item[3])))].sort();
      const line = (key, value) => probe(`grep -c '^${key}=' ~/report.txt; grep '^${key}=' ~/report.txt`, { stdout: `1\n${key}=${value}` });
      const report = (behind, ahead, files) => `printf '%s\\n' 'behind=${behind}' 'ahead=${ahead}' 'files=${files}' > ~/report.txt`;
      return {
        workspace: { cwd: root, git: { root, commits: commitsOf([['a', '佐藤', '最初の版', base], ...local, ...remote]), branches: { main: `m${ours - 1}` }, remote: { main: `t${theirs - 1}` }, tracking: { main: 'a' } }, system: USERS },
        checks: [
          ['fetched', probe('git log --oneline origin/main', { stdoutIncludes: `更新${theirs}` }), fb('origin/main', 'リモートの最新の状態を取得していません。', '手元の origin/main が、リモートと同じ', 'git fetch は、取得するだけで、手元のファイルは変えません。')],
          ['behind', line('behind', theirs), fb('behind', '取り込んでいないコミットの数が違います。', 'リモートにあって、手元にないコミットの数', 'git log --oneline main..origin/main で数えます。')],
          ['ahead', line('ahead', ours), fb('ahead', 'まだ送っていないコミットの数が違います。', '手元にあって、リモートにないコミットの数', '.. の左右を入れ替えると、逆向きの差になります。')],
          ['files', line('files', touched.join(',')), fb('files', 'リモート側で変わったファイルの一覧が違います。', '枝分かれした後に、リモート側で変わったファイルだけ。名前順で「,」区切り', '2点の差分（..）だと、自分の変更も混ざります。git diff --name-only main...origin/main のように、点を3つにします。')],
          ['untouched', both(history('main', { excludes: ['更新'] }), on('main', `${root}/${file}.txt`, `v${ours + 1}\n`), clean), fb('main', '調べる前に、取り込んでしまっています。', '手元の main は変わっていない', 'pull は「取得」と「統合」を続けて行います。今回は取得だけにします。')],
        ],
        brief: ['取り込む前に、リモートの main で何が変わったかを調べてください。まだ取り込みません。', '', '・リモートの最新の状態を取得する。', '・~/report.txt に、次の3行を書く。', '　behind=リモートにあって、手元の main にないコミットの数', '　ahead=手元の main にあって、リモートにないコミットの数', '　files=枝分かれした後に、リモート側で変わったファイル（名前順、「,」区切り。例: a.txt,b.txt）', '・手元の main とファイルは変えない。'],
        guidance: ['git fetch の後、git status に「have diverged」と出ます。', 'git log A..B は「B にあって A にないコミット」を表します。', 'git diff A...B（点が3つ）は「枝分かれした所から B までの変更」です。'],
        talk: ['npc:senior', '先輩', '大きな変更が入っていることもあるから、取り込む前に見る習慣を付けておこう。'],
        answer: ['git fetch', 'git status', 'git log --oneline main..origin/main', 'git log --oneline origin/main..main', 'git diff --name-only main...origin/main', report(theirs, ours, touched.join(','))],
        others: [['git fetch origin', '{ echo "behind=$(git log --oneline main..origin/main | wc -l)"; echo "ahead=$(git log --oneline origin/main..main | wc -l)"; echo "files=$(git diff --name-only main...origin/main | sort | tr \'\\n\' , | sed \'s/,$//\')"; } > ~/report.txt']],
        wrong: [['git fetch', report(ours, theirs, touched.join(','))].concat(ours === theirs ? ['rm ~/report.txt'] : []), ['git pull --no-edit', report(theirs, ours, touched.join(','))], ['git fetch', report(theirs, ours, [...touched, `${file}.txt`].sort().join(','))], [report(theirs, ours, touched.join(','))]],
      };
    },
  },
  {
    key: 'X-GIT-11', title: '履歴を一直線に整える', topic: 'rebase', themes: [['chart', 'グラフ'], ['filter', '絞り込み'], ['export', '書き出し']],
    build({ r, theme: [name, label] }) {
      const root = `${HOME}/dash`;
      const at = path => `${root}/${path}`;
      const width = r.int(3, 9) * 100;
      const branch = `feature/${name}`;
      const conf = (size, mode) => `width=${size}\nmode=${mode}\n`;
      return {
        workspace: { cwd: root, git: { root, commits: commitsOf([['a', '佐藤', '最初の版', { 'view.conf': conf(200, 'light') }], ['m1', 'mio', `${label}を追加`, { [`${name}.txt`]: `${label}\n` }], ['m2', 'mio', '幅を広げる', { 'view.conf': conf(width, 'light') }], ['t1', '佐藤', '暗い表示に変更', { 'view.conf': conf(200, 'dark') }, ['a']], ['t2', '佐藤', '説明を追加', { 'README.md': '説明\n' }]]), head: branch, branches: { main: 'a', [branch]: 'm2' }, remote: { main: 't2' }, tracking: { main: 'a' }, protected: ['main'] }, system: USERS },
        checks: [
          ['linear', history(branch, { remote: true, linear: true, onTopOf: { branch: 'main', remote: true } }), fb(branch, '最新の main の上に、一直線に並んでいないか、push されていません。', '統合のコミットがなく、リモートの main の先に自分のコミットが続く', 'git fetch の後、git rebase origin/main をします。pull（統合）だと、枝が合流した形になります。')],
          ['commits', both(history(branch, { remote: true, includes: [`${label}を追加`, '幅を広げる', '暗い表示に変更', '説明を追加'], maxCommits: 5 })), fb('コミット', '自分のコミットが減ったか、増えています。', '2つのコミットが、そのままの件名で残っている', '競合を直した後は、git commit ではなく git rebase --continue で進めます。')],
          ['content', both(on(branch, at('view.conf'), conf(width, 'dark'), true), on(branch, at(`${name}.txt`), `${label}\n`, true)), fb('view.conf', '2人の変更がそろっていません。', `width=${width}、mode=dark`, '自分の幅の変更と、佐藤さんの表示の変更を、両方残します。')],
          cleanCheck,
        ],
        brief: [`${branch} を main に入れる前に、履歴を整えてください。まだ誰にも見せていないブランチです。`, '', '・最新の main（リモート）の上に、自分の2つのコミットを並べ直す（rebase）。統合のコミットは作らない。', '・コミットの件名と数は変えない。', `・途中で競合したら、自分の変更（幅 ${width}）と、佐藤さんの変更（dark）を両方残す。`, '・終わったら push する。'],
        guidance: ['git fetch をしてから、git rebase origin/main をします。', '競合したら、ファイルを直して git add し、git rebase --continue で続けます。やめるときは --abort です。', 'rebase はコミットを作り直します。もう push してほかの人が使っているブランチでは使いません。'],
        talk: ['npc:senior', '先輩', '一直線だと、後で「どの変更から壊れたか」を探しやすいんだ。'],
        answer: ['git fetch', 'git rebase origin/main', 'git status', write('view.conf', conf(width, 'dark')), 'git add view.conf', 'git rebase --continue', 'git log --oneline', `git push -u origin ${branch}`],
        others: [['git switch main', 'git pull', `git switch ${branch}`, 'git rebase main', write('view.conf', conf(width, 'dark')), 'git add .', 'git rebase --continue', `git push origin ${branch}`], ['git pull --rebase origin main', write('view.conf', conf(width, 'dark')), 'git add .', 'git rebase --continue', `git push origin ${branch}`]],
        wrong: [['git pull --no-rebase origin main', write('view.conf', conf(width, 'dark')), 'git add .', 'git commit --no-edit', `git push -u origin ${branch}`], ['git fetch', 'git rebase origin/main', write('view.conf', conf(width, 'light')), 'git add .', 'git rebase --continue', `git push -u origin ${branch}`], ['git fetch', 'git rebase origin/main', 'git rebase --skip', `git push -u origin ${branch}`], ['git fetch', 'git rebase origin/main', write('view.conf', conf(width, 'dark')), 'git add .', 'git rebase --continue']],
      };
    },
  },
  {
    key: 'X-GIT-12', title: '公開中の版への修正の取り込み', topic: 'cherry-pick', themes: [['tax', '端数の処理', '新しい画面'], ['date', '日付の表示', '試しの機能'], ['login', '時間切れの処理', '作り直し中の部品']],
    build({ r, theme: [name, label, other] }) {
      const root = `${HOME}/product`;
      const at = path => `${root}/${path}`;
      const version = `${r.int(1, 3)}.${r.int(0, 9)}`;
      const release = `release/${version}`;
      return {
        workspace: { cwd: root, git: { root, commits: commitsOf([['a', '佐藤', `${version} を公開`, { [`${name}.txt`]: '誤\n', 'version.txt': `${version}\n` }], ['n1', '青木', `${other}を追加`, { 'next.txt': `${other}\n` }], ['fix', '高橋', `${label}を修正`, { [`${name}.txt`]: '正\n' }], ['n2', '青木', `${other}を変更`, { 'next.txt': `${other}2\n`, 'version.txt': '次の版\n' }]]), branches: { main: 'n2' }, remote: { main: 'n2', [release]: 'a' }, protected: ['main'] }, system: USERS },
        checks: [
          ['fixed', on(release, at(`${name}.txt`), '正\n', true), fb(release, '公開中の版に、修正が入っていません。', `リモートの ${release} で、${label}が直っている`, `${release} に切り替えてから、git cherry-pick で取り込み、push します。`)],
          ['only', both(lacks(release, at('next.txt'), other, true), on(release, at('version.txt'), `${version}\n`, true), history(release, { remote: true, excludes: [other], maxCommits: 2 })), fb(release, '公開していない機能まで入っています。', `${label}の修正だけが入っている`, 'merge は、それまでの変更を全部取り込みます。')],
          ['record', { kind: 'commit_touches', branch: release, remote: true, message: `${label}を修正`, paths: [at(`${name}.txt`)] }, fb('コミット', '修正のコミットが、元の件名で残っていません。', `「${label}を修正」が、1つのコミットとして入っている`, 'cherry-pick は、元の件名と作成者を引き継ぎます。')],
          ['main', both(history('main', { remote: true, maxCommits: 4, includes: [`${other}を変更`] })), fb('main', 'main の履歴が変わっています。', 'main は元のまま', '作業は公開中の版のブランチだけで行います。')],
          cleanCheck,
        ],
        brief: [`お客様が使っている ${version} 版で、${label}の不具合が見つかりました。main ではもう直っています。修正だけを ${version} 版に取り込んでください。`, '', `・対象は、高橋さんの「${label}を修正」のコミット。`, `・取り込む先は ${release}（リモートにあります）。取り込んだら push する。`, `・${other}など、まだ公開していない変更は入れない。`, '・main は変えない。'],
        guidance: ['git log --oneline main で、取り込むコミットの番号を確かめます。', `git switch ${release} で、リモートにあるブランチを手元に作れます。`, 'git cherry-pick 番号 で、1つのコミットの変更だけを取り込みます。'],
        talk: ['npc:takahashi', '高橋さん', `${version} 版のお客様は、次の版が出るまで待てないそうです。`],
        answer: ['git log --oneline', `git switch ${release}`, 'git cherry-pick main~1', 'git show --stat', 'git push'],
        others: [[`id=$(git log --oneline | grep '${label}' | cut -d ' ' -f 1)`, `git switch -c ${release} origin/${release}`, 'git cherry-pick $id', `git push origin ${release}`]],
        wrong: [[`git switch ${release}`, 'git merge --no-edit main', 'git push'], [`git switch ${release}`, 'git cherry-pick main~1'], [`git switch ${release}`, 'git cherry-pick main~2 main~1', 'git push'], [`git switch ${release}`, write(`${name}.txt`, '正\n'), `git commit -am '手で直した'`, 'git push']],
      };
    },
  },
  {
    key: 'X-GIT-13', title: '新しい版のリリース', topic: 'リリース管理', themes: [['library', '部品集'], ['handbook', '手引き'], ['calendar', '予定表']],
    build({ r, theme: [name, label] }) {
      const root = `${HOME}/${name}`;
      const at = path => `${root}/${path}`;
      const [major, minor] = [r.int(1, 4), r.int(0, 8)];
      const old = `${major}.${minor}.0`;
      const now = `${major}.${minor + 1}.0`;
      const log = `## ${old}\n- 公開\n`;
      const features = r.sample(['検索', '印刷', '並べ替え', '共有', '通知'], 2);
      return {
        workspace: { cwd: root, git: { root, commits: commitsOf([['a', '佐藤', `v${old}`, { 'VERSION': `${old}\n`, 'CHANGELOG.md': log }], ['b', '青木', `${features[0]}を追加`, { 'a.txt': `${features[0]}\n` }], ['c', '高橋', `${features[1]}を追加`, { 'b.txt': `${features[1]}\n` }]]), branches: { main: 'b' }, remote: { main: 'c' }, tracking: { main: 'b' }, tags: { [`v${old}`]: 'a' } }, system: USERS },
        checks: [
          ['version', on('main', at('VERSION'), `${now}\n`, true), fb('VERSION', 'リモートの main の版の番号が違います。', `VERSION が ${now}`, '機能の追加なので、真ん中の数字を1つ上げます。')],
          ['notes', both(has('main', at('CHANGELOG.md'), `## ${now}\n`, true), ...features.map(item => has('main', at('CHANGELOG.md'), item, true)), has('main', at('CHANGELOG.md'), log, true)), fb('CHANGELOG.md', '新しい版の説明が足りないか、前の説明が消えています。', `「## ${now}」の見出しと、${features.join('と')}の追加が書かれ、前の版の説明も残っている`, `git log v${old}..main で、前の版から増えた変更が分かります。最新の main も取り込んでください。`)],
          ['tag', { kind: 'tag_on', tag: `v${now}`, remote: true, branch: 'main' }, fb(`v${now}`, 'タグがないか、push されていないか、別の版に付いています。', `リモートの main の最新のコミットに v${now} が付いている`, 'タグは、VERSION と CHANGELOG.md をコミットした後に付けます。git push だけでは、タグは送られません。')],
          ['old', probe(`git show v${old}:VERSION`, { stdout: old }), fb(`v${old}`, '前の版のタグが動いています。', `v${old} は、前に公開した版のまま`, '公開した版のタグは、付け直しません。')],
          cleanCheck,
        ],
        brief: [`${label}の新しい版 ${now} を出してください。`, '', '・最新の main から作る。', `・VERSION を ${now} にする。`, `・CHANGELOG.md に「## ${now}」の見出しと、v${old} より後に入った機能の説明を足す。前の版の説明は残す。`, `・main に push し、そのコミットに v${now} のタグを付けて、タグも push する。`],
        guidance: [`git pull の後、git log --oneline v${old}..HEAD で、前の版からの変更を一覧にします。`, `git tag -a v${now} -m '説明' で、説明付きのタグを付けられます。`, `git push origin v${now} で、タグを送ります。`],
        talk: ['npc:product', '製品の担当', '利用者は CHANGELOG を見て、更新するかを決めています。何が増えたかを書いてください。'],
        answer: ['git pull', `git log --oneline v${old}..HEAD`, write('VERSION', `${now}\n`), write('CHANGELOG.md', `## ${now}\n${features.map(item => `- ${item}を追加\n`).join('')}\n${log}`), 'git diff', `git commit -am 'v${now} の準備'`, 'git push', `git tag -a v${now} -m 'v${now}'`, `git push origin v${now}`],
        others: [['git pull', `echo ${now} > VERSION`, `printf '%s\\n' '## ${now}' '- ${features.join('、')}' | cat - CHANGELOG.md > new.md && mv new.md CHANGELOG.md`, `git commit -am 'v${now}'`, `git tag v${now}`, 'git push', 'git push --tags']],
        wrong: [['git pull', `git tag v${now}`, write('VERSION', `${now}\n`), write('CHANGELOG.md', `## ${now}\n- ${features.join('、')}\n\n${log}`), `git commit -am 'v${now}'`, 'git push', 'git push --tags'], ['git pull', write('VERSION', `${now}\n`), write('CHANGELOG.md', `## ${now}\n- ${features.join('、')}\n\n${log}`), `git commit -am 'v${now}'`, `git tag v${now}`, 'git push'], [write('VERSION', `${now}\n`), write('CHANGELOG.md', `## ${now}\n- ${features[0]}\n\n${log}`), `git commit -am 'v${now}'`, 'git pull --no-rebase --no-edit', `git tag v${now}`, 'git push', 'git push --tags'], ['git pull', write('VERSION', `${now}\n`), write('CHANGELOG.md', `## ${now}\n- ${features.join('、')}\n`), `git commit -am 'v${now}'`, `git tag v${now}`, 'git push', 'git push --tags']],
      };
    },
  },
  {
    key: 'X-GIT-14', title: '自動テストが失敗した原因の調査', topic: 'CI 失敗の調査', themes: [['total', '合計', '税', 10], ['point', 'ポイント', '加算', 5], ['fare', '運賃', '割増', 20]],
    build({ r, theme: [name, label, extra, rate] }) {
      const root = `${HOME}/calc`;
      const at = path => `${root}/${path}`;
      const amount = r.int(2, 9) * 100;
      const script = expression => `#!/bin/bash\n# ${label}を計算する（${extra} ${rate}% を足す）\necho $(( ${expression} ))\n`;
      const good = script(`$1 * (100 + ${rate}) / 100`);
      const broken = script(`$1 + $1 * ${rate} / 10`);
      const check = `#!/bin/bash\n# CI で動く確認\nactual=$(bash ${name}.sh ${amount})\nif [ "$actual" != "${amount * (100 + rate) / 100}" ]; then\n  echo "NG ${label}: 期待=${amount * (100 + rate) / 100} 実際=$actual"\n  exit 1\nfi\necho "OK ${label}"\n`;
      const list = [['a', '佐藤', '最初の版', { [`${name}.sh`]: good, 'test.sh': check }], ['b', '青木', '説明を追加', { 'README.md': '説明\n' }], ['bad', '高橋', `${extra}の書き方を整理`, { [`${name}.sh`]: broken, 'style.txt': '書き方\n' }], ['c', '青木', '見出しを追加', { 'title.txt': '見出し\n' }], ['d', '佐藤', '説明を更新', { 'README.md': '新しい説明\n' }]];
      const branch = 'fix/ci';
      return {
        workspace: { cwd: root, git: { root, commits: commitsOf(list), branches: { main: 'd' }, remote: { main: 'd' }, protected: ['main'] }, system: USERS },
        review: { reviewer: 'npc:sato', rules: [{ condition: { id: 'r-fixed', ...lacks(branch, at(`${name}.sh`), '/ 10 ))', true) }, comment: `${name}.sh: 計算がまだ直っていません。` }, { condition: { id: 'r-test', ...on(branch, at('test.sh'), check, true) }, comment: 'test.sh: テストの側は変えないでください。' }] },
        checks: [
          ['cause', probe('cat ~/cause.txt', { stdout: `${extra}の書き方を整理` }), fb('~/cause.txt', '壊れ始めたコミットの件名が違います。', `テストが初めて失敗した変更の件名だけが、1行で書かれている`, `git log --oneline -- ${name}.sh で、そのファイルを変えたコミットに絞れます。git show で中身を確かめてください。`)],
          ['fixed', both(...[amount, 1000, 200].map(value => probe(`git show origin/${branch}:${name}.sh > /tmp/f.sh && bash /tmp/f.sh ${value}`, { stdout: String(value * (100 + rate) / 100) }))), fb(`${name}.sh`, 'push されたプログラムの計算が合いません。', `どの金額でも、${extra} ${rate}% が正しく足される`, 'テストの金額だけに合わせるのではなく、計算式を直してください。')],
          ['test', on(branch, at('test.sh'), check, true), fb('test.sh', 'テストの内容を変えています。', 'テストは元のまま', 'テストを消したり緩めたりすると、問題が見えなくなるだけです。')],
          ['pull', either(pullIs(branch, 'open'), pullIs(branch, 'approved'), pullIs(branch, 'merged')), fb('PR', '修正の PR がありません。', `${branch} から main への PR がある`, 'push の後に PR を作ります。')],
          ['others', both(has(branch, at('style.txt'), '書き方', true), history(branch, { remote: true, includes: ['見出しを追加', '説明を更新'] })), fb('ほかの変更', '関係のない変更まで取り消しています。', '原因の行だけが直っている', '原因のコミットには、残してよい変更も入っています。')],
        ],
        brief: ['main の自動テスト（CI）が失敗するようになりました。原因を調べて直してください。', '', '・CI は、リポジトリの中で bash test.sh を動かしています。手元でも同じことができます。', '・どのコミットから壊れたかを調べ、その件名を ~/cause.txt に1行で書く。', `・ブランチ ${branch} で直して push し、main への PR を作る。`, '・test.sh は変えない。関係のない変更は取り消さない。'],
        guidance: ['まず bash test.sh を動かして、失敗を再現します。', `git log --oneline -- ${name}.sh と git show 番号 で、いつ、どう変わったかを見ます。`, '昔の版で確かめるときは、git show 番号:ファイル名 > /tmp/a.sh のように取り出すと、手元を変えずに済みます。'],
        talk: ['npc:sato', '佐藤さん', '今朝の統合から赤くなっています。見た目の整理だけだと聞いていた変更も入っています。'],
        answer: ['bash test.sh', `git log --oneline -- ${name}.sh`, `git show HEAD~2`, `echo '${extra}の書き方を整理' > ~/cause.txt`, `git switch -c ${branch}`, write(`${name}.sh`, good), 'bash test.sh', `git commit -am '${label}の計算を直す'`, `git push -u origin ${branch}`, { pull: { title: `${label}の計算を直す`, source: branch, target: 'main' } }],
        others: [[`git log --format=%s -n 1 -- ${name}.sh > ~/cause.txt`, `git switch -c ${branch}`, `git restore --source HEAD~3 ${name}.sh`, `git commit -am 直す`, `git push -u origin ${branch}`, { pull: { title: '直す', source: branch, target: 'main' } }, { request: 1 }, { merge: 1 }]],
        wrong: [[`echo '説明を更新' > ~/cause.txt`, `git switch -c ${branch}`, write(`${name}.sh`, good), `git commit -am 直す`, `git push -u origin ${branch}`, { pull: { title: '直す', source: branch, target: 'main' } }], [`echo '${extra}の書き方を整理' > ~/cause.txt`, `git switch -c ${branch}`, write(`${name}.sh`, `#!/bin/bash\necho ${amount * (100 + rate) / 100}\n`), `git commit -am 直す`, `git push -u origin ${branch}`, { pull: { title: '直す', source: branch, target: 'main' } }], [`echo '${extra}の書き方を整理' > ~/cause.txt`, `git switch -c ${branch}`, write('test.sh', '#!/bin/bash\necho OK\n'), `git commit -am 直す`, `git push -u origin ${branch}`, { pull: { title: '直す', source: branch, target: 'main' } }], [`echo '${extra}の書き方を整理' > ~/cause.txt`, `git switch -c ${branch}`, 'git revert --no-edit HEAD~2', `git push -u origin ${branch}`, { pull: { title: '直す', source: branch, target: 'main' } }]],
      };
    },
  },
  {
    key: 'X-GIT-15', title: '同じブランチを2人で使う共同作業', topic: '複数開発者の共同作業', themes: [['event', '催しの案内', '日時', '場所'], ['recipe', '料理の手順', '材料', '道具'], ['trip', '旅行の計画', '行き先', '持ち物']],
    build({ r, theme: [name, label, mine, theirs] }) {
      const root = `${HOME}/${name}`;
      const at = path => `${root}/${path}`;
      const branch = `feature/${name}`;
      const n = r.int(1, 9);
      const text = (a, b) => `${mine}=${a}\n\n\n\n\n${theirs}=${b}\n`;
      return {
        workspace: { cwd: root, git: {
          root, commits: commitsOf([['a', '佐藤', '最初の版', { 'page.txt': text('未定', '未定') }]]), branches: { main: 'a' }, remote: { main: 'a', [branch]: 'a' }, tracking: { main: 'a' }, protected: ['main'],
          events: [
            { id: 'colleague', after: 'commit', actions: [{ commit: { branch, author: '青木', message: `${theirs}を決める`, files: { 'page.txt': text('未定', `案${n}`) } } }] },
            { id: 'main-moves', after: 'open-pull', actions: [{ commit: { branch: 'main', author: '佐藤', message: '決まりを追加', files: { 'rule.txt': '決まり\n' } } }] },
          ],
        }, system: USERS },
        review: { reviewer: 'npc:sato', rules: [
          { condition: { id: 'r-mine', ...has(branch, at('page.txt'), `${mine}=案${n + 1}\n`, true) }, comment: `page.txt: ${mine}が決まっていません。` },
          { condition: { id: 'r-theirs', ...has(branch, at('page.txt'), `${theirs}=案${n}\n`, true) }, comment: `page.txt: 青木さんの${theirs}が消えています。取り込んでください。` },
          { condition: { id: 'r-main', ...history(branch, { remote: true, includes: ['決まりを追加'] }) }, comment: 'main に「決まり」を足しました。取り込んで、食い違いがないか確かめてください。' },
        ] },
        checks: [
          ['merged', pullIs(branch, 'merged'), fb('PR', 'まだ main に統合されていません。', `${branch} の PR が承認され、統合されている`, 'レビューの指摘を読み、直して push してから、もう一度頼みます。')],
          ['content', on('main', at('page.txt'), text(`案${n + 1}`, `案${n}`), true), fb('page.txt', '2人の変更がそろっていません。', `${mine}は 案${n + 1}、${theirs}は 案${n}`, 'push が断られたら、相手の変更を取り込んでから、もう一度送ります。')],
          ['history', history('main', { remote: true, includes: [`${theirs}を決める`, '決まりを追加'] }), fb('履歴', '青木さんか佐藤さんのコミットが、履歴から消えています。', '全員のコミットが残っている', 'git push --force は、相手の変更を消します。')],
          cleanCheck,
        ],
        brief: [`${label}を、青木さんと同じブランチ ${branch} で作っています。`, '', `・page.txt の ${mine} を「案${n + 1}」にする（${theirs}は青木さんの担当）。`, `・${branch} に push し、main への PR を作って、レビューを頼む。`, '・作業している間にも、ほかの人の変更が入ります。消さずに取り込む。', '・承認されたら main に統合する。'],
        guidance: [`git fetch の後、git switch ${branch} で、リモートのブランチを手元に作れます。`, 'push が rejected になるのは、リモートに自分の知らないコミットがあるからです。git pull で取り込みます。', 'main の新しい変更は、git pull origin main で作業用のブランチに取り込みます。'],
        talk: ['npc:aoki', '青木さん', `${theirs}は、決まったらすぐ push しますね。`],
        answer: ['git fetch', `git switch ${branch}`, `sed -i 's/^${mine}=.*/${mine}=案${n + 1}/' page.txt`, `git commit -am '${mine}を決める'`, 'git push', 'git pull --no-rebase --no-edit', 'git push', { pull: { title: label, source: branch, target: 'main' } }, { request: 1 }, 'git pull --no-rebase --no-edit origin main', 'git push', { request: 1 }, { merge: 1 }].filter(step => step !== 'git push' || true),
        others: [['git fetch', `git switch ${branch}`, write('page.txt', text(`案${n + 1}`, '未定')), `git commit -am '${mine}'`, 'git pull --rebase', 'git push', { pull: { title: label, source: branch, target: 'main' } }, 'git fetch', 'git merge --no-edit origin/main', 'git push', { request: 1 }, { merge: 1 }]],
        wrong: [['git fetch', `git switch ${branch}`, write('page.txt', text(`案${n + 1}`, '未定')), `git commit -am '${mine}'`, 'git push --force', { pull: { title: label, source: branch, target: 'main' } }, { request: 1 }, { merge: 1 }], ['git fetch', `git switch ${branch}`, write('page.txt', text(`案${n + 1}`, '未定')), `git commit -am '${mine}'`, 'git push', { pull: { title: label, source: branch, target: 'main' } }, { request: 1 }, { merge: 1 }], ['git fetch', `git switch ${branch}`, write('page.txt', text(`案${n + 1}`, '未定')), `git commit -am '${mine}'`, 'git pull --no-rebase --no-edit', 'git push', { pull: { title: label, source: branch, target: 'main' } }, { request: 1 }]],
      };
    },
  },
];

const make = workspaceTemplate({
  kind: 'git', role: null, reviewer: 'npc:sato', approved: '変更の目的が分かり、ほかの人の変更も残っています。',
  fidelity: { level: 'simulated', notes: ['仮想の Git です。本物のリポジトリや GitHub には接続しません。', '本物の Git との違いは src/virtual/docs/git-differences.md にあります。'] },
});
export const GIT_TEMPLATES = JOBS.map(make);

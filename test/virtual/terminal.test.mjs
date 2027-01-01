import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileRegex } from '../../src/virtual/pattern.mjs';
import { openWorkspace } from './support/workspace.mjs';

const open = () => openWorkspace({
  id: 'files', version: 1, cwd: '/home/me',
  files: {
    '/home/me/a.txt': 'apple\nbanana\napple\n', '/home/me/b.txt': 'Cherry\n', '/home/me/.hidden': 'x\n',
    '/home/me/docs/c.txt': 'apple pie\n', '/home/me/empty': '',
  },
});

test('相対パスと絶対パスは同じ場所を指し、存在しない経路は通れない', () => {
  const sh = open();
  assert.equal(sh.run('cat ./docs/../a.txt'), sh.run('cat /home/me/a.txt'));
  assert.equal(sh.code('cat missing/../a.txt'), 'NOT_FOUND');
  assert.equal(sh.code('cat a.txt/../b.txt'), 'NOT_DIRECTORY');
  assert.equal(sh.code('cat a.txt/'), 'NOT_DIRECTORY');
  assert.equal(sh.code('cat //home/me/a.txt'), 'INVALID_ARGUMENT');
  sh.run('cd /../..');
  assert.equal(sh.run('pwd'), '/\n');
  assert.equal(sh.code('cd home/me/a.txt'), 'NOT_DIRECTORY');
});

test('ファイルの作成・コピー・移動・削除', () => {
  const sh = open();
  assert.equal(sh.code('mkdir x/y'), 'NOT_FOUND');
  sh.run('mkdir -p x/y');
  assert.equal(sh.code('mkdir x'), 'ALREADY_EXISTS');
  sh.run('mkdir -p x/y');
  sh.run('cp a.txt b.txt x');
  assert.equal(sh.run('ls x'), 'a.txt\nb.txt\ny\n');
  assert.equal(sh.code('cp docs x'), 'IS_DIRECTORY');
  sh.run('cp -r docs x');
  assert.equal(sh.run('cat x/docs/c.txt'), 'apple pie\n');
  sh.run('mv x/docs/c.txt x/renamed.txt');
  assert.equal(sh.code('cat x/docs/c.txt'), 'NOT_FOUND');
  assert.equal(sh.code('mv a.txt a.txt'), 'SAME_FILE');
  assert.equal(sh.code('mv x x/y'), 'REFUSED');
  assert.equal(sh.code('cp -r x x/y'), 'REFUSED');
  assert.equal(sh.code('rm x'), 'IS_DIRECTORY');
  assert.equal(sh.code('rm nothing'), 'NOT_FOUND');
  sh.run('rm -f nothing');
  assert.equal(sh.code('rm -rf /home'), 'REFUSED');
  sh.run('rm -r x');
  assert.equal(sh.code('ls x'), 'NOT_FOUND');
});

test('途中で失敗したコマンドは、状態を何も変えない', () => {
  const sh = open();
  const before = sh.snapshot();
  assert.equal(sh.code('rm a.txt nothing'), 'NOT_FOUND');
  assert.equal(sh.code('cat nothing > a.txt'), 'NOT_FOUND');
  assert.equal(sh.code('mkdir new new'), 'ALREADY_EXISTS');
  assert.equal(sh.snapshot(), before);
});

test('パイプ・リダイレクト・引用符・ワイルドカード', () => {
  const sh = open();
  assert.equal(sh.run('cat a.txt | sort | uniq -c'), '      2 apple\n      1 banana\n');
  assert.equal(sh.run('sort -u < a.txt'), 'apple\nbanana\n');
  sh.run('echo "one  two" > n.txt');
  sh.run("echo 'three | four' >> n.txt");
  assert.equal(sh.run('cat n.txt'), 'one  two\nthree | four\n');
  assert.equal(sh.run('echo *.txt'), 'a.txt b.txt n.txt\n');
  assert.equal(sh.run('echo "*.txt" */c.t?t no*'), '*.txt docs/c.txt no*\n');
  assert.equal(sh.run('echo my\\ file'), 'my file\n');
  sh.run('cat a.txt > a.txt');
  assert.equal(sh.run('wc -l a.txt'), '0 a.txt\n');
});

test('検索', () => {
  const sh = open();
  assert.equal(sh.run('grep -n apple a.txt'), '1:apple\n3:apple\n');
  assert.equal(sh.run('grep -r apple .'), './a.txt:apple\n./a.txt:apple\n./docs/c.txt:apple pie\n');
  assert.equal(sh.run('grep -i cherry *.txt'), 'b.txt:Cherry\n');
  assert.equal(sh.try('grep nothing a.txt').data.exitCode, 1);
  assert.equal(sh.run("find . -name '*.txt' -type f"), './a.txt\n./b.txt\n./docs/c.txt\n');
  assert.equal(sh.run('find . -type d'), '.\n./docs\n');
  assert.equal(sh.run('ls -a'), '.hidden\na.txt\nb.txt\ndocs\nempty\n');
});

test('正規表現は Node の結果と一致し、複雑な入力でも終わる', () => {
  const words = ['', 'a', 'ab', 'aab', 'abab', 'ba', 'b.b', 'a-c', '^a', 'a$'];
  for (const source of ['a', '^a', 'a$', '^$', 'a*b', '^a*$', 'a.b', '[ab]*$', '[^a]', '^[a-b][a-b]*$', 'b\\.b', '.*a.*b']) {
    const matches = compileRegex(source);
    for (const word of words) assert.equal(matches(word), new RegExp(source).test(word), `${source} ${word}`);
  }
  assert.equal(compileRegex('a*a*a*a*a*a*a*a*a*a*b')('a'.repeat(20000)), false);
  assert.equal(compileRegex('[a'), null);
  assert.equal(compileRegex('a\\|b'), null);
});

test('権限', () => {
  const sh = open();
  sh.run('chmod u-r a.txt');
  assert.equal(sh.code('cat a.txt'), 'PERMISSION_DENIED');
  sh.run('chmod 444 b.txt');
  assert.equal(sh.code('echo x > b.txt'), 'PERMISSION_DENIED');
  assert.equal(sh.run('ls -l b.txt'), '-r--r--r-- b.txt\n');
  sh.run('chmod a-w docs');
  assert.equal(sh.code('touch docs/new'), 'PERMISSION_DENIED');
  assert.equal(sh.code('rm docs/c.txt'), 'PERMISSION_DENIED');
  sh.run('chmod a-x docs');
  assert.equal(sh.code('cat docs/c.txt'), 'PERMISSION_DENIED');
  sh.run('chmod u+rwx,go=rx docs');
  assert.match(sh.run('ls -l'), /drwxr-xr-x docs/);
  assert.equal(sh.code('chmod 999 docs'), 'INVALID_ARGUMENT');
});

test('対応しない構文は、文字として通さず拒否する', () => {
  const sh = open();
  for (const line of ['echo $HOME', 'echo `pwd`', 'echo "$(pwd)"', 'ls; pwd', 'ls && pwd', 'ls &', 'cat << X', 'ls 2> x',
    'echo {a,b}', 'cd ~', 'echo "open', 'ls |', '| ls', '> x', 'echo a\nls', 'ls [ab]*', '']) {
    assert.equal(sh.code(line), 'INVALID_INPUT', line);
  }
  assert.equal(sh.code('curl example.com'), 'UNSUPPORTED_COMMAND');
  assert.equal(sh.code('constructor'), 'UNSUPPORTED_COMMAND');
  assert.equal(sh.code('ls --color'), 'INVALID_ARGUMENT');
});

test('履歴とヘルプ', () => {
  const sh = open();
  sh.run('pwd');
  sh.code('nope');
  assert.equal(sh.run('history'), '    1  pwd\n    2  nope\n    3  history\n');
  assert.match(sh.run('help grep'), /^grep/);
  assert.match(sh.run('help'), /tcp-check/);
});

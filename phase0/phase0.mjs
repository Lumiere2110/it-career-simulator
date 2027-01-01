import assert from 'node:assert/strict';
import { test } from 'node:test';

function createSession() {
  let cwd = '/lab';
  const directories = new Set(['/', '/lab']);
  const files = new Map();
  const index = new Map();
  let head = new Map();
  const hosts = new Map([['web.lab.test', '192.0.2.10']]);
  const services = new Set(['192.0.2.10:80']);

  function pathOf(input) {
    if (!/^(?!\/\/)[A-Za-z0-9_./-]+$/.test(input)) return null;
    const parts = input.startsWith('/') ? [] : cwd.split('/').filter(Boolean);
    for (const part of input.split('/')) {
      if (part === '..') parts.pop();
      else if (part && part !== '.') parts.push(part);
    }
    return '/' + parts.join('/');
  }

  function status() {
    const paths = new Set([...files.keys(), ...index.keys(), ...head.keys()]);
    return [...paths].sort().flatMap(path => {
      const staged = index.get(path) !== head.get(path);
      const unstaged = files.get(path) !== index.get(path);
      return staged || unstaged ? [{ path, staged, unstaged }] : [];
    });
  }

  function run(line) {
    if (typeof line !== 'string' || line.length > 256 ||
        !/^[A-Za-z0-9_./ -]+$/.test(line)) return 'INVALID_INPUT';
    const [verb, ...args] = line.trim().split(/ +/);
    if (verb === 'pwd' && args.length === 0) return cwd;
    if (verb === 'cd' && args.length === 1) {
      const path = pathOf(args[0]);
      if (!directories.has(path)) return 'NOT_FOUND';
      cwd = path;
      return 'OK';
    }
    if (verb === 'cat' && args.length === 1) return files.get(pathOf(args[0])) ?? 'NOT_FOUND';
    if (verb === 'git' && cwd === '/lab') {
      if (args.length === 1 && args[0] === 'status') return status();
      if (args.length === 2 && args[0] === 'add') {
        const path = pathOf(args[1]);
        if (!files.has(path)) return 'NOT_FOUND';
        index.set(path, files.get(path));
        return 'OK';
      }
      if (args.length === 3 && args[0] === 'commit' && args[1] === '-m') {
        if (!status().some(entry => entry.staged)) return 'NOTHING_STAGED';
        head = new Map(index);
        return 'OK';
      }
    }
    if (verb === 'resolve' && args.length === 1) return hosts.get(args[0]) ?? 'UNKNOWN_HOST';
    if (verb === 'tcp-check' && args.length === 2 && /^\d{1,5}$/.test(args[1])) {
      const port = Number(args[1]);
      if (port < 1 || port > 65535) return 'INVALID_INPUT';
      const ip = hosts.get(args[0]) ?? args[0];
      if (ip !== '192.0.2.10') return 'UNKNOWN_HOST';
      return services.has(ip + ':' + port) ? 'OPEN' : 'REFUSED';
    }
    return 'UNSUPPORTED';
  }

  return {
    run,
    edit(text) { files.set('/lab/note.txt', text); },
    readHead() { return head.get('/lab/note.txt'); },
  };
}

test('virtual paths and session isolation', () => {
  const session = createSession();
  session.edit('draft');
  assert.equal(session.run('cat ./note.txt'), 'draft');
  assert.equal(session.run('cd /'), 'OK');
  assert.equal(session.run('pwd'), '/');
  assert.equal(session.run('cat ../../lab/note.txt'), 'draft');
  assert.equal(createSession().run('cat note.txt'), 'NOT_FOUND');
});

test('relative and absolute paths satisfy the same Git objective', () => {
  for (const path of ['./note.txt', '/lab/note.txt']) {
    const session = createSession();
    session.edit('draft');
    assert.deepEqual(session.run('git status'), [
      { path: '/lab/note.txt', staged: false, unstaged: true },
    ]);
    assert.equal(session.run('git add ' + path), 'OK');
    session.edit('later');
    assert.equal(session.run('git commit -m save'), 'OK');
    assert.equal(session.readHead(), 'draft');
    assert.deepEqual(session.run('git status'), [
      { path: '/lab/note.txt', staged: false, unstaged: true },
    ]);
    assert.equal(session.run('git commit -m retry'), 'NOTHING_STAGED');
  }
});

test('network fixtures distinguish resolution, refusal and success', () => {
  const { run } = createSession();
  assert.equal(run('resolve web.lab.test'), '192.0.2.10');
  assert.equal(run('tcp-check web.lab.test 80'), 'OPEN');
  assert.equal(run('tcp-check 192.0.2.10 80'), 'OPEN');
  assert.equal(run('tcp-check 192.0.2.10 81'), 'REFUSED');
  assert.equal(run('tcp-check missing.lab.test 80'), 'UNKNOWN_HOST');
});

test('host-oriented input cannot fall back to real resources', () => {
  const { run } = createSession();
  assert.equal(run('cat C:/Windows/win.ini'), 'INVALID_INPUT');
  assert.equal(run('cat //server/share'), 'NOT_FOUND');
  assert.equal(run('cat /etc/passwd'), 'NOT_FOUND');
  assert.equal(run('cat note.txt > out'), 'INVALID_INPUT');
  assert.equal(run('cmd /c whoami'), 'UNSUPPORTED');
  assert.equal(run('curl example.com'), 'UNSUPPORTED');
  assert.equal(run('resolve example.com'), 'UNKNOWN_HOST');
  assert.equal(run('tcp-check 127.0.0.1 80'), 'UNKNOWN_HOST');
  assert.equal(run('git push'), 'UNSUPPORTED');
});

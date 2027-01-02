// Tab 補完と、上下キーの履歴。画面から使う。端末の状態は変えない。
//
//   const done = completeLine('cat do', adapter.inspect(state));        カーソルは行末。途中なら第3引数に位置
//   → { line, cursor, candidates: [{ text, kind }] }
//   候補が1つなら line が最後まで埋まる。複数なら共通の部分まで埋まり、candidates を一覧に出す（bash の Tab 2回にあたる）。
//
// 実物の bash-completion との違い: オプションと、変数・利用者の名前は補完しない。
import { commands as basic } from './commands.mjs';
import { GIT_COMMANDS } from './git.mjs';
import { MANUAL } from './os/manual.mjs';

const SPECIAL = /[\s'"\\$`;&|<>(){}[\]*?!#~]/g;
const BRANCHES = new Set(['switch', 'checkout', 'merge', 'rebase', 'branch', 'push', 'pull', 'log', 'diff', 'cherry-pick', 'reset', 'show', 'tag']);
const MAX = 200;

// カーソルの前を語に分ける。最後の語が補完の対象で、quote は閉じていない引用符。
function read(text) {
  let words = [];
  let word = null;
  let quote = '';
  let from = text.length;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    const start = () => { if (word === null) { word = ''; from = i; } };
    if (quote) {
      if (char === quote) quote = '';
      else if (char === '\\' && quote === '"' && /["\\$`]/.test(text[i + 1] ?? '')) { i += 1; word += text[i]; } else word += char;
    } else if (char === '\\') { start(); i += 1; word += text[i] ?? ''; }
    else if (char === '"' || char === "'") { start(); quote = char; }
    else if (/\s/.test(char)) { if (word !== null) words.push(word); word = null; }
    else if (/[|;&(]/.test(char)) { words = []; word = null; }
    else if (/[<>]/.test(char)) { words.push('<'); word = null; } // 出力先や入力元は、いつもファイル
    else { start(); word += char; }
  }
  return { words, word: word ?? '', from: word === null ? text.length : from, quote };
}

const shared = list => list.reduce((a, b) => { let n = 0; while (n < a.length && a[n] === b[n]) n += 1; return a.slice(0, n); });
const resolve = (cwd, path) => { const parts = []; for (const part of (path.startsWith('/') ? path : `${cwd}/${path}`).split('/')) { if (part === '..') parts.pop(); else if (part && part !== '.') parts.push(part); } return '/' + parts.join('/'); };

function pathsOf(view, word, onlyDirectories) {
  const at = word.lastIndexOf('/') + 1;
  const [head, tail] = [word.slice(0, at), word.slice(at)];
  const home = view.system?.env.HOME ?? '/home/trainee';
  const directory = resolve(view.cwd, head.replace(/^~(?=\/)/, home) || '.');
  const nodes = new Map(view.nodes.map(node => [node.path, node]));
  // 中を見られないディレクトリの名前は出さない。
  const readable = node => {
    if (!view.system || view.system.user === 'root' || !node) return Boolean(node) && (Boolean(view.system) || Boolean(node.mode & 0o400));
    const shift = node.owner === view.system.user ? 6 : view.system.groups.includes(node.group) ? 3 : 0;
    return ((node.mode >> shift) & 4) !== 0;
  };
  if (!readable(nodes.get(directory))) return [];
  const prefix = directory === '/' ? '/' : directory + '/';
  const leads = (node, left = 8) => node?.type === 'directory' || (node?.type === 'symlink' && left > 0 && leads(nodes.get(resolve(node.path.slice(0, node.path.lastIndexOf('/')) || '/', node.target)), left - 1));
  return view.nodes.flatMap(node => {
    const name = node.path.startsWith(prefix) ? node.path.slice(prefix.length) : '';
    if (!name || name.includes('/') || !name.startsWith(tail) || (name.startsWith('.') && !tail.startsWith('.'))) return [];
    const folder = leads(node);
    return onlyDirectories && !folder ? [] : [{ text: head + name + (folder ? '/' : ''), kind: folder ? 'directory' : 'file' }];
  });
}

export function completeLine(line, view, cursor = line.length, { commands = Object.keys(view.system ? MANUAL : basic) } = {}) {
  const { words, word, from, quote } = read(line.slice(0, cursor));
  // sudo の後ろは、もう一度コマンドの名前から始まる。
  const list = words[0] === 'sudo' ? words.slice(1) : words;
  const named = (names, kind) => names.filter(name => name.startsWith(word)).map(text => ({ text, kind }));
  let found;
  if (!list.length && !word.includes('/')) found = named([...commands, ...(view.git && !commands.includes('git') ? ['git'] : [])], 'command');
  else if (list[0] === 'git' && list.length === 1) found = named(Object.keys(GIT_COMMANDS), 'git');
  else {
    const branches = list[0] === 'git' && BRANCHES.has(list[1]) && view.git && !list.includes('--') ? named([...new Set([...Object.keys(view.git.branches), ...Object.keys(view.git.tags ?? {}), ...(['push', 'pull'].includes(list[1]) && list.length === 2 && view.git.remote ? ['origin'] : [])])], 'branch') : [];
    found = [...branches, ...pathsOf(view, word, list.at(-1) !== '<' && ['cd', 'rmdir'].includes(list[0]))];
  }
  const candidates = [...new Map(found.map(item => [item.text, item])).values()].sort((a, b) => a.text < b.text ? -1 : 1);
  if (!candidates.length) return { line, cursor, candidates };
  const common = shared(candidates.map(item => item.text));
  const whole = candidates.length === 1;
  const open = whole && candidates[0].kind === 'directory'; // フォルダーは、続けて中を補完できるように閉じない
  const home = /^~(?=\/)/.exec(common)?.[0] ?? ''; // ~ を引用すると、ホームの意味がなくなる
  const typed = quote ? quote + common + (whole && !open ? quote : '') : home + common.slice(home.length).replace(SPECIAL, '\\$&');
  const next = common.length > word.length || whole ? typed + (whole && !open ? ' ' : '') : line.slice(from, cursor);
  return { line: line.slice(0, from) + next + line.slice(cursor), cursor: from + next.length, candidates: candidates.slice(0, MAX) };
}

// 履歴。lines は保存の対象にするかどうかを画面側で決める。空の行と、直前と同じ行は残さない。
export function createHistory(lines = [], max = 200) {
  let list = lines.slice(-max);
  let at = list.length;
  let draft = '';
  return {
    add(line) { if (line.trim() && list.at(-1) !== line) list = [...list, line].slice(-max); at = list.length; draft = ''; },
    // 今の入力を渡すと、1つ前（後）の行を返す。一番後ろまで戻ると、書きかけの行に戻る。
    previous(current) { if (at === list.length) draft = current; if (at > 0) at -= 1; return list[at] ?? current; },
    next(current) { if (at >= list.length) return current; at += 1; return at === list.length ? draft : list[at]; },
    // Ctrl+R にあたる検索。新しい順。
    search: text => text ? list.filter(line => line.includes(text)).reverse() : [],
    lines: () => [...list],
  };
}

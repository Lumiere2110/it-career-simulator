import { readFileSync } from 'node:fs';
export const files = {
  'people.csv': 'id,name,dept,age\n1,sato,dev,31\n2,suzuki,ops,45\n3,takahashi,dev,28\n4,tanaka,hr,39\n5,ito,ops,45\n6,watanabe,dev,52\n',
  'access.log': '10.0.0.1 GET /index 200 512\n10.0.0.2 GET /login 401 98\n10.0.0.1 POST /login 200 120\n10.0.0.3 GET /img/a.png 404 0\n10.0.0.2 GET /index 200 512\n10.0.0.9 GET /admin 500 33\n10.0.0.1 GET /index 304 0\n',
  'words': 'apple\nBanana\ncherry\napple\n\nbanana split\n  lead space\napple pie\ncherry  tart\n',
  'nums': '10\n9\n-3\n2.5\n100\n9\n007\nx\n', 'noeol': 'one\ntwo\nthree',
  'app.conf': '# config\nport=8080\nhost = localhost\n\n[db]\nname=shop\nport=5432\n',
  'dir/a.txt': 'alpha\nbeta\n', 'dir/b.txt': 'alpha\ngamma\n', 'dir/sub/c.log': 'ERROR one\nINFO two\nERROR three\n', 'dir/.hidden': 'h\n', 'my file.txt': 'spaced name\n', 'empty': '',
  's.sh': 'echo "args: $# $1 $2"\nfor a in "$@"; do echo "<$a>"; done\nexit 3\n',
};
export const corpus = readFileSync(new URL('corpus.txt', import.meta.url), 'utf8').split(/\r?\n/).reduce((list, l) => { const last = list.at(-1); if (last !== undefined && /<<EOF$/.test(last.split('\n')[0]) && !/\nEOF$/.test(last)) list[list.length - 1] += '\n' + l; else list.push(l); return list; }, []);
export function random(seed, count) {
  let s = seed * 7919; const r = n => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor(s / 65536) % n; }; const p = l => l[r(l.length)];
  const file = () => p(['words', 'nums', 'noeol', 'people.csv', 'access.log', 'app.conf', 'dir/a.txt', 'dir/sub/c.log', 'empty']);
  const re = () => p(['a', 'apple', '^a', 'e$', '[0-9]+', '[a-c]', '.', 'an*', '(an|pp)', 'o.*e', '[^a-z]', '^$', '1', '=', ' ', '\\.', '[[:digit:]]', 'x?', '(a|ap)(ple)?', '\\w+', '[,=]']);
  const sedc = () => p([`s/${re().replaceAll('/', '')}/X/${p(['', 'g', '2', 'p', 'gi'])}`, `s/(${re()})/<\\1&>/${p(['', 'g'])}`, `${1 + r(4)},${1 + r(6)}${p(['d', 'p', '!d', 's/a/Q/'])}`, `/${re()}/${p(['d', 'p', '!d', 's/e/E/g', '='])}`, `${1 + r(3)}q`, `$${p(['d', 'p', 's/e/E/'])}`, `/${re()}/,/${re()}/${p(['d', 'p', 's/^/> /'])}`, `/${re()}/,${1 + r(6)}d`, `${1 + r(5)}${p(['a', 'i', 'c'])} new line`]);
  const key = () => p(['', '-k2', '-k2,2', '-k1,1n', '-t, -k4n', '-t, -k3,3 -k2,2r', '-t= -k2', '-k4,4nr -k1,1', '-k2.2', '-t, -k4,4nr -k1,1n']);
  const expr = () => p(['$1', '$2', 'NR', 'NF', '$NF', 'length($0)', '$1+1', '$4*2', 'substr($0,2,3)', 'toupper($1)', '$1" "$2', 'NR%2', 'index($0,"a")', '$0', '($1>5)', '$3==$4', '-$1', 'int($5/7)', '$1 $2']);
  const cond = () => p(['', `/${re().replaceAll('/', '')}/`, 'NR>2', 'NR%2==0', '$1>5', '$4>=200', 'NF>1', `$2~/${re()}/`, '!/a/', 'NR==2,NR==4', '$1=="apple"', 'length($0)<8', `$1!~/${re()}/||NR==1`]);
  const filter = () => p([
    () => `grep ${p(['', '-i', '-v', '-n', '-c', '-o', '-w', '-vn', '-in', '-on', '-A1', '-m2', '-x', '-ow'])} -E '${re()}'`, () => `sed ${p(['', '-n'])} -E '${sedc()}'`, () => `sort ${p(['', '-r', '-n', '-u', '-nr', '-f', '-nu', '-b', '-s'])} ${key()}`,
    () => `uniq ${p(['', '-c', '-d', '-u', '-i'])}`, () => `cut ${p([`-d${p([',', ' ', '=', '.'])} -f${p(['1', '2', '1,3', '2-', '-2', '3'])}${p(['', ' -s'])}`.replace('-d ', "-d' '"), `-c${p(['1', '2-4', '3-', '-3'])}`])}`,
    () => `tr ${p(["a-z A-Z", "-d aeiou", "-s a-z", "abc xy", "-d '[:digit:]'", "' ' _", "-s ' ' '\\n'", "-cd 'a-z\\n'", "'[:lower:]' '[:upper:]'"])}`,
    () => `head -n ${p(['1', '3', '-2', '0'])}`, () => `tail -n ${p(['1', '3', '+2', '+4', '0'])}`, () => `wc ${p(['', '-l', '-w', '-c'])}`,
    () => `awk ${p(['', '-F,', '-F=', "-F' '"])} '${cond()}{print ${expr()}${p(['', ',' + expr()])}}${p(['', 'END{print NR}'])}'`, () => `awk '{a[${p(['$1', '$2', 'NF', '$4'])}]+=${p(['1', '$5', 'NR'])}}END{for(k in a)print k,a[k]}' | sort`, () => 'cat -n',
  ])();
  return Array.from({ length: count }, () => `cat ${file()}${r(4) ? '' : ' ' + file()} | ${Array.from({ length: 1 + r(3) }, filter).join(' | ')}`);
}

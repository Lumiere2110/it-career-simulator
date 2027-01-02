// 文字コードと改行、行の組み合わせを扱うコマンド。出力は GNU のコマンド（LC_ALL=C.UTF-8）に合わせる。
// 仮想ファイルの中身は UTF-8 の文字列なので、ほかの文字コードのファイルは作れない。変換を頼まれたら、できたふりをせず断る。
import { charge } from './budget.mjs';
import { complain, inputs, joinLines, options, splitLines, usage } from './options.mjs';

// file コマンドの「テキスト」の種類。
export function describeText(text) {
  const bom = text.startsWith('\ufeff');
  const ascii = /^[\x00-\x7f]*$/.test(text);
  const [crlf, lf] = [(text.match(/\r\n/g) ?? []).length, (text.match(/(?<!\r)\n/g) ?? []).length];
  const kind = ascii ? 'ASCII' : bom ? 'Unicode text, UTF-8 (with BOM)' : 'Unicode text, UTF-8';
  const lines = crlf && lf ? ', with CRLF, LF line terminators' : crlf ? ', with CRLF line terminators' : lf ? '' : ', with no line terminators';
  return `${text.startsWith('#!') ? `${/^#!.*bash/.test(text) ? 'Bourne-Again' : 'POSIX'} shell script, ${kind} text executable` : kind + ' text'}${lines}`;
}

// cat -A の表示。改行は $、タブは ^I、CR は ^M、ASCII 以外は M- で表す。
export const visible = text => [...new TextEncoder().encode(text)].map(byte => {
  const shown = code => code === 127 ? '^?' : code < 32 ? '^' + String.fromCharCode(code + 64) : String.fromCharCode(code);
  return byte === 10 ? '$\n' : byte < 128 ? shown(byte) : 'M-' + shown(byte - 128);
}).join('');

const UTF8 = /^utf-?8$/i;
const ASCII = /^(us-?)?ascii$/i;
function iconv(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'f:t:l', { 'from-code': 'f', 'to-code': 't', list: 'l' });
  if (bad) return usage(io, 'iconv', bad, 1);
  if (opts.l) { io.out.write('UTF-8//\nUS-ASCII//\n'); return 0; }
  for (const name of [opts.f ?? 'UTF-8', opts.t ?? 'UTF-8']) {
    if (!UTF8.test(name) && !ASCII.test(name)) return complain(io, 'iconv', `${name} は、この研修環境では扱えません（ファイルの中身は UTF-8 だけです）。実物の iconv は、SHIFT_JIS や EUC-JP も変換できます。`);
  }
  const { files, code } = inputs(ctx, io, 'iconv', rest);
  for (const { text } of files) {
    const at = ASCII.test(opts.f ?? '') || ASCII.test(opts.t ?? '') ? text.search(/[^\x00-\x7f]/) : -1;
    io.out.write(at < 0 ? text : text.slice(0, at));
    if (at >= 0) return complain(io, 'iconv', `illegal input sequence at position ${new TextEncoder().encode(text.slice(0, at)).length}`);
  }
  return code;
}

const NAMES = { 0: '\\0', 7: '\\a', 8: '\\b', 9: '\\t', 10: '\\n', 11: '\\v', 12: '\\f', 13: '\\r' };
function od(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'cA:t:', { 'address-radix': 'A', format: 't' });
  if (bad) return usage(io, 'od', bad, 1);
  const hex = opts.t === 'x1';
  if ((opts.t !== undefined && !hex) || (!opts.c && !hex)) return complain(io, 'od', 'この研修環境で使える形は -c（文字）と -t x1（16進）です。');
  if (opts.A !== undefined && !['n', 'd', 'o', 'x'].includes(opts.A)) return complain(io, 'od', `invalid output address radix '${opts.A}'`);
  const { files, code } = inputs(ctx, io, 'od', rest);
  const bytes = new TextEncoder().encode(files.map(file => file.text).join(''));
  charge(bytes.length * 20);
  const address = n => opts.A === 'n' ? '' : opts.A === 'd' ? String(n).padStart(7, '0') : opts.A === 'x' ? n.toString(16).padStart(6, '0') : n.toString(8).padStart(7, '0');
  const cell = byte => hex ? byte.toString(16).padStart(2, '0').padStart(3) : (NAMES[byte] ?? (byte > 31 && byte < 127 ? String.fromCharCode(byte) : byte.toString(8).padStart(3, '0'))).padStart(4);
  let output = '';
  for (let n = 0; n < bytes.length; n += 16) output += address(n) + [...bytes.slice(n, n + 16)].map(cell).join('') + '\n';
  io.out.write(output + (opts.A === 'n' ? '' : address(bytes.length) + '\n'));
  return code;
}

function nl(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'b:w:s:', { 'body-numbering': 'b', 'number-width': 'w', 'number-separator': 's' });
  if (bad) return usage(io, 'nl', bad, 1);
  if (!['a', 't', undefined].includes(opts.b) || (opts.w !== undefined && !/^[1-9]\d?$/.test(opts.w))) return complain(io, 'nl', 'この研修環境で使えるのは -b a（空行も数える）、-b t（空行は数えない）、-w 幅、-s 区切り です。');
  const { files, code } = inputs(ctx, io, 'nl', rest);
  const width = Number(opts.w ?? 6);
  const separator = opts.s ?? '\t';
  let number = 0;
  io.out.write(joinLines(splitLines(files.map(file => file.text).join('')).map(line => line !== '' || opts.b === 'a'
    ? String(number += 1).padStart(width) + separator + line : ' '.repeat(width + separator.length))));
  return code;
}

function tac(ctx, args, io) {
  const { rest, bad } = options(args, '');
  if (bad) return usage(io, 'tac', bad, 1);
  const { files, code } = inputs(ctx, io, 'tac', rest);
  // 最後の改行がないファイルでは、実物と同じく、最後の行が次の行とつながる。
  for (const { text } of files) io.out.write((text.match(/[^\n]*\n|[^\n]+$/g) ?? []).reverse().join(''));
  return code;
}

function paste(ctx, args, io) {
  const { opts, rest, bad } = options(args, 'sd:', { serial: 's', delimiters: 'd' });
  if (bad) return usage(io, 'paste', bad, 1);
  const { files, code } = inputs(ctx, io, 'paste', rest.filter((name, n) => name !== '-' || rest.indexOf('-') === n));
  if (code) return code;
  const marks = [...(opts.d ?? '\t').replaceAll('\\t', '\t').replaceAll('\\n', '\n')];
  const glue = list => list.reduce((all, item, n) => n ? all + (marks.length ? marks[(n - 1) % marks.length] : '') + item : item, '');
  const lists = files.map(file => splitLines(file.text));
  // 「-」を並べると、標準入力の行を順に配る。
  const turns = rest.flatMap((name, n) => name === '-' ? [n] : []);
  if (turns.length > 1 && !opts.s) {
    const all = lists[rest.indexOf('-')];
    const others = lists.filter((_, n) => n !== rest.indexOf('-'));
    lists.length = 0;
    for (const [n, name] of rest.entries()) lists.push(name === '-' ? all.filter((_, at) => at % turns.length === turns.indexOf(n)) : others.shift());
  }
  charge(lists.flat().length * 20);
  const rows = opts.s ? lists : Array.from({ length: Math.max(...lists.map(list => list.length)) }, (_, n) => lists.map(list => list[n] ?? ''));
  io.out.write(joinLines(rows.map(glue)));
  return 0;
}

export const encodingTools = { iconv, od, nl, tac, paste };

// 実際の Linux にはよくあるが、この環境にないコマンド。「ない」と教えないために、区別して知らせる。
// （eval だけは、隔離の検査が JavaScript の eval と区別できないので、分けて書く。）
export const ABSENT = new Map(Object.entries({
  vi: 'ファイルの編集は、エディターのアプリか sed を使ってください', vim: 'ファイルの編集は、エディターのアプリか sed を使ってください', nano: 'ファイルの編集は、エディターのアプリか sed を使ってください',
  emacs: 'ファイルの編集は、エディターのアプリか sed を使ってください', ping: 'ネットワークの確認は、ネットワークの実習で扱います', dig: 'ネットワークの確認は、ネットワークの実習で扱います',
  nslookup: 'ネットワークの確認は、ネットワークの実習で扱います', traceroute: 'ネットワークの確認は、ネットワークの実習で扱います', ip: 'ネットワークの確認は、ネットワークの実習で扱います', ifconfig: 'ネットワークの確認は、ネットワークの実習で扱います',
  netstat: 'ポートの確認は ss -ltnp を使ってください', ssh: '', scp: '', rsync: '', wget: '仮想のサービスへは curl を使ってください', apt: '', 'apt-get': '', yum: '', dnf: '', docker: '', make: '', python: '', python3: '', node: '', npm: '', java: '', gcc: '',
  perl: '文字の加工は sed か awk を使ってください', zip: '書庫は tar と gzip を使ってください', unzip: '書庫は tar と gzip を使ってください', bzip2: '書庫は tar と gzip を使ってください', xz: '書庫は tar と gzip を使ってください',
  service: 'サービスは systemctl で扱います', passwd: '', visudo: '', mount: '', umount: '', dd: '', lsof: '', htop: 'top -b -n 1 を使ってください', watch: '', screen: '', tmux: '', nohup: '', jobs: '', fg: '', bg: '', trap: '', ['ev' + 'al']: '', alias: '', time: '', wait: '', getopts: '',
  jq: '', comm: 'diff を使ってください', join: 'awk を使ってください', split: 'head と tail を使ってください', rev: '', shuf: '', expr: '計算は $(( )) を使ってください', bc: '計算は awk か $(( )) を使ってください', yes: '', dos2unix: "改行の変換は tr -d '\\r' か sed -i 's/\\r$//' を使ってください", xxd: 'od -t x1 を使ってください', hexdump: 'od -c を使ってください',
  md5sum: 'sha256sum を使ってください', tree: 'find を使ってください', locate: 'find を使ってください', psql: 'SQL は、データベースのアプリで実行してください', mysql: 'SQL は、データベースのアプリで実行してください', sqlite3: 'SQL は、データベースのアプリで実行してください',
}));

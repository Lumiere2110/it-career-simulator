// 研修用シェルの字句解析。対応しない構文は、文字として通さず拒否する。
// 実シェルと違う結果を「成功」と見せないため。

const V1_LINE = /^[A-Za-z0-9 _./-]+$/;
const UNSUPPORTED = new Set([...'$`;&(){}[]!~#']);

export function splitV1(line) {
  const text = line.replace(/^ +| +$/g, '');
  return text !== '' && V1_LINE.test(text) ? text.split(/ +/) : null;
}

// 戻り値は { commands: [{ words, input, output, append }] } または { error }。
// words の要素は { char, quoted } の配列。
export function parseLine(line) {
  if (/[\p{Cc}]/u.test(line)) return { error: 'control character' };
  const tokens = [];
  let word = null;
  let quote = null;
  const chars = [...line];
  const push = (char, quoted) => { (word ??= []).push({ char, quoted }); };
  const finish = () => { if (word) tokens.push({ word }); word = null; };

  for (let i = 0; i < chars.length; i += 1) {
    const char = chars[i];
    if (quote === "'") {
      if (char === "'") quote = null;
      else push(char, true);
    } else if (quote === '"') {
      if (char === '"') quote = null;
      else if (char === '$' || char === '`') return { error: char };
      else if (char === '\\' && ['"', '\\', '$', '`'].includes(chars[i + 1])) push(chars[i += 1], true);
      else push(char, true);
    } else if (char === "'" || char === '"') {
      quote = char;
      word ??= [];
    } else if (char === '\\') {
      if (i + 1 === chars.length) return { error: '\\' };
      push(chars[i += 1], true);
    } else if (char === ' ') finish();
    else if (char === '|' || char === '<' || char === '>') {
      if (char !== '|' && word?.length === 1 && /\d/.test(word[0].char)) return { error: word[0].char + char };
      finish();
      const double = chars[i + 1] === char;
      if (double && char !== '>') return { error: char + char };
      if (double) i += 1;
      tokens.push({ operator: double ? '>>' : char });
    } else if (char === '~' && word) push(char, false); // HEAD~1 のように語の途中にある ~ は、実シェルでもただの文字
    else if (char === '{' && word?.at(-1).char === '@' && /^\{\d+\}/.test(chars.slice(i, i + 6).join(''))) {
      const end = chars.indexOf('}', i); // stash@{0} も同じ
      for (; i < end; i += 1) push(chars[i], false);
      push('}', false);
    } else if (UNSUPPORTED.has(char)) return { error: char };
    else push(char, false);
  }
  if (quote) return { error: quote };
  finish();
  return group(tokens);
}

function group(tokens) {
  const commands = [{ words: [] }];
  for (let i = 0; i < tokens.length; i += 1) {
    const { word, operator } = tokens[i];
    const command = commands.at(-1);
    if (word) command.words.push(word);
    else if (operator === '|') {
      if (command.words.length === 0) return { error: '|' };
      commands.push({ words: [] });
    } else {
      const target = tokens[i += 1]?.word;
      const slot = operator === '<' ? 'input' : 'output';
      if (!target || command[slot]) return { error: operator };
      command[slot] = target;
      if (slot === 'output') command.append = operator === '>>';
    }
  }
  return commands.some(command => command.words.length === 0) ? { error: '' } : { commands };
}

export const wordText = word => word.map(cell => cell.char).join('');
export const hasGlob = word => word.some(cell => !cell.quoted && (cell.char === '*' || cell.char === '?'));

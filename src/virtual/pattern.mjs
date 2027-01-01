// grep とワイルドカードの照合。JavaScript の正規表現に渡すと、
// 入力次第で照合が終わらなくなるため、状態集合をたどる方式（入力長に比例）で照合する。

const any = () => true;

// 基本正規表現の部分集合： . * ^ $ [abc] [a-z] [^...] と \ によるエスケープ
export function compileRegex(source, ignoreCase = false) {
  const fold = ignoreCase ? text => text.toLowerCase() : text => text;
  const chars = [...fold(source)];
  const items = [];
  let start = false;
  let end = false;
  for (let i = 0; i < chars.length; i += 1) {
    const char = chars[i];
    if (char === '^' && i === 0) start = true;
    else if (char === '$' && i === chars.length - 1) end = true;
    else if (char === '*' && items.length > 0 && !items.at(-1).star) items.at(-1).star = true;
    else if (char === '.') items.push({ test: any });
    else if (char === '[') {
      const negate = chars[i + 1] === '^';
      const first = i + (negate ? 2 : 1);
      const close = chars.indexOf(']', first + 1);
      if (close < 0) return null;
      const ranges = [];
      for (let j = first; j < close; j += 1) {
        if (chars[j + 1] === '-' && j + 2 < close) {
          if (chars[j] > chars[j + 2]) return null;
          ranges.push([chars[j], chars[j + 2]]);
          j += 2;
        } else ranges.push([chars[j], chars[j]]);
      }
      items.push({ test: c => ranges.some(([low, high]) => c >= low && c <= high) !== negate });
      i = close;
    } else if (char === '\\') {
      i += 1;
      // \( \| \+ などは GNU grep で特別な意味を持つ。未対応なので黙って文字扱いにしない。
      if (i === chars.length || !'.*[]^$\\/-'.includes(chars[i])) return null;
      const literal = chars[i];
      items.push({ test: c => c === literal });
    } else items.push({ test: c => c === char });
  }
  return text => matchItems(items, [...fold(text)], start, end);
}

// cells は { char, quoted } の配列。引用符の外の * と ? だけを特別扱いする。
export function matchGlob(cells, name) {
  const items = cells.map(({ char, quoted }) =>
    !quoted && char === '*' ? { test: any, star: true }
      : !quoted && char === '?' ? { test: any } : { test: c => c === char });
  return matchItems(items, [...name], true, true);
}

function matchItems(items, text, start, end) {
  const open = (set, at) => {
    for (let i = at; i <= items.length; i += 1) {
      if (set.has(i)) return;
      set.add(i);
      if (!items[i]?.star) return;
    }
  };
  let current = new Set();
  open(current, 0);
  for (const char of text) {
    if (!end && current.has(items.length)) return true;
    const next = new Set();
    for (const i of current) {
      if (i < items.length && items[i].test(char)) open(next, items[i].star ? i : i + 1);
    }
    if (!start) open(next, 0);
    current = next;
  }
  return current.has(items.length);
}

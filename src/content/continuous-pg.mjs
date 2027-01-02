// プログラマーの継続業務 15 件（暫定教材）。シードから、仕様、データ、仕込む不具合を決めて作る。
//   params  変わる条件。range は「最小から最大までの範囲」、oneOf は「この中のどれか」。どちらなのかを、必ず書き分ける。
//   build(p, r) → {
//     entry, file, background, spec [仕様の文], model(入力) 期待する結果（仕様をそのまま計算したもの）,
//     good [正しいコードの例。書き方の違うものを2つ以上], bad { 不具合: [コード, 原因の説明] }, start 最初に渡すコード（なければ bad[p.bug]）,
//     inputs [[名前, 公開するか, 入力, 指摘]], hints }
// 正しいコードは、解けることを確かめるためだけに使う。画面には出さない。採点は、動かした結果だけで行う。
import { codeSize } from '../programmer/code/run.mjs';
import { oneOf, range } from '../core/continuous-params.mjs';
import { pad } from '../virtual/jobs/kit.mjs';

const js = (strings, ...values) => String.raw({ raw: strings }, ...values).replace(/^\n/, '').trimEnd() + '\n';
const NAMES = ['ノート', 'ペン', '付箋', 'はさみ', 'ファイル', '電卓', '本棚', 'いす', '机', 'ランプ', 'かばん', '水筒'];
const PEOPLE = ['青木', '井上', '上田', '江口', '小川', '加藤', '木村', '工藤'];

export const PG_TEMPLATES = [
  {
    id: 'CONT-PG-01', title: '割引計算の不具合の修正', terms: ['境界値', '端数処理', '回帰テスト'],
    params: { border: range(2000, 8000, 500), rate: oneOf(5, 10, 15, 20), extra: range(100, 500, 100), round: oneOf('floor', 'ceil'), edge: oneOf('以上', 'より大きい'), bug: oneOf('edge', 'cap', 'round', 'value') },
    build(p, r) {
      const cap = Math.ceil(p.border * p.rate / 10_000) * 100 + p.extra;
      const code = bug => js`
function discountedTotal(input) {
  const { total } = input;
  const target = total ${(p.edge === '以上') === (bug !== 'edge') ? '>=' : '>'} ${p.border};
  if (!target) {
    return total;
  }
  const off = Math.${bug === 'round' ? (p.round === 'floor' ? 'ceil' : 'floor') : p.round}(total * ${p.rate} / 100);
  return ${bug === 'value' ? `Math.min(off, ${cap})` : bug === 'cap' ? 'total - off' : `total - Math.min(off, ${cap})`};
}`;
      const model = ({ total }) => (p.edge === '以上' ? total >= p.border : total > p.border) ? total - Math.min(cap, Math[p.round](total * p.rate / 100)) : total;
      return {
        entry: 'discountedTotal', file: 'discount.js', model,
        background: { edge: '「ちょうどの金額なのに、割引が違う」と問い合わせが来ているんだ。', cap: '「割引が大きすぎる」と、経理から連絡があったよ。', round: '「請求が1円ずれている」と、経理から連絡があったよ。', value: '「支払う金額が、とても小さく表示される」と連絡があったよ。' }[p.bug],
        spec: [`input.total（合計。0以上の整数円）が ${p.border} 円${p.edge}のとき、${p.rate}% を割り引く。`, `割引額の1円未満は、${p.round === 'floor' ? '切り捨てる' : '切り上げる'}。`, `割引額は、${cap} 円を上限とする。`, '割引した後の、支払う金額を返す。対象でなければ、合計をそのまま返す。'],
        good: [code(), js`
const discountedTotal = ({ total }) => {
  if (${p.edge === '以上' ? `total < ${p.border}` : `total <= ${p.border}`}) return total;
  let off = total * ${p.rate};
  off = (off - off % 100) / 100${p.round === 'ceil' ? ' + (off % 100 > 0 ? 1 : 0)' : ''};
  return off > ${cap} ? total - ${cap} : total - off;
};`],
        bad: { edge: [code('edge'), '「以上」と「より大きい」の取り違え'], cap: [code('cap'), '割引額の上限の確認漏れ'], round: [code('round'), '端数の処理の向きの間違い'], value: [code('value'), '割引後の金額ではなく、割引額を返していたこと'] },
        inputs: [['border', true, { total: p.border }, `ちょうど ${p.border} 円の扱いを、仕様で確かめてください。`], ['fraction', true, { total: p.border + r.int(1, 9) }, '1円未満の扱いを確かめてください。'],
          ['small', false, { total: p.border - 1 }, '割引の対象でない金額です。'], ['cap', false, { total: Math.ceil(cap * 100 / p.rate) + r.int(1000, 9000) }, '割引額の上限を確かめてください。'], ['zero', false, { total: 0 }, '0円のときも確かめてください。']],
        hints: ['仕様の文と、コードの行を、1つずつ見比べます。', '条件の記号（>= と >）、端数の関数（Math.floor と Math.ceil）、上限（Math.min）、返している値の4か所を確かめます。', `公開テストの入力で「1行ずつ動かす」を使い、途中の値が仕様と違う行を探します。`],
      };
    },
  },
  {
    id: 'CONT-PG-02', title: '在庫の引き当てルールの変更', terms: ['在庫の引き当て', '境界値', '入力の検査'],
    params: { rule: oneOf('skip', 'stop', 'partial'), before: range(1, 2), bug: oneOf('rule', 'edge', 'minus') },
    build(p, r) {
      const rules = ['skip', 'stop', 'partial'];
      const old = rules[(rules.indexOf(p.rule) + p.before) % 3];
      const text = { skip: '足りない注文には渡さず（0）、次の注文へ進む。', stop: '足りない注文が出たら、それより後の注文にも渡さない（すべて 0）。', partial: '足りないときは、残っている分だけを渡す。' };
      const code = bug => {
        const rule = bug === 'rule' ? old : p.rule;
        const sign = bug === 'edge' ? '<' : '<=';
        return js`
function allocate(input) {
  let stock = input.stock;
  let stopped = false;
  const result = [];
  for (const order of input.orders) {
    let given = 0;
    if (${bug === 'minus' ? '' : 'order.quantity > 0 && '}!stopped) {
      if (order.quantity ${sign} stock) {
        given = order.quantity;
      } else {
        ${{ skip: 'given = 0;', stop: 'stopped = true;', partial: bug === 'edge' ? 'given = Math.max(stock - 1, 0);' : 'given = stock;' }[rule]}
      }
    }
    stock -= given;
    result.push({ id: order.id, given });
  }
  return { result, stock };
}`;
      };
      const model = input => {
        let { stock } = input;
        let stopped = false;
        const result = input.orders.map(({ id, quantity }) => {
          const enough = quantity <= stock;
          const given = quantity <= 0 || stopped ? 0 : enough ? quantity : p.rule === 'partial' ? stock : 0;
          if (quantity > 0 && !enough && p.rule === 'stop') stopped = true;
          stock -= given;
          return { id, given };
        });
        return { result, stock };
      };
      const list = (...quantities) => quantities.map((quantity, i) => ({ id: 101 + i, quantity }));
      const a = r.int(3, 9);
      return {
        entry: 'allocate', file: 'allocate.js', model,
        background: { rule: '営業から、在庫が足りないときの渡し方を変えたいと頼まれたよ。今のコードは、前のルールのままなんだ。', edge: '「在庫がちょうどあるのに、渡されない」と倉庫から連絡が来ているよ。', minus: '取り消しの注文（マイナスの数量）が混ざると、在庫が増えてしまうらしい。' }[p.bug],
        spec: ['input.orders を先頭から順に見て、input.stock から引き当てる。', '在庫が足りていれば、頼まれた数（quantity）を渡す。ちょうど足りるときも渡す。', text[p.rule], 'quantity が 0 以下の注文は無効。0 を渡し、在庫は変えない。無効な注文は「足りない注文」に数えない。', '{ result: [{ id, given }], stock: 残った在庫 } を返す。'],
        good: [code(), js`
function allocate({ stock, orders }) {
  let rest = stock;
  let open = true;
  const result = orders.map(({ id, quantity }) => {
    if (quantity <= 0 || !open) return { id, given: 0 };
    if (quantity > rest) {
      ${{ skip: 'return { id, given: 0 };', stop: 'open = false; return { id, given: 0 };', partial: 'const given = rest; rest = 0; return { id, given };' }[p.rule]}
    }
    rest -= quantity;
    return { id, given: quantity };
  });
  return { result, stock: rest };
}`],
        bad: { rule: [code('rule'), '在庫が足りないときのルールが、前のままだったこと'], edge: [code('edge'), '在庫とちょうど同じ数を「足りない」と扱っていたこと'], minus: [code('minus'), '無効な数量を確かめていなかったこと'] },
        inputs: [['short', true, { stock: a + 4, orders: list(a, 6, 2, 1) }, '在庫が足りないときの渡し方を確かめてください。'], ['enough', true, { stock: a + 5, orders: list(a, 5) }, '在庫とちょうど同じ数の注文です。'],
          ['minus', false, { stock: a, orders: list(-3, 2, 0, a) }, '0 以下の数量は無効です。在庫を変えてはいけません。'], ['none', false, { stock: 0, orders: list(2, 1) }, '在庫が 0 のときです。'], ['empty', false, { stock: a, orders: [] }, '注文が1件もないときです。']],
        hints: ['仕様の「足りないとき」の文が、今のコードのどの行にあたるかを探します。', '在庫が 5 で、注文が 3、4、2 のときの答えを、先に紙に書きます。', '足りているか、足りないか、無効か。3つの場合に分けて書き、それぞれで given を決めます。'],
      };
    },
  },
  {
    id: 'CONT-PG-03', title: '一覧の並べ替えの修正', terms: ['比較関数', 'sort', 'null'],
    params: { key: oneOf('price', 'stock', 'rating'), order: oneOf('高い順', '低い順'), missing: oneOf('最後', '除く'), bug: oneOf('tie', 'missing', 'order', 'mutate') },
    build(p, r) {
      const label = { price: '価格', stock: '在庫数', rating: '評価' }[p.key];
      const order = { 高い順: { price: '高い順', stock: '多い順', rating: '高い順' }, 低い順: { price: '安い順', stock: '少ない順', rating: '低い順' } }[p.order][p.key];
      const code = bug => {
        const down = (p.order === '高い順') !== (bug === 'order');
        return js`
function sortItems(input) {
  const rows = ${bug === 'mutate' ? 'input.items' : p.missing === '除く' && bug !== 'missing' ? `input.items.filter(item => item.${p.key} !== null)` : '[...input.items]'};
  rows.sort((a, b) => {${p.missing === '最後' && bug !== 'missing' ? `
    if (a.${p.key} === null || b.${p.key} === null) {
      if (a.${p.key} !== b.${p.key}) return a.${p.key} === null ? 1 : -1;
      return a.id - b.id;
    }` : ''}
    return ${down ? `b.${p.key} - a.${p.key}` : `a.${p.key} - b.${p.key}`}${bug === 'tie' ? '' : ' || a.id - b.id'};
  });
  return rows${bug === 'mutate' && p.missing === '除く' ? `.filter(item => item.${p.key} !== null)` : ''};
}`;
      };
      const model = ({ items }) => {
        const known = items.filter(item => item[p.key] !== null).sort((a, b) => (p.order === '高い順' ? b[p.key] - a[p.key] : a[p.key] - b[p.key]) || a.id - b.id);
        return p.missing === '除く' ? known : [...known, ...items.filter(item => item[p.key] === null).sort((a, b) => a.id - b.id)];
      };
      const items = (...pairs) => pairs.map(([id, value]) => ({ id, name: r.pick(NAMES), [p.key]: value }));
      const n = r.int(3, 9);
      return {
        entry: 'sortItems', file: 'sort-items.js', model, keepInput: true,
        background: { tie: '「同じ値の商品の順番が、開くたびに変わる」と言われているんだ。', missing: `${label}が決まっていない商品の、並ぶ場所がおかしいよ。`, order: '並び順が逆だと、利用者から連絡があったよ。', mutate: '一覧を並べ替えると、別の画面の順番まで変わってしまうらしい。' }[p.bug],
        spec: [`input.items を、${label}（${p.key}）の${order}に並べた、新しい配列を返す。`, '同じ値なら、id の小さい順に並べる。', `${p.key} が null（未登録）の商品は、${p.missing === '最後' ? '最後にまとめ、その中では id の小さい順にする。' : '一覧から除く。'}`, '渡された input.items の順番は変えない。'],
        good: [code(), js`
function sortItems({ items }) {
  const known = items.filter(x => x.${p.key} !== null);
  const none = items.filter(x => x.${p.key} === null).sort((a, b) => a.id - b.id);
  const sorted = known.sort((a, b) => a.${p.key} === b.${p.key} ? a.id - b.id : a.${p.key} ${p.order === '高い順' ? '>' : '<'} b.${p.key} ? -1 : 1);
  return ${p.missing === '除く' ? 'sorted' : '[...sorted, ...none]'};
}`],
        bad: { tie: [code('tie'), '同じ値のときの順番を決めていなかったこと'], missing: [code('missing'), '未登録（null）を、数と同じように比べていたこと'], order: [code('order'), '比較関数の引き算の向きが逆だったこと'], mutate: [code('mutate'), '渡された配列そのものを並べ替えていたこと'] },
        inputs: [['order', true, { items: items([1, n], [2, n + 4], [3, n + 2]) }, '並べる向きを確かめてください。'], ['tie', true, { items: items([8, n], [3, n], [5, n + 1]) }, '同じ値のときは、id の小さい順です。'],
          ['missing', false, { items: items([9, null], [4, -n], [6, n], [2, null], [7, 0]) }, '未登録の商品の扱いを確かめてください。0 は未登録ではありません。'], ['empty', false, { items: [] }, '商品が1件もないときです。']],
        hints: ['sort に渡す比較関数は、先に並べたいものが a なら負の数を返します。', '引き算の結果が 0（同じ値）のときに、次の条件を使うには || が便利です。', '[...input.items] で写しを作ってから並べます。null は、比べる前に分けて扱います。'],
      };
    },
  },
  {
    id: 'CONT-PG-04', title: '一覧 API のページ分け', terms: ['ページング', 'ステータスコード', 'API 仕様書'],
    params: { max: oneOf(20, 50, 100), first: oneOf(0, 1), over: oneOf('400 を返す', '上限に丸める'), bug: oneOf('offset', 'next', 'check', 'max') },
    build(p, r) {
      const code = bug => js`
function listPage(input) {
  const { items, page } = input;
  let { size } = input;
${bug === 'check' ? '' : `  if (!Number.isInteger(page) || page < ${p.first} || !Number.isInteger(size) || size < 1) {
    return { status: 400 };
  }
`}${bug === 'max' ? '' : p.over === '400 を返す' ? `  if (size > ${p.max}) {
    return { status: 400 };
  }
` : `  size = Math.min(size, ${p.max});
`}  const start = ${(p.first === 1) !== (bug === 'offset') ? '(page - 1) * size' : 'page * size'};
  return {
    status: 200,
    items: items.slice(${bug === 'offset' && p.first === 0 ? 'Math.max(start, 0)' : 'start'}, start + size),
    total: items.length,
    hasNext: start + size ${bug === 'next' ? '<=' : '<'} items.length,
  };
}`;
      const model = ({ items, page, size }) => {
        if (!Number.isInteger(page) || page < p.first || !Number.isInteger(size) || size < 1) return { status: 400 };
        if (size > p.max && p.over === '400 を返す') return { status: 400 };
        const count = Math.min(size, p.max);
        const start = (page - p.first) * count;
        return { status: 200, items: items.slice(start, start + count), total: items.length, hasNext: start + count < items.length };
      };
      const ids = count => Array.from({ length: count }, (_, i) => i + 1);
      const size = r.int(2, 5);
      return {
        entry: 'listPage', file: 'list-page.js', model,
        background: { offset: '「最初のページに、先頭の商品が出ない」と言われているよ。', next: '最後のページなのに「次へ」が出て、押すと空の一覧になるんだ。', check: 'おかしな番号で呼ばれると、そのまま処理してしまう。API 仕様書どおりに断りたい。', max: '一度に何万件も頼まれて、サーバーが重くなったことがあるんだ。上限を守れるようにしてほしい。' }[p.bug],
        spec: [`input.page はページ番号で、${p.first} から始まる。input.size は1ページの件数。`, `page が ${p.first} より小さいか、size が1より小さいか、どちらかが整数でなければ { status: 400 } を返す。`, `size が ${p.max} を超えるときは、${p.over === '400 を返す' ? '{ status: 400 } を返す' : `${p.max} 件として扱う`}。`, '正しければ { status: 200, items: そのページの商品, total: 全部の件数, hasNext: 次のページがあるか } を返す。'],
        good: [code(), js`
function listPage(input) {
  const whole = value => typeof value === 'number' && value % 1 === 0;
  if (!whole(input.page) || !whole(input.size) || input.page < ${p.first} || input.size <= 0) return { status: 400 };
  ${p.over === '400 を返す' ? `if (input.size > ${p.max}) return { status: 400 };` : ''}
  const size = input.size > ${p.max} ? ${p.max} : input.size;
  const skip = (input.page${p.first ? ' - 1' : ''}) * size;
  const items = input.items.filter((_, i) => i >= skip && i < skip + size);
  return { status: 200, items, total: input.items.length, hasNext: input.items.length - skip > size };
}`],
        bad: { offset: [code('offset'), 'ページ番号の始まりと、読み飛ばす件数の計算が合っていなかったこと'], next: [code('next'), 'ちょうど最後まで出したときも、次があると答えていたこと'], check: [code('check'), '入力を確かめていなかったこと'], max: [code('max'), '1ページの件数の上限がなかったこと'] },
        inputs: [['first', true, { items: ids(size * 2 + 1), page: p.first, size }, `最初のページは ${p.first} です。`], ['second', true, { items: ids(size * 2 + 1), page: p.first + 1, size }, null], ['exact', false, { items: ids(size * 2), page: p.first + 1, size }, 'ちょうど最後まで出したときは、次のページはありません。'],
          ['before', false, { items: ids(4), page: p.first - 1, size }, '始まりより小さいページ番号です。'], ['zero', false, { items: ids(4), page: p.first, size: 0 }, '件数が 0 のときです。'], ['text', false, { items: ids(4), page: String(p.first), size }, 'URL から届いた値は、文字列のことがあります。'], ['over', false, { items: ids(p.max + 7), page: p.first, size: p.max + 1 }, `${p.max} 件を超える件数を頼まれたときです。`], ['max', false, { items: ids(p.max + 7), page: p.first, size: p.max }, `ちょうど ${p.max} 件は、正しい頼み方です。`], ['after', false, { items: ids(3), page: p.first + 9, size }, '最後より後ろのページは、空の一覧です。']],
        hints: ['読み飛ばす件数と、取り出す件数を、分けて考えます。', `1ページ 10 件なら、番号 ${p.first} は 0 件、番号 ${p.first + 1} は 10 件を読み飛ばします。`, '次があるのは「読み飛ばした件数 + 1ページの件数」が、全部の件数より少ないときだけです。'],
      };
    },
  },
  {
    id: 'CONT-PG-05', title: '取り込みデータの検査', terms: ['バリデーション', '正規表現', '行番号'],
    params: { letter: oneOf('A', 'B', 'K', 'S'), digits: range(3, 5), max: range(50, 500, 50), twice: oneOf('先の行を残す', '両方をエラーにする'), bug: oneOf('line', 'code', 'range', 'twice') },
    build(p, r) {
      const code = bug => js`
function checkRows(input) {
  const errors = [];
  const counts = {};
  for (const row of input.rows) {
    counts[row.code] = (counts[row.code] ?? 0) + 1;
  }
  const seen = new Set();
  input.rows.forEach((row, i) => {
    const line = i + ${bug === 'line' ? 1 : 2};
    if (!/^${p.letter}[0-9]{${p.digits}}${bug === 'code' ? '' : '$'}/.test(row.code)) {
      errors.push({ line, reason: '番号' });
    } else if (!/^[0-9]+$/.test(row.quantity) || Number(row.quantity) < 1 || Number(row.quantity) > ${bug === 'range' ? p.max * 10 : p.max}) {
      errors.push({ line, reason: '数量' });
    } else if (${bug === 'twice' ? 'false' : p.twice === '先の行を残す' ? 'seen.has(row.code)' : 'counts[row.code] > 1'}) {
      errors.push({ line, reason: '重複' });
    }
    seen.add(row.code);
  });
  return errors;
}`;
      const model = ({ rows }) => rows.flatMap(({ code: value, quantity }, i) => {
        const line = i + 2;
        if (!new RegExp(`^${p.letter}\\d{${p.digits}}$`).test(value)) return [{ line, reason: '番号' }];
        if (!/^\d+$/.test(quantity) || Number(quantity) < 1 || Number(quantity) > p.max) return [{ line, reason: '数量' }];
        const same = rows.filter((other, n) => other.code === value && (p.twice === '両方をエラーにする' ? n !== i : n < i));
        return same.length ? [{ line, reason: '重複' }] : [];
      });
      const number = () => p.letter + pad(r.int(1, 10 ** p.digits - 1), p.digits);
      const [a, b, c] = [number(), number(), number()];
      const row = (value, quantity) => ({ code: value, quantity: String(quantity) });
      return {
        entry: 'checkRows', file: 'check-rows.js', model,
        background: { line: '「エラーの行番号が、表計算ソフトの行とずれている」と言われたんだ。', code: '長すぎる商品番号が、取り込まれてしまったよ。', range: 'ありえない数量の注文が、そのまま通ってしまった。', twice: '同じ商品番号が2行あるファイルを、そのまま取り込んでしまったんだ。' }[p.bug],
        spec: ['input.rows の、問題のある行を [{ line, reason }] で返す。line は CSV の行番号で、見出しが1行目なので、最初のデータは2行目。', `番号（code）は、${p.letter} の後に数字が ${p.digits} けた。違えば reason は「番号」。`, `数量（quantity、文字列）は、1〜${p.max} の整数。違えば「数量」。`, `同じ番号が2回以上出てきたときは、${p.twice === '先の行を残す' ? '2回目からの行を「重複」とする' : 'そのすべての行を「重複」とする'}。`, '1行に問題がいくつもあるときは、番号、数量、重複の順に調べ、最初の1つだけを返す。'],
        good: [code(), js`
function checkRows({ rows }) {
  const okCode = text => text.length === ${p.digits + 1} && text[0] === '${p.letter}' && [...text.slice(1)].every(c => c >= '0' && c <= '9');
  const okCount = text => text !== '' && [...text].every(c => c >= '0' && c <= '9') && Number(text) >= 1 && Number(text) <= ${p.max};
  const errors = [];
  for (let i = 0; i < rows.length; i++) {
    const { code, quantity } = rows[i];
    const same = rows.some((other, n) => other.code === code && ${p.twice === '先の行を残す' ? 'n < i' : 'n !== i'});
    const reason = !okCode(code) ? '番号' : !okCount(quantity) ? '数量' : same ? '重複' : '';
    if (reason) errors.push({ line: i + 2, reason });
  }
  return errors;
}`],
        bad: { line: [code('line'), '見出しの行を数えていなかったこと'], code: [code('code'), '番号の終わりまで確かめていなかったこと'], range: [code('range'), '数量の上限が、仕様と違っていたこと'], twice: [code('twice'), '重複を調べていなかったこと'] },
        inputs: [['basic', true, { rows: [row(a, 3), row(b + '9', 2), row(c, 0)] }, null], ['twice', true, { rows: [row(a, 1), row(b === a ? c : b, 2), row(a, 5)] }, '同じ番号の行の扱いを確かめてください。'],
          ['max', false, { rows: [row(a, p.max), row(number().slice(0, -1) + 'x', 1), row(p.letter.toLowerCase() + a.slice(1), 1)] }, '数量の上限ちょうどと、番号の形を確かめてください。'], ['over', false, { rows: [row(a, p.max + 1)] }, '数量の上限を超えた行です。'], ['text', false, { rows: [row(a, '1.5'), row(a, ''), row(a, '-2')] }, '数字だけでない数量です。'], ['empty', false, { rows: [] }, 'データが1行もないときです。']],
        hints: ['/^…$/ の ^ は始まり、$ は終わりです。終わりがないと、後ろに余分な文字があっても合います。', 'rows の先頭（0 番）は、CSV の何行目でしょうか。', '番号、数量、重複の順に if … else if … と並べると、最初の1つだけを返せます。重複は、すでに見た番号を Set に入れて調べます。'],
      };
    },
  },
  {
    id: 'CONT-PG-06', title: '操作の権限の見直し', terms: ['認証（401）', '認可（403）', '最小権限'],
    params: { target: oneOf('申請書', '見積書', '点検記録'), lead: oneOf('読む', '読む・書く'), hide: oneOf(403, 404), bug: oneOf('login', 'dept', 'write', 'locked') },
    build(p, r) {
      const code = bug => js`
function decide(input) {
  const { user, document, action } = input;
${bug === 'login' ? '' : `  if (user === null) {
    return 401;
  }
`}  const owner = ${bug === 'login' ? 'user?.id' : 'user.id'} === document.ownerId;
  const lead = ${bug === 'login' ? 'user?.role' : 'user.role'} === 'lead'${bug === 'dept' ? '' : ` && ${bug === 'login' ? 'user?.dept' : 'user.dept'} === document.dept`};
  if (!owner && !lead) {
    return ${p.hide};
  }
  if (action === 'read') {
    return 200;
  }
  if (${bug === 'locked' ? 'false' : 'document.locked'}) {
    return 403;
  }
  return owner${(p.lead === '読む・書く') !== (bug === 'write') ? ' || lead' : ''} ? 200 : 403;
}`;
      const model = ({ user, document, action }) => {
        if (!user) return 401;
        const owner = user.id === document.ownerId;
        const lead = user.role === 'lead' && user.dept === document.dept;
        if (!owner && !lead) return p.hide;
        if (action === 'read') return 200;
        return !document.locked && (owner || p.lead === '読む・書く') ? 200 : 403;
      };
      const [me, other, boss] = r.sample([11, 12, 13, 14, 15, 16], 3);
      const [dept, far] = r.sample(['営業', '総務', '開発', '経理'], 2);
      const document = { id: r.int(100, 999), ownerId: me, dept, locked: false };
      const user = (id, role, at = dept) => ({ id, role, dept: at });
      const ask = (who, action, extra = {}) => ({ user: who, document: { ...document, ...extra }, action });
      return {
        entry: 'decide', file: 'decide.js', model,
        background: { login: 'ログインしていない人への返事が、仕様と違っているんだ。', dept: `ほかの部署の責任者にも、${p.target}が見えてしまっているよ。`, write: '責任者にできる操作が、決まりと違うと監査で指摘されたよ。', locked: `承認が済んだ${p.target}を、後から書き換えられてしまうんだ。` }[p.bug],
        spec: [`${p.target}を読む（action: "read"）か、書き換える（"write"）ときの、返す番号を決める。`, 'ログインしていない（user が null）なら 401。', '書いた本人（document.ownerId が user.id と同じ）は、読むことも書くこともできる。', `同じ部署（dept）の責任者（role: "lead"）は、${p.lead === '読む' ? '読むことだけができる。書き換えは 403' : '読むことも書くこともできる'}。`, `どちらでもない人には ${p.hide} を返す${p.hide === 404 ? '（あることも知らせない）' : ''}。`, '確定済み（locked が true）なら、読める人でも、書き換えは 403。', 'できる操作なら 200。'],
        good: [code(), js`
function decide({ user, document, action }) {
  if (!user) return 401;
  const mine = document.ownerId === user.id;
  const leads = user.role === 'lead' && document.dept === user.dept;
  if (!(mine || leads)) return ${p.hide};
  const canWrite = !document.locked && (${p.lead === '読む' ? 'mine' : 'mine || leads'});
  return action === 'read' || canWrite ? 200 : 403;
}`],
        bad: { login: [code('login'), 'ログインの確認が抜けていたこと'], dept: [code('dept'), '責任者の部署を確かめていなかったこと'], write: [code('write'), '責任者に許す操作が、決まりと違っていたこと'], locked: [code('locked'), '確定済みかどうかを確かめていなかったこと'] },
        inputs: [['owner', true, ask(user(me, 'member'), 'write'), null], ['guest', true, ask(null, 'read'), 'ログインしていない人への返事です。'], ['lead-read', true, ask(user(boss, 'lead'), 'read'), null],
          ['lead-write', false, ask(user(boss, 'lead'), 'write'), '同じ部署の責任者の、書き換えを確かめてください。'], ['far', false, ask(user(boss, 'lead', far), 'read'), 'ほかの部署の責任者です。'], ['other', false, ask(user(other, 'member'), 'read'), '関係のない人への返事です。'], ['locked', false, ask(user(me, 'member'), 'write', { locked: true }), '確定済みの書類の、書き換えです。'], ['locked-read', false, ask(user(me, 'member'), 'read', { locked: true }), '確定済みでも、読むことはできます。']],
        hints: ['「だれか分からない」「許されない」「できる」の順に調べます。', '本人か、同じ部署の責任者かを、先に変数に入れておくと読みやすくなります。', '表を書いてみましょう。縦に「本人・責任者・ほかの部署の責任者・ほかの人」、横に「読む・書く・確定済みで書く」です。'],
      };
    },
  },
  {
    id: 'CONT-PG-07', title: '検索画面の安全対策', terms: ['SQL インジェクション', 'プレースホルダー（?）', '最小限の取得'],
    params: { by: oneOf('name', 'email'), only: oneOf('active', 'dept'), bug: oneOf('join', 'columns', 'filter') },
    build(p, r) {
      const label = { name: '名前', email: 'メールアドレス' }[p.by];
      const more = p.only === 'active' ? ["status = 'active'", '使用中（status が active）の利用者だけ'] : ['dept = ?', '頼んだ人と同じ部署（input.dept）の利用者だけ'];
      const code = bug => bug === 'join' ? js`
function findUser(input, db) {
  const sql = "SELECT id, name FROM users WHERE ${p.by} = '" + input.word + "' AND ${p.only === 'active' ? "status = 'active'\"" : "dept = '\" + input.dept + \"'\""};
  return db.query(sql);
}` : js`
function findUser(input, db) {
  const sql = "SELECT ${bug === 'columns' ? '*' : 'id, name'} FROM users WHERE ${p.by} = ?${bug === 'filter' ? '' : ` AND ${more[0]}`}";
  return db.query(sql, [input.word${p.only === 'dept' && bug !== 'filter' ? ', input.dept' : ''}]);
}`;
      const model = ({ users, word, dept }) => users.filter(user => user[p.by] === word && (p.only === 'active' ? user.status === 'active' : user.dept === dept)).map(({ id, name }) => ({ id, name }));
      const [a, b, c] = r.sample(PEOPLE, 3);
      const [dept, far] = r.sample(['営業', '総務', '開発'], 2);
      const users = [[1, a, 'active', dept], [2, b, 'active', dept], [3, c, 'retired', far], [4, a, 'retired', far], [5, "O'Neil", 'active', dept]].map(([id, name, status, at]) => ({ id, name, email: p.by === 'email' && id === 4 ? 'user1@example.test' : p.by === 'email' && id === 5 ? "o'neil@example.test" : `user${id}@example.test`, status, dept: at }));
      const word = id => users[id - 1][p.by];
      const ask = text => ({ users, word: text, dept });
      return {
        entry: 'findUser', file: 'find-user.js', model, tool: 'users',
        background: { join: 'セキュリティの点検で、検索の欄から SQL を変えられると指摘されたんだ。', columns: '検索の結果に、画面で使わない列まで入っているよ。', filter: '検索の結果に、見せてはいけない人が混ざっているんだ。' }[p.bug],
        spec: [`${label}（${p.by}）が input.word と完全に一致する利用者を、db.query(sql, 値の配列) で探す。`, `対象は、${more[1]}。`, 'id と name だけを返す。ほかの列（password_hash など）は、取り出さない。', "どんな文字（' など）が入力されても、ただの文字として探す。"],
        good: [code(), js`
function findUser({ word${p.only === 'dept' ? ', dept' : ''} }, db) {
  const rows = db.query('SELECT id, name, ${p.only === 'active' ? 'status' : 'dept'} FROM users WHERE ${p.by} = ?', [word]);
  return rows.filter(row => row.${p.only === 'active' ? "status === 'active'" : 'dept === dept'}).map(({ id, name }) => ({ id, name }));
}`],
        bad: { join: [code('join'), '入力を、SQL の文につないでいたこと'], columns: [code('columns'), 'SELECT * で、要らない列まで取り出していたこと'], filter: [code('filter'), `${more[1]}に絞る条件が抜けていたこと`] },
        inputs: [['found', true, ask(word(2)), null], ['none', true, ask('いない人'), '見つからないときは、空の配列です。'], ['quote', false, ask(word(5)), "' の入った値でも、そのまま探せるようにしてください。"], ['attack', false, ask("' OR '1'='1"), '入力で SQL の意味が変わり、全員が見えてしまいます。'], ['scope', false, ask(word(4)), `対象は、${more[1]}です。`]],
        hints: ['入力された文字を、SQL の文に直接つながないようにします。', 'SQL には ? を書き、値は db.query の2番目の配列で渡します。', `SELECT id, name FROM users WHERE ${p.by} = ? AND … の形です。条件が増えたら、? と値の数をそろえます。`],
      };
    },
  },
  {
    id: 'CONT-PG-08', title: '営業日の計算', terms: ['UTC（世界標準時）', 'ミリ秒', '境界値'],
    params: { closed: oneOf('土日', '日曜', '水曜と日曜'), count: oneOf('翌日から', '当日から'), bug: oneOf('holiday', 'weekday', 'start', 'month') },
    build(p, r) {
      const days = { 土日: [0, 6], 日曜: [0], 水曜と日曜: [0, 3] };
      const wrong = { 土日: [0], 日曜: [0, 6], 水曜と日曜: [0, 6] }[p.closed];
      const first = p.count === '当日から';
      const code = bug => js`
function dueDate(input) {
  const DAY = 24 * 60 * 60 * 1000;
  const closed = [${(bug === 'weekday' ? wrong : days[p.closed]).join(', ')}];
  let time = Date.parse(input.start + 'T00:00:00Z')${first !== (bug === 'start') ? ' - DAY' : ''};
  let rest = input.days;
  while (rest > 0) {
    time += DAY;
    const date = new Date(time);
    const text = date.toISOString().slice(0, 10);
    if (!closed.includes(date.getUTCDay())${bug === 'holiday' ? '' : ' && !input.holidays.includes(text)'}) {
      rest -= 1;
    }
  }
  return new Date(time).toISOString().slice(0, 10);
}`;
      const model = ({ start, days: wanted, holidays }) => {
        const date = new Date(start + 'T00:00:00Z');
        if (first) date.setUTCDate(date.getUTCDate() - 1);
        for (let rest = wanted; rest > 0;) { date.setUTCDate(date.getUTCDate() + 1); if (!days[p.closed].includes(date.getUTCDay()) && !holidays.includes(date.toISOString().slice(0, 10))) rest -= 1; }
        return date.toISOString().slice(0, 10);
      };
      const at = new Date(Date.UTC(2026, r.int(0, 10), r.int(1, 15)));
      const plus = count => new Date(at.getTime() + count * 86_400_000).toISOString().slice(0, 10);
      const start = plus(0);
      return {
        entry: 'dueDate', file: 'due-date.js', model,
        background: { holiday: '祝日を休みに数えていなくて、早すぎる納期を案内してしまったんだ。', weekday: '定休日の曜日が、会社の決まりと違っているよ。', start: '納期が1日ずれていると、お客さまから連絡があったよ。', month: '月をまたぐと、ありえない日付になるんだ。' }[p.bug],
        spec: ['input.start（"2026-04-01" の形）から数えて、input.days 営業日目の日付を、同じ形で返す。days は1以上の整数。', `定休日は${p.closed}。input.holidays にある日付も休み。休みの日は数えない。`, first ? '受け付けた日（start）が営業日なら、その日を1日目と数える。' : '受け付けた日（start）の翌日から数える。', '月や年をまたいでも、正しい日付にする。'],
        good: [code(), js`
function dueDate({ start, days, holidays }) {
  const off = new Set(holidays);
  const [y, m, d] = start.split('-').map(Number);
  let n = ${first ? 0 : 1};
  for (let left = days; ; n++) {
    const now = new Date(Date.UTC(y, m - 1, d + n));
    const text = now.toISOString().slice(0, 10);
    const week = now.getUTCDay();
    if (${days[p.closed].map(day => `week === ${day}`).join(' || ')} || off.has(text)) continue;
    left--;
    if (left === 0) return text;
  }
}`],
        bad: {
          holiday: [code('holiday'), '祝日を確かめていなかったこと'], weekday: [code('weekday'), '定休日の曜日の番号が違っていたこと（0 が日曜、6 が土曜）'], start: [code('start'), '数え始める日が、仕様と1日ずれていたこと'],
          month: [js`
function dueDate(input) {
  const [year, month, day] = input.start.split('-').map(Number);
  let now = day${first ? ' - 1' : ''};
  let rest = input.days;
  while (rest > 0) {
    now += 1;
    const week = new Date(Date.UTC(year, month - 1, now)).getUTCDay();
    const text = year + '-' + String(month).padStart(2, '0') + '-' + String(now).padStart(2, '0');
    if (![${days[p.closed].join(', ')}].includes(week) && !input.holidays.includes(text)) {
      rest -= 1;
    }
  }
  return year + '-' + String(month).padStart(2, '0') + '-' + String(now).padStart(2, '0');
}`, '日の数字だけを増やし、月の終わりを越えていたこと'],
        },
        inputs: [['short', true, { start, days: 2, holidays: [] }, null], ['holiday', true, { start, days: 3, holidays: [plus(1), plus(2)] }, 'holidays の日付は休みです。'], ['week', false, { start, days: 8, holidays: [] }, `定休日は${p.closed}です。`], ['month', false, { start, days: 26, holidays: [plus(9)] }, '月をまたぐ計算を確かめてください。'], ['one', false, { start, days: 1, holidays: [start] }, '受け付けた日が休みのときです。'], ['year', false, { start: '2026-12-28', days: 5, holidays: ['2026-12-31', '2027-01-01'] }, '年をまたぐ計算を確かめてください。']],
        hints: ['1日ずつ進めて、営業日のときだけ数えます。', '日付に1日を足すには、時刻（ミリ秒）に 24 × 60 × 60 × 1000 を足します。月の終わりは自動で繰り上がります。', 'getUTCDay() は曜日の番号です。0 が日曜、1 が月曜、6 が土曜です。数え始める日も、仕様と見比べます。'],
      };
    },
  },
  {
    id: 'CONT-PG-09', title: '外部 API の呼び直しの見直し', terms: ['再試行（リトライ）', '4xx と 5xx', 'べき等性'],
    params: { tries: range(2, 4), codes: oneOf('429 503', '502 503', '429 503 504'), bug: oneOf('all', 'count', 'twice', 'stop') },
    build(p, r) {
      const codes = p.codes.split(' ').map(Number);
      const code = bug => js`
function sendAll(input, api) {
  const retry = [${codes.join(', ')}];
  const sent = [];
  const failed = [];${bug === 'twice' ? '' : '\n  const seen = new Set();'}
  for (const key of input.keys) {${bug === 'twice' ? '' : `
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);`}
    let status = api.send(key).status;
    let count = 1;
    while (${bug === 'all' ? 'status !== 201' : 'retry.includes(status)'} && count ${bug === 'count' ? '<=' : '<'} ${p.tries}) {
      status = api.send(key).status;
      count += 1;
    }
    if (status === 201) {
      sent.push(key);
    } else {
      failed.push(key);${bug === 'stop' ? '\n      break;' : ''}
    }
  }
  return { sent, failed };
}`;
      const play = ({ keys, replies }) => {
        const waiting = structuredClone(replies);
        const [sent, failed, registered] = [[], [], []];
        let calls = 0;
        for (const key of new Set(keys)) {
          let status;
          for (let i = 0; i < p.tries; i += 1) { const list = waiting[key] ?? [201]; status = list.length > 1 ? list.shift() : list[0]; calls += 1; if (!codes.includes(status)) break; }
          if (status === 201) { sent.push(key); registered.push(key); } else failed.push(key);
        }
        return { expected: { sent, failed }, extra: { calls, registered } };
      };
      const [a, b, c, d] = r.sample(['K-11', 'K-12', 'K-13', 'K-14', 'K-15', 'K-16'], 4);
      const busy = count => [...Array.from({ length: count }, () => r.pick(codes)), 201];
      return {
        entry: 'sendAll', file: 'send-all.js', model: input => play(input).expected, extra: input => play(input).extra, tool: 'shop',
        observe: (seen, { extra }) => seen.registered.join() !== extra.registered.join() ? `API に登録された番号が違います（${seen.registered.join('、') || 'なし'}）。` : seen.calls !== extra.calls ? `API を ${seen.calls} 回呼んでいます。仕様では ${extra.calls} 回です。` : null,
        background: { all: '直しようのない頼みまで何度も送っていて、相手の会社から注意されたんだ。', count: '相手の会社との約束より、呼ぶ回数が多いみたいだ。', twice: '同じ番号が2回届いて、二重に登録されてしまったよ。', stop: '1件失敗すると、残りが送られないままになるんだ。' }[p.bug],
        spec: ['input.keys を順に api.send(key) で送る。返事は { status }。', '同じ番号が何度も出てきたら、送るのは最初の1回だけ（2回目からは無視する）。', '201 なら成功。', `${codes.join('、')} なら、もう一度送る。1つの番号につき、最初の1回を含めて ${p.tries} 回まで。`, 'それ以外の番号は、送り直しても変わらないので、すぐに失敗とする。', '失敗しても、次の番号へ進む。{ sent: 成功した番号, failed: 失敗した番号 } を返す。'],
        good: [code(), js`
function sendAll({ keys }, api) {
  const result = { sent: [], failed: [] };
  const again = status => ${codes.map(value => `status === ${value}`).join(' || ')};
  for (const key of [...new Set(keys)]) {
    let ok = false;
    for (let i = 0; i < ${p.tries}; i++) {
      const { status } = api.send(key);
      ok = status === 201;
      if (!again(status)) break;
    }
    (ok ? result.sent : result.failed).push(key);
  }
  return result;
}`],
        bad: { all: [code('all'), '送り直しても直らない失敗まで、送り直していたこと'], count: [code('count'), '最初の1回を、回数に数えていなかったこと'], twice: [code('twice'), '同じ番号を2回送っていたこと'], stop: [code('stop'), '失敗したときに、残りの処理をやめていたこと'] },
        inputs: [['retry', true, { keys: [a, b], replies: { [a]: busy(1) } }, null], ['bad', true, { keys: [a, b, c], replies: { [b]: [400] } }, '400 は、送り直しても変わりません。失敗にして、次へ進みます。'],
          ['limit', false, { keys: [c, d], replies: { [c]: busy(p.tries) } }, `1つの番号につき ${p.tries} 回までです。`], ['last', false, { keys: [d], replies: { [d]: busy(p.tries - 1) } }, `${p.tries} 回目で成功することもあります。`], ['twice', false, { keys: [a, b, a, a], replies: {} }, '同じ番号を2回送ると、二重に登録されます。'], ['change', false, { keys: [a, c], replies: { [a]: [codes[0], 404] } }, '送り直した結果が、直らない失敗になることもあります。'], ['empty', false, { keys: [], replies: {} }, '送る番号がないときです。']],
        hints: ['返事の番号を「成功」「待てば直るかもしれない」「直らない」の3つに分けます。', '何回送ったかを数える変数を作ります。最初の1回も、1回と数えます。', 'すでに送った番号を Set に入れておくと、2回目を飛ばせます。失敗しても、for を止めないようにします。'],
      };
    },
  },
  {
    id: 'CONT-PG-10', title: '入金の突き合わせの高速化', terms: ['計算量', 'Map', 'ボトルネック'],
    params: { want: oneOf('足りない', '払いすぎ', '合わない'), size: range(250, 400, 50), bug: oneOf('slow', 'last') },
    build(p, r) {
      const sign = { 足りない: '<', 払いすぎ: '>', 合わない: '!==' }[p.want];
      const slow = js`
function checkPayments(input) {
  const found = [];
  for (const invoice of input.invoices) {
    let paid = 0;
    for (const payment of input.payments) {
      if (payment.invoiceId === invoice.id) {
        paid += payment.amount;
      }
    }
    if (paid ${sign} invoice.amount) {
      found.push({ id: invoice.id, paid });
    }
  }
  return found;
}`;
      const fast = bug => js`
function checkPayments(input) {
  const totals = new Map();
  for (const payment of input.payments) {
    totals.set(payment.invoiceId, ${bug ? 'payment.amount' : '(totals.get(payment.invoiceId) ?? 0) + payment.amount'});
  }
  const found = [];
  for (const invoice of input.invoices) {
    const paid = totals.get(invoice.id) ?? 0;
    if (paid ${sign} invoice.amount) {
      found.push({ id: invoice.id, paid });
    }
  }
  return found;
}`;
      const model = ({ invoices, payments }) => invoices.flatMap(({ id, amount }) => { const paid = payments.filter(item => item.invoiceId === id).reduce((sum, item) => sum + item.amount, 0); return (p.want === '足りない' ? paid < amount : p.want === '払いすぎ' ? paid > amount : paid !== amount) ? [{ id, paid }] : []; });
      const make = count => {
        const invoices = r.list(count, i => ({ id: 1001 + i, amount: r.int(5, 90) * 100 }));
        const payments = invoices.flatMap(({ id, amount }, i) => i % 5 === 0 ? [{ invoiceId: id, amount: amount - 300 }] : i % 5 === 1 ? [{ invoiceId: id, amount: amount - 300 }, { invoiceId: id, amount: 300 }] : i % 5 === 2 ? [{ invoiceId: id, amount: amount + 200 }] : i % 5 === 3 ? [] : [{ invoiceId: id, amount }]);
        return { invoices, payments: r.shuffle(payments) };
      };
      return {
        entry: 'checkPayments', file: 'check-payments.js', model, limits: { steps: p.size * 120 },
        background: p.bug === 'slow' ? '請求が増えて、突き合わせの処理が終わらなくなったんだ。結果は正しいから、同じ結果のまま速くしてほしい。' : '速くするために書き直したら、分けて払ったお客さまの合計が合わなくなったんだ。',
        spec: ['input.invoices（請求 { id, amount }）ごとに、input.payments（入金 { invoiceId, amount }）の合計を求める。', '1つの請求に、何回かに分けて入金されることがある。1度も入金がなければ、合計は 0。', `合計が請求の金額${{ 足りない: 'より少ない', 払いすぎ: 'より多い', 合わない: 'と違う' }[p.want]}ものを、[{ id, paid: 入金の合計 }] で、請求の順に返す。`, `請求と入金が、それぞれ ${p.size} 件ほどあっても、処理の上限（${(p.size * 120).toLocaleString('en-US')} 手）の中で終わる。`],
        good: [fast(), js`
function checkPayments({ invoices, payments }) {
  const sum = {};
  payments.forEach(x => { sum[x.invoiceId] = (sum[x.invoiceId] || 0) + x.amount; });
  return invoices.map(x => ({ id: x.id, paid: sum[x.id] || 0, want: x.amount })).filter(x => x.paid ${sign} x.want).map(({ id, paid }) => ({ id, paid }));
}`],
        bad: { slow: [slow, '請求1件ごとに、入金を全部読んでいたこと'], last: [fast(true), '分けて払った分を足さず、最後の1回だけを見ていたこと'] },
        inputs: [['small', true, make(5), null], ['split', true, { invoices: [{ id: 1, amount: 900 }, { id: 2, amount: 500 }, { id: 3, amount: 600 }], payments: [{ invoiceId: 3, amount: 400 }, { invoiceId: 1, amount: 400 }, { invoiceId: 2, amount: 700 }, { invoiceId: 3, amount: 350 }, { invoiceId: 1, amount: 500 }] }, '分けて払った分を、全部足してください。'], ['many', false, make(p.size), '件数が増えたときの結果を確かめてください。'], ['empty', false, { invoices: [{ id: 1, amount: 100 }], payments: [] }, '入金が1件もないときです。']],
        hints: ['繰り返しの中の繰り返しは、件数が 10 倍になると、手間が 100 倍になります。', '先に入金を1回だけ読んで、請求の番号ごとの合計を Map に入れます。', 'totals.set(番号, (totals.get(番号) ?? 0) + 金額) で足していきます。その後、請求を1回だけ読みます。'],
      };
    },
  },
  {
    id: 'CONT-PG-11', title: '障害ログの調査プログラム', terms: ['ログ', '切り分け', '監視'],
    params: { level: oneOf('ERROR', 'TIMEOUT'), run: range(2, 4), at: oneOf('最初', '最後'), bug: oneOf('reset', 'service', 'at', 'count') },
    build(p, r) {
      const code = bug => js`
function findOutage(input) {
  const runs = {};
  for (const line of input.lines) {
    const [time, level, service] = line.split(' ');
    const key = ${bug === 'service' ? "'all'" : 'service'};
    if (level !== '${p.level}') {
      ${bug === 'reset' ? '// ほかの記録は数えない' : 'runs[key] = [];'}
      continue;
    }
    runs[key] = [...(runs[key] ?? []), time];
    if (runs[key].length ${bug === 'count' ? '>' : '==='} ${p.run}) {
      return { service, time: ${(p.at === '最初') !== (bug === 'at') ? 'runs[key][0]' : 'time'} };
    }
  }
  return null;
}`;
      const model = ({ lines }) => {
        const runs = new Map();
        for (const [time, level, service] of lines.map(line => line.split(' '))) {
          const list = level === p.level ? [...(runs.get(service) ?? []), time] : [];
          runs.set(service, list);
          if (list.length === p.run) return { service, time: p.at === '最初' ? list[0] : time };
        }
        return null;
      };
      const [a, b] = r.sample(['web', 'api', 'mail', 'batch', 'search'], 2);
      const hour = r.int(8, 20);
      const lines = (...list) => ({ lines: list.map(([level, service], i) => `${pad(hour)}:${pad(i * 2)}:${pad(r.int(0, 59))} ${level} ${service} ${level === 'INFO' ? 'ok' : 'connection failed'}`) });
      const bad = service => [p.level, service];
      const ok = service => ['INFO', service];
      const other = p.level === 'ERROR' ? 'TIMEOUT' : 'ERROR';
      return {
        entry: 'findOutage', file: 'find-outage.js', model,
        background: { reset: '一時的な失敗まで「障害」と知らせてしまって、夜中に何度も呼び出されているんだ。', service: '別々のサービスの失敗を、まとめて数えてしまうらしい。', at: '知らせてくる時刻が、報告書の決まりと違うよ。', count: '障害に気付くのが、いつも1回分遅いんだ。' }[p.bug],
        spec: [`input.lines は、時刻の順のログ。1行は「時刻 種類 サービス 内容」で、空白で区切られている。`, `同じサービスで ${p.level} が ${p.run} 回続いたら、障害とする。`, `そのサービスのほかの種類の記録（INFO や ${other} など）が出たら、数え直す。別のサービスの記録は、数にも数え直しにも関係しない。`, `最初に見つかった障害を { service, time } で返す。time は、続いた ${p.run} 回のうち${p.at}の時刻。`, '障害がなければ null を返す。'],
        good: [code(), js`
function findOutage({ lines }) {
  const count = new Map();
  const begin = new Map();
  for (const line of lines) {
    const [time, level, service] = line.split(' ');
    if (level === '${p.level}') {
      const now = (count.get(service) || 0) + 1;
      if (now === 1) begin.set(service, time);
      count.set(service, now);
      if (now >= ${p.run}) return { service, time: ${p.at === '最初' ? 'begin.get(service)' : 'time'} };
    } else {
      count.set(service, 0);
    }
  }
  return null;
}`],
        bad: { reset: [code('reset'), '間に成功が入っても、数え直していなかったこと'], service: [code('service'), 'サービスを分けずに数えていたこと'], at: [code('at'), '返す時刻が、仕様と違っていたこと'], count: [code('count'), '回数の比べ方が1つずれていたこと'] },
        inputs: [['run', true, lines(ok(a), ...Array.from({ length: p.run }, () => bad(a)), ok(a)), null], ['none', true, lines(ok(a), bad(a), ok(b)), '障害がなければ null です。'],
          ['reset', false, lines(...Array.from({ length: p.run - 1 }, () => bad(a)), ok(a), bad(a), ok(b)), '間にほかの記録が入ったら、数え直します。'], ['mixed', false, lines(...Array.from({ length: p.run - 1 }, () => bad(a)), bad(b), ok(b), bad(a), bad(a)), 'サービスごとに、分けて数えてください。'], ['other', false, lines(...Array.from({ length: p.run }, () => [other, a]), ok(b)), `数えるのは ${p.level} だけです。`], ['first', false, lines(...Array.from({ length: p.run }, () => bad(b)), ...Array.from({ length: p.run }, () => bad(a))), '最初に見つかった障害だけを返します。'], ['empty', false, { lines: [] }, 'ログが空のときです。']],
        hints: ['サービスごとに「今、何回続いているか」を覚えます。', "line.split(' ') で、時刻、種類、サービスに分けられます。", 'ほかの種類の記録が出たら、そのサービスの数だけを 0 に戻します。回数は、ちょうど何回目で返すかを確かめます。'],
      };
    },
  },
  {
    id: 'CONT-PG-12', title: 'キャッシュの不具合の修正', terms: ['キャッシュ', 'TTL（有効期限）', 'ヒット / ミス'],
    params: { ttl: range(5, 30, 5), by: oneOf('user', 'lang'), bug: oneOf('key', 'ttl', 'write', 'extend') },
    build(p, r) {
      const code = bug => js`
function replay(input) {
  const cache = new Map();
  const result = [];
  for (const request of input.requests) {
    if (request.type === 'write') {
      ${bug === 'write' ? '// 更新された' : `for (const key of [...cache.keys()]) {
        if (key.startsWith(request.path + '|')) {
          cache.delete(key);
        }
      }`}
      continue;
    }
    const key = request.path + '|'${bug === 'key' ? '' : ` + request.${p.by}`};
    if (cache.has(key) && request.time ${bug === 'ttl' ? '<=' : '<'} cache.get(key)) {
      result.push('hit');${bug === 'extend' ? `\n      cache.set(key, request.time + ${p.ttl});` : ''}
    } else {
      result.push('miss');
      cache.set(key, request.time + ${p.ttl});
    }
  }
  return result;
}`;
      const model = ({ requests }) => {
        let saved = [];
        return requests.flatMap(({ type, path, time, ...who }) => {
          if (type === 'write') { saved = saved.filter(item => item.path !== path); return []; }
          const found = saved.find(item => item.path === path && item.who === who[p.by] && time < item.time + p.ttl);
          if (found) return ['hit'];
          saved = [...saved.filter(item => item.path !== path || item.who !== who[p.by]), { path, who: who[p.by], time }];
          return ['miss'];
        });
      };
      const [one, two] = p.by === 'user' ? r.sample(PEOPLE, 2) : ['ja', 'en'];
      const [a, b] = r.sample(['/orders', '/items', '/report', '/stock'], 2);
      const t = r.int(0, 50);
      const read = (path, who, time) => ({ type: 'read', path, [p.by]: who, time: t + time });
      const write = (path, time) => ({ type: 'write', path, time: t + time });
      const play = (...requests) => ({ requests });
      return {
        entry: 'replay', file: 'replay.js', model,
        background: { key: p.by === 'user' ? 'ほかの人の画面が表示されたと、連絡が来ているんだ。急いで直したい。' : '英語の画面に、日本語の内容が出てしまうんだ。', ttl: '期限が切れたはずの内容が、もう一度だけ使われてしまうよ。', write: '内容を更新しても、しばらく古いままなんだ。', extend: 'よく見られるページほど、いつまでも古い内容のままなんだ。' }[p.bug],
        spec: ['input.requests を時刻の順に処理し、read ごとに、控えを使えたら "hit"、使えなければ "miss" を並べて返す。', `控えは、path と ${p.by}（${p.by === 'user' ? '利用者' : '言語'}）の組ごとに分ける。`, `miss のときに控えを作る。控えは、作ってから ${p.ttl} 秒より短い間だけ使える。ちょうど ${p.ttl} 秒後には使えない。`, '控えを使っても、期限は延びない。', 'write が来たら、その path の控えを、全員分消す。write は結果に入れない。'],
        good: [code(), js`
function replay({ requests }) {
  let list = [];
  const out = [];
  for (const q of requests) {
    if (q.type === 'write') { list = list.filter(c => c.path !== q.path); continue; }
    const same = c => c.path === q.path && c.who === q.${p.by};
    const hit = list.some(c => same(c) && q.time - c.made < ${p.ttl});
    out.push(hit ? 'hit' : 'miss');
    if (!hit) list = [...list.filter(c => !same(c)), { path: q.path, who: q.${p.by}, made: q.time }];
  }
  return out;
}`],
        bad: { key: [code('key'), `${p.by === 'user' ? '利用者' : '言語'}が違っても、同じ控えを使っていたこと`], ttl: [code('ttl'), '期限ちょうどの控えを、まだ使っていたこと'], write: [code('write'), '更新のときに、控えを消していなかったこと'], extend: [code('extend'), '控えを使うたびに、期限を延ばしていたこと'] },
        inputs: [['basic', true, play(read(a, one, 0), read(a, one, 1), read(b, one, 2)), null], ['who', true, play(read(a, one, 0), read(a, two, 1)), `${p.by} が違えば、別の控えです。`],
          ['limit', false, play(read(a, one, 0), read(a, one, p.ttl - 1), read(a, one, p.ttl)), '期限ちょうどと、期限が延びないことを確かめてください。'], ['edge', false, play(read(b, two, 0), read(b, two, p.ttl)), `ちょうど ${p.ttl} 秒後は使えません。`], ['write', false, play(read(a, one, 0), read(a, two, 0), read(b, one, 1), write(a, 2), read(a, one, 3), read(a, two, 3), read(b, one, 3)), '更新された path の控えだけを、全員分消してください。'], ['empty', false, play(), '要求が1件もないときです。']],
        hints: ['控えの名前（キー）に、何を入れれば取り違えないかを考えます。', '期限は、控えを作ったときにだけ決めます。「今の時刻 < 期限」のときだけ使えます。', 'write のときは、その path で始まるキーをすべて cache.delete で消します。'],
      };
    },
  },
  {
    id: 'CONT-PG-13', title: '増えすぎたコードの整理', terms: ['リファクタリング', '重複', '対応表'],
    params: { kinds: range(3, 4), step: oneOf(5, 10), closed: oneOf('取り消し', '保留'), bug: oneOf('long') },
    build(p, r) {
      const names = r.sample(['book', 'food', 'tool', 'cloth', 'toy', 'game'], p.kinds);
      const rates = Object.fromEntries(names.map((name, i) => [name, (i + 1) * p.step]));
      const flag = p.closed === '取り消し' ? 'cancelled' : 'onHold';
      const long = js`
function orderTotal(input) {
  let total = 0;
  for (const line of input.lines) {
${names.map((name, i) => `    ${i ? '} else ' : ''}if (line.kind === '${name}') {
      if (line.${flag} === true) {
        total = total + 0;
      } else {
        const price = line.quantity * line.unitPrice;
        const off = price * ${rates[name]} / 100;
        total = total + Math.floor(price - off);
      }`).join('\n')}
    } else {
      if (line.${flag} === true) {
        total = total + 0;
      } else {
        const price = line.quantity * line.unitPrice;
        total = total + price;
      }
    }
  }
  return total;
}`;
      const short = (change = '') => js`
const RATES = { ${names.map(name => `${name}: ${rates[name]}`).join(', ')} };

function orderTotal(input) {
  let total = 0;
  for (const line of input.lines) {
    ${change === 'flag' ? '' : `if (line.${flag}) {
      continue;
    }`}
    const rate = RATES[line.kind] ?? 0;
    total += Math.${change === 'round' ? 'ceil' : 'floor'}(line.quantity * line.unitPrice * (100 - rate) / 100);
  }
  return total;
}`;
      const model = ({ lines }) => lines.reduce((sum, line) => line[flag] ? sum : sum + Math.floor(line.quantity * line.unitPrice * (100 - (rates[line.kind] ?? 0)) / 100), 0);
      const line = (kind, extra = {}) => ({ kind, quantity: r.int(1, 9), unitPrice: r.int(10, 99) * 10 + 7, [flag]: false, ...extra });
      return {
        entry: 'orderTotal', file: 'order-total.js', model, start: long, maxSize: Math.ceil(codeSize(short()) * 1.3),
        background: '動きは正しいんだけど、種類が増えるたびに同じ計算を写していて、直し忘れが心配なんだ。動きを変えずに、整理してほしい。',
        spec: [`今の動きを変えない。明細ごとに、数量 × 単価から、種類（kind）の割引を引き、1円未満を切り捨てて合計する。`, `割引は ${names.map(name => `${name} が ${rates[name]}%`).join('、')}。ほかの種類は割引なし。`, `${p.closed}（${flag} が true）の明細は、合計に入れない。`, '同じ計算を何度も書かず、1か所にまとめる。コードの量（テストに出る目標）を守る。'],
        good: [short(), js`
function orderTotal({ lines }) {
  const off = { ${names.map(name => `${name}: ${rates[name]}`).join(', ')} };
  return lines.filter(x => !x.${flag}).reduce((sum, x) => sum + Math.floor(x.quantity * x.unitPrice * (100 - (off[x.kind] ?? 0)) / 100), 0);
}`],
        bad: { long: [long, '同じ計算が、種類の数だけ書かれていたこと'], flag: [short('flag'), `${p.closed}の明細を、合計に入れていたこと`], round: [short('round'), '端数の処理が変わっていたこと'] },
        inputs: [['mixed', true, { lines: [line(names[0]), line(names[1]), line('other')] }, '今の動きを変えないでください。'], ['closed', true, { lines: [line(names[0], { [flag]: true }), line(names[1])] }, `${p.closed}の明細は、合計に入れません。`], ['all', false, { lines: [...names.map(name => line(name)), line(names.at(-1), { quantity: 1, unitPrice: 33 })] }, '1円未満は、明細ごとに切り捨てます。'], ['empty', false, { lines: [] }, '明細がないときは 0 です。']],
        hints: ['種類ごとの if の中身を見比べます。違うのは、どこだけでしょうか。', `違うのは割引の率だけです。{ ${names[0]}: ${rates[names[0]]}, … } のような対応表にできます。`, '表にない種類は、RATES[line.kind] ?? 0 で割引なしになります。計算は1か所だけに書きます。'],
      };
    },
  },
  {
    id: 'CONT-PG-14', title: '大きな記録の集計の障害対応', terms: ['バッチ処理', 'メモリ', '影響範囲'],
    params: { limit: range(3, 8), want: oneOf('最大', '合計', '件数'), skip: oneOf('test', 'dummy'), bug: oneOf('all', 'once', 'skip') },
    build(p, r) {
      const add = { 最大: 'Math.max(result[row.worker] ?? 0, row.usedMiB)', 合計: '(result[row.worker] ?? 0) + row.usedMiB', 件数: '(result[row.worker] ?? 0) + 1' }[p.want];
      const loop = bug => `for (const row of rows) {
      ${bug === 'skip' ? '' : `if (row.worker === '${p.skip}') {
        continue;
      }
      `}result[row.worker] = ${add};
    }`;
      const code = bug => bug === 'all' || bug === 'once' ? js`
function summarize(input, file) {
  const result = {};
  const rows = ${bug === 'all' ? 'file.readAll()' : 'file.read(input.limit)'};
  {
    ${loop()}
  }
  return result;
}` : js`
function summarize(input, file) {
  const result = {};
  let rows = file.read(input.limit);
  while (rows.length > 0) {
    ${loop(bug)}
    rows = file.read(input.limit);
  }
  return result;
}`;
      const model = ({ rows }) => {
        const result = {};
        for (const { worker, usedMiB } of rows) if (worker !== p.skip) result[worker] = p.want === '最大' ? Math.max(result[worker] ?? 0, usedMiB) : (result[worker] ?? 0) + (p.want === '件数' ? 1 : usedMiB);
        return result;
      };
      const workers = [...r.sample(['import', 'mail', 'report', 'sync', 'backup'], 3), p.skip];
      const rows = count => ({ limit: p.limit, rows: [...r.list(count - 2, () => ({ worker: r.pick(workers), usedMiB: r.int(10, 900) })), { worker: p.skip, usedMiB: 999 }, { worker: workers[0], usedMiB: 950 }] });
      return {
        entry: 'summarize', file: 'summarize.js', model, tool: 'records', observe: seen => seen.rest ? `まだ ${seen.rest} 件の記録が読まれていません。最後まで読んでください。` : null,
        background: { all: '記録が増えて、夜の集計がメモリ不足で止まるようになったんだ。', once: 'メモリ不足は直したけれど、今度は集計の数が少なすぎるんだ。', skip: '集計の結果に、試験用の処理まで入っているよ。' }[p.bug],
        spec: [`file.read(件数) で、記録 { worker, usedMiB } を先頭から順に読む。1度に読めるのは input.limit 件まで。もう残りがなければ、空の配列が返る。`, `処理（worker）ごとに、${{ 最大: 'usedMiB の最大', 合計: 'usedMiB の合計', 件数: '記録の件数' }[p.want]}を求め、{ 処理の名前: 値 } で返す。`, `試験用の処理（worker が "${p.skip}"）は、結果に入れない。`, '記録は、最後まで読む。'],
        good: [code(), js`
function summarize(input, file) {
  const result = {};
  for (;;) {
    const [row] = file.read(1);
    if (!row) return result;
    if (row.worker !== '${p.skip}') result[row.worker] = ${add};
  }
}`],
        bad: { all: [code('all'), '全部の記録を、1度にメモリに読んでいたこと'], once: [code('once'), '最初の1回しか読んでいなかったこと'], skip: [code('skip'), '試験用の処理を除いていなかったこと'] },
        inputs: [['small', true, rows(Math.max(3, p.limit - 1)), null], ['large', true, rows(p.limit * 4 + 1), `1度に読めるのは ${p.limit} 件までです。最後まで、分けて読んでください。`], ['exact', false, rows(p.limit * 3), '件数が、ちょうど割り切れるときです。'], ['skip', false, { limit: p.limit, rows: [{ worker: p.skip, usedMiB: 5 }] }, `${p.skip} だけの記録なら、結果は空です。`], ['empty', false, { limit: p.limit, rows: [] }, '記録が1件もないときです。']],
        hints: ['全部を読む代わりに、少しずつ読んで、途中の結果だけを覚えます。', '空の配列が返るまで、while で繰り返します。', 'let rows = file.read(input.limit); while (rows.length > 0) { … rows = file.read(input.limit); } の形です。'],
      };
    },
  },
  {
    id: 'CONT-PG-15', title: 'マスターデータの差分の取り込み', terms: ['べき等性', 'オブジェクト', '論理削除'],
    params: { fields: oneOf('name price', 'name stock', 'price stock'), gone: oneOf('消す', '停止にする'), bug: oneOf('fields', 'gone', 'stamp', 'again') },
    build(p, r) {
      const fields = p.fields.split(' ');
      const off = p.gone === '停止にする';
      const code = bug => js`
function planSync(input) {
  const now = new Map(input.current.map(item => [item.id, item]));
  const ids = new Set(input.incoming.map(item => item.id));
  const plan = { add: [], update: [], remove: [] };
  for (const item of input.incoming) {
    const old = now.get(item.id);
    if (old === undefined) {
      plan.add.push(item.id);
    } else if (${(bug === 'fields' ? fields.slice(0, 1) : fields).map(key => `old.${key} !== item.${key}`).join(' || ')}${bug === 'stamp' ? ' || old.updatedAt !== item.updatedAt' : ''}${off ? ' || !old.active' : ''}) {
      plan.update.push(item.id);
    }
  }
  for (const item of input.current) {
    if (!ids.has(item.id)${off && bug !== 'again' ? ' && item.active' : ''}) {
      ${bug === 'gone' ? 'plan.update' : 'plan.remove'}.push(item.id);
    }
  }
${bug === 'again' && !off ? '' : `  for (const key of ['add', 'update', 'remove']) {
    plan[key].sort((a, b) => a - b);
  }
`}  return plan;
}`;
      const model = ({ current, incoming }) => {
        const sort = list => list.map(item => item.id).sort((a, b) => a - b);
        const old = id => current.find(item => item.id === id);
        return {
          add: sort(incoming.filter(item => !old(item.id))),
          update: sort(incoming.filter(item => old(item.id) && (fields.some(key => old(item.id)[key] !== item[key]) || (off && !old(item.id).active)))),
          remove: sort(current.filter(item => !incoming.some(other => other.id === item.id) && (!off || item.active))),
        };
      };
      const base = r.sample([21, 22, 23, 24, 25, 26, 27, 28, 29], 6).map(id => ({ id, name: r.pick(NAMES), price: r.int(1, 30) * 100, stock: r.int(0, 40), updatedAt: '2026-09-01', ...(off && { active: true }) }));
      const sent = item => { const { active: _, ...rest } = item; return { ...rest, updatedAt: '2026-10-01' }; };
      const change = (item, key) => ({ ...sent(item), [key]: key === 'name' ? item.name + '（新）' : item[key] + 5 });
      const fresh = id => sent({ id, name: r.pick(NAMES), price: 500, stock: 3 });
      return {
        entry: 'planSync', file: 'plan-sync.js', model,
        background: { fields: '取引先の一覧で値が変わっているのに、こちらに反映されないことがあるんだ。', gone: `一覧からなくなった商品が、${off ? '停止' : '削除'}の対象になっていないよ。`, stamp: '中身が同じなのに、毎晩すべての商品が更新されているんだ。', again: off ? '停止済みの商品が、毎晩「停止」の対象に出てくるんだ。' : '計画の順番がばらばらで、前の日の計画と見比べられないんだ。' }[p.bug],
        spec: ['今のデータ（input.current）と、届いた一覧（input.incoming）を id で比べ、{ add, update, remove } を、それぞれ id の配列（小さい順）で返す。', 'add は、届いた一覧にだけある商品。', `update は、両方にあって、${fields.join(' か ')} が違う商品。updatedAt の違いだけでは、更新しない。${off ? '停止中（active が false）の商品が一覧に戻ってきたときも、update に入れる。' : ''}`, `remove は、届いた一覧にない商品${off ? '。停止にするだけで消さないので、すでに停止中（active が false）なら入れない' : ''}。`, '取り込んだ後に、同じ一覧でもう一度計画しても、することがないようにする。'],
        good: [code(), js`
function planSync({ current, incoming }) {
  const ids = list => list.map(x => x.id).sort((a, b) => a - b);
  const same = (a, b) => ${fields.map(key => `a.${key} === b.${key}`).join(' && ')}${off ? ' && a.active' : ''};
  return {
    add: ids(incoming.filter(x => !current.some(y => y.id === x.id))),
    update: ids(incoming.filter(x => current.some(y => y.id === x.id && !same(y, x)))),
    remove: ids(current.filter(y => ${off ? 'y.active && ' : ''}!incoming.some(x => x.id === y.id))),
  };
}`],
        bad: { fields: [code('fields'), `${fields[1]} の違いを見ていなかったこと`], gone: [code('gone'), '一覧からなくなった商品を、更新に入れていたこと'], stamp: [code('stamp'), '中身ではなく、更新日時の違いで判断していたこと'], again: [code('again'), off ? 'すでに停止した商品を、もう一度停止にしていたこと' : '結果の順番を決めていなかったこと'] },
        inputs: [['basic', true, { current: base.slice(0, 3), incoming: [sent(base[0]), change(base[1], fields[0]), fresh(40)] }, null], ['same', true, { current: base.slice(0, 3), incoming: base.slice(0, 3).map(sent) }, 'updatedAt だけの違いは、更新ではありません。'],
          ['second', false, { current: base, incoming: [change(base[3], fields[1]), sent(base[0]), sent(base[4])] }, `${fields.join(' と ')} の両方を比べてください。なくなった商品も確かめてください。`], ['order', false, { current: [...base].reverse(), incoming: [fresh(60), fresh(50), fresh(55)] }, 'id の小さい順に並べてください。'], ...(off ? [['stopped', false, { current: [{ ...base[0], active: false }, { ...base[1], active: false }, base[2]], incoming: [sent(base[0]), sent(base[2])] }, '停止中の商品の扱いを、仕様で確かめてください。']] : []), ['empty', false, { current: [], incoming: [] }, 'どちらも空のときです。']],
        hints: ['3つの問いに分けます。新しいか、変わったか、なくなったか。', '今のデータを id で引ける Map にすると、比べやすくなります。', '比べる項目は、仕様に書いてあるものだけです。最後に、それぞれを小さい順に並べます。'],
      };
    },
  },
];

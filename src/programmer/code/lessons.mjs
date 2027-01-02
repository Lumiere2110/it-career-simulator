// コードを書く研修と業務の教材（暫定。Gemini の正式教材が届いたら差し替える）。
//   terms 用語  demo 上司の実演 { code, entry, input, notes: { 行: 説明 } }  guided いっしょに練習 { prompt, starter, entry, cases: [[入力, 期待]], hint }
//   cases 評価 [id, 公開するか, 入力, 期待, できていないときの指摘, 追加の期待]
// 正解のコードは、画面に送らないように test/support/code-answers.mjs に置く。
const js = (strings, ...values) => String.raw({ raw: strings }, ...values).replace(/^\n/, '').trimEnd() + '\n';

const FUNCTION = ['関数', '名前を付けた手順のまとまり。入力を受け取り、return で結果を返します。'];
const INPUT = ['input', 'この関数に渡される値。input.name のように、ドットで中の項目を読みます。'];
const ARRAY = ['配列', '値を順番に並べたもの。[10, 20] の先頭は 0 番です。'];
const CASE = ['ケース', '「この入力なら、この結果になる」という確認の1件。'];

export const CODE_LESSONS = [
  // 共通研修 ---------------------------------------------------------------
  {
    id: 'CT-03', file: 'format-name.js', entry: 'formatName', title: 'プログラミング基礎',
    instructions: '申込書の名前を、表示用に整える関数 formatName を完成させてください。\n\n・input.name の、前後の空白を取り除いた文字列を返す。\n・空白を除くと何も残らないときは、「名無し」を返す。',
    terms: [['プログラム', 'コンピューターへの手順書。上から順に、1行ずつ実行されます。'], ['変数', '値に付けた名前。const で作ると変えられず、let で作ると後で変えられます。'], FUNCTION, INPUT, ['if', '条件が成り立つときだけ、{ } の中を実行します。'], ['文字列', "文字の並び。'青木' のように引用符で囲みます。"]],
    demo: {
      entry: 'greet', input: { name: '青木', hour: 9 },
      code: js`
function greet(input) {
  const name = input.name;
  let word = 'こんにちは';
  if (input.hour < 11) {
    word = 'おはようございます';
  }
  return word + '、' + name + 'さん';
}`,
      notes: { 2: '渡された input から、名前を取り出して name という変数に入れるよ。下の「変数」に値が出たね。', 3: 'let は、後で値を変えるかもしれない変数。まずは「こんにちは」を入れておく。', 4: '時刻が 11 より小さいかを調べる。今は 9 なので、条件が成り立つ。', 5: '成り立ったときだけ、この行が動く。word の中身が入れ替わる。', 7: '+ で文字列をつないで、return で返す。これが関数の結果になる。' },
    },
    guided: [
      { prompt: '2つの数を足して返す関数です。return の後を直して、合計を返してください。', entry: 'add', starter: js`
function add(input) {
  return input.a;
}`, cases: [[{ a: 2, b: 3 }, 5], [{ a: 10, b: 0 }, 10]], hint: 'b も同じように input.b と書けます。return input.a + input.b;' },
      { prompt: 'if を使う練習です。点数（input.score）が 80 以上なら「合格」、そうでなければ「もう一度」を返してください。', entry: 'judge', starter: js`
function judge(input) {
  if (input.score > 80) {
    return '合格';
  }
  return 'もう一度';
}`, cases: [[{ score: 90 }, '合格'], [{ score: 80 }, '合格'], [{ score: 79 }, 'もう一度']], hint: '「以上」は、ちょうどの値も含みます。> は含まず、>= は含みます。' },
    ],
    starter: js`
function formatName(input) {
  const name = input.name;
  return name;
}`,
    hints: ['まず「テストを実行」を押して、期待と実際の違いを見てください。', '文字列の前後の空白は、name.trim() で取り除けます。', "取り除いた結果が空の文字列（''）かどうかを、if で調べます。"],
    cases: [['spaces', true, { name: '  Aoi ' }, 'Aoi', '前後の空白が残っています。'], ['empty', true, { name: '' }, '名無し', '空の名前の扱いが、仕様と違います。'], ['only-spaces', false, { name: '   ' }, '名無し', '空白だけの名前も、「何も残らない」名前です。先に空白を取り除いてから調べてください。'], ['inside', false, { name: ' 山田 花子 ' }, '山田 花子', '取り除くのは前後だけです。姓と名の間の空白は残してください。']],
  },
  {
    id: 'CT-04', file: 'sort-prices.js', entry: 'sortPrices', title: 'アルゴリズム',
    instructions: '価格の一覧を、安い順に並べ替える関数 sortPrices を直してください。\n\n・input.items の数を、小さい順に並べた配列を返す。\n・同じ価格が2つあれば、2つとも残す。\n・元の input.items は並べ替えない。',
    terms: [['アルゴリズム', '答えを出すための、手順の決め方。'], ARRAY, ['繰り返し（for）', '同じ手順を、配列の1つ1つに対して行います。'], ['比較関数', '2つの値 a と b を受け取り、a を先にしたいときにマイナスの数を返す関数。'], ['sort', '配列を並べ替える命令。何も渡さないと、文字として比べるので 10 が 9 より前に来ます。']],
    demo: {
      entry: 'cheapest', input: { items: [300, 120, 250] },
      code: js`
function cheapest(input) {
  let best = input.items[0];
  for (const price of input.items) {
    if (price < best) {
      best = price;
    }
  }
  return best;
}`,
      notes: { 2: '一番安い価格を探すよ。まず、先頭の価格を「今のところ一番安い」とする。', 3: '配列の中身を、1つずつ price に入れて繰り返す。', 4: '今までの一番と比べる。', 5: 'もっと安かったので、best を入れ替える。', 8: '最後まで見終わったので、best が答え。全部を1回ずつ見れば必ず見つかる。' },
    },
    guided: [
      { prompt: '合計を求めてください。繰り返しの中で、total に price を足していきます。', entry: 'sum', starter: js`
function sum(input) {
  let total = 0;
  for (const price of input.items) {
    total = price;
  }
  return total;
}`, cases: [[{ items: [1, 2, 3] }, 6], [{ items: [] }, 0]], hint: '今は、毎回入れ替えています。total = total + price; とすると足していけます。' },
      { prompt: '名前の短い順に並べてください。比較関数は「a の長さ − b の長さ」を返します。', entry: 'byLength', starter: js`
function byLength(input) {
  return input.names.sort((a, b) => 0);
}`, cases: [[{ names: ['みかん', 'なし', 'さくらんぼ'] }, ['なし', 'みかん', 'さくらんぼ']]], hint: '文字列の長さは a.length です。(a, b) => a.length - b.length' },
    ],
    starter: js`
function sortPrices(input) {
  const sorted = input.items.sort();
  console.log('元の配列', input.items);
  return sorted;
}`,
    hints: ['「出力」を見ると、並べ替えの後に元の配列も変わっています。', '数として比べるには、比較関数 (a, b) => a - b を渡します。', '元の配列を変えないためには、[...input.items] で写しを作ってから並べ替えます。'],
    keepInput: true,
    cases: [['sample', true, { items: [3, 1, 2] }, [1, 2, 3], null], ['tens', true, { items: [10, 9, 100] }, [9, 10, 100], '数ではなく、文字として比べています。'], ['same', false, { items: [10, 2, 2, -1] }, [-1, 2, 2, 10], '同じ価格やマイナスの値の扱いが違います。'], ['none', false, { items: [] }, [], '1件もない一覧も、そのまま空の配列で返してください。']],
  },
  {
    id: 'CT-09', file: 'average.js', entry: 'averageScore', title: 'テスト・デバッグ',
    instructions: '平均点を計算する関数 averageScore に、不具合の報告が来ています。原因を見つけて直してください。\n\n・欠席（score が null）の人を除いて、点数の平均を返す。0 点は欠席ではない。\n・小数第1位で四捨五入して、整数で返す。\n・点数のある人が1人もいなければ null を返す。\n\n報告: 「0点の人がいると平均が高くなる」「最後の人の点が入っていないようだ」',
    terms: [['テスト', '「この入力なら、この結果」を決めておき、動かして比べること。'], ['デバッグ', '期待と違う動きの原因を探し、直すこと。'], ['境界値', '条件が切り替わる、ぎりぎりの値。0、空、最後の1件などは不具合が出やすい所です。'], ['1行ずつ動かす', 'コードを1行ずつ実行して、変数の中身を確かめる道具。'], ['null', '「値がない」ことを表す値。0 とは違います。']],
    demo: {
      entry: 'countAdults', input: { ages: [20, 17, 18] },
      code: js`
function countAdults(input) {
  let count = 0;
  for (let i = 0; i < input.ages.length; i++) {
    const age = input.ages[i];
    if (age > 18) {
      count++;
    }
  }
  return count;
}`,
      notes: { 2: '18歳以上を数える関数。答えは 2 のはずなのに、1 になるという報告だ。1行ずつ動かして、どこで予想とずれるか見てみよう。', 3: 'i は 0 から始まり、配列の長さより小さい間だけ繰り返す。', 4: '今の人の年齢が age に入った。変数の欄で確かめられる。', 5: 'ここが大事。18 のとき、18 > 18 は成り立たない。「以上」なのに >= になっていないのが原因だ。', 6: '条件に合った人だけ、ここを通る。', 9: '1 が返った。原因の行が分かったら、そこだけを直して、もう一度テストを動かす。' },
    },
    guided: [
      { prompt: '不具合が1つあります。「テストを実行」で失敗するケースを見つけ、「1行ずつ動かす」で原因を探して直してください。在庫が 0 の商品の名前を返す関数です。', entry: 'soldOut', starter: js`
function soldOut(input) {
  const names = [];
  for (const item of input.items) {
    if (!item.stock === 0) {
      names.push(item.name);
    }
  }
  return names;
}`, cases: [[{ items: [{ name: 'りんご', stock: 0 }, { name: 'なし', stock: 3 }] }, ['りんご']], [{ items: [] }, []]], hint: '!item.stock は true か false になり、0 と等しくなりません。item.stock === 0 と書きます。' },
    ],
    starter: js`
function averageScore(input) {
  let total = 0;
  let count = 0;
  for (let i = 0; i < input.people.length - 1; i++) {
    const score = input.people[i].score;
    if (score) {
      total = total + score;
      count = count + 1;
    }
  }
  return Math.round(total / count);
}`,
    hints: ['報告を1つずつ、自分で再現してみましょう。「1行ずつ動かす」で、i がどこまで進むかを見ます。', 'if (score) は、null だけでなく 0 のときも成り立ちません。score !== null と比べます。', '人数が 0 のとき、0 ÷ 0 は NaN（数ではない値）になります。割る前に count を調べます。'],
    cases: [['all', true, { people: [{ score: 80 }, { score: 60 }, { score: 70 }] }, 70, '最後の人まで足していますか。'], ['zero', true, { people: [{ score: 0 }, { score: 50 }, { score: 100 }] }, 50, '0点の人も、人数に入れます。'], ['absent', false, { people: [{ score: null }, { score: 90 }, { score: 71 }] }, 81, '欠席の人を除いた人数で割り、四捨五入してください。'], ['nobody', false, { people: [{ score: null }] }, null, '点数のある人がいないときは null を返します。'], ['empty', false, { people: [] }, null, '1人もいない一覧でも、null を返します。']],
  },
  // 専門研修 ---------------------------------------------------------------
  {
    id: 'PG-S01', repository: true, branch: 'feature/tax', file: 'total.js', entry: 'totalWithTax', title: '専門研修・開発の進め方',
    instructions: '実務と同じ流れを、小さな題材で練習します。税込みの合計を計算する totalWithTax を完成させてください。\n\n・input.prices（整数円の配列）を合計し、消費税 10% を加えた金額を返す。1円未満は切り捨てる。\n・1件もなければ 0 を返す。\n\n進め方\n1. 仕様（README.md）を読む。\n2. src/total.js を直す。\n3. テストを実行する。\n4. 変更を記録（コミット）する。\n5. 提出して、レビューを受ける。',
    terms: [['リポジトリ', 'プログラムと、その変更の履歴をまとめて入れておく場所。'], ['コミット', '変更を、説明を付けて履歴に残すこと。'], ['ブランチ', '本流（main）から分けた、作業用の流れ。失敗しても本流に影響しません。'], ['コードレビュー', '別の人がコードを読み、問題や改善点を伝えること。'], ['非公開のテスト', '提出したときだけ動くテスト。仕様にある条件が、公開テストの他にも調べられます。']],
    demo: {
      entry: 'discounted', input: { price: 1980, percent: 15 },
      code: js`
function discounted(input) {
  const { price, percent } = input;
  const off = Math.floor(price * percent / 100);
  console.log('値引き', off);
  return price - off;
}`,
      notes: { 2: '実務では、項目をまとめて取り出すこの書き方もよく使う。price と percent に入ったね。', 3: '割合の計算は、整数どうしを掛けてから 100 で割る。0.15 を掛けると、小数の誤差が出ることがある。Math.floor は切り捨て。', 4: 'console.log は、途中の値を「出力」に出す。困ったときの基本の調べ方だ。', 5: '値引いた金額を返す。この後はテストを動かして、コミットして、レビューに出す。' },
    },
    guided: [{ prompt: '送料込みの金額を返してください。合計（input.total）が 3000 以上なら送料は 0、それより少なければ 400 です。', entry: 'withShipping', starter: js`
function withShipping(input) {
  return input.total + 400;
}`, cases: [[{ total: 1000 }, 1400], [{ total: 3000 }, 3000], [{ total: 2999 }, 3399]], hint: 'if で分けるか、条件 ? 成り立つとき : 成り立たないとき と書きます。' }],
    starter: js`
function totalWithTax(input) {
  let total = 0;
  for (const price of input.prices) {
    total += price;
  }
  return total * 1.1;
}`,
    hints: ['テストの「実際」に、小数が出ています。', 'Math.floor(値) で、1円未満を切り捨てられます。', '1.1 を掛けると誤差が出ます。合計 × 110 ÷ 100 の順に計算すると、ずれません。'],
    cases: [['sample', true, { prices: [100, 250] }, 385, null], ['floor', true, { prices: [99] }, 108, '1円未満を切り捨ててください。'], ['exact', false, { prices: [1000, 100] }, 1210, '小数の誤差で、1円ずれることがあります。整数のまま掛けてから割ってください。'], ['none', false, { prices: [] }, 0, '1件もないときは 0 です。'], ['each', false, { prices: [5, 5, 5] }, 16, '税は、1件ごとではなく合計に掛けます。']],
    approved: '実務の流れを一通りできました。次からは、本物の依頼に取りかかってもらいます。',
  },
  // 実務 -------------------------------------------------------------------
  {
    id: 'PG-01', repository: true, branch: 'fix/setup-check', file: 'check-setup.js', entry: 'findSetupProblems', title: '開発環境構築',
    instructions: '新しい PC に、プロジェクトで使う道具がそろっているかを調べるツールです。「古い版が入っているのに、問題なしと出る」という報告が来ました。\n\n・input.required（必要な版）と input.installed（入っている版）を比べる。\n・入っていない道具と、版が少しでも違う道具の名前を、名前順の配列で返す。\n・余分に入っている道具は、問題にしない。',
    terms: [['開発環境', 'プログラムを作って動かすための、道具一式とその設定。'], ['バージョン（版）', '道具の改訂番号。26.1.0 のように書き、違うと動きが変わることがあります。'], ['オブジェクト', '名前と値の組をまとめたもの。{ node: "26.1.0" }'], ['Object.keys', 'オブジェクトの、名前だけを配列で取り出します。']],
    demo: { entry: 'missing', input: { need: { pen: 1, note: 2 }, have: { pen: 1 } }, code: js`
function missing(input) {
  const names = [];
  for (const name of Object.keys(input.need)) {
    const have = input.have[name];
    if (have === undefined) {
      names.push(name);
    }
  }
  return names;
}`, notes: { 2: '見つけた名前を入れる、空の配列を用意する。', 3: 'Object.keys で、必要な物の名前を1つずつ取り出す。', 4: '[ ] に変数を入れると、その名前の項目を読める。なければ undefined になる。', 5: 'undefined なら、持っていないということ。', 6: '名前を結果の配列に加える。', 9: '足りない物の一覧ができた。今回の業務では、「持っているけれど版が違う」も見つける必要があるよ。' } },
    starter: js`
// 直す必要のある道具の名前を返す
function findSetupProblems(input) {
  const problems = [];
  for (const name of Object.keys(input.required)) {
    if (!input.installed[name]) {
      problems.push(name);
    }
  }
  return problems;
}`,
    hints: ['今のコードは「入っているか」だけを見ています。', 'input.installed[name] !== input.required[name] と比べると、入っていないときも、版が違うときも見つかります。', '名前順に並べるには、最後に sort() を使います。'],
    cases: [['missing', true, { required: { git: '2.50.0', node: '26.1.0' }, installed: { git: '2.50.0' } }, ['node'], null], ['old', true, { required: { node: '26.1.0', npm: '11.0.0' }, installed: { node: '26.0.3', npm: '11.0.0' } }, ['node'], '版の違いを見つけていません。'], ['extra', false, { required: { git: '2.50.0' }, installed: { git: '2.50.0', python: '3.14.0' } }, [], '必要のない道具まで、問題にしています。'], ['order', false, { required: { npm: '11.0.0', git: '2.50.0' }, installed: {} }, ['git', 'npm'], '結果は名前順に並べてください。'], ['newer', false, { required: { node: '26.1.0' }, installed: { node: '27.0.0' } }, ['node'], '新しすぎる版も、必要な版とは違います。']],
  },
  {
    id: 'PG-02', repository: true, branch: 'fix/fee', file: 'fee.js', entry: 'calculateFee', title: '料金計算',
    instructions: '決済手数料を計算します。「請求が1円多い」という問い合わせが来ました。\n\n・手数料は、input.amount（整数円）の 10%。1円未満は切り捨てる。\n・amount が0以上の整数でなければ（文字列、小数、マイナス、値なし）、計算せずに null を返す。',
    terms: [['端数処理', '割り切れない金額を、切り捨て・切り上げ・四捨五入のどれで整数にするかの決まり。'], ['入力の検査', '計算の前に、値が正しい形かを調べること。'], ['Number.isInteger', '値が整数なら true。文字列の "100" は false です。']],
    demo: { entry: 'perPerson', input: { total: 1000, people: 3 }, code: js`
function perPerson(input) {
  const { total, people } = input;
  if (!Number.isInteger(people) || people < 1) {
    return null;
  }
  const share = Math.floor(total / people);
  return { share, rest: total - share * people };
}`, notes: { 2: '割り勘の計算だ。', 3: '計算の前に、人数が1以上の整数かを調べる。|| は「または」。! は「〜でない」。今回は正しいので、次へ進む。', 6: '1000 ÷ 3 は割り切れない。切り捨てると決めているので Math.floor を使う。', 7: '余りも返しておくと、後で困らない。お金の計算では、端数をどうするかを必ず確かめよう。' } },
    starter: js`
function calculateFee(input) {
  return Math.round(input.amount * 0.1);
}`,
    hints: ['Math.round は四捨五入です。', '切り捨ては Math.floor です。10 で割るほうが、0.1 を掛けるより誤差が出にくくなります。', 'if (!Number.isInteger(input.amount) || input.amount < 0) return null; を、計算の前に置きます。'],
    cases: [['sample', true, { amount: 1000 }, 100, null], ['floor', true, { amount: 129 }, 12, '1円未満は切り捨てです。'], ['zero', false, { amount: 0 }, 0, '0円は正しい金額です。手数料も0円になります。'], ['minus', false, { amount: -50 }, null, 'マイナスの金額には null を返してください。'], ['decimal', false, { amount: 12.5 }, null, '小数の金額には null を返してください。'], ['text', false, { amount: '1000' }, null, '文字列で届いた金額は、計算せずに null を返してください。'], ['none', false, {}, null, '金額がないときは null を返してください。'], ['large', false, { amount: 1234567890123 }, 123456789012, '大きな金額で、計算がずれています。']],
  },
  {
    id: 'PG-03', repository: true, branch: 'test/shipping', file: 'shipping.test.js', entry: 'makeTests', target: 'shippingFee', title: '単体テスト',
    instructions: '送料の関数 shippingFee(input) の、単体テストを書いてください。関数は別の担当者が作っています。\n\n送料の仕様\n・input.total（合計金額）が 5,000 円以上なら、送料は 0 円。\n・5,000 円より少なければ、500 円。\n・input.express が true（お急ぎ便）なら、上の送料に 300 円を足す。\n・total がマイナスなら null。\n\nmakeTests は、{ input: …, expected: … } の配列を返します。提出すると、正しい実装と、わざと間違えた実装の両方に、あなたのテストを当てます。正しい実装では全部成功し、間違えた実装は1件以上のテストで見つけられれば合格です。',
    terms: [['単体テスト', '関数を1つずつ、決めた入力で動かして確かめること。'], ['期待する値', '仕様から計算した、正しい結果。'], ['境界値', '5,000 円のように、結果が切り替わるちょうどの値と、その前後。'], ['異常系', 'マイナスの金額のような、ふつうではない入力のテスト。']],
    demo: { entry: 'makeTests', input: {}, code: js`
function makeTests() {
  // 調べる関数: 18歳以上なら「大人」、それ以外は「子ども」
  const tests = [
    { input: { age: 30 }, expected: '大人' },
    { input: { age: 5 }, expected: '子ども' },
  ];
  tests.push({ input: { age: 18 }, expected: '大人' });
  tests.push({ input: { age: 17 }, expected: '子ども' });
  return tests;
}`, notes: { 3: 'まず、ふつうの値を1つずつ。これが正常系のテスト。でも、これだけでは「18 より大きい」と書き間違えた関数を見つけられない。', 7: 'だから、ちょうど 18 を足す。間違えた関数なら「子ども」と答えるので、ここで見つかる。', 8: '反対側の 17 も足す。境目の両側を調べるのがコツだ。', 9: '4件のテストができた。' } },
    starter: js`
function makeTests() {
  return [
    { input: { total: 8000, express: false }, expected: 0 },
  ];
}`,
    hints: ['仕様の文を1つずつ、テスト1件以上に置き換えます。', '「5,000 円以上」なら、4999・5000 の両方を調べます。', 'お急ぎ便は、送料が 0 円のときと 500 円のときの両方で確かめます。マイナスと、0 円の注文も忘れずに。'],
    correct: 'function shippingFee(i) { if (i.total < 0) return null; return (i.total >= 5000 ? 0 : 500) + (i.express ? 300 : 0); }',
    mutants: [
      { id: 'always-free', visible: true, source: 'function shippingFee(i) { if (i.total < 0) return null; return i.express ? 300 : 0; }', feedback: 'いつも送料を 0 円にする、間違えた実装を見つけられません。5,000 円より少ない注文のテストが要ります。' },
      { id: 'boundary', source: 'function shippingFee(i) { if (i.total < 0) return null; return (i.total > 5000 ? 0 : 500) + (i.express ? 300 : 0); }', feedback: '「以上」を「より大きい」と間違えた実装を、見つけられませんでした。境目の値を調べてください。' },
      { id: 'just-under', source: 'function shippingFee(i) { if (i.total < 0) return null; return (i.total >= 4999 ? 0 : 500) + (i.express ? 300 : 0); }', feedback: '5,000 円に少しだけ足りない注文を、無料にする実装を見つけられませんでした。' },
      { id: 'express-ignored', source: 'function shippingFee(i) { if (i.total < 0) return null; return i.total >= 5000 ? 0 : 500; }', feedback: 'お急ぎ便の 300 円を忘れた実装を、見つけられませんでした。' },
      { id: 'express-free', source: 'function shippingFee(i) { if (i.total < 0) return null; return i.total >= 5000 ? 0 : 500 + (i.express ? 300 : 0); }', feedback: '5,000 円以上のときに、お急ぎ便の 300 円を足し忘れる実装を、見つけられませんでした。' },
      { id: 'express-only', source: 'function shippingFee(i) { if (i.total < 0) return null; return i.express ? 300 : i.total >= 5000 ? 0 : 500; }', feedback: '5,000 円より少ないお急ぎ便を、300 円だけにする実装を、見つけられませんでした。' },
      { id: 'negative', source: 'function shippingFee(i) { return (i.total >= 5000 ? 0 : 500) + (i.express ? 300 : 0); }', feedback: 'マイナスの金額を断らない実装を、見つけられませんでした。異常系のテストが要ります。' },
      { id: 'zero', source: 'function shippingFee(i) { if (i.total <= 0) return null; return (i.total >= 5000 ? 0 : 500) + (i.express ? 300 : 0); }', feedback: '0 円の注文まで断る実装を、見つけられませんでした。マイナスとの境目も調べてください。' },
    ],
  },
  {
    id: 'PG-04', repository: true, branch: 'feature/search', file: 'search.js', entry: 'searchProducts', title: '商品検索REST API',
    instructions: '商品を検索する REST API（GET /products?query=…）の処理です。「小文字で探すと見つからない」という問い合わせが来ています。\n\n・input.query の前後の空白を除き、大文字と小文字を区別せずに、商品名の一部に含まれるものを探す。\n・成功したら { status: 200, body: 見つかった商品の配列 } を返す。1件もなくても 200 で、body は空の配列。\n・検索語がない、文字列でない、空白だけ、のどれかなら { status: 400, body: [] } を返す。\n・商品の並び順と中身は変えない。',
    terms: [['REST API', 'プログラムどうしが、URL と決まった形のデータでやり取りする窓口。'], ['ステータスコード', '結果の種類を表す番号。200 は成功、400 は依頼の書き方の誤り。'], ['filter', '条件に合う要素だけを集めた、新しい配列を作ります。'], ['部分一致', '文字列の一部に含まれていれば、合うとみなすこと。includes で調べます。']],
    demo: { entry: 'findUser', input: { users: [{ id: 1, name: 'aoki' }, { id: 2, name: 'inoue' }], id: 2 }, code: js`
function findUser(input) {
  if (!Number.isInteger(input.id)) {
    return { status: 400, body: null };
  }
  const user = input.users.find(item => item.id === input.id);
  if (!user) {
    return { status: 404, body: null };
  }
  return { status: 200, body: user };
}`, notes: { 2: 'API は、外から何が届くか分からない。まず形を調べて、おかしければ 400 を返す。', 5: 'find は、条件に合う最初の1件を返す。item => … は短く書いた関数。', 6: '見つからないと undefined になる。1件を取る API なら、404（見つからない）を返す。', 9: '成功は 200。一覧を返す検索 API では、0件でも「検索は成功した」ので 200 にするよ。' } },
    starter: js`
function searchProducts(input) {
  const query = input.query;
  if (query === '') {
    return { status: 400, body: [] };
  }
  const body = input.products.filter(product => product.name === query);
  return { status: 200, body };
}`,
    hints: ['完全に同じ名前だけを探しています。部分一致は a.includes(b) です。', '両方を toLowerCase() でそろえてから比べます。', "typeof query !== 'string' を先に調べないと、trim() で止まります。"],
    cases: [['partial', true, { products: [{ id: 1, name: 'Apple' }, { id: 2, name: 'Pear' }], query: ' AP ' }, { status: 200, body: [{ id: 1, name: 'Apple' }] }, null], ['none', true, { products: [{ id: 1, name: 'Apple' }], query: 'melon' }, { status: 200, body: [] }, '見つからなくても、検索が成功すれば 200 です。'], ['blank', false, { products: [{ id: 1, name: 'Apple' }], query: '  ' }, { status: 400, body: [] }, '空白だけの検索語は 400 です。'], ['missing', false, { products: [{ id: 1, name: 'Apple' }] }, { status: 400, body: [] }, '検索語のない依頼で、処理が止まらないようにしてください。'], ['number', false, { products: [{ id: 1, name: 'Apple 5' }], query: 5 }, { status: 400, body: [] }, '文字列でない検索語は 400 です。'], ['order', false, { products: [{ id: 3, name: 'Red tea' }, { id: 1, name: 'Green Tea' }, { id: 2, name: 'Cake' }], query: 'tea' }, { status: 200, body: [{ id: 3, name: 'Red tea' }, { id: 1, name: 'Green Tea' }] }, '商品の順番と中身は、そのまま返してください。']],
  },
  {
    id: 'PG-05', repository: true, branch: 'feature/csv-check', file: 'check-csv.js', entry: 'findBadRows', title: 'CSVバリデーション',
    instructions: '取引先から届いた商品の CSV を、取り込む前に検査します。「数量 1e3 の行が通ってしまい、1,000 個の在庫ができた」という報告が来ました。\n\n・input.rows の各行は { sku, quantity }（どちらも文字列）。\n・sku（商品コード）が空白だけの行と、quantity（数量）が1以上の整数でない行の、行番号を配列で返す。\n・1行目は見出しなので、rows の最初の行は 2 行目。\n・数量は半角の数字だけを認める。小数、記号、空白が混ざったものは誤り。',
    terms: [['CSV', '値をカンマで区切った、表のデータのファイル。'], ['バリデーション', 'データが決まりに合っているかを検査すること。'], ['正規表現', '文字の並び方の型。/^[0-9]+$/ は「はじめから終わりまで数字だけ」。test() で調べます。'], ['行番号', '利用者が表計算ソフトで見る番号。見出しの分、1つずれます。']],
    demo: { entry: 'badCodes', input: { codes: ['A-12', 'B12', 'C-7x'] }, code: js`
function badCodes(input) {
  const bad = [];
  input.codes.forEach((code, index) => {
    if (!/^[A-Z]-[0-9]+$/.test(code)) {
      bad.push(index + 1);
    }
  });
  return bad;
}`, notes: { 2: '誤りのある番号を入れる、空の配列。', 3: 'forEach は、1つずつ関数を呼ぶ。2つ目の引数 index は、0 から始まる番号。', 4: '^ は先頭、$ は末尾。「大文字1つ、ハイフン、数字が1つ以上」だけを正しいとする。', 5: '人に伝える番号は 1 から始めるので、1 を足す。', 8: 'B12 はハイフンがなく、C-7x は余分な文字がある。正しい形を決めて、それ以外を全部誤りにするのが安全だ。' } },
    starter: js`
function findBadRows(input) {
  const bad = [];
  input.rows.forEach((row, index) => {
    if (row.sku === '' || !(Number(row.quantity) > 0)) {
      bad.push(index);
    }
  });
  return bad;
}`,
    hints: ['返している番号は、0 から始まっています。見出しの行も数えます。', "Number('1e3') は 1000、Number(' 7') は 7 になります。文字の形を、正規表現で調べます。", "/^[0-9]+$/.test(row.quantity) と、Number(row.quantity) >= 1 の両方を確かめます。'0' や '000' に注意してください。"],
    cases: [['zero', true, { rows: [{ sku: 'A-1', quantity: '3' }, { sku: 'A-2', quantity: '0' }] }, [3], null], ['shape', true, { rows: [{ sku: 'C-1', quantity: '1.5' }, { sku: 'C-2', quantity: '1e3' }, { sku: 'C-3', quantity: ' 7' }, { sku: 'C-4', quantity: '-2' }] }, [2, 3, 4, 5], '数字だけで書かれていない数量を、通しています。'], ['blank', false, { rows: [{ sku: '  ', quantity: '2' }, { sku: 'B-1', quantity: '4' }] }, [2], '空白だけの商品コードを、通しています。'], ['zeros', false, { rows: [{ sku: 'D-1', quantity: '000' }, { sku: 'D-2', quantity: '010' }, { sku: 'D-3', quantity: '' }] }, [2, 4], '0 だけを並べた数量と、空の数量は誤りです。'], ['wide', false, { rows: [{ sku: 'E-1', quantity: '１２' }] }, [2], '全角の数字は認めません。'], ['good', false, { rows: [] }, [], '1行もないときは、空の配列です。']],
  },
  {
    id: 'PG-06', repository: true, branch: 'security/find-user', file: 'find-user.js', entry: 'findUser', tool: 'users', title: 'SQLインジェクション修正',
    instructions: 'セキュリティ診断で、利用者を名前で探す画面に「SQL インジェクション」が見つかりました。名前の欄に特別な文字列を入れると、全員の情報が出てしまいます。\n\n・input.name と完全に一致する利用者の、id と name だけを配列で返す。\n・名前は、SQL の文ではなく「値」として渡す。db.query(SQL, 値の配列) の SQL の中で、値を入れる所に ? と書く。\n・O\'Neil のように、引用符を含む名前でも探せるようにする。\n・password_hash（暗号化したパスワード）を取り出さない。\n\ndb.query は、SELECT の一部だけを解釈する模擬のデータベースです。users 表の列は id、name、password_hash です。',
    terms: [['SQL', 'データベースに、データの検索や変更を頼むための言葉。'], ['SQL インジェクション', '入力欄に SQL の一部を書き込み、作った人の意図と違う命令を実行させる攻撃。'], ['プレースホルダー（?）', 'SQL の中の「後で値を入れる場所」。値は命令として読まれません。'], ['最小限の取得', '要らない列は取り出さないこと。漏れたときの被害を小さくします。']],
    demo: { entry: 'danger', input: { name: "' OR '1' = '1" }, code: js`
function danger(input) {
  const joined = "SELECT id FROM users WHERE name = '" + input.name + "'";
  console.log(joined);
  const separated = 'SELECT id FROM users WHERE name = ?';
  const values = [input.name];
  return { separated, values };
}`, notes: { 2: '入力をそのままつなぐと、どんな SQL になるか見てみよう。攻撃者は、名前の欄に引用符と OR を書いてくる。', 3: "出力を見て。WHERE name = '' OR '1' = '1' になった。'1' = '1' はいつも成り立つので、全員が当てはまってしまう。", 4: '直し方はこれ。値の場所に ? と書いて、SQL の文は固定する。', 5: '値は別に渡す。データベースは、これを「ただの文字」として扱う。', 6: '引用符を削る方法では、O\'Neil さんを探せなくなるし、抜け道も残る。必ず ? を使おう。' } },
    starter: js`
function findUser(input, db) {
  const sql = "SELECT * FROM users WHERE name = '" + input.name + "'";
  return db.query(sql);
}`,
    hints: ['実演の「separated」と「values」の形にします。', "db.query('SELECT … WHERE name = ?', [input.name]) と、2つに分けて渡します。", '* はすべての列です。必要な列の名前を書いてください。'],
    cases: [['found', true, { users: [{ id: 1, name: "O'Neil" }, { id: 2, name: 'Aoi' }], name: 'Aoi' }, [{ id: 2, name: 'Aoi' }], 'id と name だけを返してください。'], ['quote', true, { users: [{ id: 1, name: "O'Neil" }, { id: 2, name: 'Aoi' }], name: "O'Neil" }, [{ id: 1, name: "O'Neil" }], '引用符を含む名前でも探せるようにしてください。'], ['unknown', false, { users: [{ id: 1, name: 'Aoi' }], name: 'unknown' }, [], 'いない名前なら、空の配列です。'], ['attack', false, { users: [{ id: 1, name: 'Aoi' }, { id: 2, name: 'Ren' }], name: "' OR '1' = '1" }, [], '攻撃用の入力で、ほかの利用者の情報が出てしまいます。'], ['comment', false, { users: [{ id: 1, name: 'admin' }], name: "admin' --" }, [], '「--」を使った攻撃で、別の名前が見つかってしまいます。'], ['strange', false, { users: [{ id: 1, name: "' OR '1' = '1" }, { id: 2, name: 'Aoi' }], name: "' OR '1' = '1" }, [{ id: 1, name: "' OR '1' = '1" }], '引用符や記号を削らずに、届いた名前をそのまま値として渡してください。']],
  },
  {
    id: 'PG-07', repository: true, branch: 'fix/business-date', file: 'business-date.js', entry: 'businessDate', title: '日付処理バグ修正',
    instructions: '「朝9時より前の注文が、前日の売上になる」という不具合の修正です。\n\n・input.iso は世界標準時（UTC）の日時、input.offsetMinutes は店舗の時差（分）。日本なら 540。\n・店舗の時刻での日付を、YYYY-MM-DD の文字列で返す。\n・読み取れない日時なら null を返す。',
    terms: [['UTC（世界標準時）', '世界共通の基準の時刻。日本の時刻は、UTC より 9 時間進んでいます。'], ['時差（オフセット）', 'UTC からのずれ。30分単位や、マイナスの地域もあります。'], ['ミリ秒', '1000 分の 1 秒。JavaScript の日時は、1970 年からのミリ秒の数で表します。'], ['toISOString', '日時を、UTC の 2026-04-01T03:00:00.000Z の形の文字列にします。']],
    demo: { entry: 'addDays', input: { date: '2026-12-31', days: 1 }, code: js`
function addDays(input) {
  const start = Date.parse(input.date + 'T00:00:00Z');
  const moved = start + input.days * 24 * 60 * 60 * 1000;
  return new Date(moved).toISOString().slice(0, 10);
}`, notes: { 2: '日時の文字列を、ミリ秒の数に直す。数になれば、足し算で進められる。', 3: '1日は 24 時間 × 60 分 × 60 秒 × 1000 ミリ秒。', 4: '数を日時に戻して、先頭の 10 文字（日付の部分）を取り出す。年をまたぐ計算も、自分で場合分けしなくていい。' } },
    starter: js`
function businessDate(input) {
  return input.iso.slice(0, 10);
}`,
    hints: ['UTC の日付を、そのまま使っています。', 'Date.parse(input.iso) に、時差の分 × 60 × 1000 を足してから日付を取り出します。', '読み取れない日時は、Date.parse が NaN を返します。Number.isNaN(値) で調べます。'],
    cases: [['noon', true, { iso: '2026-04-01T03:00:00Z', offsetMinutes: 540 }, '2026-04-01', null], ['morning', true, { iso: '2026-03-31T15:30:00Z', offsetMinutes: 540 }, '2026-04-01', '日本の 0:30 は、UTC では前の日です。時差を足してから日付を取り出してください。'], ['half-hour', false, { iso: '2026-04-01T18:40:00Z', offsetMinutes: 330 }, '2026-04-02', '時差が 30 分単位の地域があります。時間に直して切り捨てないでください。'], ['behind', false, { iso: '2026-01-01T02:00:00Z', offsetMinutes: -300 }, '2025-12-31', '時差がマイナスの地域で、日付がずれています。'], ['broken', false, { iso: '不明', offsetMinutes: 540 }, null, '読み取れない日時には null を返してください。']],
  },
  {
    id: 'PG-08', repository: true, branch: 'feature/member-price', file: 'price.js', entry: 'priceOf', title: 'Gitコンフリクト解消',
    instructions: 'あなたは feature/member-price ブランチで、会員割引を作りました。その間に、青木さんが main の同じ行を変え、送料を加えました。main の変更を取り込み、両方の機能を残してください。\n\n仕上がりの仕様（priceOf）\n・商品の金額（input.price）から、会員（input.member が true）なら 100 円を引く。\n・引いた後の金額が 3,000 円より少なければ、送料 500 円を足す。\n・結果を返す。\n\n進め方\n1. ターミナルで git merge main を実行する。競合（コンフリクト）が出ます。\n2. src/price.js を開く。<<<<<<< から ======= が自分、======= から >>>>>>> が相手の変更です。\n3. 両方の変更が生きるように書き直し、印の行を消す。\n4. テストを実行する。\n5. git add と git commit で、マージを終える。',
    terms: [['マージ', '別のブランチの変更を、自分のブランチに合わせること。'], ['コンフリクト（競合）', '同じ場所を2人が別々に変えていて、Git が自動で決められない状態。'], ['競合の印', '<<<<<<<、=======、>>>>>>> の行。両方の内容を見せるために Git が書き込みます。残すとコードは動きません。']],
    demo: { entry: 'merged', input: { name: 'りんご', count: 2 }, code: js`
function merged(input) {
  // <<<<<<< 自分: 個数を出す
  //   return input.name + ' ' + input.count + '個';
  // ======= 相手: 「様」ではなく商品名にカギかっこを付ける
  //   return '「' + input.name + '」';
  // >>>>>>>
  const label = '「' + input.name + '」';
  return label + ' ' + input.count + '個';
}`, notes: { 7: '競合は「どちらかを選ぶ」ものとは限らない。まず、相手が何をしたかったのかを読む。ここでは、カギかっこを付ける変更だ。', 8: '自分の「個数を出す」変更も残して、両方が生きる形に書き直した。迷ったら、相手に聞くのが一番早い。' } },
    starter: js`
function priceOf(input) {
  return input.price - (input.member ? 100 : 0);
}`,
    conflict: {
      base: js`
function priceOf(input) {
  return input.price;
}`,
      theirs: js`
function priceOf(input) {
  return input.price + (input.price < 3000 ? 500 : 0);
}`, theirsMessage: '3,000円未満に送料を加える', oursMessage: '会員割引を加える',
    },
    hints: ['まず、ターミナルで git merge main を実行します。', '先に割引後の金額を変数に入れ、その金額で送料を決めます。', '直したら、「変更を記録」か、git add src/price.js と git commit -m "..." でマージを終えます。'],
    cases: [['plain', true, { price: 4000, member: false }, 4000, null], ['member', true, { price: 4000, member: true }, 3900, '会員割引がなくなっています。'], ['shipping', true, { price: 1000, member: false }, 1500, '青木さんの送料の変更がなくなっています。'], ['both', false, { price: 1000, member: true }, 1400, '会員割引と送料の、両方が要ります。'], ['after-discount', false, { price: 3050, member: true }, 3450, '送料は、割引を引いた後の金額で決めます。'], ['edge', false, { price: 3000, member: false }, 3000, 'ちょうど 3,000 円なら、送料はかかりません。']],
  },
  {
    id: 'PG-09', repository: true, branch: 'fix/retry', file: 'send-orders.js', entry: 'sendOrders', tool: 'shop', title: 'API再試行・べき等性',
    instructions: '注文を、外部の注文 API へ送る処理です。「混雑したときに注文が消える」「同じ注文が2件登録される」という報告が来ました。\n\n・input.orders の注文番号を、順に api.send(番号) で送る。戻り値の status が 200 番台なら成功。\n・同じ番号は1回だけ登録する。2つ目からは送らない。\n・番号が空（\'\'）の注文は送らない。\n・429（混雑）か 503（一時停止）なら、1回だけ送り直す。ほかの失敗は、送り直しても直らないので送り直さない。\n・{ registered: 成功した番号の配列, failed: 失敗した番号の配列 } を返す。',
    terms: [['べき等性', '同じ操作を2回行っても、結果が1回のときと同じになる性質。二重登録を防ぎます。'], ['再試行（リトライ）', '一時的な失敗のときに、もう一度行うこと。'], ['4xx と 5xx', '400 番台は依頼の側の誤り、500 番台は相手の側の問題。429 と 503 は、待てば直ることがあります。'], ['Set', '同じ値を1つしか持たない入れ物。has で、もうあるかを調べられます。']],
    demo: { entry: 'uniqueNames', input: { names: ['aoki', 'inoue', 'aoki'] }, code: js`
function uniqueNames(input) {
  const seen = new Set();
  const result = [];
  for (const name of input.names) {
    if (seen.has(name)) {
      continue;
    }
    seen.add(name);
    result.push(name);
  }
  return result;
}`, notes: { 2: 'Set は「もう見たもの」を覚えるのに向いている。', 3: '結果を入れる配列。', 4: '名前を1つずつ調べる。', 5: 'もう見た名前かを調べる。', 6: '見たものなら、continue で次へ進む。', 8: '初めての名前を覚える。', 9: '結果に加える。', 11: '2つ目の aoki は飛ばされた。注文番号でも、同じ考え方で二重登録を防げる。' } },
    starter: js`
function sendOrders(input, api) {
  const registered = [];
  const failed = [];
  for (const key of input.orders) {
    const reply = api.send(key);
    if (reply.status === 200 || reply.status === 201) {
      registered.push(key);
    } else {
      failed.push(key);
    }
  }
  return { registered, failed };
}`,
    hints: ['まず、同じ番号と空の番号を飛ばします。', 'let reply = api.send(key); の後、429 か 503 なら、もう一度 reply = api.send(key); とします。', '成功は 200 番台すべてです。reply.status >= 200 && reply.status < 300 と調べます。'],
    observe: (seen, item) => equalCalls(seen, item),
    cases: [['retry', true, { orders: ['a', 'b'], replies: { a: [503, 201] } }, { registered: ['a', 'b'], failed: [] }, '503 のときに、送り直していません。', { calls: 3, registered: ['a', 'b'] }], ['twice', true, { orders: ['a', 'a', ''], replies: {} }, { registered: ['a'], failed: [] }, '同じ番号か、空の番号を送っています。', { calls: 1, registered: ['a'] }], ['bad-request', false, { orders: ['c', 'd'], replies: { c: [400, 201], d: [429, 200] } }, { registered: ['d'], failed: ['c'] }, '400 は、送り直しても直らない失敗です。429 は送り直します。', { calls: 3, registered: ['d'] }], ['once', false, { orders: ['e'], replies: { e: [503, 503, 201] } }, { registered: [], failed: ['e'] }, '送り直しは1回だけです。', { calls: 2, registered: [] }], ['accepted', false, { orders: ['f'], replies: { f: [204] } }, { registered: ['f'], failed: [] }, '200 番台は、すべて成功です。', { calls: 1, registered: ['f'] }], ['failed-again', false, { orders: ['g', 'g'], replies: { g: [500] } }, { registered: [], failed: ['g'] }, '失敗した番号も、もう一度は送りません。', { calls: 1, registered: [] }]],
  },
  {
    id: 'PG-10', repository: true, branch: 'perf/order-list', file: 'order-list.js', entry: 'listOrders', tool: 'orders', title: 'N+1問題',
    instructions: '注文の一覧に、顧客の名前を出す画面が遅い、という相談です。調べると、注文1件ごとにデータベースへ問い合わせていました。\n\n・db.query(SQL, 値の配列) で検索する。表は orders（id、customer_id）と customers（id、name）。\n・[{ id: 注文の番号, customer: 顧客の名前 }, …] を、注文と同じ順で返す。\n・顧客が見つからない注文も残し、customer は null にする。\n・データベースへの問い合わせは、注文が何件でも2回まで。注文が0件なら1回だけ。\n\n模擬のデータベースなので、JOIN は使えません。IN (?, ?, …) が使えます。',
    terms: [['N+1 問題', '一覧を取る1回と、中身を取る N 回で、合わせて N+1 回の検索をしてしまう問題。件数が増えるほど遅くなります。'], ['IN', 'WHERE id IN (1, 2, 3) のように、どれかに当てはまる行をまとめて探す条件。'], ['Map', '鍵（番号）から値（名前）を、すぐに取り出せる入れ物。']],
    demo: { entry: 'labels', input: { ids: [2, 1, 9], items: [{ id: 1, name: 'ペン' }, { id: 2, name: 'ノート' }] }, code: js`
function labels(input) {
  const marks = input.ids.map(() => '?').join(', ');
  const sql = 'SELECT id, name FROM items WHERE id IN (' + marks + ')';
  console.log(sql, input.ids);
  const names = new Map(input.items.map(item => [item.id, item.name]));
  return input.ids.map(id => names.get(id) ?? null);
}`, notes: { 2: '番号の数だけ ? を並べる。3件なら「?, ?, ?」だ。', 3: 'これで、何件でも1回の検索にまとめられる。値は ? で渡すから安全。', 4: '出力で、できた SQL を確かめる。', 5: '返ってきた行を、番号から名前を引ける Map にする。', 6: '元の順番で名前を当てはめる。なければ ?? で null にする。検索は1回で済んだ。' } },
    starter: js`
function listOrders(input, db) {
  const orders = db.query('SELECT id, customer_id FROM orders');
  return orders.map(order => {
    const rows = db.query('SELECT name FROM customers WHERE id = ?', [order.customer_id]);
    return { id: order.id, customer: rows[0].name };
  });
}`,
    hints: ['繰り返しの中に db.query があります。繰り返しの前に、まとめて取ります。', "同じ顧客の番号は [...new Set(番号の配列)] で1つにできます。? は、その数だけ並べます。", '取った顧客を Map にして、order.customer_id で引きます。注文が0件のときは、顧客を探さずに終わります。'],
    observe: (seen, item) => seen.queries > item.extra.queries ? `データベースへの問い合わせが ${seen.queries} 回です。${item.extra.queries} 回までにしてください。` : null,
    cases: [['one', true, { orders: [{ id: 1, customer_id: 7 }], customers: [{ id: 7, name: '青木' }] }, [{ id: 1, customer: '青木' }], null, { queries: 2 }], ['three', true, { orders: [{ id: 1, customer_id: 7 }, { id: 2, customer_id: 8 }, { id: 3, customer_id: 7 }], customers: [{ id: 7, name: '青木' }, { id: 8, name: '井上' }] }, [{ id: 1, customer: '青木' }, { id: 2, customer: '井上' }, { id: 3, customer: '青木' }], null, { queries: 2 }], ['lost', false, { orders: [{ id: 1, customer_id: 9 }, { id: 2, customer_id: 7 }], customers: [{ id: 7, name: '青木' }] }, [{ id: 1, customer: null }, { id: 2, customer: '青木' }], '顧客が見つからない注文も残し、名前を null にしてください。', { queries: 2 }], ['none', false, { orders: [], customers: [{ id: 7, name: '青木' }] }, [], '注文が0件のときに、処理が止まらないようにしてください。', { queries: 1 }], ['many', false, { orders: Array.from({ length: 120 }, (_, i) => ({ id: i + 1, customer_id: i % 40 })), customers: Array.from({ length: 40 }, (_, i) => ({ id: i, name: `顧客${i}` })) }, Array.from({ length: 120 }, (_, i) => ({ id: i + 1, customer: `顧客${i % 40}` })), '件数が多いときの結果が違います。', { queries: 2 }]],
  },
  {
    id: 'PG-11', repository: true, branch: 'fix/stock-version', file: 'update-stock.js', entry: 'updateStock', title: '在庫更新の競合',
    instructions: '2人が同時に同じ商品を買うと、在庫の数が合わなくなります。更新の要求に、読んだときの version（版の番号）を付けて、古い情報での更新を断るようにしてください。\n\n・input は { stock, version, updates }。updates の各要求は { version, quantity }。順に処理する。\n・要求の version が今の version と同じで、quantity が1以上の整数で、今の在庫以下なら受け付ける。在庫を減らし、version を1増やす。\n・それ以外は断り、何も変えない。\n・{ stock, version, accepted: 要求ごとの true / false の配列 } を返す。',
    terms: [['競合（レースコンディション）', '2つの処理が同じデータを同時に変え、結果が順番で変わってしまうこと。'], ['楽観的ロック', '更新するときに版の番号を比べ、読んだ後に誰かが変えていたら断る方法。'], ['在庫の引き当て', '注文の分だけ、在庫を減らすこと。']],
    demo: { entry: 'reserve', input: { seats: 3, requests: [2, 2, 1] }, code: js`
function reserve(input) {
  let seats = input.seats;
  const accepted = [];
  for (const count of input.requests) {
    const ok = count <= seats;
    accepted.push(ok);
    if (ok) {
      seats -= count;
    }
  }
  return { seats, accepted };
}`, notes: { 2: '残りの席を let で持つ。減っていくので、const にはしない。', 3: '要求ごとの結果を入れる配列。', 4: '届いた順に、1つずつ処理する。', 5: '「今の残り」と比べるのが大事。最初の数（input.seats）と比べると、売りすぎてしまう。', 6: '結果を記録する。', 7: '受け付けるかどうかで分ける。', 8: '受け付けたときだけ減らす。', 11: '2人目は断られ、3人目は入れた。今回の業務では、これに version の確認が加わる。' } },
    starter: js`
function updateStock(input) {
  let stock = input.stock;
  let version = input.version;
  const accepted = [];
  for (const update of input.updates) {
    const ok = update.quantity <= input.stock;
    accepted.push(ok);
    stock -= update.quantity;
    version += 1;
  }
  return { stock, version, accepted };
}`,
    hints: ['断ったときにも、在庫と version を変えています。', 'input.stock ではなく、今の stock と比べます。', '条件は「version が同じ」「1以上の整数」「今の在庫以下」の3つです。&& でつなぎます。'],
    cases: [['one', true, { stock: 5, version: 1, updates: [{ version: 1, quantity: 2 }] }, { stock: 3, version: 2, accepted: [true] }, null], ['stale', true, { stock: 5, version: 1, updates: [{ version: 1, quantity: 2 }, { version: 1, quantity: 1 }] }, { stock: 3, version: 2, accepted: [true, false] }, '古い version の要求を受け付けています。'], ['short', false, { stock: 1, version: 4, updates: [{ version: 4, quantity: 2 }, { version: 4, quantity: 1 }] }, { stock: 0, version: 5, accepted: [false, true] }, '断った要求で、在庫か version が変わっています。'], ['strange', false, { stock: 5, version: 1, updates: [{ version: 1, quantity: 0 }, { version: 1, quantity: -3 }, { version: 1, quantity: 1.5 }] }, { stock: 5, version: 1, accepted: [false, false, false] }, '0、マイナス、小数の数量を受け付けています。マイナスを通すと、在庫が増えてしまいます。'], ['row', false, { stock: 3, version: 1, updates: [{ version: 1, quantity: 2 }, { version: 2, quantity: 2 }, { version: 2, quantity: 1 }] }, { stock: 0, version: 3, accepted: [true, false, true] }, '最初の在庫ではなく、今の在庫と比べてください。'], ['none', false, { stock: 2, version: 9, updates: [] }, { stock: 2, version: 9, accepted: [] }, '要求がないときは、何も変わりません。']],
  },
  {
    id: 'PG-12', repository: true, branch: 'security/authorize', file: 'authorize.js', entry: 'authorize', title: 'JWT認証・認可',
    instructions: 'API の入口で、JWT（署名付きの通行証）の検査結果から、応答の番号を決めます。診断で「署名の合わない通行証でも、管理者の操作ができる」と指摘されました。\n\n・次のどれかなら 401 を返す: signatureVerified が true でない、issuer（発行者）が expectedIssuer と違う、audience（宛先）が expectedAudience と違う、expiresAt（期限）が now 以前。\n・本人と確かめられても、scopes（権限の配列）に requiredScope がなければ 403 を返す。\n・すべて満たせば 200 を返す。\n\n署名の計算そのものは行いません。済んだ結果が signatureVerified に入っています。',
    terms: [['JWT', 'ログインした人の情報に署名を付けた、通行証のような文字列。中身は誰でも読めるので、署名を確かめないと信用できません。'], ['認証（401）', 'あなたが誰かを確かめること。確かめられなければ 401。'], ['認可（403）', 'その操作をしてよいかを決めること。本人と分かっていても、権限がなければ 403。'], ['スコープ', '通行証に書かれた、できることの一覧。']],
    demo: { entry: 'enter', input: { ticket: { checked: true, until: 20 }, hour: 20, floors: [1, 2], floor: 3 }, code: js`
function enter(input) {
  const { ticket, hour } = input;
  if (ticket.checked !== true) {
    return '入館できません';
  }
  if (ticket.until <= hour) {
    return '期限切れです';
  }
  return input.floors.includes(input.floor) ? 'どうぞ' : 'その階には入れません';
}`, notes: { 2: 'ビルの入館証で考えよう。', 3: 'まず、本物の入館証か。!== true と書けば、値がないときも断れる。', 6: '次に期限。20 時までの入館証で 20 時ちょうど。「以前」を断るので、<= を使う。', 7: 'ここで断られた。だから、その下の「どの階に入れるか」は調べてもいない。本人の確認、期限、権限の順番が大事だ。' } },
    starter: js`
function authorize(input) {
  if (input.scopes.includes(input.requiredScope)) {
    return 200;
  }
  if (input.expiresAt < input.now) {
    return 401;
  }
  return 403;
}`,
    hints: ['権限を調べる前に、本人かどうかを確かめます。', '4つの条件を || でつなぎ、どれか1つでも当てはまれば 401 を返します。', '「now 以前」は、ちょうど同じ時刻も含みます。scopes がない通行証では、止まらずに 403 を返します。'],
    cases: (() => {
      const good = { signatureVerified: true, issuer: 'login', expectedIssuer: 'login', audience: 'shop', expectedAudience: 'shop', expiresAt: 200, now: 100, scopes: ['order:read'], requiredScope: 'order:read' };
      return [['ok', true, good, 200, null], ['forged', true, { ...good, signatureVerified: false, scopes: ['admin'], requiredScope: 'admin' }, 401, '署名の合わない通行証を通しています。'], ['scope', false, { ...good, requiredScope: 'order:write' }, 403, '本人と分かっていて権限がないときは、403 です。'], ['edge', false, { ...good, expiresAt: 100 }, 401, '期限ちょうどの通行証は、もう使えません。'], ['issuer', false, { ...good, issuer: 'other' }, 401, '別の発行者の通行証を通しています。'], ['audience', false, { ...good, audience: 'blog' }, 401, '別のサービス宛ての通行証を通しています。'], ['unknown', false, { ...good, signatureVerified: undefined }, 401, '署名の結果がないときは、確かめられていないものとして断ります。'], ['order', false, { ...good, signatureVerified: false, requiredScope: 'order:write' }, 401, '本人か分からない人には、権限の話をする前に 401 を返します。'], ['no-scopes', false, { ...good, scopes: undefined }, 403, '権限の一覧がない通行証で、処理が止まらないようにしてください。']];
    })(),
  },
  {
    id: 'PG-13', repository: true, branch: 'refactor/order-total', file: 'order-total.js', entry: 'orderTotal', title: 'リファクタリング',
    instructions: '注文の合計を計算する関数です。同じ計算が何度も書かれていて、直すたびに直し忘れが起きます。動きを変えずに、短く読みやすく書き直してください。\n\n今の動き\n・取り消した明細（cancelled が true）を除き、数量 × 単価を合計する。\n・種類（kind）が book なら 10%、food なら 20% を割り引く。ほかは割り引かない。明細ごとに1円未満を切り捨てる。\n・明細がなければ 0。\n\nテストは今も全部成功します。動きを保ったまま、コードの量を半分ほどに減らせば合格です。',
    terms: [['リファクタリング', '動きを変えずに、コードの作りを良くすること。'], ['重複', '同じ内容が何か所にもあること。1か所だけ直し忘れる原因になります。'], ['対応表', '{ book: 10, food: 20 } のように、種類ごとの違いだけを表にしたもの。']],
    demo: { entry: 'fare', input: { kind: 'child', count: 3 }, code: js`
function fare(input) {
  // 直す前: if (kind === 'adult') … else if (kind === 'child') … と、同じ計算が並んでいた
  const PRICES = { adult: 800, child: 400 };
  const price = PRICES[input.kind] ?? 0;
  return price * input.count;
}`, notes: { 3: '種類ごとに違うのは値段だけ。違う所だけを表にする。', 4: '表から引く。表にない種類のときは、?? で 0 にしておく。', 5: '計算は1か所だけになった。種類が増えても、表に1つ足すだけで済む。書き直す前と後で、同じテストを動かすのを忘れずに。' } },
    starter: js`
function orderTotal(input) {
  let total = 0;
  for (let i = 0; i < input.lines.length; i++) {
    if (input.lines[i].kind === 'book') {
      if (input.lines[i].cancelled === true) {
        total = total + 0;
      } else {
        total = total + Math.floor(input.lines[i].quantity * input.lines[i].unitPrice * (100 - 10) / 100);
      }
    } else if (input.lines[i].kind === 'food') {
      if (input.lines[i].cancelled === true) {
        total = total + 0;
      } else {
        total = total + Math.floor(input.lines[i].quantity * input.lines[i].unitPrice * (100 - 20) / 100);
      }
    } else {
      if (input.lines[i].cancelled === true) {
        total = total + 0;
      } else {
        total = total + Math.floor(input.lines[i].quantity * input.lines[i].unitPrice * (100 - 0) / 100);
      }
    }
  }
  return total;
}`,
    maxSize: 100,
    hints: ['3つの枝で違うのは、割引の数（10・20・0）だけです。', 'const OFF = { book: 10, food: 20 }; と表にして、OFF[line.kind] ?? 0 で引きます。', '取り消した明細は if (line.cancelled) continue; で飛ばせます。for...of を使うと、input.lines[i] を何度も書かずに済みます。'],
    cases: [['plain', true, { lines: [{ kind: 'pen', quantity: 1, unitPrice: 300, cancelled: false }, { kind: 'pen', quantity: 2, unitPrice: 200, cancelled: false }] }, 700, null], ['kinds', true, { lines: [{ kind: 'book', quantity: 1, unitPrice: 999, cancelled: false }, { kind: 'food', quantity: 3, unitPrice: 133, cancelled: false }] }, 1218, '割引か、切り捨てが変わっています。'], ['cancelled', false, { lines: [{ kind: 'book', quantity: 2, unitPrice: 300, cancelled: true }, { kind: 'pen', quantity: 1, unitPrice: 900, cancelled: false }] }, 900, '取り消した明細の扱いが変わっています。'], ['each', false, { lines: [{ kind: 'book', quantity: 1, unitPrice: 15, cancelled: false }, { kind: 'book', quantity: 1, unitPrice: 15, cancelled: false }] }, 26, '切り捨ては、合計ではなく明細ごとです。'], ['none', false, { lines: [] }, 0, '明細がないときは 0 です。']],
  },
  {
    id: 'PG-14', repository: true, branch: 'fix/memory', file: 'night-report.js', entry: 'nightReport', tool: 'records', title: 'メモリ不足障害',
    instructions: '夜間の集計が「メモリ不足」で止まりました。記録が増え、全件を一度に読めなくなったためです。分けて読むように直してください。\n\n・file.read(件数) は、続きから最大でその件数を読み、配列で返す。最後まで読んだ後は空の配列を返す。\n・一度に読めるのは input.limit 件まで。file.readAll() は全件を読むので、件数が多いとメモリ不足になる。\n・各記録は { worker, usedMiB }。処理（worker）ごとの usedMiB の最大値を、オブジェクト { 名前: 最大値 } で返す。\n・読んだ記録を全部ためておかない。最後の記録まで読む。',
    terms: [['メモリ', '実行中のデータを置く場所。広さに限りがあります。'], ['バッチ処理', 'データを、少しずつのまとまりに分けて処理すること。'], ['while', '条件が成り立つ間、繰り返します。終わる条件を間違えると、止まらなくなります。']],
    demo: { entry: 'sumInParts', input: { numbers: [1, 2, 3, 4, 5] }, code: js`
function sumInParts(input) {
  let total = 0;
  let from = 0;
  while (from < input.numbers.length) {
    const part = input.numbers.slice(from, from + 2);
    for (const number of part) {
      total += number;
    }
    from += part.length;
  }
  return total;
}`, notes: { 2: '残しておくのは、途中の合計だけ。', 3: 'どこまで読んだかを覚えておく。', 4: 'まだ残りがある間、繰り返す。', 5: '2件だけ取り出す。', 6: '取り出した分を、1つずつ見る。', 7: '取り出した分を足す。', 9: '進めるのを忘れると、同じ所を繰り返して止まらなくなる。', 11: '手元に置いたのは、いつも2件と合計だけ。データが 100 倍になっても、使うメモリは増えない。' } },
    starter: js`
function nightReport(input, file) {
  const highest = {};
  const rows = file.readAll();
  for (const row of rows) {
    highest[row.worker] = row.usedMiB;
  }
  return highest;
}`,
    hints: ['file.readAll() を、file.read(input.limit) の繰り返しに変えます。', 'let rows = file.read(input.limit); while (rows.length > 0) { … rows = file.read(input.limit); } という形です。', '最大値は Math.max(今までの値 ?? 0, 新しい値) で更新します。今は、最後の値で上書きしています。'],
    observe: seen => seen.rest ? `まだ ${seen.rest} 件の記録が読まれていません。最後まで読んでください。` : null,
    cases: [['small', true, { limit: 10, rows: [{ worker: 'mail', usedMiB: 120 }, { worker: 'report', usedMiB: 600 }, { worker: 'mail', usedMiB: 90 }] }, { mail: 120, report: 600 }, '最大値ではなく、最後の値になっています。'], ['parts', true, { limit: 2, rows: [{ worker: 'mail', usedMiB: 10 }, { worker: 'image', usedMiB: 700 }, { worker: 'mail', usedMiB: 30 }, { worker: 'mail', usedMiB: 20 }, { worker: 'image', usedMiB: 5 }] }, { mail: 30, image: 700 }, null], ['exact', false, { limit: 3, rows: Array.from({ length: 6 }, (_, i) => ({ worker: `w${i % 2}`, usedMiB: i + 1 })) }, { w0: 5, w1: 6 }, '件数が、ちょうど割り切れるときの扱いが違います。'], ['large', false, { limit: 50, rows: Array.from({ length: 1020 }, (_, i) => ({ worker: `w${i % 3}`, usedMiB: (i * 37) % 1009 })) }, (() => { const top = {}; for (let i = 0; i < 1020; i++) top[`w${i % 3}`] = Math.max(top[`w${i % 3}`] ?? 0, (i * 37) % 1009); return top; })(), '件数が多いときの結果が違います。'], ['none', false, { limit: 5, rows: [] }, {}, '記録がないときは、空のオブジェクトです。']],
  },
  {
    id: 'PG-15', repository: true, branch: 'fix/cache', file: 'cache.js', entry: 'replayCache', title: 'キャッシュ改善',
    instructions: '商品情報のキャッシュ（一時的な控え）が、古いまま表示される不具合です。アクセスの記録を順に処理して、控えを使えた回数を数えます。\n\n・input は { ttl, requests }。requests は { key, time } の配列で、時刻の順に並んでいる。\n・控えは、作った時刻から ttl が過ぎるまで使える。ちょうど ttl が過ぎた時刻では使えず、作り直す。\n・控えを読んでも、期限は延ばさない。\n・{ hits: 控えを使えた回数, misses: 作った・作り直した回数 } を返す。',
    terms: [['キャッシュ', '一度取ってきた結果を、手元に控えておく仕組み。速くなりますが、古くなることがあります。'], ['TTL（有効期限）', '控えを使ってよい時間の長さ。'], ['ヒット / ミス', '控えを使えたことをヒット、使えずに取り直したことをミスと言います。']],
    demo: { entry: 'usable', input: { madeAt: 10, ttl: 5, now: 15 }, code: js`
function usable(input) {
  const expiresAt = input.madeAt + input.ttl;
  const fresh = input.now < expiresAt;
  return fresh;
}`, notes: { 2: '期限は「作った時刻 + ttl」。最後に読んだ時刻から数えると、人気の商品ほど、いつまでも古いままになる。', 3: '期限より前なら使える。ちょうど期限の時刻は、もう使えないので < を使う。', 4: '今回は使えない。作り直して、新しい期限を覚えることになる。' } },
    starter: js`
function replayCache(input) {
  const expires = new Map();
  let hits = 0;
  let misses = 0;
  for (const request of input.requests) {
    if (expires.has(request.key)) {
      hits += 1;
    } else {
      misses += 1;
    }
    expires.set(request.key, request.time + input.ttl);
  }
  return { hits, misses };
}`,
    hints: ['控えがあるかだけを見ていて、期限を見ていません。', 'expires.has(key) && request.time < expires.get(key) なら、控えを使えます。', '期限を書き込むのは、作ったとき（ミスのとき）だけにします。'],
    cases: [['hit', true, { ttl: 10, requests: [{ key: 'p1', time: 0 }, { key: 'p1', time: 5 }, { key: 'p2', time: 6 }] }, { hits: 1, misses: 2 }, null], ['expired', true, { ttl: 10, requests: [{ key: 'p1', time: 0 }, { key: 'p1', time: 10 }] }, { hits: 0, misses: 2 }, '期限の来た控えを使っています。ちょうどの時刻も、期限切れです。'], ['extend', false, { ttl: 10, requests: [{ key: 'p1', time: 0 }, { key: 'p1', time: 8 }, { key: 'p1', time: 12 }] }, { hits: 1, misses: 2 }, '読むたびに、期限を延ばしています。'], ['again', false, { ttl: 10, requests: [{ key: 'p1', time: 0 }, { key: 'p1', time: 10 }, { key: 'p1', time: 19 }, { key: 'p1', time: 20 }] }, { hits: 1, misses: 3 }, '作り直した控えは、作り直した時刻から数えます。'], ['none', false, { ttl: 10, requests: [] }, { hits: 0, misses: 0 }, 'アクセスがないときは、どちらも 0 です。'], ['zero', false, { ttl: 0, requests: [{ key: 'a', time: 1 }, { key: 'a', time: 1 }] }, { hits: 0, misses: 2 }, 'ttl が 0 なら、控えは1度も使えません。']],
  },
];

function equalCalls(seen, { extra }) {
  if (seen.registered.length !== extra.registered.length || seen.registered.some((key, i) => key !== extra.registered[i])) return `注文 API に登録された番号が違います（${seen.registered.join('、') || 'なし'}）。`;
  return seen.calls === extra.calls ? null : `注文 API を ${seen.calls} 回呼んでいます。この場合は ${extra.calls} 回のはずです。`;
}

// 評価に使う形へ直す。
for (const lesson of CODE_LESSONS) {
  if (lesson.cases) lesson.cases = lesson.cases.map(([id, open, input, expected, feedback, extra]) => ({ id, public: open, input, expected, feedback, extra }));
  lesson.guided = (lesson.guided ?? []).map((step, i) => ({ ...step, id: `g${i + 1}`, cases: step.cases.map(([input, expected], n) => ({ id: `例${n + 1}`, public: true, input, expected })) }));
}
export const codeLesson = id => CODE_LESSONS.find(item => item.id === id);

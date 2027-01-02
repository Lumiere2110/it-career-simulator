// DB 業務の導入、実演、練習、振り返り（暫定教材）。実演の表は、提出する業務の表と別にして、答えをそのまま見せない。
//   db 練習用の表  demo { say, sql?, plan? }  guided { prompt, hint, start, expect: 正しい SQL, praise, after?: 変更後に調べる SQL } か { prompt, hint, options }
const BOOKS = `CREATE TABLE books (book_id INTEGER PRIMARY KEY, title TEXT NOT NULL, genre TEXT NOT NULL, price INTEGER NOT NULL);
CREATE TABLE sales (sale_id INTEGER PRIMARY KEY, book_id INTEGER NOT NULL REFERENCES books (book_id), sold_on TEXT NOT NULL, copies INTEGER NOT NULL);
INSERT INTO books VALUES (1, '料理の本', '実用', 1200), (2, '星の図鑑', '科学', 2400), (3, '旅の地図', '実用', 900), (4, '海の図鑑', '科学', 2200);
INSERT INTO sales VALUES (1, 1, '2026-10-03', 2), (2, 1, '2026-10-20', 1), (3, 2, '2026-10-21', 1), (4, 1, '2026-11-02', 3), (5, 3, '2026-11-09', 4);`;
const SEATS = `CREATE TABLE seats (seat_id INTEGER PRIMARY KEY, area TEXT NOT NULL, price INTEGER NOT NULL);
INSERT INTO seats VALUES (1, '前', 5000), (2, '前', 5000), (3, '後', 3000), (4, '後', 3000);`;
const LOG = `CREATE TABLE visits (visit_id INTEGER PRIMARY KEY, page TEXT NOT NULL, visited_on TEXT NOT NULL, seconds INTEGER NOT NULL);
INSERT INTO visits WITH RECURSIVE n (x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < 2000) SELECT x, 'page' || (x % 40), date('2026-01-01', '+' || (x * 11 % 365) || ' days'), x % 300 FROM n;`;
const ask = (prompt, hint, right, rightWhy, ...wrong) => ({ prompt, hint, options: [[right, true, rightWhy], ...wrong.map(([text, why]) => [text, false, why])].sort((a, b) => a[0] < b[0] ? -1 : 1) });
const think = (question, options, right, why) => ({ question, options, right, why });

export const STUDY_DB = {
  'DBE-01': {
    background: ['営業の担当者が、毎月の売上を手で数えている。月ごとの注文件数と売上を、1つの SQL で出せるようにしよう。', '注文と明細は別の表に分かれている。1件の注文に明細が何行もあるので、数え方を間違えると、件数が増えてしまうんだ。'],
    terms: [['集計', 'たくさんの行をまとめて、件数や合計を出すこと。'], ['GROUP BY', 'どの値ごとにまとめるかを決める書き方。'], ['LEFT JOIN', '左の表の行を、相手がいなくても全部残すつなぎ方。'], ['COUNT(DISTINCT 列)', '重なりを除いて数える関数。']],
    db: BOOKS,
    demo: [
      { say: '練習用の書店の表で見せるよ。まず、本と売上をつないで、そのまま眺める。', sql: 'SELECT b.title, s.sale_id, s.copies FROM books b JOIN sales s ON s.book_id = b.book_id;' },
      { say: '料理の本が3行になった。売上が3回あるからだ。ここで COUNT(*) を使うと、本ではなく売上の数になる。', sql: 'SELECT b.genre, COUNT(*) AS row_count, COUNT(DISTINCT b.book_id) AS book_count FROM books b JOIN sales s ON s.book_id = b.book_id GROUP BY b.genre;' },
      { say: '売れていない「海の図鑑」が消えている。LEFT JOIN にすると残る。', sql: 'SELECT b.title, SUM(s.copies) AS copies FROM books b LEFT JOIN sales s ON s.book_id = b.book_id GROUP BY b.book_id, b.title;' },
      { say: '相手がいない行の合計は NULL になる。COALESCE で 0 に置き換えれば、表として読みやすい。', sql: 'SELECT b.title, COALESCE(SUM(s.copies), 0) AS copies FROM books b LEFT JOIN sales s ON s.book_id = b.book_id GROUP BY b.book_id, b.title ORDER BY b.title;' },
    ],
    guided: [
      { prompt: '月ごとの販売冊数を出してください。列は month（YYYY-MM）と copies、月の古い順です。', hint: 'substr(sold_on, 1, 7) で年月を取り出し、GROUP BY でまとめます。', start: 'SELECT sold_on, copies\nFROM sales;', expect: 'SELECT substr(sold_on, 1, 7) AS month, SUM(copies) AS copies FROM sales GROUP BY month ORDER BY month', ordered: true, praise: 'その通り。月ごとにまとまったね。' },
      ask('注文に明細が3行ある。注文の件数を正しく数えるには？', '結合の後は、注文が明細の数だけ増えています。', 'COUNT(DISTINCT 注文の番号)', '重なりを除けば、注文は1件と数えられる。', ['COUNT(*)', '結合した後の行を数えるので、3件になってしまうよ。'], ['SUM(注文の番号)', '番号を足しても、件数にはならないよ。']),
    ],
    reflection: think('明細のない注文が、集計から消えていた。原因として考えられるのは？', ['INNER JOIN でつないだので、相手のいない行が外れた', 'ORDER BY を書かなかった', '列に別名を付けた'], 0, '相手のいない行を残したいときは、LEFT JOIN を使います。'),
  },
  'DBE-02': {
    background: ['営業から、しばらく買っていないお客さまに案内を送りたいと頼まれた。', '「ある」ものを探すのは簡単だが、「ない」ものを探すには、少し考え方が要る。送ってはいけない人が混ざらないように、条件も1つずつ確かめよう。'],
    terms: [['NOT EXISTS', '「当てはまる行が1つもない」ことを調べる書き方。'], ['IS NULL', '値が入っていないことを調べる書き方。= NULL とは書けません。'], ['ON と WHERE', 'ON はつなぐときの条件、WHERE はつないだ後に残す条件。']],
    db: BOOKS,
    demo: [
      { say: '11月に売れなかった本を探す。まず、11月の売上だけをつなぐ。条件は ON に書く。', sql: "SELECT b.title, s.sale_id FROM books b LEFT JOIN sales s ON s.book_id = b.book_id AND s.sold_on BETWEEN '2026-11-01' AND '2026-11-30';" },
      { say: '相手がいない行は sale_id が NULL だ。その行だけを残す。', sql: "SELECT b.title FROM books b LEFT JOIN sales s ON s.book_id = b.book_id AND s.sold_on BETWEEN '2026-11-01' AND '2026-11-30' WHERE s.sale_id IS NULL;" },
      { say: 'よくある失敗。日付の条件を WHERE に書くと、売れなかった本まで消えてしまう。', sql: "SELECT b.title FROM books b LEFT JOIN sales s ON s.book_id = b.book_id WHERE s.sold_on BETWEEN '2026-11-01' AND '2026-11-30' AND s.sale_id IS NULL;" },
      { say: 'NOT EXISTS なら、「11月の売上が存在しない本」と、言葉の通りに書ける。', sql: "SELECT b.title FROM books b WHERE NOT EXISTS (SELECT 1 FROM sales s WHERE s.book_id = b.book_id AND s.sold_on BETWEEN '2026-11-01' AND '2026-11-30');" },
    ],
    guided: [
      { prompt: '一度も売れていない本の title を出してください。', hint: 'NOT EXISTS か、LEFT JOIN と IS NULL を使います。日付の条件は要りません。', start: 'SELECT title\nFROM books;', expect: 'SELECT title FROM books b WHERE NOT EXISTS (SELECT 1 FROM sales s WHERE s.book_id = b.book_id)', praise: '海の図鑑だけが残ったね。' },
      ask('NOT IN (…) の中に NULL が1つ混ざっていると、どうなる？', 'NULL と比べた結果は、「違う」ではなく「分からない」です。', '結果が0行になる', '分からないものは残らない。だから NOT EXISTS の方が安全だ。', ['NULL だけが無視される', '無視はされず、全体が「分からない」になるよ。'], ['エラーになる', 'エラーは出ない。だから気付きにくいんだ。']),
    ],
    reflection: think('案内の対象から、退会したお客さまを除き忘れた。次から防ぐには？', ['依頼の条件を1つずつ書き出し、条件ごとに当てはまる例と当てはまらない例を確かめる', '結果の件数だけを見る', '急いで送る'], 0, '件数がそれらしくても、中身が違うことがあります。条件ごとに例を見ます。'),
  },
  'DBE-03': {
    background: ['取引先から、会員のデータが届いた。このまま本番に入れると、後で直すのが大変だ。', '入れる前に、重複、空欄、ありえない値を調べて、報告しよう。この段階では、データを直さない。'],
    terms: [['データ品質', 'データが、使う目的に足りる正しさを持っているか。'], ['HAVING', 'まとめた後の件数や合計で絞る書き方。'], ['trim と lower', 'trim は前後の空白を取り、lower は小文字にそろえる関数。'], ['COALESCE', 'NULL のときに、代わりの値を使う関数。']],
    db: "CREATE TABLE tags (tag_id INTEGER PRIMARY KEY, label TEXT, color TEXT);\nINSERT INTO tags VALUES (1, 'Red', '赤'), (2, ' red', '赤'), (3, 'Blue', NULL), (4, 'green', ' '), (5, NULL, '黄');",
    demo: [
      { say: '見た目の近い値を、そのまま数えてみる。', sql: 'SELECT label, count(*) AS row_count FROM tags GROUP BY label;' },
      { say: 'Red と、空白の付いた red が別になっている。空白を取り、小文字にそろえてから数える。', sql: 'SELECT lower(trim(label)) AS label, count(*) AS row_count FROM tags GROUP BY 1;' },
      { say: '2行以上あるものだけを残す。まとめた後の条件なので HAVING を使う。', sql: 'SELECT lower(trim(label)) AS label, count(*) AS row_count FROM tags GROUP BY 1 HAVING count(*) > 1;' },
      { say: '空欄は、NULL、空の文字、空白だけの文字の3通りがある。COALESCE と trim で、まとめて調べる。', sql: "SELECT tag_id FROM tags WHERE coalesce(trim(color), '') = '' ORDER BY tag_id;" },
    ],
    guided: [
      { prompt: 'label が空欄（NULL か、空白だけ）の行の tag_id を出してください。', hint: "coalesce(trim(label), '') = '' と書きます。", start: 'SELECT tag_id\nFROM tags;', expect: "SELECT tag_id FROM tags WHERE coalesce(trim(label), '') = ''", praise: 'NULL の行を見つけられたね。' },
      ask('「2行以上ある値だけ」を残す条件は、どこに書く？', '件数は、まとめた後に決まります。', 'HAVING', 'まとめた結果を絞るのが HAVING だ。', ['WHERE', 'WHERE はまとめる前の行を選ぶので、件数はまだ分からないよ。'], ['ORDER BY', '並べ替えるだけで、絞り込みはしないよ。']),
    ],
    reflection: think('不正な行を見つけた。最初にすることは？', ['条件と件数と行の番号を、届けた相手に報告する', '自分の判断で値を書き換える', 'その行を黙って消す'], 0, '正しい値は、データの持ち主にしか分かりません。まず報告して、直し方を決めます。'),
  },
  'DBE-04': {
    background: ['注文、お客さま、商品が、1つの大きな表に入っている。お客さまの名前が変わると、何百行も直さなければならない。', '同じことを1か所だけに書くように、表を分ける。これを正規化と呼ぶ。表どうしの関係は ER 図で確かめられる。'],
    terms: [['正規化', '同じ情報を何度も書かないように、表を分けること。'], ['主キー', '行を1つに決める列。重ならず、空にもなりません。'], ['外部キー', 'ほかの表の主キーを指す列。存在しない相手は指せません。'], ['ER 図', '表と、そのつながりを描いた図。']],
    db: "CREATE TABLE lessons_flat (lesson_id INTEGER PRIMARY KEY, day TEXT NOT NULL, teacher_code TEXT NOT NULL, teacher_name TEXT NOT NULL);\nINSERT INTO lessons_flat VALUES (1, '月', 'T1', '林'), (2, '火', 'T1', '林'), (3, '火', 'T2', '森');",
    demo: [
      { say: '時間割の表だ。先生の名前が、授業の数だけ書かれている。', sql: 'SELECT * FROM lessons_flat;' },
      { say: '先生だけの表を作る。teacher_code が決まれば名前が決まるので、それを主キーにする。', sql: 'CREATE TABLE teachers (teacher_code TEXT PRIMARY KEY, name TEXT NOT NULL);' },
      { say: 'DISTINCT で重なりを除いて、データを移す。', sql: 'INSERT INTO teachers SELECT DISTINCT teacher_code, teacher_name FROM lessons_flat; SELECT * FROM teachers;' },
      { say: '授業の表は、先生の名前の代わりにコードだけを持つ。REFERENCES で、存在しない先生を指せなくする。', sql: 'CREATE TABLE lessons (lesson_id INTEGER PRIMARY KEY, day TEXT NOT NULL, teacher_code TEXT NOT NULL REFERENCES teachers (teacher_code)); INSERT INTO lessons SELECT lesson_id, day, teacher_code FROM lessons_flat;' },
      { say: '分けても、つなげば元の形で読める。何も失っていないことを、必ず確かめる。', sql: 'SELECT l.lesson_id, l.day, t.name FROM lessons l JOIN teachers t USING (teacher_code) ORDER BY l.lesson_id;' },
    ],
    guided: [
      { prompt: '先生の表 teachers（teacher_code が主キー、name が必須）を作り、重なりを除いてデータを移してください。', hint: 'CREATE TABLE の後に、INSERT INTO teachers SELECT DISTINCT … を書きます。', start: 'CREATE TABLE teachers (\n  \n);\n', expect: 'CREATE TABLE teachers (teacher_code TEXT PRIMARY KEY, name TEXT NOT NULL); INSERT INTO teachers SELECT DISTINCT teacher_code, teacher_name FROM lessons_flat', after: 'SELECT teacher_code, name FROM teachers ORDER BY teacher_code', praise: '2人の先生が、1行ずつになったね。' },
      ask('表を作る順番は？', '外部キーが指す相手は、先に存在している必要があります。', '参照される表を先に作る', '先生がいなければ、授業から指せない。', ['参照する表を先に作る', '指す相手がまだないので、データを入れられないよ。'], ['どちらでもよい', 'データを入れる段階で、順番が問題になるよ。']),
    ],
    reflection: think('同じ名前の別のお客さまがいた。つなぐ列に使うべきなのは？', ['名前', '重ならないと決めた列（メールアドレスや番号）', '注文日'], 1, '名前は重なります。1人に決まる列でつなぎます。'),
  },
  'DBE-05': {
    background: ['図書の貸出システムを、新しく作る。アプリに不具合があっても、おかしなデータが入らない表にしたい。', 'アプリだけで守っていると、別のアプリや手作業から、間違った値が入る。最後の守りは、データベースの制約だ。'],
    terms: [['DDL', '表を作る・変えるための SQL。'], ['制約', '入れてよい値の決まり。破る操作は、データベースが断ります。'], ['CHECK', '値の範囲や、列どうしの関係を決める制約。'], ['ON DELETE', '参照されている行を消そうとしたときの動きを決める書き方。']],
    db: SEATS,
    demo: [
      { say: '制約のない表では、マイナスの値段も入ってしまう。', sql: "INSERT INTO seats VALUES (5, '後', -100); SELECT * FROM seats WHERE price < 0;" },
      { say: '予約の表を、制約を付けて作る。人数は1以上、同じ席の予約は1つだけにする。', sql: 'CREATE TABLE bookings (booking_id INTEGER PRIMARY KEY, seat_id INTEGER NOT NULL UNIQUE REFERENCES seats (seat_id), people INTEGER NOT NULL CHECK (people >= 1));' },
      { say: '正しい値は入る。', sql: 'INSERT INTO bookings VALUES (1, 1, 2); SELECT * FROM bookings;' },
      { say: '人数0は断られる。この「断られること」まで試して、初めて制約を確かめたと言える。', sql: 'INSERT INTO bookings VALUES (2, 2, 0);', fails: true },
      { say: '予約のある席は消せない。記録を守れている。', sql: 'DELETE FROM seats WHERE seat_id = 1;', fails: true },
    ],
    guided: [
      { prompt: '表 plans を作ってください。plan_id（整数・主キー）、name（必須・重複禁止）、price（整数・必須・0 以上）。その後、(1, \'基本\', 0) を入れます。', hint: 'name TEXT NOT NULL UNIQUE、price INTEGER NOT NULL CHECK (price >= 0) と書きます。', start: "CREATE TABLE plans (\n  plan_id INTEGER PRIMARY KEY\n);\nINSERT INTO plans VALUES (1, '基本', 0);", expect: "CREATE TABLE plans (plan_id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, price INTEGER NOT NULL CHECK (price >= 0)); INSERT INTO plans VALUES (1, '基本', 0)", after: 'SELECT * FROM plans', refuses: ["INSERT INTO plans VALUES (2, '基本', 1)", "INSERT INTO plans VALUES (2, '追加', -1)", 'INSERT INTO plans VALUES (2, NULL, 1)', "INSERT INTO plans VALUES (2, '追加', NULL)"], praise: '入れてよい値は入り、いけない値は断られる表になったね。' },
      ask('貸出の記録がある会員を、消せないようにしたい。', '記録まで一緒に消えると困ります。', '外部キーを付け、削除を拒否する', '相手が参照されている間は、消せなくなる。', ['ON DELETE CASCADE を付ける', '貸出の記録も一緒に消えてしまうよ。'], ['アプリの画面から削除ボタンを消す', 'ほかの方法で消されたときに守れないよ。']),
    ],
    reflection: think('制約を確かめるテストで、抜けやすいのは？', ['正しい値が入ること', '間違った値が断られること', '表の名前'], 1, '正しい値だけを試すと、制約がなくても合格してしまいます。'),
  },
  'DBE-06': {
    background: ['支店ごとの売上の動きを、表にしてほしいと頼まれた。順位、累計、前の月との差を、1つの表に並べる。', '行をまとめずに、ほかの行と比べた値を付けたい。そのための道具がウィンドウ関数だ。'],
    terms: [['ウィンドウ関数', '行を残したまま、ほかの行と合わせて計算する関数。'], ['OVER', 'どの範囲の行で計算するかを書く場所。'], ['PARTITION BY', '計算を区切る単位。支店ごと、月ごとなど。'], ['LAG', '1つ前の行の値を取る関数。']],
    db: "CREATE TABLE steps (person TEXT NOT NULL, day INTEGER NOT NULL, walked INTEGER NOT NULL, PRIMARY KEY (person, day));\nINSERT INTO steps VALUES ('青木', 1, 5000), ('青木', 2, 7000), ('青木', 3, 6000), ('井上', 1, 8000), ('井上', 2, 7000), ('井上', 3, 9000);",
    demo: [
      { say: '歩数の記録だ。GROUP BY を使うと、行がまとまって日ごとの記録が消える。', sql: 'SELECT person, SUM(walked) AS total FROM steps GROUP BY person;' },
      { say: 'OVER を付けると、行を残したまま合計を並べられる。', sql: 'SELECT person, day, walked, SUM(walked) OVER (PARTITION BY person) AS total FROM steps;' },
      { say: 'OVER の中に ORDER BY を足すと、その行までの累計になる。', sql: 'SELECT person, day, walked, SUM(walked) OVER (PARTITION BY person ORDER BY day) AS running FROM steps;' },
      { say: '順位は、比べたい集まりで区切る。ここでは日ごとだ。同じ値は同じ順位になる。', sql: 'SELECT person, day, walked, RANK() OVER (PARTITION BY day ORDER BY walked DESC) AS day_rank FROM steps ORDER BY day, day_rank;' },
    ],
    guided: [
      { prompt: 'person、day、walked と、その人の前の日との差 difference を出してください。最初の日は NULL です。', hint: 'walked - LAG(walked) OVER (PARTITION BY person ORDER BY day) と書きます。', start: 'SELECT person, day, walked\nFROM steps;', expect: 'SELECT person, day, walked, walked - LAG(walked) OVER (PARTITION BY person ORDER BY day) AS difference FROM steps', praise: '人が変わると、差も最初から数え直しているね。' },
      ask('同じ売上が2つあるとき、次の順位を1つ飛ばす関数は？', '1位、1位、3位 となる順位です。', 'RANK', '同じ順位の分だけ、次が飛ぶ。', ['DENSE_RANK', '1位、1位、2位 と、飛ばさずに続くよ。'], ['ROW_NUMBER', '同じ値でも、別の番号が付くよ。']),
    ],
    reflection: think('LAG に ORDER BY を付け忘れた。何が問題？', ['「前の行」が決まらず、たまたま正しく見えても保証がない', '計算が遅くなるだけ', '必ずエラーになる'], 0, '並び順を書かないと、どの行が前になるかは決まっていません。'),
  },
  'DBE-07': {
    background: ['クーポンの設定を間違えて、割引額が2倍で登録されてしまった。本番のデータを、手で直すことになった。', '本番の変更は、やり直しの準備をしてから行う。数える、取引を始める、変える、確かめる、確定する。この順番を、体で覚えよう。'],
    terms: [['取引（トランザクション）', 'いくつかの変更を、全部成功か、全部なかったことにするまとまり。'], ['COMMIT', '変更を確定すること。この後は取り消せません。'], ['ROLLBACK', '確定する前の変更を、全部取り消すこと。'], ['べき等', '何度実行しても、結果が同じになること。']],
    db: SEATS,
    demo: [
      { say: '後ろの席を 3000 円から 2800 円にする。まず、同じ条件で SELECT して、対象を数える。', sql: "SELECT * FROM seats WHERE area = '後';" },
      { say: '2行だ。取引を始めて、変更する。まだ確定はしていない。', sql: "BEGIN; UPDATE seats SET price = 2800 WHERE area = '後';" },
      { say: '確定の前に、変わった行を見る。前の席が変わっていないことも確かめる。', sql: 'SELECT * FROM seats;' },
      { say: 'もし WHERE を書き忘れたら、全部の行が変わる。取引の中なら、まだ戻せる。', sql: 'UPDATE seats SET price = 2800; SELECT * FROM seats; ROLLBACK;' },
      { say: '全部の変更が取り消された。正しい条件でやり直して、確かめてから COMMIT する。', sql: "BEGIN; UPDATE seats SET price = 2800 WHERE area = '後'; SELECT * FROM seats; COMMIT;" },
    ],
    guided: [
      { prompt: '取引の中で、前の席（area が 前）の price を 5500 にして、SELECT で確かめてから確定してください。', hint: 'BEGIN; UPDATE … WHERE …; SELECT …; COMMIT; の順です。', start: "-- まず対象を確かめる\nSELECT * FROM seats WHERE area = '前';", expect: "BEGIN; UPDATE seats SET price = 5500 WHERE area = '前'; SELECT * FROM seats; COMMIT;", after: 'SELECT seat_id, area, price FROM seats ORDER BY seat_id', uses: ['BEGIN', 'SELECT', 'COMMIT'], praise: '数える、変える、確かめる、確定する、がそろったね。' },
      ask('「今の割引額を半分にする」SQL を、もう一度実行してしまった。どうなる？', '半分の半分は、いくらですか。', '4分の1になり、また間違った値になる', 'だから、元の小計から計算し直す。何度動かしても同じ結果になる。', ['何も変わらない', '今の値を使うので、もう一度半分になるよ。'], ['自動で断られる', 'データベースは、意図までは分からないよ。']),
    ],
    reflection: think('更新した行数が、先に数えた件数より多かった。最初にすることは？', ['ROLLBACK して、条件を見直す', 'COMMIT してから調べる', 'もう一度 UPDATE する'], 0, '確定する前なら、全部なかったことにできます。'),
  },
  'DBE-09': {
    background: ['会員が退会すると、行を消していた。ところが、消すと貸出の履歴も残せない。', '行は残し、「退会した」という印を付ける方式に変えよう。使う側が印を見忘れないように、VIEW も用意する。'],
    terms: [['論理削除', '行を消さずに、消したことを示す印を付ける方法。'], ['VIEW', '検索に名前を付けて、表のように使えるようにしたもの。'], ['条件付きの索引', '決めた条件に当てはまる行だけを対象にする索引。一部の行だけの重複を防げます。']],
    db: "CREATE TABLE rooms (room_id INTEGER PRIMARY KEY, name TEXT NOT NULL);\nCREATE UNIQUE INDEX rooms_name ON rooms (name);\nINSERT INTO rooms VALUES (1, '会議室A'), (2, '会議室B');",
    demo: [
      { say: '会議室の表に、使わなくなった日を入れる列を足す。今ある行は NULL になる。', sql: 'ALTER TABLE rooms ADD COLUMN closed_on TEXT; SELECT * FROM rooms;' },
      { say: '会議室Bを閉じる。行は消さず、印だけを付ける。', sql: "UPDATE rooms SET closed_on = '2026-12-01' WHERE name = '会議室B'; SELECT * FROM rooms;" },
      { say: '使える部屋だけを見せる VIEW を作る。使う側は、印のことを知らなくてよい。', sql: 'CREATE VIEW open_rooms AS SELECT room_id, name FROM rooms WHERE closed_on IS NULL; SELECT * FROM open_rooms;' },
      { say: '今の索引では、同じ名前の部屋をもう一度作れない。', sql: "INSERT INTO rooms (name) VALUES ('会議室B');", fails: true },
      { say: '使っている部屋だけを対象にした索引に替えると、作り直せる。', sql: "DROP INDEX rooms_name; CREATE UNIQUE INDEX open_rooms_name ON rooms (name) WHERE closed_on IS NULL; INSERT INTO rooms (name) VALUES ('会議室B'); SELECT * FROM rooms;" },
    ],
    guided: [
      { prompt: 'rooms に列 closed_on（文字列）を足し、closed_on が空の部屋だけを見せる VIEW open_rooms（列は room_id と name）を作ってください。', hint: 'ALTER TABLE rooms ADD COLUMN … の後に、CREATE VIEW open_rooms AS SELECT … を書きます。', start: 'ALTER TABLE rooms ADD COLUMN ;\n', expect: 'ALTER TABLE rooms ADD COLUMN closed_on TEXT; CREATE VIEW open_rooms AS SELECT room_id, name FROM rooms WHERE closed_on IS NULL', before: "UPDATE rooms SET closed_on = '2026-12-01' WHERE room_id = 1", after: 'SELECT * FROM open_rooms', praise: '閉じた部屋が、VIEW から外れるようになったね。' },
      ask('VIEW の中身は、いつ決まる？', '表に新しい行が入った後に、VIEW を読むとどうなるでしょう。', '読むたびに、今の表から作られる', 'だから、いつも新しい内容が見える。', ['作ったときに固定される', '固定されるのは、表に写しを作ったときだよ。'], ['1日に1回', '時刻は関係ないよ。']),
    ],
    reflection: think('論理削除で、気を付けることは？', ['検索するたびに、消した行を除く条件を忘れないようにする', '表の名前を短くする', 'バックアップが要らなくなる'], 0, 'VIEW を使うと、条件の書き忘れを防げます。'),
  },
  'DBE-10': {
    background: ['注文が増えて、画面が遅くなった。まず、データベースがどんな手順でデータを読んでいるかを調べる。', '原因が分からないまま索引を増やすと、登録が遅くなることもある。調べてから直そう。'],
    terms: [['索引（インデックス）', '本の索引と同じで、必要な行をすぐ見つけるための目次。'], ['実行計画', 'データベースが、どの順番で、何を使ってデータを読むかの予定。'], ['SCAN と SEARCH', 'SCAN は全部の行を読むこと、SEARCH は必要な行だけを探すこと。']],
    db: LOG,
    demo: [
      { say: '2000 行の閲覧記録から、1つのページの記録を探す。EXPLAIN QUERY PLAN で手順を見る。', sql: "EXPLAIN QUERY PLAN SELECT * FROM visits WHERE page = 'page7';" },
      { say: 'SCAN は全部の行を読む、という意味だ。page に索引を作る。', sql: "CREATE INDEX visits_page ON visits (page); EXPLAIN QUERY PLAN SELECT * FROM visits WHERE page = 'page7';" },
      { say: 'SEARCH に変わった。次は日付の順に並べたい。TEMP B-TREE は、並べ替えの作業が別に要る印だ。', sql: "EXPLAIN QUERY PLAN SELECT * FROM visits WHERE page = 'page7' ORDER BY visited_on;" },
      { say: '「絞る列、並べる列」の順に2列の索引を作ると、並べ替えも要らなくなる。', sql: "DROP INDEX visits_page; CREATE INDEX visits_page_day ON visits (page, visited_on); EXPLAIN QUERY PLAN SELECT * FROM visits WHERE page = 'page7' ORDER BY visited_on;" },
      { say: '列を関数に入れると、索引があっても全部を読む。', sql: "EXPLAIN QUERY PLAN SELECT * FROM visits WHERE lower(page) = 'page7';" },
    ],
    guided: [
      { prompt: 'visited_on で絞る検索が速くなるように、visited_on の索引を作ってください。', hint: 'CREATE INDEX 名前 ON visits (visited_on); と書きます。', start: 'CREATE INDEX ', expect: 'CREATE INDEX visits_day ON visits (visited_on)', after: "SELECT CASE WHEN count(*) > 0 THEN '索引あり' ELSE '索引なし' END AS state FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'visits' AND replace(sql, ' ', '') LIKE '%(visited_on)%'", praise: 'これで、日付で絞る検索が SEARCH になるよ。' },
      ask("2026年10月だけを、索引を使って絞る書き方は？", '列を、そのままの形で比べます。', "visited_on >= '2026-10-01' AND visited_on < '2026-11-01'", '列をそのまま比べているので、索引の範囲を使える。', ["substr(visited_on, 1, 7) = '2026-10'", '列を関数に入れると、索引を使えないよ。'], ["visited_on LIKE '%2026-10%'", '先頭が % だと、索引のどこから読むか決められないよ。']),
    ],
    reflection: think('索引を増やしすぎると、どうなる？', ['検索がすべて速くなる', '登録や更新のたびに索引も直すので、遅くなる', '何も変わらない'], 1, '索引は、使う検索に合わせて必要な分だけ作ります。'),
  },
  'DBE-11': {
    background: ['送金の処理が、ときどき片方だけ失敗する。記録には deadlock detected と書かれている。', '2つの処理が、お互いの終わりを待って、どちらも進めなくなる状態だ。順番をそろえれば防げる。'],
    terms: [['ロック', '変更している行を、ほかの取引が同時に変えられないようにする仕組み。'], ['デッドロック', '2つの取引が、お互いのロックが外れるのを待ち続けること。'], ['FOR UPDATE', 'これから変える行を、先にロックする書き方。']],
    demo: [
      { say: '取引 a が口座1、取引 b が口座2を変える。ここまでは、どちらも進める。', show: 'a: 口座1をロック\nb: 口座2をロック' },
      { say: '次に a が口座2、b が口座1を変えようとする。相手が持っているので、待つ。', show: 'a: 口座2を待つ（b が持っている）\nb: 口座1を待つ（a が持っている）\n→ どちらも進めない' },
      { say: '両方が、口座1から順に取ることにする。b は最初の1つ目で待つ。', show: 'a: 口座1をロック\nb: 口座1を待つ\na: 口座2をロック → COMMIT\nb: 口座1をロック → 口座2をロック → COMMIT' },
      { say: '待つことはあっても、待ち合いにはならない。どの処理でも、同じ順番を守ることが大切だ。', show: '決まり: 口座番号の小さい順にロックする' },
    ],
    guided: [
      ask('2つの処理が、同じ2つの行を変える。デッドロックを防ぐ方法は？', '待ち合いは、取る順番が逆のときに起こります。', 'どちらの処理も、同じ順番で行を変える', '先に取った方が、最後まで進める。', ['片方の処理を2回実行する', '待ち合いは、まだ起こるよ。'], ['取引をやめて、1つずつ確定する', '途中で失敗すると、お金が片方だけ動いてしまうよ。']),
      ask('送金の2つの UPDATE を、別々の取引に分けてもよい？', '1つ目の後で止まったら、お金はどこにありますか。', 'いけない。途中で止まると、合計が合わなくなる', '1つの取引にまとめることは、変えてはいけない約束だ。', ['よい。その方が速い', '速くても、お金が消えては困るよ。']),
    ],
    reflection: think('順番をそろえても、まだ起こることは？', ['片方が、もう片方の終わりを待つこと', 'お互いに待ち続けること', 'お金が消えること'], 0, '短い待ちは正常です。待ち合いだけを防ぎます。'),
  },
  'DBE-12': {
    background: ['値段の列が文字になっていて、計算ができない。数の列に変えたいが、お店は24時間動いている。', '「広げる、埋める、縮める」の3段階に分けると、新旧どちらのアプリも止めずに変えられる。'],
    terms: [['スキーマ移行', '動いているシステムの、表の形を変えること。'], ['広げる（expand）', '新しい列を足すこと。今のアプリはそのまま動きます。'], ['埋める（backfill）', '古い形のデータから、新しい列の値を作ること。'], ['縮める（contract）', '誰も使わなくなった列を外すこと。']],
    db: "CREATE TABLE trips (trip_id INTEGER PRIMARY KEY, distance_text TEXT NOT NULL);\nINSERT INTO trips VALUES (1, '12km'), (2, '8km');",
    demo: [
      { say: '距離が文字で入っている。まず、数の列を足す。今のアプリは新しい列を知らないので、空でもよい形にする。', sql: 'ALTER TABLE trips ADD COLUMN distance_km INTEGER; SELECT * FROM trips;' },
      { say: '今のアプリの登録も、そのまま動く。', sql: "INSERT INTO trips (distance_text) VALUES ('20km'); SELECT * FROM trips;" },
      { say: '空の行だけを埋める。条件を付ければ、途中で止まっても、もう一度動かせる。', sql: "UPDATE trips SET distance_km = CAST(replace(distance_text, 'km', '') AS INTEGER) WHERE distance_km IS NULL; SELECT * FROM trips;" },
      { say: '最後に、必須の条件を付けた新しい表へ移して、古い列をなくす。1つの取引で行う。', sql: 'BEGIN; CREATE TABLE trips_new (trip_id INTEGER PRIMARY KEY, distance_km INTEGER NOT NULL CHECK (distance_km >= 0)); INSERT INTO trips_new SELECT trip_id, distance_km FROM trips; DROP TABLE trips; ALTER TABLE trips_new RENAME TO trips; COMMIT; SELECT * FROM trips;' },
    ],
    guided: [
      { prompt: 'trips に distance_km（整数）を足し、distance_text から数にして埋めてください。', hint: "CAST(replace(distance_text, 'km', '') AS INTEGER) で数になります。", start: 'ALTER TABLE trips ADD COLUMN distance_km INTEGER;\nUPDATE trips SET distance_km = ;', expect: "ALTER TABLE trips ADD COLUMN distance_km INTEGER; UPDATE trips SET distance_km = CAST(replace(distance_text, 'km', '') AS INTEGER)", after: 'SELECT trip_id, distance_km FROM trips ORDER BY trip_id', praise: '数として計算できるようになったね。' },
      ask('新しい列を、最初から必須（NOT NULL）にするとどうなる？', 'まだ新しい列を知らないアプリが動いています。', '今のアプリの登録が失敗する', 'だから、全部埋まってから必須にする。', ['自動で値が入る', '既定値がなければ、入らないよ。'], ['何も困らない', '今のアプリは、その列に値を入れてくれないよ。']),
    ],
    reflection: think('3段階に分ける、いちばんの利点は？', ['どの段階でも、動いているアプリを止めず、前に戻れる', 'SQL が短くなる', 'バックアップが要らない'], 0, '一度に変えると、入れ替え中のアプリのどちらかが止まります。'),
  },
  'DBE-13': {
    background: ['誤った一括削除で、注文が消えた。控えは夜中のもの。その後の正しい注文まで失うわけにはいかない。', '控えに、変更の記録を順に重ねると、削除の直前の状態を作れる。本番の表はまだ触らず、別の表に復旧しよう。'],
    terms: [['バックアップ', 'ある時点のデータの控え。'], ['変更の記録', 'いつ、どの行を、どう変えたかの履歴。'], ['時点復旧', '控えに記録を重ねて、決めた時刻の状態を作ること。']],
    db: "CREATE TABLE notes_backup (note_id INTEGER PRIMARY KEY, body TEXT NOT NULL);\nINSERT INTO notes_backup VALUES (1, 'りんご'), (2, 'みかん'), (3, 'なし');\nCREATE TABLE notes_log (seq INTEGER PRIMARY KEY, at TEXT NOT NULL, op TEXT NOT NULL, note_id INTEGER NOT NULL, body TEXT);\nINSERT INTO notes_log VALUES (1, '09:00', 'U', 1, '青りんご'), (2, '09:30', 'D', 2, NULL), (3, '10:00', 'I', 4, 'もも'), (4, '10:30', 'U', 1, '赤りんご'), (5, '11:00', 'D', 3, NULL);",
    demo: [
      { say: 'メモの控えと、その後の変更の記録だ。11:00 の削除が誤りだったとする。', sql: 'SELECT * FROM notes_backup; SELECT * FROM notes_log ORDER BY seq;' },
      { say: '11:00 より前の記録だけを使う。メモごとに、最後の記録を探す。', sql: "SELECT note_id, max(seq) AS seq FROM notes_log WHERE at < '11:00' GROUP BY note_id;" },
      { say: '最後の記録が D（削除）でなければ、その内容が最新だ。', sql: "SELECT l.note_id, l.body FROM notes_log l JOIN (SELECT note_id, max(seq) AS seq FROM notes_log WHERE at < '11:00' GROUP BY note_id) last USING (note_id, seq) WHERE l.op <> 'D';" },
      { say: '記録のないメモは、控えのまま使う。この2つを合わせると、直前の状態になる。', sql: "SELECT b.note_id, b.body FROM notes_backup b WHERE NOT EXISTS (SELECT 1 FROM notes_log l WHERE l.note_id = b.note_id AND l.at < '11:00');" },
    ],
    guided: [
      { prompt: '10:30 より前の記録だけを使い、note_id ごとの最後の seq を出してください。列は note_id と seq です。', hint: "WHERE at < '10:30' で絞ってから、max(seq) を GROUP BY note_id で求めます。", start: 'SELECT note_id, seq\nFROM notes_log;', expect: "SELECT note_id, max(seq) AS seq FROM notes_log WHERE at < '10:30' GROUP BY note_id", praise: '時刻の境目を、正しく外せているね。' },
      ask('復旧した内容を、すぐに本番の表へ上書きしてもよい？', '事故の後にも、正しい注文が入っています。', 'いけない。別の表に作り、今の表と比べてから決める', '事故の後の正しい変更を、消さずに済む。', ['よい。早い方がよい', '事故の後の注文が消えてしまうよ。']),
    ],
    reflection: think('時刻が同じ記録が2つあった。順番を決めるのは？', ['変更の番号（seq）', '行の長さ', '表示された順'], 0, '時刻だけでは順番が決まりません。必ず増える番号で並べます。'),
  },
  'DBE-14': {
    background: ['分析の担当者が、お客さまのデータを使いたいと言っている。けれど、名前や電話番号は見せてはいけない。', '必要な形にだけ変えた VIEW を渡せば、元のデータを写さずに済む。'],
    terms: [['個人情報', '1人の人を特定できる情報。名前、メールアドレス、電話番号など。'], ['マスキング', '一部を * などに置き換えて、元の値を分からなくすること。'], ['substr と instr', 'substr は文字の一部を取り出し、instr は文字の位置を探す関数。'], ['||', '文字をつなぐ記号。']],
    db: "CREATE TABLE guests (guest_id INTEGER PRIMARY KEY, card_no TEXT, stayed_on TEXT NOT NULL);\nINSERT INTO guests VALUES (1, 'AB-123456', '2026-10-03'), (2, NULL, '2026-11-20');",
    demo: [
      { say: '宿泊の記録だ。カードの番号は、末尾の2文字だけを残したい。', sql: 'SELECT guest_id, card_no FROM guests;' },
      { say: 'substr の開始を負の数にすると、末尾から数える。', sql: 'SELECT guest_id, substr(card_no, -2) AS tail FROM guests;' },
      { say: '|| で *** とつなぐ。元が NULL なら、つないだ結果も NULL のままになる。', sql: "SELECT guest_id, '***' || substr(card_no, -2) AS card_masked FROM guests;" },
      { say: 'VIEW にして渡す。後から増えた行も、自動で隠された形で見える。', sql: "CREATE VIEW guests_masked AS SELECT guest_id, '***' || substr(card_no, -2) AS card_masked, substr(stayed_on, 1, 7) AS month FROM guests; INSERT INTO guests VALUES (3, 'CD-777788', '2026-12-01'); SELECT * FROM guests_masked;" },
    ],
    guided: [
      { prompt: 'VIEW guests_masked を作ってください。列は guest_id と card_masked（先頭の2文字と ***。AB-123456 なら AB***）です。', hint: "substr(card_no, 1, 2) || '***' と書きます。", start: 'CREATE VIEW guests_masked AS\nSELECT guest_id\nFROM guests;', expect: "CREATE VIEW guests_masked AS SELECT guest_id, substr(card_no, 1, 2) || '***' AS card_masked FROM guests", after: 'SELECT * FROM guests_masked ORDER BY guest_id', praise: '番号を見せずに、種類だけが分かるね。' },
      ask('名前を消せば、個人情報ではなくなる？', '生年月日、住所、電話番号を組み合わせると、何が分かるでしょう。', 'ならないことがある。ほかの列の組み合わせで、人が分かる', 'だから、分析に要る列だけを渡す。', ['必ずなくなる', '残った列の組み合わせで、特定できることがあるよ。']),
    ],
    reflection: think('分析の担当者に渡す範囲の決め方は？', ['目的に必要な列だけを渡す', '頼まれそうな列も、先に全部渡す', '表をそのまま渡す'], 0, '渡さなかった情報は、漏れることもありません。'),
  },
  'DBE-15': {
    background: ['問い合わせの画面が、全体に遅いという。原因は1つとは限らない。', '実行計画と索引の一覧を見て、読み方、並べ替え、要らない索引を、まとめて整理しよう。'],
    terms: [['ボトルネック', '全体の速さを決めている、いちばん遅い所。'], ['重複した索引', 'ほかの索引で代わりができる索引。登録を遅くするだけになります。'], ['複合索引', '2つ以上の列で作る索引。左の列から順に使われます。']],
    db: LOG + "\nCREATE INDEX visits_page ON visits (page);\nCREATE INDEX visits_page_copy ON visits (page);",
    demo: [
      { say: 'まず、今ある索引を調べる。', sql: "SELECT name, sql FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'visits';" },
      { say: '同じ列の索引が2つある。片方は、登録を遅くするだけだ。', sql: 'DROP INDEX visits_page_copy;' },
      { say: 'ページで絞って日付順に並べる検索は、並べ替えが別に起きている。', sql: "EXPLAIN QUERY PLAN SELECT * FROM visits WHERE page = 'page3' ORDER BY visited_on;" },
      { say: '2列の索引に替えると、絞り込みと並べ替えの両方に使える。1列だけの索引は、もう要らない。', sql: "DROP INDEX visits_page; CREATE INDEX visits_page_day ON visits (page, visited_on); EXPLAIN QUERY PLAN SELECT * FROM visits WHERE page = 'page3' ORDER BY visited_on;" },
      { say: '直した後は、結果が変わっていないことも確かめる。', sql: "SELECT count(*) AS visits, min(visited_on) AS first_day FROM visits WHERE page = 'page3';" },
    ],
    guided: [
      { prompt: '重複した索引 visits_page と visits_page_copy を消し、page と visited_on の順の索引を1つ作ってください。', hint: 'DROP INDEX を2つと、CREATE INDEX … ON visits (page, visited_on) です。', start: 'DROP INDEX visits_page_copy;\n', expect: 'DROP INDEX visits_page_copy; DROP INDEX visits_page; CREATE INDEX visits_page_day ON visits (page, visited_on)', after: "SELECT count(*) AS index_count, sum(replace(sql, ' ', '') LIKE '%(page,visited_on)') AS good FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'visits'", praise: '1つの索引で、2つの役目を果たせるようになったね。' },
      ask('(page, visited_on) の索引があるとき、page だけの索引は要る？', '索引は、左の列から順に使われます。', '要らない', '左端の page だけでも使えるので、代わりになる。', ['必ず要る', '2列の索引の左端が page なので、代わりになるよ。']),
    ],
    reflection: think('速くした後に、必ず確かめることは？', ['検索の結果が、直す前と同じこと', '索引の名前が短いこと', '画面の色'], 0, '速くても、結果が違えば直したことになりません。'),
  },
};

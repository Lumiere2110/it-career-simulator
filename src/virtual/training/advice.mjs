// 失敗した操作への、先輩からの助言。エラーの種類だけで決まる。
const ADVICE = {
  NOT_FOUND: 'その名前は見つからないよ。pwd で今の場所、ls で一覧を確かめてみよう。',
  NOT_DIRECTORY: 'それはファイルだね。フォルダーの名前を指定しよう。',
  IS_DIRECTORY: 'それはフォルダーだよ。中身ごと扱うコマンドには -r を付けるものもあるから、help で確かめよう。',
  ALREADY_EXISTS: '同じ名前がもうあるよ。ls で確かめて、別の名前にするか、今あるものを使おう。',
  PERMISSION_DENIED: '権限が足りないね。ls -l で、読む・書く・実行するのどれができるかを見てみよう。',
  SAME_FILE: 'コピー元とコピー先が同じだよ。',
  REFUSED: '危ない操作なので止めたよ。今いる場所や、消そうとしている範囲を見直そう。',
  INVALID_INPUT: '読み取れない書き方があるよ。引用符の閉じ忘れや、使えない記号がないか見てみよう。',
  INVALID_ARGUMENT: 'オプションや引数の書き方が違うようだよ。help に続けてコマンド名を入れると、使い方が出るよ。',
  UNSUPPORTED_COMMAND: 'そのコマンドは、この環境では使えないよ。help で一覧を見てみよう。',
  NOT_IN_REPOSITORY: 'ここは Git で管理している場所ではないよ。cd で作業フォルダーに移ろう。',
  OUTSIDE_REPOSITORY: 'Git で管理している場所の外は追加できないよ。',
  NOTHING_STAGED: 'コミットする変更が選ばれていないよ。git status を見て、git add で選ぼう。',
  NO_COMMITS: 'まだコミットが1つもないよ。',
  WOULD_OVERWRITE: 'このまま進めると、まだ保存していない変更が消えるよ。先にコミットするか、git restore で取り消そう。',
  DIRTY_INDEX: '選んだだけの変更が残っているよ。先にコミットしよう。',
  MERGE_IN_PROGRESS: '統合の途中だよ。競合を直して git add と git commit をするか、git merge --abort でやめよう。',
  UNMERGED_PATHS: '競合が残っているよ。印を消して両方の変更を残し、git add で「直した」と知らせよう。',
  NON_FAST_FORWARD: 'リモートに、手元にない変更があるよ。git pull で取り込んでから、もう一度 push しよう。',
  PROTECTED_BRANCH: 'このブランチには直接 push できない決まりだよ。別のブランチを push して、PR を作ろう。',
  REVISION_NOT_FOUND: 'そのブランチやコミットは見つからないよ。git branch で名前を確かめよう。',
  REVIEW_REQUIRED: '承認がまだだよ。指摘を直して、もう一度レビューを頼もう。',
  MERGE_CONFLICT: 'main と同じ行を変えているよ。main を自分のブランチに取り込んで、競合を直そう。',
  NOTHING_TO_MERGE: '統合する変更がないよ。コミットと push を済ませたか確かめよう。',
  LIMIT_EXCEEDED: '量が多すぎるよ。一度に扱う範囲を小さくしよう。',
  EMPTY_SQL: 'SQL が空だよ。',
  SYNTAX_ERROR: 'SQL の書き方に誤りがあるよ。表示された語のすぐ前を見直そう。カンマや閉じかっこの抜けが多いよ。',
  UNKNOWN_TABLE: 'その表はないよ。表の一覧で名前を確かめよう。',
  UNKNOWN_COLUMN: 'その列はないよ。列の名前と、どの表の列かを確かめよう。',
  AMBIGUOUS_COLUMN: '同じ名前の列が2つの表にあるよ。「表の名前.列の名前」と書こう。',
  UNIQUE_VIOLATION: '重複を許さない列に、同じ値を入れようとしているよ。',
  FOREIGN_KEY_VIOLATION: '参照先の行がないか、参照されている行を消そうとしているよ。',
  CHECK_VIOLATION: '決められた範囲の外の値だよ。',
  NOT_NULL_VIOLATION: '必須の列が空だよ。',
  TIME_LIMIT: '時間がかかりすぎたので止めたよ。結合の条件が抜けて、組み合わせが増えすぎていないかな。',
  FORBIDDEN_SQL: 'この環境では使えない SQL だよ。',
  UNSUPPORTED_SQL: 'それは SQLite にない SQL だよ。',
};

export const adviceFor = code => ADVICE[code] ?? 'うまくいかなかったね。表示された内容を、上から順に読んでみよう。';

// 仮想 Linux は、失敗も本物と同じようにエラーの文で返す。よくある文だけを助言に直す。
// 知らない文には何も言わない。教材のプログラムがわざと出すエラーを、操作の誤りと取り違えないため。
const ON_LINUX = [
  [/^bash: .+: Permission denied$/, 126, '実行の権限がないね。ls -l で x が付いているか見て、必要なら chmod u+x で足そう。'],
  [/^bash: .+: command not found$/, null, 'そのコマンドは見つからないよ。つづりを確かめて、help で一覧を見てみよう。'],
  [/: No such file or directory$/, null, line => line.startsWith('mkdir:') ? '途中のフォルダーがまだないよ。上から順に作るか、mkdir -p でまとめて作ろう。' : ADVICE.NOT_FOUND],
  [/: Not a directory$/, null, ADVICE.NOT_DIRECTORY],
  [/: Directory not empty$/, null, '中身が残っているフォルダーだよ。ls で中を確かめてから、どうするか決めよう。'],
  [/: Is a directory$|^cp: -r not specified/, null, ADVICE.IS_DIRECTORY],
  [/: File exists$/, null, ADVICE.ALREADY_EXISTS],
  [/^\S+: .+: Permission denied$/, null, ADVICE.PERMISSION_DENIED],
  [/ are the same file$/, null, ADVICE.SAME_FILE],
  [/^rm: it is dangerous to operate/, null, ADVICE.REFUSED],
  [/is not in the sudoers file/, null, '管理者の権限は使えない利用者だよ。sudo なしでできる方法を探そう。'],
  [/: unbound variable$/, null, 'まだ値を入れていない変数だよ。名前のつづりを確かめよう。'],
  [/^(bash|sed|awk): .*(syntax error|unterminated)/, null, ADVICE.INVALID_INPUT],
  [/: (invalid (option|mode|number)|missing (destination file )?operand|too many arguments|検索する文字がありません)/, null, ADVICE.INVALID_ARGUMENT],
  [/^fatal: not a git repository/, null, ADVICE.NOT_IN_REPOSITORY],
  [/^fatal: コミットする変更がありません/, null, ADVICE.NOTHING_STAGED],
  [/^fatal: まだコミットがありません/, null, ADVICE.NO_COMMITS],
  [/^fatal: .*先に git pull してください/, null, ADVICE.NON_FAST_FORWARD],
  [/^fatal: .* は保護されています/, null, ADVICE.PROTECTED_BRANCH],
  [/^fatal: .*解消していない競合/, null, ADVICE.UNMERGED_PATHS],
  [/^fatal: 統合の途中です/, null, ADVICE.MERGE_IN_PROGRESS],
  [/^fatal: .*手元の変更が失われる/, null, ADVICE.WOULD_OVERWRITE],
  [/^fatal: 追加済みの変更があります/, null, ADVICE.DIRTY_INDEX],
  [/^fatal: '.*' が見つかりません（枝/, null, ADVICE.REVISION_NOT_FOUND],
  [/^fatal: pathspec /, null, ADVICE.NOT_FOUND],
  [/^fatal: '.*' はすでにあります/, null, '同じ名前がもうあるよ。git branch で確かめて、別の名前にするか、git switch で切り替えよう。'],
  [/^fatal: .* の使い方が違うか/, null, ADVICE.INVALID_ARGUMENT],
];
// 一番先に起きた失敗について、1つだけ助言する。なければ undefined。
export function adviceOnOutput({ stderr = '', exitCode = 0 } = {}) {
  for (const line of stderr.split('\n')) {
    const found = ON_LINUX.find(([pattern, exit]) => pattern.test(line) && (exit === null || exit === exitCode));
    if (found) return typeof found[2] === 'function' ? found[2](line) : found[2];
  }
  return undefined;
}

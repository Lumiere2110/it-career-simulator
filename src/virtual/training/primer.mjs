// 共通研修（CT-01・02・06・08・10）を、初めての人に分かるようにする補助。用語、覚える順、提出の前の確かめ方。
// createLesson({ task, cases, …, primer: PRIMERS['CT-01'] }) と渡すと、作業中に check（動作確認）を使える。
//
// checks は、自分で確かめる操作。pattern に合うコマンドが成功すると確かめたことになり、その後に何かを変えると、もう一度必要になる。
// 確かめ方だけを伝え、正解かどうかは言わない。確かめていなくても提出はできる。
const term = (word, meaning, example) => ({ word, meaning, example });
const look = (id, label, how, pattern) => ({ id, label, how, pattern });

export const PRIMERS = {
  'CT-01': {
    why: 'ファイルの整理は、どの仕事でも毎日使います。消したものは戻せないので、「見る、変える、もう一度見る」の順を身に付けます。',
    terms: [
      term('ディレクトリ', 'フォルダーのこと。ファイルを入れる場所。', 'documents/2026'), term('今いる場所', 'コマンドが働く場所。場所を省くと、ここが使われる。', 'pwd'),
      term('パス', '場所の書き方。/ で区切る。/ から始まると、いつも同じ場所を指す。', '/home/trainee/inbox/memo.txt'), term('..', '1つ上のディレクトリ。', 'cd ..'),
      term('mv と cp', 'mv は移動で、元の場所からなくなる。cp はコピーで、元も残る。', 'cp inbox/budget.csv backup'), term('rm', '削除。ごみ箱に入らず、戻せない。', 'rm inbox/old.tmp'),
    ],
    checks: [
      look('moved', '移した先に、ファイルがそろっているか', 'ls documents/2026', /\b(ls|find|tree)\b.*(documents|2026|-R|\.)/),
      look('kept', '残すはずのファイルが、inbox に残っているか', 'ls inbox', /\b(ls|find|tree)\b.*(inbox|-R|\.)/),
      look('copied', 'コピーした先にもあるか', 'ls backup', /\b(ls|find|cat|tree)\b.*(backup|-R|\.)/),
    ],
  },
  'CT-02': {
    why: '障害の調査は、大量の記録から必要な所を取り出すことから始まります。元のファイルを変えずに調べ、権限は必要な分だけ変えます。',
    terms: [
      term('標準出力', 'コマンドが画面に出す結果。> でファイルに書ける。', 'grep ERROR app.log > errors.txt'), term('| （パイプ）', '前のコマンドの結果を、次のコマンドに渡す。', 'grep INFO app.log | wc -l'),
      term('> と >>', '> は上書き。>> は後ろに書き足す。間違えると、前の内容が消える。', 'echo 追記 >> memo.txt'), term('grep', '条件に合う行だけを出す。-r を付けると、中のディレクトリも探す。', 'grep -r debug=true /srv/app/conf'),
      term('権限', 'r は読む、w は書く、x は実行。所有者、グループ、その他の順に並ぶ。', 'ls -l /srv/app/scripts'), term('chmod', '権限を変える。u+x は「所有者に実行を足す」。', 'chmod u+x backup.sh'),
    ],
    checks: [
      look('errors', '取り出した行が ERROR だけか', 'cat errors.txt', /\b(cat|less|head|tail|wc|grep)\b[^>]*errors\.txt/),
      look('copied', '必要な設定ファイルだけがあるか', 'ls review', /\b(ls|find|grep|cat)\b.*review/),
      look('mode', '権限が必要な分だけか', 'ls -l /srv/app/scripts', /\b(ls\s+(-\S*l\S*|-l)|stat)\b.*(scripts|backup\.sh)/),
    ],
  },
  'CT-06': {
    why: 'データベースから必要な情報を取り出せると、調査や報告を自分の手で進められます。結果が正しいかは、件数と、手で数えた1件で確かめます。',
    terms: [
      term('表・行・列', '表は1種類のものの一覧。行は1件分、列は項目。', 'employees の1行は社員1人'), term('SELECT … FROM', 'どの列を、どの表から取り出すか。', 'SELECT name FROM employees'),
      term('WHERE', '行を絞る条件。日付は YYYY-MM-DD なら、文字のまま前後を比べられる。', "WHERE hired_on >= '2026-01-01'"), term('JOIN', '共通の番号で、2つの表をつなぐ。', 'ON d.department_id = e.department_id'),
      term('GROUP BY', '同じ値の行をまとめて、数や合計を出す。', 'GROUP BY d.department_id'), term('NULL', '値がないこと。0 や空の文字とは違う。', 'IS NULL で調べる'),
    ],
    checks: [],
  },
  'CT-08': {
    why: 'チームの開発では、変更を分けて記録し、ほかの人に見てもらってから取り込みます。だれの変更も消さずに合わせるのが目標です。',
    terms: [
      term('コミット', '変更の記録。メッセージに、何をしたかを書く。', 'git commit -m "色を green に変更"'), term('ブランチ', '本流（main）と分けて作業する場所。', 'git switch -c feature/color'),
      term('push と pull', 'push は共有の場所に送る。pull は取り込む。', 'git pull origin main'), term('PR（プルリクエスト）', '「この変更を取り込んでください」という依頼。レビューを受ける。', 'feature/color → main'),
      term('コンフリクト', '同じ所を2人が変えた状態。<<<<<<< などの印が付く。両方を読んで、正しい内容に書き直す。', 'git status で場所を確かめる'), term('レビュー', 'ほかの人が変更を読んで、気付いたことを伝えること。指摘を直して、もう一度頼む。', '修正のコミットを push する'),
    ],
    checks: [
      look('difference', 'コミットの前に、変えた所を見たか', 'git diff', /\bgit\s+(diff|show)\b/), look('markers', '競合の印が残っていないか', 'cat config.txt', /\b(cat|grep|head)\b.*config\.txt/),
      look('status', '入れ忘れた変更がないか', 'git status', /\bgit\s+status\b/), look('history', 'コミットの順と内容', 'git log --oneline', /\bgit\s+log\b/),
    ],
  },
  'CT-10-LAB': {
    why: '報告書は、読んだ人が次に何をすればよいか決めるためのものです。事実と推測を分け、根拠を示します。',
    terms: [
      term('事実と推測', '記録や目で確かめたことが事実。「たぶん」は推測なので、分けて書く。', '9:00 にランプが消えていた（事実）'), term('影響', 'だれが、どれくらいの間、何ができなかったか。', '総務の12人が40分'),
      term('暫定対応', '困っている人のために、先に影響を止めること。', '隣の部署のプリンターを使ってもらう'), term('恒久対応', '原因そのものをなくす対応。', '線を差し直す'),
      term('復旧確認', '直ったことを、どう確かめたか。', '総務の PC から3枚印刷した'), term('再発防止', '気を付ける、ではなく、仕組みで防ぐこと。', '移動の手順に試し刷りを加える'),
    ],
    checks: [],
  },
};

// 中身を変える操作。確かめた印を消すために使う。
const CHANGES = /(^|[|;&]\s*)(sudo\s+)?(mv|cp|rm|rmdir|mkdir|touch|chmod|chown|ln|tee|sed\s+-i|git\s+(add|commit|restore|checkout|switch|merge|pull|reset|revert|stash|rebase|rm|mv))\b|>/;

// 確かめた項目の ID を、操作に合わせて更新する。
export function confirmed(primer, done, { name, args }) {
  if (name !== 'command') return [];
  const line = String(args[0]);
  const kept = CHANGES.test(line.replace(/2>(&1|\S+)/g, '')) ? [] : done;
  return [...new Set([...kept, ...primer.checks.filter(item => item.pattern.test(line)).map(item => item.id)])];
}

// 同じ教材を、仮想 Linux（パイプ、展開、権限、履歴をより細かく再現する端末）で動かす形にする。createLesson に system（os/kernel.mjs の linux）も渡す。
// 保存データの形が違うので、版の番号を変えて、簡易ターミナルの保存と混ざらないようにする。
export function onLinux(task) {
  const convert = workspace => {
    const roots = [...new Set([...Object.keys(workspace.files ?? {}), ...(workspace.directories ?? []), ...(workspace.git ? [workspace.git.root] : []), workspace.cwd].map(path => path.split('/').slice(0, 3).join('/')))];
    return { ...workspace, system: { users: [{ name: 'trainee' }], owners: Object.fromEntries(roots.map(path => [path, 'trainee:trainee'])) } };
  };
  return { ...task, starter: { ...task.starter, scenarioVersion: task.starter.scenarioVersion + 1000, workspace: convert(task.starter.workspace) }, lesson: { ...task.lesson, practice: convert(task.lesson.practice) } };
}

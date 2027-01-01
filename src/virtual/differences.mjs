// 実物との違い。ゲーム内の資料として、help differences と画面の両方から読める。
export const DIFFERENCES = {
  shell: {
    title: 'ターミナル',
    items: [
      '使えるのは help に出るコマンドとオプションだけです。変数、;、&&、スクリプトの実行はありません。',
      '1行のどこかで失敗すると、その行の変更をすべて取り消します。実際のシェルでは、失敗する前の変更が残ります。',
      '利用者は1人だけです。日時と所有者はなく、ls -l にも出ません。',
      '実際のターミナルでは rm で消したファイルを簡単には戻せません。ここでは業務を初期化すると、最初の状態に戻ります。',
    ],
  },
  git: {
    title: 'Git',
    items: [
      'コミットの番号は16桁です。実際は40桁の SHA で、日時も記録されます。',
      'stash、rebase、reset、tag、clone、init はありません。リモートは origin だけです。',
      'PR、レビュー、ブランチの保護は Git の機能ではなく、GitHub などのサービスの機能です。',
      '.gitignore はありません。実際の仕事では、パスワードなどのファイルをコミットしないように必ず使います。',
      'ファイル名の変更は、削除と追加として表示します。',
    ],
  },
  sql: {
    title: 'データベース',
    items: [
      '中身は SQLite です。型の検査がゆるく、日付や文字数の誤りも保存できることがあります。PostgreSQL は拒否します。',
      '利用者、権限、同時に動く取引はありません。',
      '1回の実行は約1秒、結果は 1000 行までです。',
      'PostgreSQL と書き方や結果が変わる SQL を実行すると、注意を表示します。ただし、すべての違いは知らせません。',
    ],
  },
  network: {
    title: 'ネットワーク',
    items: ['resolve と tcp-check は教材用のコマンドです。ゲームの中の仮想の相手だけを調べ、実際の通信はしません。実務では nslookup や dig、nc などを使います。'],
  },
};

export const differencesText = () => Object.values(DIFFERENCES)
  .map(({ title, items }) => `${title}\n${items.map(item => '- ' + item).join('\n')}\n`).join('\n');

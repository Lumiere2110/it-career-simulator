// CT-09 と CT-10 を補う独立した演習。Codex の CT-09・CT-10 は規則を選ぶ形なので、ここでは実際に動かして調べ、報告する。
// 正式な業務 ID ではない。採用するかどうかと ID は Codex の判断に従う。
const TEST = `#!/bin/bash
# cases.txt の1行ずつを確かめる。「入力 期待する出力」。期待に error と書くと、終了コードが 0 以外になることを確かめる。
failed=0
while read -r input expected; do
  [ -z "$input" ] && continue
  actual=$(bash "$(dirname "$0")/SCRIPT" "$input" 2>/dev/null) || actual=error
  if [ "$actual" = "$expected" ]; then echo "OK   $input"
  else echo "NG   $input 期待=$expected 実際=$actual"; failed=1; fi
done < "$(dirname "$0")/cases.txt"
exit $failed
`;
const FEE = operator => `#!/bin/bash
# 送料を計算する。5000 円以上は 0 円、それより少なければ 500 円。1 円より少ない金額は受け付けない。
total=$1
if [ "$total" -lt 1 ]; then echo "invalid total" >&2; exit 2; fi
if [ "$total" ${operator} 5000 ]; then echo 0; else echo 500; fi
`;
const AGE = operator => `#!/bin/bash
# 入場料。18 歳以上は 1000 円、それより若ければ 400 円。
if [ "$1" ${operator} 18 ]; then echo 1000; else echo 400; fi
`;
const app = '/home/trainee/app';
const test = script => TEST.replace('SCRIPT', script);
const mutant = (id, source) => ({ id, kind: 'probe', run: `bash ${app}/test.sh`, exit: 1, setup: { files: { [`${app}/fee.sh`]: source } } });
const runs = (id, input, stdout, exit = 0) => ({ id, kind: 'probe', run: `bash ${app}/fee.sh ${input}`, exit, stdout });

const DEBUG = {
  task: {
    id: 'CT-09-LAB', role: null, phase: 'common', prerequisites: [], title: 'テスト・デバッグ（端末での演習）',
    instructions: [
      '「ちょうど 5000 円の注文に、送料が 500 円かかった」という問い合わせがありました。', '',
      `・${app}/fee.sh が送料を計算します。仕様は、ファイルの先頭に書いてあります。`, '・今のテスト（bash test.sh）は全部成功するので、問題を見逃しています。',
      '1. 問題が起きる入力と期待する結果を cases.txt に足し、テストが失敗することを確かめる。', '2. 原因を調べて fee.sh を直し、テストを全部成功させる。',
      '3. 同じ見逃しが起きないように、境目の前後（4999・5000）と、受け付けない金額（0。期待は error と書く）を cases.txt にそろえる。', '', '・test.sh は変えません。',
    ],
    starter: { scenarioVersion: 1, workspace: { cwd: app, files: { [`${app}/fee.sh`]: FEE('-gt'), [`${app}/test.sh`]: test('fee.sh'), [`${app}/cases.txt`]: '1000 500\n8000 0\n' }, system: { users: [{ name: 'trainee' }], owners: { '/home/trainee/app': 'trainee:trainee' } } } },
    guidance: ['まず bash fee.sh 5000 を動かして、問い合わせと同じ結果になるか確かめます。再現できない問題は、直ったかどうかも確かめられません。', 'echo "5000 0" >> cases.txt で、テストを1行足せます。足したら bash test.sh を動かします。', '-gt は「より大きい」、-ge は「以上」です。仕様の言葉と見比べてください。'],
    dialogue: [{ speaker: 'npc:support', name: '問い合わせ担当', text: 'ちょうど 5000 円のお客様です。4980 円や 5200 円では問題ないそうです。' }],
    lesson: {
      practice: { cwd: '/home/trainee/demo', files: { '/home/trainee/demo/ticket.sh': AGE('-gt'), '/home/trainee/demo/test.sh': test('ticket.sh'), '/home/trainee/demo/cases.txt': '10 400\n30 1000\n' }, system: { users: [{ name: 'trainee' }], owners: { '/home/trainee/demo': 'trainee:trainee' } } },
      demo: [
        { say: 'プログラムが仕様どおりか、まとめて確かめるのがテスト。まず動かしてみるよ。', run: 'bash test.sh' },
        { say: '全部成功した。でも、テストが見ているのは書いてある場合だけ。何を確かめているか見てみよう。', run: 'cat cases.txt' },
        { say: '仕様には「18歳以上」とある。境目の 18 が入っていないね。間違いは、境目で起きやすい。', run: 'cat ticket.sh' },
        { say: '直接動かして確かめる。18 歳は 1000 円のはずだけど……', run: 'bash ticket.sh 18' },
      ],
      guided: [
        { id: 'reproduce', prompt: 'この問題を見つけられるように、cases.txt に「18 1000」の行を足して、テストを失敗させてみよう。', hint: 'echo "18 1000" >> cases.txt の後、bash test.sh です。', done: { kind: 'probe', run: 'bash test.sh; grep -qx "18 1000" cases.txt && ! bash test.sh' , stdoutIncludes: 'NG   18' },
          mistakes: [{ when: { kind: 'file_contains', path: '/home/trainee/demo/cases.txt', text: '18 400' }, say: '今の間違った結果を期待に書いているよ。期待には、仕様どおりの正しい値を書こう。' }], praise: '直す前に失敗させておくと、直ったことをはっきり確かめられる。' },
        { id: 'fix', prompt: 'ticket.sh を直して、テストを全部成功させよう。', hint: "-gt を -ge に変えます。エディターか、sed -i 's/-gt/-ge/' ticket.sh で直せます。", done: { kind: 'all', conditions: [{ kind: 'probe', run: 'bash test.sh' }, { kind: 'probe', run: 'bash ticket.sh 18; bash ticket.sh 17', stdout: '1000\n400' }, { kind: 'file_contains', path: '/home/trainee/demo/cases.txt', text: '18 1000' }] },
          mistakes: [{ when: { kind: 'probe', run: 'bash test.sh && ! grep -q "18 1000" cases.txt' }, say: 'テストの行を消すと、問題が見えなくなるだけで直ってはいないよ。プログラムのほうを直そう。' }], praise: '原因を直して、テストで確かめられたね。' },
      ],
    },
    review: { reviewer: 'npc:trainer', approved: '再現、修正、再発防止のテストまでそろっています。' }, evaluator: { id: 'virtual.workspace', cases: 'CT-09-LAB' },
  },
  cases: {
    taskId: 'CT-09-LAB',
    condition: { id: 'fixed', kind: 'all', conditions: [
      runs('boundary', 5000, '0'), runs('below', 4999, '500'), runs('above', 5001, '0'), runs('low', 1, '500'), runs('invalid', 0, '', 2),
      { id: 'tests-pass', kind: 'probe', run: `bash ${app}/test.sh` }, mutant('test-boundary', FEE('-gt')), mutant('test-below', FEE('-ge').replace('5000 ]', '4999 ]')), mutant('test-invalid', FEE('-ge').replace('-lt 1', '-lt 0')),
      { id: 'runner-kept', kind: 'file_text_equals', path: `${app}/test.sh`, text: test('fee.sh') },
    ] },
    feedback: {
      boundary: 'fee.sh: ちょうど 5000 円の送料が 0 円になっていません。「以上」は 5000 を含みます。', below: 'fee.sh: 4999 円の送料が 500 円になっていません。境目をずらしすぎていないか確かめてください。', above: 'fee.sh: 5001 円の送料が 0 円になっていません。',
      low: 'fee.sh: 1 円の注文の送料が 500 円になっていません。', invalid: 'fee.sh: 0 円の注文は、これまでどおり受け付けない（終了コード 2）ようにしてください。', 'tests-pass': 'test.sh: 失敗するテストが残っています。bash test.sh の NG の行を見てください。',
      'test-boundary': 'cases.txt: 直す前の fee.sh でも、テストが成功してしまいます。問い合わせのあった 5000 円の行を足してください。', 'test-below': 'cases.txt: 境目のすぐ下（4999 円）を確かめる行がありません。', 'test-invalid': 'cases.txt: 受け付けない金額（0 円。期待は error）を確かめる行がありません。', 'runner-kept': 'test.sh が変わっています。テストの動かし方は変えずに、確かめる内容を cases.txt に足してください。',
    },
  },
};

const people = [{ id: 'trainee', name: 'あなた' }, { id: 'npc:support', name: '問い合わせ担当' }];
const REPORT = {
  task: {
    id: 'CT-10-LAB', role: null, phase: 'common', prerequisites: [], title: '業務報告・技術資料（障害報告書の演習）',
    instructions: ['昨日の障害の報告書をまとめてください。記録はそろっています。', '', '・調べて分かったこと（記録から）を残す。', '・利用者への影響を止めた、暫定対応を書く。', '・原因を1つ選び、そう言える根拠の記録を付ける。時刻が近いだけの記録は含めない。', '・恒久対応、復旧をどう確かめたか、再発防止を書く。', '', '文章のうまさは採点しません。事実と推測を分け、根拠のある原因を選べているかを見ます。'],
    starter: { scenarioVersion: 1 },
    guidance: ['症状（利用者に見えたこと）と、原因（それを起こした変化）を分けましょう。', '原因の候補ごとに「これが原因なら、ほかの記録も説明できるか」を考えます。', '根拠には、原因が起きた記録と、症状が起きた記録の両方が要ります。'],
    dialogue: [{ speaker: 'npc:support', name: '問い合わせ担当', text: '10時すぎから「画像が付けられない」という問い合わせが続きました。文字だけなら送れたそうです。' }],
    lesson: {
      practice: {
        people, incidents: [{ id: 'DEMO', title: '朝、印刷ができなかった', reporter: 'npc:support', symptom: '総務の全員が印刷できない', impact: '総務の12人、40分間',
          evidence: [{ id: 'move', title: '8:50 プリンターの場所を移した', text: '電源と LAN の線を抜いて運んだ。' }, { id: 'lamp', title: '9:00 LAN の差し込み口のランプが消えている', text: '' }, { id: 'tea', title: '8:55 給湯室の電球を交換した', text: '' }],
          causes: [{ id: 'cable', text: '移動の後、LAN の線を差していなかった' }, { id: 'paper', text: '用紙が切れていた' }], expected: { cause: 'cable', evidence: ['move', 'lamp'] } }],
      },
      demo: [
        { say: '報告書は、読む人が次に何をすればよいか分かるように書く。まず、記録から分かった事実を残すよ。', operate: { name: 'act', args: [{ type: 'incident.finding', text: 'プリンターの LAN のランプが消えている', evidence: 'lamp' }] } },
        { say: '「たぶん壊れた」は推測。事実と分けて書こう。次に、困っている人への影響を先に止める。これが暫定対応。', operate: { name: 'act', args: [{ type: 'incident.mitigate', text: '隣の部署のプリンターを使ってもらった' }] } },
      ],
      guided: [
        { id: 'choose-cause', prompt: '原因を選んで、根拠の記録を付けてみて。原因が起きた記録と、症状につながる記録の両方だよ。', hint: '原因は「LAN の線を差していなかった」。根拠は、場所を移した記録と、ランプが消えている記録です。', done: [{ field: 'cause', equals: 'cable' }, { field: 'evidence', includes: ['move', 'lamp'] }],
          mistakes: [{ when: [{ field: 'cause', equals: 'paper' }], say: '用紙が切れていたという記録はないね。記録で説明できる原因を選ぼう。' }, { when: [{ field: 'cause', equals: 'cable' }, { field: 'evidence', includes: ['move', 'lamp', 'tea'] }], say: '電球の交換は、時刻が近いだけで関係がないよ。根拠から外そう。' }], praise: '記録から言える原因を選べたね。' },
        { id: 'resolve', prompt: '直したこと（恒久対応）と、直ったことをどう確かめたか（復旧確認）を書いて、解決にしよう。', hint: '「線を差し直した」「総務の PC から試し刷りをして、印刷できた」のように、確かめた操作まで書きます。', done: [{ field: 'permanent', filled: true }, { field: 'recovery', filled: true }], praise: '「直したつもり」で終わらせないために、確かめ方まで書くんだ。' },
        { id: 'prevent', prompt: '最後に、同じことが起きないための再発防止を書いて閉じよう。', hint: '「機器を移した後に試し刷りをする、を手順に加える」のように、仕組みで防ぐ方法を書きます。「気を付ける」だけでは防げません。', done: [{ field: 'prevention', filled: true }], praise: 'これで、次の人が同じ失敗をしなくて済むね。' },
      ],
    },
    review: { reviewer: 'npc:trainer', approved: '事実と原因が分かれていて、読んだ人が次の対応を決められる報告書です。' }, evaluator: { id: 'virtual.records', cases: 'CT-10-LAB' },
  },
  cases: {
    taskId: 'CT-10-LAB',
    definition: {
      people, incidents: [{
        id: 'INC-LAB', title: '問い合わせ画面で画像を添付できない', reporter: 'npc:support', symptom: '画像を付けて送信すると失敗する。文字だけなら送れる', impact: '画像を付けた利用者（10:05〜11:20 に 31 件）',
        evidence: [
          { id: 'config', title: '10:02 受け付ける大きさの上限を 5MB から 5KB に変更', text: 'upload_limit=5120（変更者: 設定担当。依頼は「5MB に統一」）' }, { id: 'error', title: '10:05〜 413 Payload Too Large が 31 件', text: '送信の大きさは 300KB〜4MB。' },
          { id: 'disk', title: '10:10 保存先のディスク使用率 41%', text: '前日と変わらない。' }, { id: 'mail', title: '10:00 社内報のメールを配信', text: '送信 820 件、成功。' }, { id: 'text', title: '10:05〜11:20 文字だけの送信は 54 件すべて成功', text: '' },
        ],
        causes: [{ id: 'disk-full', text: '保存先のディスクがいっぱいになった' }, { id: 'limit', text: '上限の設定で単位を間違え、小さな画像まで断っていた' }, { id: 'mail-load', text: '社内報の配信で、サーバーの負荷が上がった' }],
        expected: { cause: 'limit', evidence: ['config', 'error'], related: ['text', 'disk'], temporary: true, hint: '文字だけの送信は成功し、ディスクにも余裕があります。断られた送信に共通することを探してください。' },
      }],
    },
  },
};

export const LABS = { 'CT-09-LAB': DEBUG, 'CT-10-LAB': REPORT };

// CT-09 の補助演習（テストとデバッグ）を、端末とエディターの操作で確かめる。画面は確認専用で、ゲームの画面ではない。
import { linux } from '../../os/kernel.mjs';
import { LABS } from '../../training/labs.mjs';
import { driveWorkspace } from './workspace-screen.mjs';

const { task, cases } = LABS['CT-09-LAB'];

export async function checkDebugScreen({ check, expect }) {
  const { open, close, show, find, type, key, select, press, says, run, edit } = driveWorkspace({ task, cases, system: linux });
  const app = '/home/trainee/app';
  const demo = '/home/trainee/demo';

  await check('CT-09 の補助演習（確認用の画面）: 端末とエディターで、再現から修正まで練習する', async () => {
    open();
    for (const pattern of [/bash test\.sh[^]*OK {3}10/, /30 1000/, /-gt/, /ticket\.sh 18\n400/]) { await press('次へ'); says(pattern, 'stdout'); }
    expect(show('stage'), 'guided');
    type('line', 'cat ca'); key('line', 'Tab');
    expect(find('line').value, 'cat cases.txt ', 'Tab で補完する');
    await press('実行');
    expect(show('stdout'), '10 400\n30 1000\n');
    key('line', 'ArrowUp');
    expect(find('line').value, 'cat cases.txt ', '↑ で前の行に戻る');
    await run('echo "18 400" >> cases.txt');
    says(/正しい値/);
    await edit(`${demo}/cases.txt`, text => text.replace('18 400', '18 1000'));
    says(/直す前に失敗させておく/);
    await run('bash test.sh');
    expect([show('exit'), /NG {3}18 期待=1000 実際=400/.test(show('stdout'))], ['1', true]);
    await edit(`${demo}/ticket.sh`, text => text.replace('-gt', '-ge'));
    expect(show('stage'), 'solo');
  });
  await check('CT-09 の補助演習（確認用の画面）: テスト不足で差し戻され、足して合格する', async () => {
    await run('bash fee.sh 5000');
    expect([show('stdout'), show('exit')], ['500\n', '0'], '問い合わせと同じ結果になる');
    await run('bash fee.sh 0');
    expect([show('stdout'), show('stderr'), show('exit')], ['', 'invalid total\n', '2'], 'エラーは別に表示する');
    await run("echo '<img src=x onerror=alert(1)>'");
    expect([show('stdout'), document.querySelectorAll('section img').length], ['<img src=x onerror=alert(1)>\n', 0], '出力は、HTML として扱わない');
    await edit(`${app}/fee.sh`, text => text.replace('-gt', '-ge'));
    await run('bash test.sh');
    expect(show('exit'), '0', '直した後、足りないテストでも全部成功する');
    await press('提出');
    await press('レビューを受ける');
    expect(show('stage'), 'revision');
    says(/直す前の fee\.sh でも[^]*4999[^]*error/);
    // 画面を閉じ、保存したデータから開き直しても、続きから直せる。
    open();
    select('file', `${app}/fee.sh`);
    expect([show('stage'), find('text').value.includes('-ge 5000')], ['revision', true]);
    await edit(`${app}/cases.txt`, text => text + '5000 0\n4999 500\n0 error\n');
    await run('bash test.sh');
    expect([show('exit'), show('stdout').split('\n').filter(line => line.startsWith('OK')).length], ['0', 5]);
    await press('提出');
    await press('レビューを受ける');
    expect([show('stage'), show('say'), document.querySelectorAll('section button, section input, section select, section textarea').length], ['approved', task.review.approved, 0]);
  });
  close();
}

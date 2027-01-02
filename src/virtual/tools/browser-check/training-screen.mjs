// 共通研修 CT-01・02・08 を、端末、エディター、PR の操作で、実演から合格まで進める。画面は確認専用で、ゲームの画面ではない。
// 簡易ターミナルと仮想 Linux の両方で、同じ操作をする。
import { linux } from '../../os/kernel.mjs';
import { onLinux, PRIMERS } from '../../training/primer.mjs';
import { driveWorkspace } from './workspace-screen.mjs';

const lines = (...list) => async ui => { for (const line of list) await ui.run(line); };
const openPull = async (ui, title, source) => { ui.type('title', title); ui.select('source', source); ui.select('target', 'main'); await ui.press('PR を作る'); };
const site = 'title=社内研修サイト\ncolor=green\nlang=ja\n';

const COURSES = {
  'CT-01': {
    async guided(ui) {
      await ui.run('cd desc');
      // 仮想 Linux では、本物と同じようにエラーの欄に出る。簡易ターミナルでは、先輩が助言する。
      ui.says(/見つからない|No such file/, ui.show('stderr') ? 'stderr' : 'say');
      await ui.run('cd desk');
      await ui.run('mv photo.txt ../box');
      ui.says(/mv は移動/);
      await lines('cp ../box/photo.txt .', 'mv letter.txt ../box', 'rm junk.tmp', 'cp ../box/plan.txt.bak plan.txt')(ui);
    },
    first: lines('mkdir documents/2026', 'cp inbox/report.txt inbox/minutes.txt documents/2026', 'cp inbox/budget.csv backup'),
    looks: ['ls documents/2026', 'ls inbox', 'ls backup'], comments: [/report\.txt が inbox にも残って/, /old\.tmp が残って/],
    fix: lines('rm inbox/report.txt inbox/minutes.txt inbox/old.tmp'),
  },
  'CT-02': {
    async guided(ui, expect) {
      await ui.run('cat /srv/demo/web.log > error.txt');
      ui.says(/関係のない行/);
      await ui.run('grep ERROR /srv/demo/web.log > error.txt');
      await ui.run('cat error.txt');
      expect(ui.show('stdout').trimEnd(), '09:20 ERROR stop');
      await ui.run('cp /srv/demo/conf/old/b.conf .');
      await ui.run('chmod 777 /srv/demo/start.sh');
      ui.says(/危険/);
      await lines('chmod 744 /srv/demo/start.sh', 'chmod 600 /srv/demo/night.log')(ui);
    },
    first: lines('grep -v INFO /srv/app/logs/app.log > errors.txt', 'cp -r /srv/app/conf review', 'chmod 777 /srv/app/scripts/backup.sh'),
    looks: ['cat errors.txt', 'ls review', 'ls -l /srv/app/scripts'], comments: [/ERROR を含む行/, /debug=false/, /backup\.sh の権限/],
    fix: lines('grep ERROR /srv/app/logs/app.log > errors.txt', 'rm review/mail.conf', 'chmod 744 /srv/app/scripts/backup.sh'),
  },
  'CT-08': {
    async guided(ui) {
      const menu = '/work/memo/menu.txt';
      await ui.run('git switch -c feature/dinner');
      await ui.edit(menu, text => text.replace('そば', 'カレー'));
      await lines('git add .', 'git commit -m 昼を変更', 'git pull origin main')(ui);
      // 競合の印が、エディターに見える。
      await ui.edit(menu, text => { if (!/<<<<<<<[^]*カレー[^]*うどん[^]*>>>>>>>/.test(text)) throw new Error(`競合の印がありません: ${text}`); return '朝=パン\n昼=カレーうどん\n夜=魚\n'; });
      await lines('git add .', 'git commit', 'git push')(ui);
      await openPull(ui, '昼を変更', 'feature/dinner');
    },
    async first(ui) {
      const [config, changes] = ['config.txt', 'CHANGELOG.md'].map(name => [...ui.find('file').options].find(item => item.textContent === name).value);
      await ui.run('git switch -c feature/color');
      await ui.edit(config, text => text.replace(/color=.*/, 'color=green'));
      await lines('git add -A', 'git commit -m "色を green に変更"', 'git push')(ui);
      await openPull(ui, '色を変更', 'feature/color');
      await ui.press('統合する');
      ui.says(/承認がまだ/);
      await ui.press('レビューを頼む');
      ui.says(/#1 色を変更 \[open\].*CHANGELOG/, 'pulls');
      await ui.run('git pull origin main');
      await ui.edit(config, () => site);
      await ui.edit(changes, text => text + '- color を green に変更\n');
      await lines('git add -A', 'git commit -m "レビューの指摘に対応"', 'git push')(ui);
    },
    looks: ['git diff', 'cat config.txt', 'git status', 'git log --oneline'], comments: [/まだ統合されていません/],
    async fix(ui) { await ui.press('レビューを頼む'); ui.says(/approved/, 'pulls'); await ui.press('統合する'); ui.says(/#1 色を変更 \[merged\]/, 'pulls'); },
  },
};

export async function checkTrainingScreens({ check, expect, data }) {
  for (const { task: plain, cases } of data.training) for (const [name, options] of [['簡易ターミナル', { task: plain }], ['仮想 Linux', { task: onLinux(plain), system: linux }]]) {
    const course = COURSES[plain.id];
    await check(`${plain.id} の研修（確認用の画面、${name}）: 実演から、差し戻しを経て合格まで進める`, async () => {
      const ui = driveWorkspace({ ...options, cases, primer: PRIMERS[plain.id] });
      try {
        ui.open();
        for (const item of plain.lesson.demo) { await ui.press('次へ'); if (!ui.show('say').includes(item.say)) throw new Error(`説明が出ません: ${item.say}`); }
        expect(ui.show('stage'), 'guided');
        await course.guided(ui, expect);
        expect(ui.show('stage'), 'solo', ui.show('say'));
        await course.first(ui);
        await ui.press('動作確認');
        ui.says(/./);
        for (const line of course.looks) await ui.run(line);
        await ui.press('提出');
        await ui.press('レビューを受ける');
        expect(ui.show('stage'), 'revision');
        for (const pattern of course.comments) ui.says(pattern);
        // 画面を閉じ、保存したデータから開き直しても、続きから直せる。
        ui.open();
        await course.fix(ui);
        await ui.press('提出');
        await ui.press('レビューを受ける');
        expect([ui.show('stage'), ui.show('say'), ui.root.querySelectorAll('button, input, select, textarea').length], ['approved', plain.review.approved, 0]);
      } finally { ui.close(); }
    });
  }
}

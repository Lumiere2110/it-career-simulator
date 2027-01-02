// 画面を出さずにブラウザーを起動する。使い捨てのプロファイルを使い、止めるのは自分が起動したものだけ。
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function launch(browser, url) {
  if (!browser) throw new Error('ブラウザーの実行ファイルを指定してください。');
  const profile = mkdtempSync(join(tmpdir(), 'browser-check-'));
  const args = /firefox/i.test(browser) ? ['--headless', '--no-remote', '--width', '1280', '--height', '820', '--profile', profile, url]
    : ['--headless=new', '--no-first-run', '--disable-extensions', '--mute-audio', '--window-size=1280,820', `--user-data-dir=${profile}`, url];
  const child = spawn(browser, args, { stdio: 'ignore' });
  return () => {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else child.kill();
  };
}

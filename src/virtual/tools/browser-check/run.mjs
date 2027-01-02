// 使い方: node src/virtual/tools/browser-check/run.mjs "<ブラウザーの実行ファイル>"
// 画面を出さずにブラウザーを起動し、check.mjs の結果を表示する。ゲーム本体に近い CSP を付ける。
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { close, finished, giveUp, show, url } from './host.mjs';

const browser = process.argv[2];
if (!browser) throw new Error('ブラウザーの実行ファイルを指定してください。');
const profile = mkdtempSync(join(tmpdir(), 'browser-check-'));
const args = /firefox/i.test(browser) ? ['--headless', '--no-remote', '--profile', profile, url]
  : ['--headless=new', '--no-first-run', '--disable-extensions', `--user-data-dir=${profile}`, url];
const child = spawn(browser, args, { stdio: 'ignore' });
const timer = setTimeout(giveUp, 90_000);
const report = await finished;
clearTimeout(timer);
if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
else child.kill();
close();

if (!report) { console.error('90 秒以内に結果が返りませんでした。'); process.exit(1); }
process.exit(show(report) ? 0 : 1);

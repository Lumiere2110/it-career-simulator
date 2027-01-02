// 使い方: node src/virtual/tools/browser-check/run.mjs "<ブラウザーの実行ファイル>"
// 画面を出さずにブラウザーを起動し、check.mjs の結果を表示する。ゲーム本体に近い CSP を付ける。
import { close, finished, giveUp, show, url } from './host.mjs';
import { launch } from './launch.mjs';

const stop = launch(process.argv[2], url);
const timer = setTimeout(giveUp, 90_000);
const report = await finished;
clearTimeout(timer);
stop();
close();

if (!report) { console.error('90 秒以内に結果が返りませんでした。'); process.exit(1); }
process.exit(show(report) ? 0 : 1);

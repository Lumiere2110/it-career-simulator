// 1行の命令が使ってよい処理の量。手数だけを数えると、1手で大量の文字を扱う命令が止まらないので、扱った文字の数も数える。
// 実時間は使わない。同じ命令なら、どの機械でも同じところで止まる。目安は、1 が約 10 ナノ秒（遅い端末では、その数倍）。
// 教材の模範解答が使うのは、多いものでも 30 万ほど。
export const WORK = 60_000_000;
export const MAX_TEXT = 512 * 1024;

export class LimitFault extends Error {}

let left = WORK;
// 1行を始めるとき、判定を始めるときに呼ぶ。処理は同期なので、複数の環境で混ざらない。
export const allowWork = () => { left = WORK; };
export const charge = amount => { if ((left -= amount) < 0) throw new LimitFault('work'); };
// 変数や作業中の文字列が、際限なく伸びるのを止める。
export const sized = text => { if (text.length > MAX_TEXT) { left = 0; throw new LimitFault('text'); } charge(text.length); return text; };

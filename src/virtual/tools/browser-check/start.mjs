// check.mjs を読み込めないときも、時間切れを待たずに理由を伝える。
import('./check.mjs').catch(reason => fetch('/report', {
  method: 'POST', body: JSON.stringify({ agent: navigator.userAgent, results: [{ name: '確認ページの読み込み', passed: false, error: String(reason?.stack ?? reason), ms: 0 }] }),
}));

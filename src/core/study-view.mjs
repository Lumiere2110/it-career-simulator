// 上司とのやり取りの画面。導入 → 用語 → 実演 → いっしょに練習 → 自主作業 → 提出 → レビュー → 振り返り の順に、1つずつ出す。
// 実演は写しの環境で動かした結果で、提出する作業は変わらない。
const STEPS = ['背景', '用語', '実演', '練習', '自主作業', '提出', 'レビュー', '振り返り'];
const SPEED = 4500;

export function createStudyView({ node, button, redraw, say }) {
  const players = new Map(); // 業務ごとの、実演の再生位置（画面を開いている間だけ）
  const words = new Map();   // 直前の返事と結果
  const drafts = new Map();  // 練習の SQL の、書きかけ
  let timer = null;
  const stop = () => { clearInterval(timer); timer = null; };

  function stepOf(attempt, study, practice) {
    const pages = study?.pages ?? [];
    const page = attempt.study ?? 0;
    if (attempt.status === 'approved') return 7;
    if (attempt.status === 'submitted') return 6;
    if (!attempt.submissions && page < pages.length) return pages[page].kind === 'background' ? 0 : 1;
    const stage = practice ? practice.view(attempt.practice ?? practice.create()).stage : 'solo';
    return { demo: 2, guided: 3 }[stage] ?? 4;
  }
  function stepper(parent, at) {
    const list = node(parent, 'ol');
    list.className = 'study-steps';
    STEPS.forEach((name, i) => {
      const item = node(list, 'li', name);
      if (i < at) item.className = 'done';
      if (i === at) { item.className = 'now'; item.setAttribute('aria-current', 'step'); }
    });
  }
  const card = (parent, speaker, text) => {
    const box = node(parent, 'div');
    box.className = 'study-say';
    node(box, 'strong', speaker);
    node(box, 'p', text);
    return box;
  };
  function codeView(parent, code, line) {
    const list = node(parent, 'ol');
    list.className = 'study-code';
    code.replace(/\n$/, '').split('\n').forEach((text, i) => {
      const item = node(list, 'li');
      node(item, 'code', text || ' ');
      if (i + 1 === line) { item.className = 'now'; item.setAttribute('aria-current', 'true'); }
    });
  }

  // DB の出力は、文ごとの { columns, rows } か { text } の並び。
  function showOutput(parent, output, actions) {
    if (!Array.isArray(output)) return false;
    for (const item of output) { if (item.columns) actions.table(parent, item); else node(parent, 'p', item.text).className = item.failed ? 'result-ng' : 'result-ok'; }
    return true;
  }
  function demo(parent, task, attempt, lesson, actions) {
    const box = node(parent, 'div');
    const player = players.get(task.id);
    if (!player) {
      node(box, 'p', '実演を準備しています。');
      lesson.frames().then(frames => {
        players.set(task.id, { frames, at: Math.min(attempt.practice?.stage === 'demo' ? attempt.practice.step : 0, frames.length - 1), auto: false });
        redraw();
      }, error => say('実演を準備できませんでした。' + error.message));
      return;
    }
    const draw = () => {
      const { frames, at } = player;
      const frame = frames[at];
      const last = at === frames.length - 1;
      if (last || !player.auto) { stop(); player.auto = false; }
      box.replaceChildren();
      const head = node(box, 'p', `上司の実演 ${at + 1} / ${frames.length}`);
      head.className = 'study-count';
      if (frame.code) codeView(box, frame.code, frame.line);
      const talk = card(box, '上司', frame.text);
      talk.setAttribute('aria-live', 'polite');
      if (frame.command) { const line = node(box, 'pre', '$ ' + frame.command); line.className = 'study-command'; }
      if (frame.sql) node(box, 'pre', frame.sql).className = 'study-command';
      if (frame.file) { node(box, 'p', `エディターで ${frame.file.path ?? frame.file.args?.[0] ?? 'ファイル'} を書き換えました。`); }
      if (frame.output !== null && frame.output !== undefined) {
        showOutput(box, frame.output, actions) || node(box, 'pre', typeof frame.output === 'string' ? frame.output || '（出力なし）' : JSON.stringify(frame.output, null, 2));
      }
      if (frame.variables?.length) actions.table(box, { columns: ['変数', '今の値'], rows: frame.variables });
      if (frame.logs?.length) node(box, 'pre', '出力\n' + frame.logs.join('\n'));
      if (frame.result !== null && frame.result !== undefined) node(box, 'p', '関数が返した結果: ' + frame.result);
      const controls = node(box, 'div');
      controls.className = 'study-controls';
      const go = index => { player.at = Math.max(0, Math.min(frames.length - 1, index)); draw(); };
      button(controls, '◀ 前へ', () => go(at - 1)).disabled = at === 0;
      button(controls, '次へ ▶', () => go(at + 1)).disabled = last;
      button(controls, player.auto ? '一時停止' : '自動で進める', () => {
        player.auto = !player.auto;
        stop();
        if (player.auto) timer = setInterval(() => { if (!box.isConnected) { stop(); player.auto = false; return; } go(player.at + 1); }, SPEED);
        draw();
      }).disabled = last;
      button(controls, '最初から', () => go(0)).disabled = at === 0;
      const next = button(controls, last ? lesson.exercises === 0 ? '自分で作業する' : 'いっしょに練習する' : '実演を飛ばす', () => { stop(); actions.practise({ type: 'skip' }); });
      if (last) next.className = 'study-main';
    };
    draw();
  }

  function guided(parent, task, attempt, lesson, actions) {
    const state = attempt.practice;
    const view = lesson.view(state);
    node(parent, 'p', `いっしょに練習 ${view.step} / ${view.steps}`).className = 'study-count';
    card(parent, '上司', view.prompt);
    const controls = () => {
      const row = node(parent, 'div');
      row.className = 'study-controls';
      button(row, 'ヒント', () => actions.practise({ type: 'hint' }));
      button(row, '練習をやり直す', () => actions.practise({ type: 'restart' }));
      button(row, '実演をもう一度見る', () => { players.delete(task.id); actions.practise({ type: 'replay' }); });
      button(row, '練習を飛ばして自主作業へ', () => actions.practise({ type: 'skip' }));
    };
    const reply = words.get(task.id);
    if (view.kind === 'code') {
      const editor = actions.editor(parent, { label: '練習のコード', value: state.code, lines: 12 });
      const run = button(parent, '練習のテストを実行', () => actions.practise({ type: 'code', text: editor.value(), run: true }));
      run.className = 'study-main';
      editor.onChange(() => actions.practise({ type: 'code', text: editor.value() }, true));
      if (reply?.results) for (const item of reply.results) node(parent, 'p', `${item.passed ? '✓ 合格' : '✗ 不合格'} 入力 ${item.input} → 期待 ${item.expected}${item.passed ? '' : item.error ? '' : `、実際 ${item.actual}`}`).className = item.passed ? 'result-ok' : 'result-ng';
      controls();
      return;
    }
    const start = lesson.sqlStart?.(state) ?? null;
    if (start !== null) {
      const key = `${task.id} ${state.step}`;
      const editor = actions.editor(parent, { label: '練習の SQL', value: drafts.get(key) ?? start, lines: 8, language: 'sql' });
      editor.onChange(() => { drafts.set(key, editor.value()); });
      button(parent, '練習の SQL を実行', () => { drafts.set(key, editor.value()); actions.practise({ type: 'operate', name: 'sql', args: [editor.value()] }); }).className = 'study-main';
      if (reply?.output) showOutput(parent, reply.output, actions);
      controls();
      return;
    }
    const choices = lesson.options(state);
    for (const choice of choices) button(parent, choice, () => actions.practise({ type: 'operate', name: 'answer', args: [lesson.stepId(state), choice] })).classList.add('study-choice');
    if (!choices.length) actions.terminal(parent, task, state);
    controls();
  }

  return {
    stepOf, stop,
    forget(id) { players.delete(id); words.delete(id); drafts.clear(); },
    heard(id, result) { words.set(id, { events: result.events ?? [], results: result.data?.results, stdout: result.data?.stdout, output: result.data?.output }); },
    render(parent, { task, attempt, study, practice, actions }) {
      const at = stepOf(attempt, study, practice);
      stepper(parent, at);
      if (at !== 2) stop();
      const reply = words.get(task.id);
      for (const event of reply?.events ?? []) if (event.type === 'say' && event.text && at > 2) card(parent, '上司', event.text).classList.add('study-reply');
      if (reply?.stdout && at > 2) node(parent, 'pre', reply.stdout.slice(0, 4096));
      if (at <= 1) {
        const pages = study.pages;
        const page = attempt.study ?? 0;
        const now = pages[page];
        if (now.kind === 'background') card(parent, '上司', now.text);
        else { const box = card(parent, now.term, now.text); box.classList.add('study-term'); if (actions.glossary) button(parent, '用語集で、使う場面と例を見る', () => actions.glossary(now.term)); }
        const controls = node(parent, 'div');
        controls.className = 'study-controls';
        button(controls, '◀ 前へ', () => actions.study(page - 1)).disabled = page === 0;
        const next = button(controls, page + 1 < pages.length ? '次へ ▶' : practice ? '実演を見る' : '作業を始める', () => actions.study(page + 1));
        next.className = 'study-main';
        if (page + 1 < pages.length) button(controls, '説明を飛ばす', () => actions.study(pages.length));
        return;
      }
      if (at === 2) { demo(parent, task, attempt, practice, actions); return; }
      if (at === 3) { guided(parent, task, attempt, practice, actions); return; }
      if (at === 4) {
        card(parent, '上司', attempt.submissions ? 'レビューの指摘を1つずつ直して、もう一度提出しよう。直したら、提出の前に自分で確かめてね。' : 'ここからは、自分の作業環境で進めてみよう。迷ったら、下の「ヒントをもらう」を押して。');
        return;
      }
      if (at === 5) return;
      if (at === 6) { card(parent, '上司', '提出を受け取ったよ。「提出・レビュー」で結果を確かめて。'); return; }
      const reflection = study?.reflection;
      card(parent, '上司', study?.approved ?? '承認しました。お疲れさま。');
      if (!reflection) return;
      node(parent, 'h4', '振り返り: ' + reflection.question);
      const answer = attempt.reflection;
      reflection.options.forEach((text, i) => {
        const control = button(parent, text, () => actions.reflect(i));
        control.classList.add('study-choice');
        control.setAttribute('aria-pressed', String(answer === i));
      });
      if (answer !== undefined) card(parent, '上司', (answer === reflection.right ? 'その通り。' : 'もう一度考えてみよう。') + reflection.why).classList.add('study-reply');
    },
  };
}

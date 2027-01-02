// Task 6: 視覚教材 汎用レンダラー（6分野共通SVG・状態ボード・結果予測・自由実験・確認問題UI）
import { VISUAL_DOMAINS } from './schema.mjs';
import { createVisualLessonSession } from './engine.mjs';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function createVisualLearningRenderer({ lessons = [], onToast } = {}) {
  const catalog = [...lessons];
  let activeDomain = 'all';
  let activeLessonId = catalog[0]?.id || null;
  let session = catalog[0] ? createVisualLessonSession(catalog[0]) : null;
  let playing = false;
  let timer = null;

  function stopPlay() {
    if (timer) { clearInterval(timer); timer = null; }
    playing = false;
  }

  function loadLessons(list) {
    stopPlay();
    catalog.length = 0;
    catalog.push(...list);
    if (!activeLessonId || !catalog.some(l => l.id === activeLessonId)) {
      activeLessonId = catalog[0]?.id || null;
    }
    const found = catalog.find(l => l.id === activeLessonId);
    session = found ? createVisualLessonSession(found) : null;
  }

  function selectLesson(lessonId) {
    stopPlay();
    const found = catalog.find(l => l.id === lessonId);
    if (!found) return false;
    activeLessonId = found.id;
    session = createVisualLessonSession(found);
    return true;
  }

  function renderVisualBoard(snap) {
    const vs = snap.visualState || {};
    const focusId = snap.mode === 'guided' ? snap.currentStep?.focusTargetId : snap.selectedTargetId;
    const nodes = Array.isArray(vs.nodes) ? vs.nodes : [];
    const edges = Array.isArray(vs.edges) ? vs.edges : [];
    const vars = vs.variables && typeof vs.variables === 'object' ? Object.entries(vs.variables) : [];
    const rows = Array.isArray(vs.rows) ? vs.rows : [];

    const svgNodes = nodes.length ? `
      <svg viewBox="0 0 640 200" data-vl-style="1" role="img" aria-label="${esc(snap.title)}の視覚図">
        ${edges.map(e => {
          const a = nodes.find(n => n.id === e.from);
          const b = nodes.find(n => n.id === e.to);
          if (!a || !b) return '';
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          return `
            <line x1="${esc(a.x)}" y1="${esc(a.y)}" x2="${esc(b.x)}" y2="${esc(b.y)}" stroke="${e.active ? '#1f5fd6' : '#94a3b8'}" stroke-width="${e.active ? 3.2 : 1.8}" stroke-dasharray="${e.dashed ? '5 4' : ''}" />
            ${e.label ? `<text x="${mx}" y="${my - 5}" text-anchor="middle" font-size="9.5" fill="#475569">${esc(e.label)}</text>` : ''}
          `;
        }).join('')}
        ${nodes.map(n => {
          const isFocus = n.id === focusId || n.active;
          const stroke = n.tone === 'ok' ? '#1b7f4b' : n.tone === 'err' ? '#c9372c' : isFocus ? '#1f5fd6' : '#94a3b8';
          const fill = n.tone === 'ok' ? '#e7f6ee' : n.tone === 'err' ? '#fdeceb' : isFocus ? '#dbeafe' : '#ffffff';
          return `
            <g data-vl-target="${esc(n.id)}" data-vl-style="2" tabindex="0" role="button" aria-label="${esc(n.label)}">
              <rect x="${n.x - 68}" y="${n.y - 25}" width="136" height="50" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="${isFocus ? 2.8 : 1.5}" />
              <text x="${n.x}" y="${n.y - 4}" text-anchor="middle" font-size="11" font-weight="700" fill="#17212e">${esc(n.label)}</text>
              <text x="${n.x}" y="${n.y + 13}" text-anchor="middle" font-size="9" fill="#475569" font-family="Consolas,monospace">${esc(n.value ?? '')}</text>
            </g>
          `;
        }).join('')}
      </svg>
    ` : '';

    const varsHtml = vars.length ? `
      <div data-vl-style="3">
        ${vars.map(([k, v]) => `<div class="card-muted" data-vl-style="4"><code>${esc(k)}</code> = <strong>${esc(typeof v === 'object' ? JSON.stringify(v) : v)}</strong></div>`).join('')}
      </div>
    ` : '';

    const rowsHtml = rows.length ? `
      <div data-vl-style="5">
        <table class="data-table">
          <thead><tr>${Object.keys(rows[0]).map(col => `<th>${esc(col)}</th>`).join('')}</tr></thead>
          <tbody>${rows.map(r => `<tr>${Object.values(r).map(v => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
      </div>
    ` : '';

    return `${svgNodes}${varsHtml}${rowsHtml}`;
  }

  function render(container) {
    if (!session) {
      container.innerHTML = '<div class="card">視覚教材データ（JSON）が読み込まれていません。</div>';
      return;
    }
    const snap = session.getSnapshot();
    const filtered = activeDomain === 'all' ? catalog : catalog.filter(l => l.domain === activeDomain);

    container.innerHTML = `
      <div data-vl-style="6">
        <div class="card" data-vl-style="7">
          <div data-vl-style="8">
            <button type="button" class="btn btn-xs ${activeDomain === 'all' ? 'btn-primary' : 'btn-secondary'}" data-vl-domain="all">全6分野 (${catalog.length})</button>
            ${VISUAL_DOMAINS.map(d => `<button type="button" class="btn btn-xs ${activeDomain === d.id ? 'btn-primary' : 'btn-secondary'}" data-vl-domain="${d.id}">${d.label}</button>`).join('')}
          </div>
          <div data-vl-style="9">
            ${filtered.map(l => `<button type="button" class="btn btn-xs ${l.id === snap.lessonId ? 'btn-primary' : 'btn-subtle'}" data-vl-lesson="${esc(l.id)}">${esc(l.title)}</button>`).join('')}
          </div>
        </div>

        <div class="card" data-vl-style="10">
          <div data-vl-style="11">
            <div>
              <span class="badge badge-info">${esc(VISUAL_DOMAINS.find(d => d.id === snap.domain)?.label || snap.domain)}</span>
              <strong data-vl-style="12">${esc(snap.title)}</strong>
            </div>
            <div data-vl-style="13">
              <button type="button" class="btn btn-xs ${snap.mode === 'guided' ? 'btn-primary' : 'btn-secondary'}" data-vl-mode="guided">ステップ解説</button>
              <button type="button" class="btn btn-xs ${snap.mode === 'experiment' ? 'btn-primary' : 'btn-secondary'}" data-vl-mode="experiment">自由実験</button>
              <button type="button" class="btn btn-xs btn-subtle" data-vl-reset>初期化</button>
            </div>
          </div>
          <p data-vl-style="14">${esc(snap.summary)}</p>

          ${renderVisualBoard(snap)}

          ${snap.selectedTarget ? `<div class="card-muted" data-vl-style="15"><strong>操作対象 [${esc(snap.selectedTarget.label)}]:</strong> ${esc(snap.selectedTarget.description)}</div>` : ''}

          ${snap.mode === 'guided' ? `
            <div class="card-muted" data-vl-style="16">
              <div data-vl-style="11">
                <strong>Step ${snap.stepIndex + 1} / ${snap.stepCount}: ${esc(snap.currentStep.title)}</strong>
                <div data-vl-style="17">
                  <button type="button" class="btn btn-secondary btn-xs" data-vl-prev ${snap.stepIndex <= 0 ? 'disabled' : ''}>◀ 前へ</button>
                  <button type="button" class="btn btn-primary btn-xs" data-vl-play>${playing ? '⏸ 一時停止' : '▶ 再生'}</button>
                  <button type="button" class="btn btn-secondary btn-xs" data-vl-next ${snap.stepIndex >= snap.stepCount - 1 ? 'disabled' : ''}>次へ ▶</button>
                  <select class="select" data-vl-speed data-vl-style="18">
                    <option value="1800" ${snap.speedMs === 1800 ? 'selected' : ''}>0.5x</option>
                    <option value="1100" ${snap.speedMs === 1100 ? 'selected' : ''}>1x</option>
                    <option value="550" ${snap.speedMs === 550 ? 'selected' : ''}>2x</option>
                  </select>
                </div>
              </div>
              <div data-vl-style="19">${esc(snap.currentStep.caption)}</div>
            </div>
          ` : `
            <div class="card-muted" data-vl-style="20">
              <strong>自由実験パラメーター</strong>
              <div data-vl-style="21">
                ${(session.lesson.parameters || []).map(p => {
                  const val = snap.params[p.key];
                  if (p.type === 'select') {
                    return `<label data-vl-style="22">${esc(p.label)} <select class="select" data-vl-param="${esc(p.key)}">${(p.options || []).map(o => `<option value="${esc(o)}" ${String(val) === String(o) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
                  }
                  if (p.type === 'boolean') {
                    return `<label data-vl-style="22"><input type="checkbox" data-vl-param-bool="${esc(p.key)}" ${val ? 'checked' : ''} /> ${esc(p.label)}</label>`;
                  }
                  return `<label data-vl-style="22">${esc(p.label)}: <strong>${esc(val)}</strong> <input type="range" min="${esc(p.min ?? 0)}" max="${esc(p.max ?? 100)}" value="${esc(val)}" data-vl-param="${esc(p.key)}" /></label>`;
                }).join('')}
              </div>
              ${snap.experimentNotes.length ? `<div data-vl-style="23">${snap.experimentNotes.map(n => `• ${esc(n)}`).join('<br />')}</div>` : '<div data-vl-style="24">パラメーターを変更すると図と状態が即座に変化します。</div>'}
            </div>
          `}
        </div>

        ${snap.prediction ? `
          <div class="card" data-vl-style="10">
            <h4>結果予測（実行前にどう変化するか考えてみましょう）</h4>
            <p data-vl-style="25">${esc(snap.prediction.prompt)}</p>
            <div data-vl-style="26">
              ${snap.prediction.options.map(opt => `<button type="button" class="btn btn-xs ${snap.prediction.selectedOptionId === opt.id ? 'btn-primary' : 'btn-secondary'}" data-vl-predict="${esc(opt.id)}">${esc(opt.label)}</button>`).join('')}
            </div>
            ${snap.prediction.revealed ? `<div class="card-muted" data-vl-result="${snap.prediction.isCorrect ? 'ok' : 'warn'}"><strong>${snap.prediction.isCorrect ? '✓ 予測と一致しました' : '別の結果になります'}</strong> — ${esc(snap.prediction.explanation)}</div>` : ''}
          </div>
        ` : ''}

        ${snap.checkStatus.length ? `
          <div class="card" data-vl-style="10">
            <h4>理解確認問題</h4>
            ${snap.checkStatus.map(q => `
              <div class="card-muted" data-vl-style="27">
                <div data-vl-style="28">${esc(q.prompt)}</div>
                <div data-vl-style="29">
                  ${q.options.map(opt => `<button type="button" class="btn btn-xs ${q.selectedOptionId === opt.id ? 'btn-primary' : 'btn-secondary'}" data-vl-check="${esc(q.id)}:${esc(opt.id)}">${esc(opt.label)}</button>`).join('')}
                </div>
                ${q.selectedOptionId ? `<div data-vl-result="${q.isCorrect ? 'ok' : 'warn'}">${q.isCorrect ? '✓ 正解：' : '✕ 確認：'}${esc(q.explanation)}</div>` : ''}
              </div>
            `).join('')}
          </div>
        ` : ''}
      </div>
    `;

    container.querySelectorAll('[data-vl-domain]').forEach(b => b.addEventListener('click', () => {
      activeDomain = b.dataset.vlDomain;
      const list = activeDomain === 'all' ? catalog : catalog.filter(l => l.domain === activeDomain);
      if (list.length && !list.some(l => l.id === activeLessonId)) selectLesson(list[0].id);
      render(container);
    }));
    container.querySelectorAll('[data-vl-lesson]').forEach(b => b.addEventListener('click', () => { selectLesson(b.dataset.vlLesson); render(container); }));
    container.querySelectorAll('[data-vl-mode]').forEach(b => b.addEventListener('click', () => { stopPlay(); session.setMode(b.dataset.vlMode); render(container); }));
    container.querySelector('[data-vl-reset]')?.addEventListener('click', () => { stopPlay(); session.reset(); render(container); });
    container.querySelectorAll('[data-vl-target]').forEach(target => {
      const activate = () => { session.selectTarget(target.dataset.vlTarget); render(container); };
      target.addEventListener('click', activate);
      target.addEventListener('keydown', event => {
        if (!['Enter', ' '].includes(event.key)) return;
        event.preventDefault();
        const id = target.dataset.vlTarget;
        activate();
        [...container.querySelectorAll('[data-vl-target]')].find(item => item.dataset.vlTarget === id)?.focus();
      });
    });
    container.querySelector('[data-vl-prev]')?.addEventListener('click', () => { stopPlay(); session.prevStep(); render(container); });
    container.querySelector('[data-vl-next]')?.addEventListener('click', () => { stopPlay(); session.nextStep(); render(container); });
    container.querySelector('[data-vl-speed]')?.addEventListener('change', e => { session.setSpeedMs(Number(e.target.value)); render(container); });
    container.querySelector('[data-vl-play]')?.addEventListener('click', () => {
      if (playing) { stopPlay(); render(container); return; }
      if (session.getSnapshot().stepIndex >= session.getSnapshot().stepCount - 1) session.jumpStep(0);
      playing = true;
      render(container);
      timer = setInterval(() => {
        const s = session.getSnapshot();
        if (s.stepIndex >= s.stepCount - 1) { stopPlay(); render(container); return; }
        session.nextStep();
        render(container);
      }, session.getSnapshot().speedMs);
    });
    container.querySelectorAll('[data-vl-param]').forEach(el => el.addEventListener('change', () => {
      session.setParam(el.dataset.vlParam, el.value);
      render(container);
    }));
    container.querySelectorAll('[data-vl-param-bool]').forEach(el => el.addEventListener('change', () => {
      session.setParam(el.dataset.vlParamBool, el.checked);
      render(container);
    }));
    container.querySelectorAll('[data-vl-predict]').forEach(b => b.addEventListener('click', () => {
      session.submitPrediction(b.dataset.vlPredict);
      render(container);
    }));
    container.querySelectorAll('[data-vl-check]').forEach(b => b.addEventListener('click', () => {
      const [qid, oid] = b.dataset.vlCheck.split(':');
      session.answerCheck(qid, oid);
      if (session.getSnapshot().allChecksCorrect) onToast?.('確認問題の理解ポイントを確認しました。', 'ok');
      render(container);
    }));
  }

  return { loadLessons, selectLesson, render, stopPlay, getSession: () => session, getCatalog: () => [...catalog] };
}

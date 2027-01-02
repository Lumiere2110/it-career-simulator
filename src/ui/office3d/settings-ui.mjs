// Phase 10: 3Dグラフィック・操作・キー割り当て・音量設定パネル（CSSクラスベースで厳格CSP style-src 'self' 準拠）
import { DEFAULT_KEY_BINDINGS, keyCodeToShortLabel, QUALITY_PRESETS } from './config.mjs';

const BINDING_LABELS = [
  ['forward', '前進'],
  ['backward', '後退'],
  ['left', '左移動'],
  ['right', '右移動'],
  ['sprint', '速歩き'],
  ['interact', '操作・会話'],
  ['unstuck', '初期位置復帰'],
];

export function createOfficeSettingsModal({ hostEl, getSettings, onApply, onUnstuck, onClose }) {
  const modal = document.createElement('div');
  modal.className = 'office-settings-modal hidden';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-label', '3Dグラフィック・操作設定');
  hostEl.appendChild(modal);

  let capturingAction = null;

  function render() {
    const s = getSettings();
    modal.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'office-settings-card';

    const header = document.createElement('div');
    header.className = 'office-settings-head';
    const title = document.createElement('h3');
    title.textContent = '3Dグラフィック・操作設定';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn btn-subtle btn-xs';
    closeBtn.textContent = '✕ 閉じる';
    closeBtn.onclick = () => hide();
    header.append(title, closeBtn);

    const grid = document.createElement('div');
    grid.className = 'office-settings-grid';

    // Helper builders
    const addSelect = (labelText, key, options, onChange) => {
      const wrap = document.createElement('label');
      wrap.className = 'oset-field';
      const span = document.createElement('span');
      span.textContent = labelText;
      const sel = document.createElement('select');
      sel.className = 'select';
      sel.dataset.oset = key;
      for (const [val, txt] of options) {
        const opt = document.createElement('option');
        opt.value = String(val);
        opt.textContent = txt;
        if (String(s[key]) === String(val)) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.onchange = () => onChange(sel.value);
      wrap.append(span, sel);
      grid.appendChild(wrap);
    };

    const addRange = (labelText, key, min, max, step, format, onChange) => {
      const wrap = document.createElement('label');
      wrap.className = 'oset-field';
      const span = document.createElement('span');
      span.textContent = `${labelText}: ${format(s[key])}`;
      const inp = document.createElement('input');
      inp.type = 'range';
      inp.min = String(min);
      inp.max = String(max);
      inp.step = String(step);
      inp.value = String(s[key]);
      inp.dataset.oset = key;
      inp.oninput = () => {
        const num = Number(inp.value);
        span.textContent = `${labelText}: ${format(num)}`;
        onChange(num);
      };
      wrap.append(span, inp);
      grid.appendChild(wrap);
    };

    const addToggle = (labelText, key, onChange) => {
      const wrap = document.createElement('label');
      wrap.className = 'oset-check';
      const inp = document.createElement('input');
      inp.type = 'checkbox';
      inp.checked = Boolean(s[key]);
      inp.dataset.oset = key;
      inp.onchange = () => onChange(inp.checked);
      const span = document.createElement('span');
      span.textContent = labelText;
      wrap.append(inp, span);
      grid.appendChild(wrap);
    };

    // 1. 品質プリセット
    addSelect('品質プリセット', 'quality', [['low', '低（軽量）'], ['medium', '中（推奨）'], ['high', '高（高品質）']], val => {
      const preset = QUALITY_PRESETS[val];
      onApply({ quality: val, ...preset });
      render();
    });

    // 2. カメラ操作方式
    addSelect('視点操作モード', 'cameraMode', [['free', '一人称自由移動（Pointer Lock）'], ['fixed', '固定視点（補助・酔い軽減）']], val => {
      onApply({ cameraMode: val });
    });

    // 3. シャドウ品質
    addSelect('シャドウ品質', 'shadowQuality', [['off', 'オフ'], ['low', '低 (512)'], ['medium', '中 (1024)'], ['high', '高 (2048)']], val => {
      onApply({ shadowQuality: val });
    });

    // 4. フレームレート上限
    addSelect('フレームレート上限', 'maxFps', [['30', '30 FPS'], ['60', '60 FPS'], ['0', '無制限']], val => {
      onApply({ maxFps: Number(val) });
    });

    // 5. スライダー類
    addRange('解像度スケール', 'resolutionScale', 0.5, 1.5, 0.05, v => `${Math.round(v * 100)}%`, v => onApply({ resolutionScale: v }));
    addRange('描画距離', 'drawDistance', 18, 60, 2, v => `${v}m`, v => onApply({ drawDistance: v }));
    addRange('マウス感度', 'mouseSensitivity', 0.3, 2.5, 0.05, v => v.toFixed(2), v => onApply({ mouseSensitivity: v, lookSensitivity: v }));
    addRange('視野角 (FOV)', 'fov', 60, 95, 1, v => `${Math.round(v)}°`, v => onApply({ fov: v }));
    addRange('音量', 'volume', 0, 1, 0.05, v => `${Math.round(v * 100)}%`, v => onApply({ volume: v, muted: v === 0 ? true : false }));

    // 6. チェック類
    addToggle('アンチエイリアス（再起動/再初期化で反映）', 'antialias', v => onApply({ antialias: v }));
    addToggle('低モーション（揺れ・遷移アニメを抑える）', 'reducedMotion', v => onApply({ reducedMotion: v }));
    addToggle('ミュート（サウンド無効）', 'muted', v => onApply({ muted: v }));

    // 7. キー割り当て変更セクション
    const keySection = document.createElement('div');
    keySection.className = 'oset-keys';
    const keyHead = document.createElement('div');
    keyHead.className = 'oset-keys-head';
    const keyTitle = document.createElement('strong');
    keyTitle.textContent = 'キー割り当て（ボタンをクリック後に新しいキーを押下）';
    const resetKeysBtn = document.createElement('button');
    resetKeysBtn.type = 'button';
    resetKeysBtn.className = 'btn btn-subtle btn-xs';
    resetKeysBtn.textContent = '初期キーに戻す';
    resetKeysBtn.onclick = () => {
      onApply({ keyBindings: { ...DEFAULT_KEY_BINDINGS } });
      render();
    };
    keyHead.append(keyTitle, resetKeysBtn);
    keySection.appendChild(keyHead);

    const keyGrid = document.createElement('div');
    keyGrid.className = 'oset-keys-grid';
    for (const [action, label] of BINDING_LABELS) {
      const row = document.createElement('div');
      row.className = 'oset-key-row';
      const lbl = document.createElement('span');
      lbl.textContent = label;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = capturingAction === action ? 'btn btn-primary btn-xs' : 'btn btn-secondary btn-xs';
      btn.dataset.rebind = action;
      btn.textContent = capturingAction === action ? 'キーを入力...' : keyCodeToShortLabel(s.keyBindings[action]);
      btn.onclick = () => {
        capturingAction = action;
        render();
      };
      row.append(lbl, btn);
      keyGrid.appendChild(row);
    }
    keySection.appendChild(keyGrid);

    const footer = document.createElement('div');
    footer.className = 'office-settings-foot';
    const unstuckBtn = document.createElement('button');
    unstuckBtn.type = 'button';
    unstuckBtn.className = 'btn btn-secondary btn-xs';
    unstuckBtn.textContent = '初期位置へ復帰 (R)';
    unstuckBtn.onclick = () => {
      onUnstuck?.();
      hide();
    };
    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'btn btn-primary btn-xs';
    doneBtn.textContent = '設定を保存して戻る';
    doneBtn.onclick = () => hide();
    footer.append(unstuckBtn, doneBtn);

    card.append(header, grid, keySection, footer);
    modal.appendChild(card);
  }

  function onCaptureKey(e) {
    if (!capturingAction) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.code !== 'Escape') {
      const cur = getSettings();
      onApply({ keyBindings: { ...cur.keyBindings, [capturingAction]: e.code } });
    }
    capturingAction = null;
    render();
  }

  window.addEventListener('keydown', onCaptureKey, true);

  function show() {
    capturingAction = null;
    render();
    modal.classList.remove('hidden');
  }

  function hide() {
    capturingAction = null;
    modal.classList.add('hidden');
    onClose?.();
  }

  function isOpen() {
    return !modal.classList.contains('hidden');
  }

  function dispose() {
    window.removeEventListener('keydown', onCaptureKey, true);
    modal.remove();
  }

  return { show, hide, toggle: () => (isOpen() ? hide() : show()), isOpen, render, dispose };
}

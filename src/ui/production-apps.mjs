// Task 7（本番11業務アプリ）, Task 4（デスクトップ操作改善）, Task 5（レビュー・誤操作説明・再提出差分）, Task 6（視覚教材統合）
// ファイルシステム・SQL・Git・コード実行の独自バックエンドを持たず、Codex (src/core) と Claude Code (src/virtual) のAPIを直接利用する。
import { diffNetworkConfig, EDUCATIONAL_MODEL_LIMITATIONS } from '../network/model.mjs';
import { GENERATOR_DIFFICULTIES, GENERATOR_FAULT_TYPES, generateNetworkJob } from '../network/generator.mjs';
import { explainMistake } from './mentor-demo.mjs';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const GLOSSARY_DB = {
  cidr: { term: 'CIDR / サブネットマスク', short: 'IPv4アドレスのうちネットワーク部とホスト部の境界をビット数（例: /24, /26）で表す表記です。', example: '/26 は利用可能ホスト62台（255.255.255.192）' },
  gateway: { term: 'デフォルトゲートウェイ', short: '別ネットワーク宛てのパケットを最初に転送する出口ルーターのIPアドレスです。', example: 'PCのGWは同一サブネット内のルーターIFを指定します。' },
  acl: { term: 'ACL（ステートフル / ステートレス）', short: '通信の許可・拒否をルール順で判定するフィルタです。ステートレスでは戻り通信も明示許可が必要です。', example: '末尾の暗黙拒否により、許可されていない通信は破棄されます。' },
  arp: { term: 'ARP（アドレス解決）', short: '同一セグメント内のIPv4アドレスから宛先MACアドレスを調べる仕組みです。', example: 'ターミナルの `arp -a` で学習結果を確認できます。' },
  dns: { term: 'DNS（名前解決）', short: 'ホスト名（例: portal.corp.local）をIPv4アドレスへ変換する仕組み（UDP/53）です。', example: '`nslookup` / `dig` / `resolve` で確認します。' },
  vlan: { term: 'VLAN / 802.1Q トランク', short: '1台のスイッチを論理的に複数のブロードキャストドメインへ分割し、スイッチ間は802.1Qタグ付きトランクで延伸します。', example: 'アクセスポートは単一VLAN、トランクは複数VLANを通します。' },
  nat: { term: 'NAT / NAPT（SNAT・DNAT）', short: 'プライベートIPとグローバルIPを変換します。NAPTはポート番号も組み合わせて複数端末の外部通信を共有します。', example: '往路で変換し、復路で変換表から元のIP/ポートへ復元します。' },
};

const WIKI_DOCS = [
  { id: 'wiki-net-basic', title: 'ネットワーク切り分け基本手順', category: 'ネットワーク', body: '1. L1（ケーブル・リンク状態）を確認\n2. L2（MAC学習・VLAN・トランク）を確認\n3. L3（IP・CIDR・デフォルトゲートウェイ・ルーティング）を確認\n4. L4/ACL（ステートフル/ステートレスと戻り通信・DNS UDP/53）を確認' },
  { id: 'wiki-cli-ref', title: 'コマンドリファレンス（仮想端末・ネットワークCLI）', category: 'リファレンス', body: '・ping <host|ip>: ICMP往路/復路疎通\n・traceroute / tracert <host|ip>: ホップ経路\n・ip addr / ip route / arp -a: 端末IP/経路/ARP\n・nslookup / dig / resolve <host>: DNS解決\n・show interfaces / show vlan / show acl / show mac\n・git status / git add / git commit -m <msg>（Claude Code仮想端末）' },
  { id: 'wiki-simplification', title: '技術仕様とゲーム内簡略化の説明', category: '仕様', body: EDUCATIONAL_MODEL_LIMITATIONS.map(x => `■ ${x.topic}\n【再現範囲】${x.modelScope || x.detail}\n【実機との差異】${x.realDifference || '簡略化あり'}`).join('\n\n') },
];

export function createProductionApps({ bridge, networkVisualizer, mentorDemo, visualLearning, openApp, openDeepLink, onToast, onRefresh }) {
  const uiState = {
    virtualFilePath: '/work/README.md',
    virtualFileText: '',
    editorError: '',
    sqlError: '',
    termLogs: [],
    termCmdHistory: [],
    termCmdCursor: -1,
    chatHistory: [
      { author: '佐藤（上司）', time: '09:10', text: 'お疲れさまです！業務管理からCodex共通研修やネットワーク優先3業務（NE-01 / NE-02 / NE-09）を進めてください。' },
    ],
    wikiSearch: '',
    docsTab: 'wiki', // 'wiki' | 'visual'
    activeWikiId: 'wiki-net-basic',
    reviewMode: 'network', // 'network' | 'codex'
  };

  function getActiveCodexAttempt() {
    const gs = bridge.getGameState();
    const task = bridge.getActiveCodexTask();
    return { gs, task, attempt: task && gs?.attempts[task.id] };
  }

  // 1. ファイル管理（Codex/Claude 仮想ワークスペースAPI接続・ファイル間移動）
  function renderFiles(container) {
    const { task, attempt } = getActiveCodexAttempt();
    const ws = task && bridge.pack.workspace?.get(task.id);
    if (!ws || !attempt) {
      container.innerHTML = `<div class="app-main"><div class="card"><h4>ファイル管理（Claude Code 仮想FS接続）</h4><p>仮想ファイル操作を伴う共通研修（CT-01 / CT-02 / CT-08）を業務管理から開始すると、ここから実仮想ファイルを閲覧・編集できます。</p><button type="button" class="btn btn-primary btn-xs" data-go-tasks>業務管理を開く</button></div></div>`;
      container.querySelector('[data-go-tasks]')?.addEventListener('click', () => openApp('tasks'));
      return;
    }
    const inspected = ws.inspect(attempt.virtualState);
    const files = inspected?.files || [];
    container.innerHTML = `
      <div class="app-main">
        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:8px;">
            <h4 style="margin:0;">仮想ファイル一覧（対象: ${esc(task.id)} / cwd: <code>${esc(inspected?.cwd || '/')}</code>）</h4>
            <div style="display:flex; gap:5px;">
              <button type="button" class="btn btn-secondary btn-xs" data-go-term>ターミナルを開く</button>
              <button type="button" class="btn btn-secondary btn-xs" data-go-git>Git管理を開く</button>
            </div>
          </div>
          <div style="overflow-x:auto;">
            <table class="data-table">
              <thead><tr><th>パス</th><th>操作</th></tr></thead>
              <tbody>
                ${files.map(f => `<tr><td class="wrap-anywhere"><code>${esc(f.path)}</code></td><td><button type="button" class="btn btn-primary btn-xs" data-open-vf="${esc(f.path)}">コードエディターで開く</button></td></tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;
    container.querySelector('[data-go-term]')?.addEventListener('click', () => openApp('terminal'));
    container.querySelector('[data-go-git]')?.addEventListener('click', () => openApp('git'));
    container.querySelectorAll('[data-open-vf]').forEach(btn => {
      btn.addEventListener('click', () => {
        const res = ws.readFile(attempt.virtualState, btn.dataset.openVf);
        if (res.code === 'OK') {
          uiState.virtualFilePath = btn.dataset.openVf;
          uiState.virtualFileText = res.data.text;
          uiState.editorError = '';
          openApp('editor');
        } else {
          onToast?.(`読込失敗: ${res.code}`, 'warn');
        }
      });
    });
  }

  // 2. コードエディター（Codex edit / writeVirtualFile 接続・ファイル間切替対応）
  function renderEditor(container) {
    const { task, attempt } = getActiveCodexAttempt();
    const ws = task && bridge.pack.workspace?.get(task.id);
    if (!task || !attempt) {
      container.innerHTML = '<div class="app-main"><div class="card">業務管理からCodex業務（TR-DEMO, CT-01〜08, PG-02/04/06）を開始するとここで編集できます。</div></div>';
      return;
    }
    if (ws) {
      const files = ws.inspect(attempt.virtualState)?.files || [];
      const lineCount = String(uiState.virtualFileText || '').split('\n').length;
      container.innerHTML = `
        <div class="dark-pane">
          <div style="display:flex; gap:6px; padding:6px 10px; background:var(--code-surface); align-items:center; flex-wrap:wrap;">
            <select class="select" style="background:#141c26; color:#fff; border-color:#334155;" data-vf-pick aria-label="ファイル切替">
              ${files.map(f => `<option value="${esc(f.path)}" ${f.path === uiState.virtualFilePath ? 'selected' : ''}>${esc(f.path)}</option>`).join('')}
            </select>
            <input class="input" style="flex:1; min-width:140px; background:#141c26; color:#fff; border-color:#334155;" data-vf-path value="${esc(uiState.virtualFilePath)}" />
            <span style="font-size:11px; color:#94a3b8;">${lineCount}行</span>
            <button type="button" class="btn btn-secondary btn-xs" data-vf-load>読込</button>
            <button type="button" class="btn btn-primary btn-xs" data-vf-save>仮想FSへ保存</button>
            <button type="button" class="btn btn-subtle btn-xs" style="color:#e2e8f0;" data-vf-files>📁 一覧</button>
          </div>
          ${uiState.editorError ? `<div class="inline-error" role="alert" style="margin:6px;">${esc(uiState.editorError)}</div>` : ''}
          <textarea style="flex:1; background:#141c26; color:#e6edf3; border:none; padding:10px; font-family:var(--font-mono); line-height:1.55; resize:none;" data-vf-text aria-label="ファイル本文">${esc(uiState.virtualFileText)}</textarea>
        </div>
      `;
      const loadPath = p => {
        uiState.virtualFilePath = p;
        const r = ws.readFile(attempt.virtualState, p);
        if (r.code === 'OK') { uiState.virtualFileText = r.data.text; uiState.editorError = ''; }
        else uiState.editorError = `ファイル読込失敗 (${r.code}): ${p}`;
        renderEditor(container);
      };
      container.querySelector('[data-vf-pick]')?.addEventListener('change', e => loadPath(e.target.value));
      container.querySelector('[data-vf-load]').addEventListener('click', () => loadPath(container.querySelector('[data-vf-path]').value.trim()));
      container.querySelector('[data-vf-files]').addEventListener('click', () => openApp('files'));
      container.querySelector('[data-vf-save]').addEventListener('click', () => {
        uiState.virtualFilePath = container.querySelector('[data-vf-path]').value.trim();
        uiState.virtualFileText = container.querySelector('[data-vf-text]').value;
        const r = bridge.dispatchCodex('writeVirtualFile', { taskId: task.id, path: uiState.virtualFilePath, text: uiState.virtualFileText });
        uiState.editorError = r.code === 'OK' ? '' : `書き込みエラー: ${r.code}`;
        onToast?.(r.code === 'OK' ? '仮想ファイルへ書き込みました。' : `エラー: ${r.code}`, r.code === 'OK' ? 'ok' : 'warn');
        renderEditor(container);
      });
      return;
    }

    container.innerHTML = `
      <div class="dark-pane">
        <div style="display:flex; justify-content:space-between; padding:6px 10px; background:var(--code-surface); align-items:center; flex-wrap:wrap; gap:6px;">
          <span>Codex作業領域: <strong>${esc(task.id)} ${esc(task.title)}</strong></span>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-primary btn-xs" data-codex-edit-save>変更を反映</button>
            <button type="button" class="btn btn-secondary btn-xs" data-codex-to-rev>提出・レビュー</button>
          </div>
        </div>
        ${uiState.editorError ? `<div class="inline-error" role="alert" style="margin:6px;">${esc(uiState.editorError)}</div>` : ''}
        <textarea style="flex:1; background:#141c26; color:#e6edf3; border:none; padding:10px; font-family:var(--font-mono); resize:none;" data-codex-ws aria-label="作業領域">${esc(attempt.workspace)}</textarea>
      </div>
    `;
    container.querySelector('[data-codex-to-rev]').addEventListener('click', () => { uiState.reviewMode = 'codex'; openApp('review'); });
    container.querySelector('[data-codex-edit-save]').addEventListener('click', () => {
      const text = container.querySelector('[data-codex-ws]').value;
      const r = bridge.dispatchCodex('edit', { taskId: task.id, text });
      uiState.editorError = r.code === 'OK' ? '' : `反映エラー (${r.code})`;
      onToast?.(r.code === 'OK' ? '作業領域を更新しました。' : `エラー: ${r.code}`, r.code === 'OK' ? 'ok' : 'warn');
      renderEditor(container);
    });
  }

  // 3. ターミナル（Codex dispatch('command') および ネットワークCLI 接続）
  function renderTerminal(container) {
    const { task, attempt } = getActiveCodexAttempt();
    const canCodexCmd = Boolean(task && attempt && (bridge.pack.workspace?.get(task.id) || task.terminalConditions || task.networkConditions || task.role === 'programmer'));

    container.innerHTML = `
      <div class="dark-pane">
        <div style="padding:6px 10px; background:var(--code-surface); font-size:12px; display:flex; justify-content:space-between; flex-wrap:wrap; gap:6px;">
          <span>接続先: ${canCodexCmd ? `Codex仮想端末 (${esc(task.id)}) + ネットワークCLI` : `ネットワーク診断CLI (${esc(bridge.getActiveNetworkJobId())})`}</span>
          <button type="button" class="btn btn-subtle btn-xs" style="color:#cbd5e1;" data-term-clear>ログ消去</button>
        </div>
        <div style="flex:1; padding:10px; overflow:auto; white-space:pre-wrap; word-break:break-word; font-size:12.5px;" id="prod-term-out" aria-live="polite">${esc(uiState.termLogs.join('\n\n') || 'コマンドを入力してください（例: ping 10.20.2.10, ip addr, ip route, arp -a, show acl, pwd, ls, git status）')}</div>
        <form style="display:flex; gap:6px; padding:8px; background:#0f151d;" data-prod-term-form>
          <input class="input" style="flex:1; background:#141c26; color:#fff; border-color:#334155;" data-term-input placeholder="コマンドを入力..." aria-label="ターミナルコマンド入力" />
          <button type="submit" class="btn btn-primary btn-xs">実行</button>
        </form>
      </div>
    `;
    container.querySelector('[data-term-clear]')?.addEventListener('click', () => { uiState.termLogs = []; renderTerminal(container); });
    const termInput = container.querySelector('[data-term-input]');
    termInput?.addEventListener('keydown', e => {
      if (e.key === 'ArrowUp' && uiState.termCmdHistory.length) {
        e.preventDefault();
        uiState.termCmdCursor = uiState.termCmdCursor < 0
          ? uiState.termCmdHistory.length - 1
          : Math.max(0, uiState.termCmdCursor - 1);
        termInput.value = uiState.termCmdHistory[uiState.termCmdCursor] || '';
      } else if (e.key === 'ArrowDown' && uiState.termCmdHistory.length) {
        e.preventDefault();
        if (uiState.termCmdCursor < 0) return;
        uiState.termCmdCursor += 1;
        if (uiState.termCmdCursor >= uiState.termCmdHistory.length) {
          uiState.termCmdCursor = -1;
          termInput.value = '';
        } else {
          termInput.value = uiState.termCmdHistory[uiState.termCmdCursor] || '';
        }
      }
    });
    container.querySelector('[data-prod-term-form]').addEventListener('submit', e => {
      e.preventDefault();
      const inp = container.querySelector('[data-term-input]');
      const line = inp.value.trim();
      if (!line) return;
      uiState.termCmdHistory.push(line);
      if (uiState.termCmdHistory.length > 50) uiState.termCmdHistory.shift();
      uiState.termCmdCursor = -1;
      const bin = line.split(/\s+/)[0];
      const isNetCmd = ['ping', 'traceroute', 'tracert', 'ip', 'arp', 'nslookup', 'dig', 'show'].includes(bin);
      if (isNetCmd || !canCodexCmd) {
        const res = bridge.runNetworkCliCommand(line);
        uiState.termLogs.push(`$ ${line}\n${res.stdout || res.code}`);
      } else {
        const res = bridge.dispatchCodex('command', { taskId: task.id, line });
        uiState.termLogs.push(`$ ${line}\n${res.data?.stdout || (res.data ? JSON.stringify(res.data, null, 2) : res.code)}`);
      }
      inp.value = '';
      renderTerminal(container);
    });
  }

  // 4. SQL管理（Codex CT-06 / DBE SQLite WASM 接続）
  function renderSql(container) {
    const { task, attempt } = getActiveCodexAttempt();
    const isSqlTask = Boolean(task && bridge.pack.sql?.get(task.id));
    if (!isSqlTask || !attempt) {
      container.innerHTML = `<div class="app-main"><div class="card"><h4>SQL管理（Codex / Claude Code SQLite WASM 連携）</h4><p>独自SQLバックエンドは作成せず、Codex統合済みの <code>CT-06</code> および <code>DBE</code> 評価器へ直接接続します。業務管理から対象業務を開始すると実行・検証できます。</p><button type="button" class="btn btn-primary btn-xs" data-open-tasks>業務管理で SQL 業務を選択</button></div></div>`;
      container.querySelector('[data-open-tasks]')?.addEventListener('click', () => openApp('tasks'));
      return;
    }
    const pubReport = bridge.checkActiveCodexPublic();
    container.innerHTML = `
      <div class="app-main">
        <div class="card">
          <h4>SQL管理（${esc(task.id)}: SQLite WASM 読み取り・検証）</h4>
          ${uiState.sqlError ? `<div class="inline-error" role="alert" style="margin-bottom:8px;">${esc(uiState.sqlError)}</div>` : ''}
          <textarea class="textarea" style="width:100%; height:200px; font-family:var(--font-mono);" data-sql-json aria-label="SQL作業領域">${esc(attempt.workspace)}</textarea>
          <div style="display:flex; gap:8px; margin-top:8px; flex-wrap:wrap;">
            <button type="button" class="btn btn-primary btn-xs" data-sql-save>クエリを保存・公開テスト</button>
            <button type="button" class="btn btn-secondary btn-xs" data-sql-to-rev>提出・レビュー画面へ</button>
          </div>
          ${pubReport ? `<div class="card-muted" style="margin-top:8px;">公開テスト結果: <strong style="color:${pubReport.passed ? 'var(--ok)' : 'var(--err)'};">${pubReport.passed ? '合格' : '要修正'}</strong> (${esc(pubReport.code)})</div>` : ''}
        </div>
      </div>
    `;
    container.querySelector('[data-sql-to-rev]')?.addEventListener('click', () => { uiState.reviewMode = 'codex'; openApp('review'); });
    container.querySelector('[data-sql-save]').addEventListener('click', () => {
      const text = container.querySelector('[data-sql-json]').value;
      const r = bridge.dispatchCodex('edit', { taskId: task.id, text });
      uiState.sqlError = r.code === 'OK' ? '' : `保存エラー (${r.code})`;
      renderSql(container);
    });
  }

  // 5. ネットワーク管理
  function renderNetwork(container, opts) {
    networkVisualizer.render(container, opts);
  }

  // 6. Git管理（Codex/Claude 仮想Git + 模擬PR API接続）
  function renderGit(container) {
    const { task, attempt } = getActiveCodexAttempt();
    const ws = task && bridge.pack.workspace?.get(task.id);
    if (!ws || !attempt) {
      container.innerHTML = '<div class="app-main"><div class="card"><h4>Git管理（Claude Code 仮想Git接続）</h4><p>仮想Git対象業務（CT-02 / CT-08）を業務管理から開始すると、状態確認・ステージング・コミット・模擬PR操作を行えます。</p></div></div>';
      return;
    }
    const stRes = bridge.dispatchCodex('command', { taskId: task.id, line: 'git status' });
    container.innerHTML = `
      <div class="app-main">
        <div class="card">
          <h4>Gitステータス（${esc(task.id)}）</h4>
          <pre class="wrap-anywhere" style="background:#141c26; color:#e6edf3; padding:10px; border-radius:6px; font-size:12px;">${esc(stRes.data?.stdout || JSON.stringify(stRes.data || stRes.code))}</pre>
          <div style="display:flex; flex-wrap:wrap; gap:6px;">
            <button type="button" class="btn btn-secondary btn-xs" data-git-add>git add .</button>
            <input class="input" data-git-msg placeholder="コミットメッセージ" value="update" />
            <button type="button" class="btn btn-primary btn-xs" data-git-commit>git commit</button>
            <button type="button" class="btn btn-subtle btn-xs" data-git-files>📁 ファイル管理</button>
          </div>
        </div>
        ${task.id === 'CT-08' ? `
          <div class="card">
            <h4>模擬 Pull Request（Codex API接続）</h4>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button type="button" class="btn btn-secondary btn-xs" data-pr-open>模擬PR作成</button>
              <button type="button" class="btn btn-secondary btn-xs" data-pr-rev>模擬レビュー依頼</button>
              <button type="button" class="btn btn-primary btn-xs" data-pr-merge>模擬PR統合</button>
            </div>
          </div>
        ` : ''}
      </div>
    `;
    container.querySelector('[data-git-files]')?.addEventListener('click', () => openApp('files'));
    container.querySelector('[data-git-add]')?.addEventListener('click', () => { bridge.dispatchCodex('command', { taskId: task.id, line: 'git add .' }); renderGit(container); });
    container.querySelector('[data-git-commit]')?.addEventListener('click', () => {
      const m = container.querySelector('[data-git-msg]').value.trim() || 'update';
      const r = bridge.dispatchCodex('command', { taskId: task.id, line: `git commit -m ${m}` });
      onToast?.(r.code === 'OK' ? 'コミットしました。' : r.code, r.code === 'OK' ? 'ok' : 'warn');
      renderGit(container);
    });
    container.querySelector('[data-pr-open]')?.addEventListener('click', () => { bridge.dispatchCodex('openVirtualPull', { taskId: task.id, pull: { source: 'feature/color', target: 'main', title: 'サイトの色を変更' } }); onToast?.('模擬PRを作成しました。', 'ok'); });
    container.querySelector('[data-pr-rev]')?.addEventListener('click', () => { bridge.dispatchCodex('requestVirtualReview', { taskId: task.id, number: 1 }); onToast?.('模擬レビューを依頼しました。', 'ok'); });
    container.querySelector('[data-pr-merge]')?.addEventListener('click', () => { bridge.dispatchCodex('mergeVirtualPull', { taskId: task.id, number: 1 }); onToast?.('模擬PRを統合しました。', 'ok'); });
  }

  // 7. 社内チャット（Codex dialogue 接続・長文折り返し）
  function renderChat(container) {
    const { task, attempt } = getActiveCodexAttempt();
    container.innerHTML = `
      <div class="app-main" style="display:flex; flex-direction:column; height:100%;">
        <div style="flex:1; overflow:auto;">
          ${uiState.chatHistory.map(m => `<div class="card-muted wrap-anywhere"><strong>${esc(m.author)}</strong> <small>${esc(m.time)}</small><div>${esc(m.text)}</div></div>`).join('')}
          ${task && attempt ? `
            <div class="card">
              <h4>上司へ相談（${esc(task.id)}）</h4>
              <div style="display:flex; flex-wrap:wrap; gap:5px;">
                ${task.dialogue.map(d => `<button type="button" class="btn btn-secondary btn-xs" data-talk="${esc(d.id)}">${esc(d.label)}</button>`).join('')}
              </div>
              ${task.dialogue.filter(d => attempt.dialogue.includes(d.id)).map(d => `<div class="card-muted wrap-anywhere" style="margin-top:6px;"><strong>返答:</strong> ${esc(d.reply)}</div>`).join('')}
            </div>
          ` : ''}
        </div>
        <form style="display:flex; gap:6px; margin-top:8px;" data-chat-send>
          <input class="input" style="flex:1;" placeholder="上司やチームへ報告..." aria-label="チャットメッセージ" />
          <button type="submit" class="btn btn-primary btn-xs">送信</button>
        </form>
      </div>
    `;
    container.querySelectorAll('[data-talk]').forEach(b => b.addEventListener('click', () => { bridge.dispatchCodex('talk', { taskId: task.id, choice: b.dataset.talk }); renderChat(container); }));
    container.querySelector('[data-chat-send]').addEventListener('submit', e => {
      e.preventDefault();
      const inp = e.target.querySelector('input');
      if (!inp.value.trim()) return;
      uiState.chatHistory.push({ author: 'あなた', time: '09:44', text: inp.value.trim() });
      renderChat(container);
    });
  }

  // 8. 社内メール（ディープリンク・用語ポップオーバー・視覚教材への直接リンク）
  function renderMail(container) {
    container.innerHTML = `
      <div class="app-main">
        <div class="card wrap-anywhere">
          <h4>受信: 技術検証版 優先ネットワーク業務の割り当て</h4>
          <p style="font-size:13px;">まずは <button type="button" class="deep-link" data-dl-job="NE-01" data-dl-tab="ipam">NE-01 サブネット設計</button>、<button type="button" class="deep-link" data-dl-job="NE-02" data-dl-tab="topology">NE-02 基本疎通障害</button>、<button type="button" class="deep-link" data-dl-job="NE-09" data-dl-tab="config">NE-09 ACL変更</button> を確認してください。<br />用語の <span class="glossary-term" data-term="cidr">CIDR</span>・<span class="glossary-term" data-term="acl">ACL</span>・<span class="glossary-term" data-term="vlan">VLAN</span>・<span class="glossary-term" data-term="nat">NAT</span> はクリックでその場で確認できます。</p>
          <p style="font-size:12.5px; margin-bottom:0;">6分野の対話型視覚教材は <button type="button" class="deep-link" data-dl-visual="vl-net-l2l3">社内技術資料 → 視覚教材ラボ</button> からいつでも開けます。</p>
        </div>
      </div>
    `;
    container.querySelectorAll('[data-dl-job]').forEach(b => b.addEventListener('click', () => {
      openDeepLink?.({ app: 'network', job: b.dataset.dlJob, tab: b.dataset.dlTab });
    }));
    container.querySelector('[data-dl-visual]')?.addEventListener('click', e => {
      openDeepLink?.({ app: 'docs', docsTab: 'visual', lesson: e.target.dataset.dlVisual });
    });
  }

  // 9. 業務管理（Codex進行・職種配属 + ネットワーク業務カタログ & 難易度対応生成機能）
  function renderTasks(container) {
    const gs = bridge.getGameState();
    const codexTasks = bridge.scopedTasks();
    const netJob = bridge.getNetworkJob();
    const netProg = bridge.getNetworkProgress();
    const phaseLabels = { onboarding: '入社', common: '共通研修', placement: '配属', specialty: '専門研修', work: '実務' };

    container.innerHTML = `
      <div class="app-split">
        <div class="app-side">
          <strong style="font-size:11px;">Codex 共通進行</strong>
          <div class="card-muted" style="padding:7px; font-size:11.5px;">
            段階: <strong>${esc(phaseLabels[gs?.phase] || gs?.phase)}</strong><br />
            職種: ${esc(gs?.role || '未配属')}
            <div style="margin-top:6px; display:flex; flex-wrap:wrap; gap:4px;">
              ${gs?.phase === 'placement' ? bridge.pack.roles.map(r => `<button type="button" class="btn btn-secondary btn-xs" data-sel-role="${esc(r.id)}">${esc(r.name)}</button>`).join('') : ''}
              ${gs?.phase !== 'work' ? '<button type="button" class="btn btn-primary btn-xs" data-codex-adv>次の段階へ</button>' : ''}
            </div>
          </div>
          ${codexTasks.map(t => `<button type="button" class="side-btn ${bridge.getActiveCodexTask()?.id === t.id ? 'active' : ''}" data-pick-codex="${esc(t.id)}"><span>${esc(t.id)}</span><span class="badge badge-neutral">${esc(gs.attempts[t.id]?.status || '未着手')}</span></button>`).join('')}

          <strong style="font-size:11px; margin-top:8px;">ネットワーク業務 (CT/NE/PJ)</strong>
          ${bridge.networkCatalog.map(j => `
            <button type="button" class="side-btn ${j.id === netJob.id ? 'active' : ''}" data-pick-net="${esc(j.id)}">
              <span>${esc(j.id)}${j.provisional ? ' (暫定)' : ''}</span>
              ${netProg.completedIds.includes(j.id) ? '<span class="badge badge-ok">承認</span>' : '<span class="badge badge-neutral">未完</span>'}
            </button>
          `).join('')}
        </div>

        <div class="app-main">
          <div class="card wrap-anywhere">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
              <div>
                <span class="badge ${netJob.provisional ? 'badge-warn' : 'badge-info'}">${netJob.provisional ? '暫定仕様（Gemini差替対応）' : '技術検証 優先業務'}</span>
                <h3 style="margin:4px 0 0; font-size:15px;">${esc(netJob.title)}</h3>
              </div>
              <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button type="button" class="btn btn-secondary btn-xs" data-start-demo>▶ 上司の実演（隔離環境）</button>
                <button type="button" class="btn btn-primary btn-xs" data-open-net>🌐 ネットワーク管理</button>
                <button type="button" class="btn btn-primary btn-xs" data-open-review>✅ 提出・レビュー</button>
              </div>
            </div>
            <p style="font-size:13px; margin:8px 0;">${esc(netJob.summary)}</p>
            <div style="font-size:12px; color:var(--text-sub);">${esc(netJob.simplificationDisclosure)}</div>
          </div>

          <div class="card">
            <h4>継続ネットワーク訓練業務の自動生成（シード再現・難易度・複合障害対応）</h4>
            <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center;">
              <input class="input" type="number" style="width:88px;" data-gen-seed value="2027" aria-label="生成シード" />
              <select class="select" data-gen-type aria-label="障害カテゴリ">${GENERATOR_FAULT_TYPES.map(ft => `<option value="${ft}">${ft}</option>`).join('')}</select>
              <select class="select" data-gen-diff aria-label="難易度">${GENERATOR_DIFFICULTIES.map(d => `<option value="${d}" ${d === 'standard' ? 'selected' : ''}>${d === 'beginner' ? '初級' : d === 'advanced' ? '上級' : '標準'}</option>`).join('')}</select>
              <button type="button" class="btn btn-secondary btn-xs" data-gen-run>訓練業務を生成して開始</button>
            </div>
          </div>

          ${bridge.getActiveCodexTask() ? (() => {
            const ct = bridge.getActiveCodexTask();
            const att = gs.attempts[ct.id];
            return `
              <div class="card-muted wrap-anywhere">
                <h4>選択中のCodex共通/職種業務: ${esc(ct.id)} ${esc(ct.title)}</h4>
                <p style="font-size:12.5px; margin:4px 0 8px;">${esc(ct.instructions)}</p>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                  ${!att ? '<button type="button" class="btn btn-primary btn-xs" data-cx-start>業務を開始</button>' : ''}
                  ${att?.status === 'paused' ? '<button type="button" class="btn btn-primary btn-xs" data-cx-resume>再開</button>' : ''}
                  ${att?.status === 'working' || att?.status === 'revision' ? '<button type="button" class="btn btn-secondary btn-xs" data-cx-edit>エディター/SQL/端末で作業</button><button type="button" class="btn btn-primary btn-xs" data-cx-rev>提出・レビュー画面へ</button>' : ''}
                </div>
              </div>
            `;
          })() : ''}
        </div>
      </div>
    `;

    container.querySelectorAll('[data-sel-role]').forEach(b => b.addEventListener('click', () => { bridge.dispatchCodex('selectRole', { role: b.dataset.selRole }); onRefresh?.(); }));
    container.querySelector('[data-codex-adv]')?.addEventListener('click', () => { const r = bridge.dispatchCodex('advance'); if (r.code !== 'OK') onToast?.(`段階進行不可: ${r.code}`, 'warn'); onRefresh?.(); });
    container.querySelectorAll('[data-pick-codex]').forEach(b => b.addEventListener('click', () => { bridge.selectCodexTask(b.dataset.pickCodex); renderTasks(container); }));
    container.querySelectorAll('[data-pick-net]').forEach(b => b.addEventListener('click', () => { bridge.selectNetworkJob(b.dataset.pickNet); networkVisualizer.resetForJob(); onRefresh?.(); }));
    container.querySelector('[data-start-demo]')?.addEventListener('click', () => mentorDemo.start(netJob.demoSteps || []));
    container.querySelector('[data-open-net]')?.addEventListener('click', () => openApp('network', { subTab: 'topology' }));
    container.querySelector('[data-open-review]')?.addEventListener('click', () => { uiState.reviewMode = 'network'; openApp('review'); });
    container.querySelector('[data-gen-run]')?.addEventListener('click', () => {
      const gen = generateNetworkJob({
        seed: Number(container.querySelector('[data-gen-seed]').value),
        faultType: container.querySelector('[data-gen-type]').value,
        difficulty: container.querySelector('[data-gen-diff]').value,
      });
      bridge.selectNetworkJob(gen.id, gen);
      networkVisualizer.resetForJob();
      onToast?.(`${gen.title} を生成しました。`, 'ok');
      openApp('network', { subTab: 'topology' });
    });
    container.querySelector('[data-cx-start]')?.addEventListener('click', () => { bridge.dispatchCodex('start', { taskId: bridge.getActiveCodexTask().id }); onRefresh?.(); });
    container.querySelector('[data-cx-resume]')?.addEventListener('click', () => { bridge.dispatchCodex('resume', { taskId: bridge.getActiveCodexTask().id }); onRefresh?.(); });
    container.querySelector('[data-cx-edit]')?.addEventListener('click', () => {
      const ct = bridge.getActiveCodexTask();
      openApp(bridge.pack.sql?.get(ct.id) ? 'sql' : 'editor');
    });
    container.querySelector('[data-cx-rev]')?.addEventListener('click', () => { uiState.reviewMode = 'codex'; openApp('review'); });
  }

  // 10. 社内技術資料・初心者支援・視覚教材ラボ（Task 10 & Task 6）
  function renderDocs(container, opts = {}) {
    if (opts.docsTab) uiState.docsTab = opts.docsTab;
    if (opts.lesson && visualLearning) visualLearning.selectLesson(opts.lesson);

    const q = uiState.wikiSearch.toLowerCase();
    const matchedTerms = Object.entries(GLOSSARY_DB).filter(
      ([k, v]) => !q || k.includes(q) || v.term.toLowerCase().includes(q) || v.short.toLowerCase().includes(q),
    );
    const activeDoc = WIKI_DOCS.find(d => d.id === uiState.activeWikiId) || WIKI_DOCS[0];
    const netJob = bridge.getNetworkJob();
    const revealed = bridge.getNetworkProgress().hintsRevealed[netJob.id] || 0;

    container.innerHTML = `
      <div style="display:flex; flex-direction:column; height:100%;">
        <div class="net-tabs" role="tablist">
          <button type="button" role="tab" aria-selected="${uiState.docsTab === 'wiki'}" class="net-tab ${uiState.docsTab === 'wiki' ? 'active' : ''}" data-docs-tab="wiki">📘 社内Wiki・用語・段階的ヒント</button>
          <button type="button" role="tab" aria-selected="${uiState.docsTab === 'visual'}" class="net-tab ${uiState.docsTab === 'visual' ? 'active' : ''}" data-docs-tab="visual">🧪 視覚教材ラボ（6分野・外部JSON読込）</button>
        </div>
        ${uiState.docsTab === 'visual'
          ? '<div class="app-main" style="flex:1;" id="visual-learning-mount"></div>'
          : `
            <div class="app-split" style="flex:1;">
              <div class="app-side">
                <strong style="font-size:11px;">社内Wiki・資料</strong>
                ${WIKI_DOCS.map(d => `<button type="button" class="side-btn ${d.id === activeDoc.id ? 'active' : ''}" data-wiki-id="${d.id}">${esc(d.title)}</button>`).join('')}
                <strong style="font-size:11px; margin-top:8px;">段階的ヒント (${esc(netJob.id)})</strong>
                <button type="button" class="btn btn-secondary btn-xs" data-hint-more>ヒントを1段階開く (${revealed}/${(netJob.hints || []).length})</button>
                ${(netJob.hints || []).slice(0, revealed).map((h, i) => `<div class="card-muted wrap-anywhere" style="font-size:11.5px; margin-top:4px;"><strong>ヒント${i + 1}:</strong> ${esc(h)}</div>`).join('')}
              </div>
              <div class="app-main">
                <div class="card wrap-anywhere">
                  <span class="badge badge-info">${esc(activeDoc.category)}</span>
                  <h3 style="margin:4px 0 8px;">${esc(activeDoc.title)}</h3>
                  <pre class="wrap-anywhere" style="white-space:pre-wrap; font-family:var(--font-sans); margin:0; font-size:13px;">${esc(activeDoc.body)}</pre>
                </div>
                <div class="card">
                  <h4>用語検索（クリックで解説ポップオーバー表示）</h4>
                  <input class="input" style="width:100%; margin-bottom:8px;" data-glossary-search value="${esc(uiState.wikiSearch)}" placeholder="用語を検索（例: CIDR, ACL, ARP, DNS, VLAN, NAT）..." />
                  ${matchedTerms.map(([k, v]) => `<div class="card-muted wrap-anywhere"><span class="glossary-term" data-term="${k}">${esc(v.term)}</span> — ${esc(v.short)}</div>`).join('')}
                </div>
              </div>
            </div>
          `}
      </div>
    `;

    container.querySelectorAll('[data-docs-tab]').forEach(b => b.addEventListener('click', () => {
      uiState.docsTab = b.dataset.docsTab;
      renderDocs(container);
    }));

    if (uiState.docsTab === 'visual' && visualLearning) {
      visualLearning.render(container.querySelector('#visual-learning-mount'));
      return;
    }

    container.querySelectorAll('[data-wiki-id]').forEach(b => b.addEventListener('click', () => { uiState.activeWikiId = b.dataset.wikiId; renderDocs(container); }));
    container.querySelector('[data-hint-more]')?.addEventListener('click', () => {
      const max = (netJob.hints || []).length;
      bridge.getNetworkProgress().hintsRevealed[netJob.id] = Math.min(max, revealed + 1);
      renderDocs(container);
    });
    container.querySelector('[data-glossary-search]')?.addEventListener('input', e => {
      uiState.wikiSearch = e.target.value;
      renderDocs(container);
    });
  }

  // 11. 提出・レビュー・修正UI（Task 9 & Task 5: 必須vs推奨区別・直接ジャンプ・誤操作説明・再提出変更差分）
  function renderReview(container) {
    const netJob = bridge.getNetworkJob();
    const netProg = bridge.getNetworkProgress();
    const initSnap = netProg.initialSnapshotByJob[netJob.id] || netJob.initialTopology;
    const diffs = diffNetworkConfig(initSnap, bridge.networkSimulator.exportConfig());
    const resubDiffs = bridge.getResubmissionDiff(netJob.id);
    const history = netProg.reviewHistory[netJob.id] || [];
    const latest = history[0] || null;

    container.innerHTML = `
      <div class="app-main">
        <div style="display:flex; gap:6px; margin-bottom:10px; flex-wrap:wrap;">
          <button type="button" class="btn ${uiState.reviewMode === 'network' ? 'btn-primary' : 'btn-secondary'} btn-xs" data-rev-mode="network">ネットワーク業務 (${esc(netJob.id)})</button>
          <button type="button" class="btn ${uiState.reviewMode === 'codex' ? 'btn-primary' : 'btn-secondary'} btn-xs" data-rev-mode="codex">Codex共通/職種業務 (${esc(bridge.getActiveCodexTask()?.id || '未選択')})</button>
        </div>

        ${uiState.reviewMode === 'network' ? `
          <div class="card wrap-anywhere">
            <h4>提出前確認・成果物の差分（${esc(netJob.title)}）</h4>
            <div style="font-size:12px; margin-bottom:8px;">初期状態からの変更: ${diffs.length}件 ${diffs.length ? `<ul>${diffs.map(d => `<li>${esc(d.summary)}</li>`).join('')}</ul>` : '（未変更）'}</div>
            ${resubDiffs && latest && !latest.passed ? `
              <div class="card-muted" style="border-left:4px solid var(--brand); font-size:12px;">
                <strong>前回提出からの変更確認（再提出差分: ${resubDiffs.length}件）</strong>
                ${resubDiffs.length ? `<ul style="margin:4px 0 0;">${resubDiffs.map(d => `<li>${esc(d.summary)}</li>`).join('')}</ul>` : '<div>前回提出から設定変更がありません。対象機器を修正してから再提出してください。</div>'}
              </div>
            ` : ''}
            <textarea class="textarea" style="width:100%; height:64px; margin-bottom:8px;" data-net-report placeholder="業務報告（原因・対応内容・確認結果）">${esc(netProg.reportText[netJob.id] || '')}</textarea>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              <button type="button" class="btn btn-primary btn-xs" data-net-submit>${history.length ? '再提出してレビューを受ける' : '提出してレビューを受ける'}</button>
              <button type="button" class="btn btn-secondary btn-xs" data-net-reset>初期状態へリセット</button>
            </div>
          </div>

          ${latest ? `
            <div class="card wrap-anywhere" style="border-color:${latest.passed ? 'var(--ok)' : 'var(--err)'};">
              <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:8px;">
                <strong>最新レビュー（第${latest.submissionNumber}回提出）</strong>
                <span class="badge ${latest.passed ? 'badge-ok' : 'badge-err'}">${latest.passed ? '承認・完了' : '要修正（差し戻し）'}</span>
              </div>
              <div style="display:flex; flex-direction:column; gap:6px; margin-bottom:8px;">
                ${latest.checks.map(c => `
                  <div style="display:flex; align-items:flex-start; gap:6px; font-size:12.5px; flex-wrap:wrap;">
                    <span class="badge ${c.required ? 'badge-must' : 'badge-rec'}">${c.required ? '必須条件' : '推奨事項'}</span>
                    <span style="color:${c.ok ? 'var(--ok)' : 'var(--err)'}; font-weight:700;">${c.ok ? '✓' : '✕'} ${esc(c.label)}</span>
                    <span style="color:var(--text-sub);">(${esc(c.detail)})</span>
                  </div>
                `).join('')}
              </div>
              ${latest.comments.map(cm => {
                const exp = cm.severity === 'must_fix' ? explainMistake(cm.message) : null;
                return `
                  <div class="card-muted" style="border-left:4px solid ${cm.severity === 'must_fix' ? 'var(--err)' : cm.severity === 'recommended' ? 'var(--brand)' : 'var(--ok)'};">
                    <div><span class="badge ${cm.severity === 'must_fix' ? 'badge-must' : cm.severity === 'recommended' ? 'badge-rec' : 'badge-ok'}">${cm.severity === 'must_fix' ? '要修正（必須）' : cm.severity === 'recommended' ? '推奨アドバイス' : '良好'}</span> ${esc(cm.message)}</div>
                    ${exp ? `<div style="font-size:12px; color:var(--text-sub); margin-top:4px;">💡 <strong>${esc(exp.title)}:</strong> ${esc(exp.guide)}</div>` : ''}
                    <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:6px;">
                      ${cm.targetDeviceId ? `<button type="button" class="btn btn-secondary btn-xs" data-jump-dev="${esc(cm.targetDeviceId)}">→ ${esc(cm.targetDeviceId)} の設定へ移動</button>` : ''}
                      ${cm.severity === 'must_fix' ? '<button type="button" class="btn btn-subtle btn-xs" data-jump-topo>→ 構成図でパケット確認</button>' : ''}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          ` : ''}

          ${history.length > 1 ? `<div class="card-muted"><h4>過去のレビュー履歴 (${history.length}回)</h4>${history.map(h => `<div style="font-size:12px;">第${h.submissionNumber}回 (${h.timestamp}): ${h.passed ? '承認' : '要修正'}${h.changedSinceLast ? ` / 前回比変更 ${h.changedSinceLast.length}件` : ''}</div>`).join('')}</div>` : ''}
        ` : (() => {
          const { task, attempt } = getActiveCodexAttempt();
          if (!task || !attempt) return '<div class="card">Codex業務が開始されていません。</div>';
          return `
            <div class="card wrap-anywhere">
              <h4>Codex業務 提出・レビュー（${esc(task.id)}: ${esc(attempt.status)}）</h4>
              <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:8px;">
                <button type="button" class="btn btn-secondary btn-xs" data-cx-pub>公開テスト確認</button>
                ${attempt.status === 'working' || attempt.status === 'revision' ? '<button type="button" class="btn btn-primary btn-xs" data-cx-sub>提出する</button>' : ''}
                ${attempt.status === 'submitted' ? '<button type="button" class="btn btn-primary btn-xs" data-cx-review>上司レビューを実行</button>' : ''}
                <button type="button" class="btn btn-secondary btn-xs" data-cx-jump-ed>エディター/SQLへ移動</button>
              </div>
              ${attempt.report ? `<div class="card-muted">評価結果: <strong>${attempt.report.passed ? '合格（承認）' : '要修正'}</strong> / code: ${esc(attempt.report.code)}</div>` : ''}
            </div>
          `;
        })()}
      </div>
    `;

    container.querySelectorAll('[data-rev-mode]').forEach(b => b.addEventListener('click', () => { uiState.reviewMode = b.dataset.revMode; renderReview(container); }));
    container.querySelector('[data-net-submit]')?.addEventListener('click', () => {
      const txt = container.querySelector('[data-net-report]')?.value || '';
      const res = bridge.submitNetworkJob(txt);
      onToast?.(res.passed ? `${netJob.id} が承認されました！` : `${netJob.id}: 要修正項目を確認して再提出してください。`, res.passed ? 'ok' : 'warn');
      onRefresh?.();
    });
    container.querySelector('[data-net-reset]')?.addEventListener('click', () => { bridge.resetNetworkJob(); networkVisualizer.resetForJob(); onRefresh?.(); });
    container.querySelectorAll('[data-jump-dev]').forEach(b => b.addEventListener('click', () => openApp('network', { subTab: 'config', deviceId: b.dataset.jumpDev })));
    container.querySelectorAll('[data-jump-topo]').forEach(b => b.addEventListener('click', () => openApp('network', { subTab: 'topology' })));

    const activeCx = bridge.getActiveCodexTask();
    container.querySelector('[data-cx-pub]')?.addEventListener('click', () => { const r = bridge.checkActiveCodexPublic(); onToast?.(`公開テスト: ${r?.passed ? '合格' : '要修正'} (${r?.code})`, r?.passed ? 'ok' : 'warn'); });
    container.querySelector('[data-cx-sub]')?.addEventListener('click', () => { bridge.dispatchCodex('submit', { taskId: activeCx.id }); onRefresh?.(); });
    container.querySelector('[data-cx-review]')?.addEventListener('click', () => { bridge.dispatchCodex('review', { taskId: activeCx.id }); onRefresh?.(); });
    container.querySelector('[data-cx-jump-ed]')?.addEventListener('click', () => openApp(bridge.pack.sql?.get(activeCx.id) ? 'sql' : 'editor'));
  }

  return {
    files: renderFiles,
    editor: renderEditor,
    terminal: renderTerminal,
    sql: renderSql,
    network: renderNetwork,
    git: renderGit,
    chat: renderChat,
    mail: renderMail,
    tasks: renderTasks,
    docs: renderDocs,
    review: renderReview,
  };
}

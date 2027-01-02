// Phase 7: オフライン完結・プロシージャルPBRテクスチャ生成（木材・カーペット・OAフロア・天井・壁・モニター・ホワイトボード・案内看板）
import * as THREE from '../vendor/three.module.min.mjs';

function makeCanvas(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createOfficeTextures() {
  // 1. オフィスカーペットタイル（落ち着いたモダン・ブルーグレー織目）
  const carpet = makeCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#5e6d7e';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) {
      for (let x = 0; x < w; x += 4) {
        const v = ((x * 17 + y * 31) % 15) - 7;
        const stripe = ((x + y) % 8 === 0) ? 4 : 0;
        ctx.fillStyle = `rgb(${93 + v + stripe}, ${107 + v + stripe}, ${123 + v + stripe})`;
        ctx.fillRect(x, y, 4, 4);
      }
    }
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.24)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);
  });
  carpet.wrapS = carpet.wrapT = THREE.RepeatWrapping;
  carpet.repeat.set(16, 12);

  // 2. サーバールーム / 検証室 OA帯電防止タイル
  const techFloor = makeCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#9aa8b8';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#aab7c6';
    ctx.fillRect(6, 6, w / 2 - 10, h / 2 - 10);
    ctx.fillRect(w / 2 + 4, h / 2 + 4, w / 2 - 10, h / 2 - 10);
    ctx.fillStyle = '#94a3b4';
    ctx.fillRect(w / 2 + 4, 6, w / 2 - 10, h / 2 - 10);
    ctx.fillRect(6, h / 2 + 4, w / 2 - 10, h / 2 - 10);
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 3;
    ctx.strokeRect(0, 0, w, h);
    ctx.beginPath();
    ctx.moveTo(w / 2, 0); ctx.lineTo(w / 2, h);
    ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2);
    ctx.stroke();
  });
  techFloor.wrapS = techFloor.wrapT = THREE.RepeatWrapping;
  techFloor.repeat.set(6, 6);

  // 3. 温かみのあるオーク木目（デスク・会議テーブル用）
  const woodLight = makeCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#d6b68f';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 3) {
      const shade = Math.sin(y * 0.14) * 9 + ((y * 13) % 7) - 3;
      ctx.fillStyle = `rgb(${212 + shade}, ${180 + shade}, ${141 + shade})`;
      ctx.fillRect(0, y, w, 3);
    }
    ctx.strokeStyle = 'rgba(120, 82, 46, 0.15)';
    for (let i = 0; i < 16; i++) {
      ctx.beginPath();
      ctx.moveTo(0, i * 16);
      ctx.bezierCurveTo(80, i * 16 + 5, 170, i * 16 - 5, w, i * 16 + 2);
      ctx.stroke();
    }
  });
  woodLight.wrapS = woodLight.wrapT = THREE.RepeatWrapping;

  const woodDark = makeCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#8b684a';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 3) {
      const shade = Math.sin(y * 0.16) * 8 + ((y * 7) % 7) - 3;
      ctx.fillStyle = `rgb(${137 + shade}, ${102 + shade}, ${72 + shade})`;
      ctx.fillRect(0, y, w, 3);
    }
  });
  woodDark.wrapS = woodDark.wrapT = THREE.RepeatWrapping;

  // 4. オフィス壁（明るいオフホワイト壁紙＋巾木＋上部モールディング）
  const wallTex = makeCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) {
      for (let x = 0; x < w; x += 4) {
        const n = ((x * 23 + y * 11) % 5) - 2;
        ctx.fillStyle = `rgb(${241 + n}, ${245 + n}, ${249 + n})`;
        ctx.fillRect(x, y, 4, 4);
      }
    }
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, 0, w, 6);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(0, h - 14, w, 14);
  });
  wallTex.wrapS = wallTex.wrapT = THREE.RepeatWrapping;
  wallTex.repeat.set(6, 1);

  // 5. システム天井パネル（明るいグリッド＋吸音ドット）
  const ceilingTex = makeCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f4f7fb';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#d3dce7';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
    for (let y = 16; y < h - 10; y += 18) {
      for (let x = 16; x < w - 10; x += 18) {
        ctx.fillRect(x, y, 2, 2);
      }
    }
  });
  ceilingTex.wrapS = ceilingTex.wrapT = THREE.RepeatWrapping;
  ceilingTex.repeat.set(11, 8);

  // 6. サーバーラック前面（1U/2Uベゼル・パッチパネルポート列・吸気スリット）
  const rackFront = makeCanvas(256, 512, (ctx, w, h) => {
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, w, h);
    // 左右ラックマウントレール
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(4, 6, 6, h - 12);
    ctx.fillRect(w - 10, 6, 6, h - 12);
    for (let y = 12; y < h - 14; y += 26) {
      const isPatch = y < 140;
      ctx.fillStyle = isPatch ? '#334155' : '#283548';
      ctx.fillRect(14, y, w - 28, 21);
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1;
      ctx.strokeRect(14.5, y + 0.5, w - 29, 20);
      if (isPatch) {
        // RJ45ポート列
        for (let x = 22; x < w - 34; x += 11) {
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(x, y + 5, 7, 10);
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(x + 1, y + 3, 2, 2);
        }
      } else {
        // サーバー吸気ハニカム風スリット＋ドライブベイ
        for (let x = 22; x < w - 76; x += 14) {
          ctx.fillStyle = '#111827';
          ctx.fillRect(x, y + 4, 10, 12);
          ctx.fillStyle = '#475569';
          ctx.fillRect(x + 2, y + 12, 6, 2);
        }
        ctx.fillStyle = '#64748b';
        ctx.fillRect(w - 64, y + 5, 42, 10);
        ctx.fillStyle = '#22c55e';
        ctx.fillRect(w - 58, y + 8, 5, 4);
      }
    }
  });

  // 7. PCモニター画面（開発＆ネットワーク管理UI風発光テクスチャ）
  const screenWork = makeCanvas(512, 320, (ctx, w, h) => {
    ctx.fillStyle = '#101a28';
    ctx.fillRect(0, 0, w, h);
    // トップバー
    ctx.fillStyle = '#1d2d44';
    ctx.fillRect(0, 0, w, 28);
    ctx.fillStyle = '#60a5fa';
    ctx.font = 'bold 14px Consolas, monospace';
    ctx.fillText('WorkOS — IT Career Simulator', 12, 19);
    // 左ウィンドウ（コード/端末）
    ctx.fillStyle = '#162233';
    ctx.fillRect(14, 42, 230, 230);
    ctx.fillStyle = '#38bdf8';
    ctx.font = '12px Consolas, monospace';
    ctx.fillText('$ ip route', 24, 68);
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('default via 10.20.1.1', 24, 88);
    ctx.fillStyle = '#4ade80';
    ctx.fillText('$ ping 10.20.2.10', 24, 118);
    ctx.fillText('64 bytes ttl=62 1.4ms', 24, 138);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText('SELECT * FROM orders', 24, 178);
    ctx.fillText('WHERE status = "OK";', 24, 198);
    // 右ウィンドウ（トポロジー図）
    ctx.fillStyle = '#182638';
    ctx.fillRect(260, 42, 236, 230);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(300, 140); ctx.lineTo(380, 140); ctx.lineTo(455, 100);
    ctx.moveTo(380, 140); ctx.lineTo(455, 190);
    ctx.stroke();
    for (const [nx, ny, col] of [[300, 140, '#3b82f6'], [380, 140, '#f59e0b'], [455, 100, '#22c55e'], [455, 190, '#22c55e']]) {
      ctx.fillStyle = col;
      ctx.fillRect(nx - 18, ny - 14, 36, 28);
    }
    // タスクバー
    ctx.fillStyle = '#0b1320';
    ctx.fillRect(0, h - 26, w, 26);
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(8, h - 21, 56, 16);
  });

  // 8. 研修室ホワイトボード（IT基礎・切り分け図解）
  const whiteboard = makeCanvas(768, 384, (ctx, w, h) => {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1e3a8a';
    ctx.font = 'bold 26px "Yu Gothic UI", sans-serif';
    ctx.fillText('IT基礎研修 — 障害切り分け & 3層構成', 28, 46);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(28, 60); ctx.lineTo(w - 28, 60); ctx.stroke();

    // 図解ボックス
    const boxes = [
      { x: 48, y: 110, label: 'Client PC', sub: '10.0.10.10/24', col: '#2563eb' },
      { x: 240, y: 110, label: 'L2/L3 Switch', sub: 'VLAN 10 / 20', col: '#0f766e' },
      { x: 432, y: 110, label: 'Firewall / ACL', sub: 'TCP 80/443 OK', col: '#b45309' },
      { x: 610, y: 110, label: 'Web / DB', sub: 'DMZ & Internal', col: '#15803d' },
    ];
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#475569';
    ctx.beginPath();
    ctx.moveTo(175, 148); ctx.lineTo(240, 148);
    ctx.moveTo(368, 148); ctx.lineTo(432, 148);
    ctx.moveTo(560, 148); ctx.lineTo(610, 148);
    ctx.stroke();

    for (const b of boxes) {
      ctx.strokeStyle = b.col;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(b.x, b.y, 128, 76);
      ctx.strokeRect(b.x, b.y, 128, 76);
      ctx.fillStyle = b.col;
      ctx.font = 'bold 16px "Yu Gothic UI", sans-serif';
      ctx.fillText(b.label, b.x + 10, b.y + 32);
      ctx.fillStyle = '#334155';
      ctx.font = '13px Consolas, monospace';
      ctx.fillText(b.sub, b.x + 10, b.y + 56);
    }

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 18px "Yu Gothic UI", sans-serif';
    ctx.fillText('確認手順:  L1(ケーブル) → L2(MAC/VLAN) → L3(IP/GW/経路) → L4(ACL/Port)', 40, 250);
    ctx.fillStyle = '#dc2626';
    ctx.font = '16px "Yu Gothic UI", sans-serif';
    ctx.fillText('※ 共通研修 CT-05 / CT-07・視覚教材ラボはここから確認できます', 40, 295);
    ctx.fillStyle = '#2563eb';
    ctx.fillText('※ ステートレスACLでは往路だけでなく復路ルールも確認すること', 40, 330);
  });

  // 9. 窓の外の青空＆都市シルエット（明るい日中自然光リアリティ）
  const skyBackdrop = makeCanvas(512, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#7dd3fc');
    grad.addColorStop(0.55, '#cdeeff');
    grad.addColorStop(1, '#f0f9ff');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    // やわらかい雲
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
    for (const [cx, cy, rw, rh] of [[90, 48, 68, 16], [260, 38, 86, 18], [415, 58, 64, 15]]) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, rw, rh, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // 遠景オフィスビルシルエット
    const bldgs = [[20, 122, 52], [82, 94, 68], [160, 130, 48], [220, 82, 74], [308, 110, 58], [376, 98, 66], [452, 124, 50]];
    for (const [bx, by, bw] of bldgs) {
      ctx.fillStyle = '#9db1c7';
      ctx.fillRect(bx, by, bw, h - by);
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      for (let wy = by + 10; wy < h - 12; wy += 16) {
        for (let wx = bx + 8; wx < bx + bw - 10; wx += 14) {
          ctx.fillRect(wx, wy, 7, 8);
        }
      }
    }
  });

  function createSignTexture(title, accent = '#1f5fd6') {
    return makeCanvas(512, 96, (ctx, w, h) => {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = accent;
      ctx.fillRect(0, 0, 16, h);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 34px "Yu Gothic UI", "Meiryo", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(title, 34, h / 2 + 2);
    });
  }

  return {
    carpet,
    techFloor,
    woodLight,
    woodDark,
    wallTex,
    ceilingTex,
    rackFront,
    screenWork,
    whiteboard,
    skyBackdrop,
    createSignTexture,
    dispose() {
      for (const t of [carpet, techFloor, woodLight, woodDark, wallTex, ceilingTex, rackFront, screenWork, whiteboard, skyBackdrop]) {
        t.dispose();
      }
    },
  };
}

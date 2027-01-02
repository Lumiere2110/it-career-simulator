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
  // 1. オフィスカーペットタイル（落ち着いたモダンブルーグレー）
  const carpet = makeCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#4f5d6b';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) {
      for (let x = 0; x < w; x += 4) {
        const v = ((x * 17 + y * 31) % 19) - 9;
        ctx.fillStyle = `rgb(${78 + v}, ${91 + v}, ${105 + v})`;
        ctx.fillRect(x, y, 4, 4);
      }
    }
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.35)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);
  });
  carpet.wrapS = carpet.wrapT = THREE.RepeatWrapping;
  carpet.repeat.set(16, 12);

  // 2. サーバールーム / 検証室 OA帯電防止タイル
  const techFloor = makeCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#8b99a8';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#9aa8b6';
    ctx.fillRect(6, 6, w / 2 - 10, h / 2 - 10);
    ctx.fillRect(w / 2 + 4, h / 2 + 4, w / 2 - 10, h / 2 - 10);
    ctx.fillStyle = '#8392a2';
    ctx.fillRect(w / 2 + 4, 6, w / 2 - 10, h / 2 - 10);
    ctx.fillRect(6, h / 2 + 4, w / 2 - 10, h / 2 - 10);
    ctx.strokeStyle = '#536272';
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
    ctx.fillStyle = '#c8a882';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 3) {
      const shade = Math.sin(y * 0.14) * 10 + ((y * 13) % 9) - 4;
      ctx.fillStyle = `rgb(${198 + shade}, ${165 + shade}, ${126 + shade})`;
      ctx.fillRect(0, y, w, 3);
    }
    ctx.strokeStyle = 'rgba(110, 74, 42, 0.16)';
    for (let i = 0; i < 16; i++) {
      ctx.beginPath();
      ctx.moveTo(0, i * 16);
      ctx.bezierCurveTo(80, i * 16 + 5, 170, i * 16 - 5, w, i * 16 + 2);
      ctx.stroke();
    }
  });
  woodLight.wrapS = woodLight.wrapT = THREE.RepeatWrapping;

  const woodDark = makeCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#7c5c40';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 3) {
      const shade = Math.sin(y * 0.16) * 8 + ((y * 7) % 7) - 3;
      ctx.fillStyle = `rgb(${120 + shade}, ${88 + shade}, ${62 + shade})`;
      ctx.fillRect(0, y, w, 3);
    }
  });
  woodDark.wrapS = woodDark.wrapT = THREE.RepeatWrapping;

  // 4. オフィス壁（マットなオフホワイト壁紙＋微細ノイズ）
  const wallTex = makeCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#e7edf3';
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 4) {
      for (let x = 0; x < w; x += 4) {
        const n = ((x * 23 + y * 11) % 7) - 3;
        ctx.fillStyle = `rgb(${231 + n}, ${237 + n}, ${243 + n})`;
        ctx.fillRect(x, y, 4, 4);
      }
    }
    // 巾木ライン（下部）
    ctx.fillStyle = '#9aa8b8';
    ctx.fillRect(0, h - 14, w, 14);
  });
  wallTex.wrapS = wallTex.wrapT = THREE.RepeatWrapping;
  wallTex.repeat.set(6, 1);

  // 5. システム天井パネル（グリッド＋吸音ドット）
  const ceilingTex = makeCanvas(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#edf1f6';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
    for (let y = 16; y < h - 10; y += 18) {
      for (let x = 16; x < w - 10; x += 18) {
        ctx.fillRect(x, y, 2, 2);
      }
    }
  });
  ceilingTex.wrapS = ceilingTex.wrapT = THREE.RepeatWrapping;
  ceilingTex.repeat.set(11, 8);

  // 6. サーバーラック前面メッシュ・ベゼル
  const rackFront = makeCanvas(256, 512, (ctx, w, h) => {
    ctx.fillStyle = '#18202c';
    ctx.fillRect(0, 0, w, h);
    for (let y = 10; y < h - 10; y += 22) {
      ctx.fillStyle = '#243040';
      ctx.fillRect(10, y, w - 20, 17);
      ctx.fillStyle = '#0f172a';
      for (let x = 18; x < w - 64; x += 14) {
        ctx.fillRect(x, y + 4, 9, 9);
      }
      ctx.fillStyle = '#334155';
      ctx.fillRect(w - 52, y + 4, 34, 9);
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

  // 9. 窓の外の青空＆都市シルエット（自然光リアリティ）
  const skyBackdrop = makeCanvas(512, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#60a5fa');
    grad.addColorStop(0.55, '#bae6fd');
    grad.addColorStop(1, '#e0f2fe');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    // 遠景オフィスビルシルエット
    ctx.fillStyle = '#94a3b8';
    const bldgs = [[20, 120, 52], [82, 95, 68], [160, 130, 48], [220, 82, 74], [308, 112, 58], [376, 98, 66], [452, 125, 50]];
    for (const [bx, by, bw] of bldgs) {
      ctx.fillRect(bx, by, bw, h - by);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      for (let wy = by + 10; wy < h - 12; wy += 16) {
        for (let wx = bx + 8; wx < bx + bw - 10; wx += 14) {
          ctx.fillRect(wx, wy, 7, 8);
        }
      }
      ctx.fillStyle = '#94a3b8';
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

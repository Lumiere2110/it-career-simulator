(function (globalScope) {
  const APPS = [
    { id: "chat", label: "社内チャット", icon: "💬", group: "comm" },
    { id: "mail", label: "メール", icon: "✉", group: "comm" },
    { id: "task", label: "業務管理", icon: "📋", group: "comm" },
    { id: "file", label: "ファイル管理", icon: "📁", group: "dev" },
    { id: "editor", label: "エディター", icon: "📝", group: "dev" },
    { id: "terminal", label: "ターミナル", icon: "⌨", group: "dev" },
    { id: "sql", label: "SQL管理", icon: "🗄", group: "dev" },
    { id: "network", label: "ネットワーク", icon: "🌐", group: "dev" },
    { id: "review", label: "提出・レビュー", icon: "✅", group: "review" },
    { id: "docs", label: "技術資料", icon: "📘", group: "review" }
  ];

  const GLOSSARY = {
    "bad-gateway": {
      term: "502 Bad Gateway",
      short: "中継サーバー（Nginx等）が、背後にあるAPIサーバーから正常な応答を受け取れないときのHTTPエラーです。",
      example: "現場例: 転送先のポート番号の書き間違いや、APIサーバーの停止時によく発生します。"
    },
    "reverse-proxy": {
      term: "リバースプロキシ（Nginx）",
      short: "外部からのリクエストを最初に受け取り、社内の適切なアプリケーションサーバーへ振り分ける窓口サーバーです。",
      example: "現場例: 80番ポートで受けた `/api/orders` を内部の8080番ポートへ転送します。"
    },
    "port-number": {
      term: "ポート番号",
      short: "1台のサーバー内で動いている複数の通信プログラムを区別するための受付番号です。",
      example: "現場例: Webは80、注文APIは8080、PostgreSQLデータベースは5432のように分かれています。"
    },
    "sql-select": {
      term: "SELECT文（SQL）",
      short: "データベースのテーブルから必要な条件のデータを取り出して確認するための基本命令です。",
      example: "現場例: `WHERE status = 'pending'` を付けると、未処理の注文だけを抽出できます。"
    },
    "diff": {
      term: "差分（diff）",
      short: "ファイルを編集する前と後で、どの行がどう変わったかを一覧で比較する表示形式です。",
      example: "現場例: レビュー提出前に不要な変更が混ざっていないか確認するために使います。"
    },
    "request-id": {
      term: "X-Request-ID",
      short: "1件ごとのHTTPリクエストに付ける追跡用IDヘッダーです。障害時にログを横断調査しやすくします。",
      example: "現場例: Nginxで `proxy_set_header X-Request-ID $request_id;` を設定してAPIへ渡します。"
    }
  };

  const INITIAL_FILES = {
    "infra/nginx.conf": {
      path: "infra/nginx.conf",
      folder: "infra",
      name: "nginx.conf",
      updatedAt: "09:10",
      tag: "要確認",
      summary: "ステージング環境のリバースプロキシ設定。`/api/orders` の転送先ポートを定義しています。",
      originalContent: [
        "# Staging Reverse Proxy Configuration",
        "# Service: order-portal",
        "",
        "events {",
        "  worker_connections 1024;",
        "}",
        "",
        "http {",
        "  upstream order_api_backend {",
        "    server order-api:8080;",
        "  }",
        "",
        "  server {",
        "    listen 80;",
        "    server_name staging.order-portal.local;",
        "",
        "    location /api/orders {",
        "      proxy_pass http://order-api:8081;",
        "      proxy_connect_timeout 5s;",
        "    }",
        "  }",
        "}"
      ].join("\n")
    },
    "infra/ports.yaml": {
      path: "infra/ports.yaml",
      folder: "infra",
      name: "ports.yaml",
      updatedAt: "昨日",
      tag: "参照用",
      summary: "各マイクロサービスの標準待受ポート一覧です。",
      originalContent: [
        "environment: staging-order-cluster",
        "services:",
        "  nginx_proxy:",
        "    listen_port: 80",
        "  order_api:",
        "    listen_port: 8080",
        "    health_path: /api/orders",
        "  postgres_db:",
        "    listen_port: 5432",
        "    database: order_db"
      ].join("\n")
    },
    "src/orderService.js": {
      path: "src/orderService.js",
      folder: "src",
      name: "orderService.js",
      updatedAt: "2日前",
      tag: "正常稼働",
      summary: "注文一覧を取得するNode.js APIサービス本体（ポート8080で待受）。",
      originalContent: [
        "const PORT = process.env.PORT || 8080;",
        "",
        "async function listOrders(db, statusFilter) {",
        "  if (statusFilter) {",
        "    return db.query('SELECT * FROM orders WHERE status = $1', [statusFilter]);",
        "  }",
        "  return db.query('SELECT * FROM orders ORDER BY id ASC');",
        "}",
        "",
        "module.exports = { PORT, listOrders };"
      ].join("\n")
    },
    "sql/check_pending_orders.sql": {
      path: "sql/check_pending_orders.sql",
      folder: "sql",
      name: "check_pending_orders.sql",
      updatedAt: "3日前",
      tag: "定型SQL",
      summary: "保留中（pending）の注文一覧を確認するための参照クエリ。",
      originalContent: [
        "-- 保留中の注文データを確認する",
        "SELECT id, customer_name, status, total_yen",
        "FROM orders",
        "WHERE status = 'pending';"
      ].join("\n")
    },
    "docs/runbook-502.md": {
      path: "docs/runbook-502.md",
      folder: "docs",
      name: "runbook-502.md",
      updatedAt: "先週",
      tag: "手順書",
      summary: "502 Bad Gateway 発生時の一次切り分け・確認手順書。",
      originalContent: [
        "# 502 Bad Gateway 障害対応手順",
        "1. ネットワーク管理またはターミナルでAPIの実稼働ポートを確認する",
        "2. infra/nginx.conf の proxy_pass ポート番号と照合する",
        "3. 不整合があれば修正・保存し、curl またはヘルスチェックで 200 OK を確認する",
        "4. 障害影響確認のため、SQL管理で pending 注文の件数を控えて報告する"
      ].join("\n")
    }
  };

  const SQL_TABLES = {
    orders: {
      columns: ["id", "customer_name", "status", "total_yen", "created_at"],
      rows: [
        { id: 101, customer_name: "株式会社ミライテック", status: "completed", total_yen: 120000, created_at: "08:50" },
        { id: 102, customer_name: "株式会社青空", status: "pending", total_yen: 48000, created_at: "09:12" },
        { id: 103, customer_name: "北日本ロジスティクス", status: "completed", total_yen: 85000, created_at: "09:18" },
        { id: 104, customer_name: "合同会社ハルカ", status: "completed", total_yen: 32000, created_at: "09:21" },
        { id: 105, customer_name: "田中商事", status: "pending", total_yen: 12500, created_at: "09:26" }
      ]
    },
    products: {
      columns: ["sku", "product_name", "stock"],
      rows: [
        { sku: "SRV-01", product_name: "クラウド監視パッケージ", stock: 24 },
        { sku: "NET-02", product_name: "VPNゲートウェイ設定支援", stock: 12 },
        { sku: "DB-03", product_name: "データベース保守パック", stock: 18 }
      ]
    },
    service_logs: {
      columns: ["time", "service", "level", "message"],
      rows: [
        { time: "09:24:10", service: "order-api", level: "INFO", message: "Listening on port 8080" },
        { time: "09:25:02", service: "nginx", level: "ERROR", message: "connect() failed (111: Connection refused) to 127.0.0.1:8081" },
        { time: "09:26:15", service: "nginx", level: "ERROR", message: "502 Bad Gateway on GET /api/orders" }
      ]
    }
  };

  const DOCS_ARTICLES = [
    {
      id: "runbook-502",
      title: "502 Bad Gateway 障害対応手順",
      category: "運用手順書",
      summary: "APIが502エラーを返す際の基本的な切り分け手順です。",
      sections: [
        {
          heading: "1. 影響範囲とポート稼働状況の確認",
          text: "まずは [[term:bad-gateway|502 Bad Gateway]] の発生箇所を [[app:network|ネットワーク管理]] または [[app:terminal|ターミナル]] で確認します。"
        },
        {
          heading: "2. リバースプロキシ設定の確認",
          text: "[[term:reverse-proxy|リバースプロキシ（Nginx）]] の設定ファイル [[file:infra/nginx.conf|infra/nginx.conf]] を開き、[[term:port-number|ポート番号]] がAPIの実稼働ポート（8080）と一致しているか確認します。"
        },
        {
          heading: "3. 復旧確認とデータ影響チェック",
          text: "保存後にヘルスチェックで 200 OK を確認し、[[app:sql|SQL管理]] で `pending` 状態の注文データを確認して提出します。"
        }
      ]
    },
    {
      id: "arch-overview",
      title: "注文ポータル システム構成",
      category: "システム構成",
      summary: "ステージング環境のサービス間通信とポート一覧です。",
      sections: [
        {
          heading: "通信経路",
          text: "社内ブラウザ（:80） → Nginxリバースプロキシ（:80） → Order API（:8080） → PostgreSQL（:5432）"
        },
        {
          heading: "運用上の推奨設定",
          text: "障害追跡を容易にするため、Nginxの `location` ブロックには [[term:request-id|X-Request-ID]] の転送ヘッダー設定を推奨しています。"
        }
      ]
    },
    {
      id: "db-schema",
      title: "DBテーブル定義（order_db）",
      category: "データベース",
      summary: "注文データベースの主要テーブル構造です。",
      sections: [
        {
          heading: "orders テーブル",
          text: "`id`（注文ID）、`customer_name`（顧客名）、`status`（completed / pending）、`total_yen`（金額）を保持します。[[term:sql-select|SELECT文（SQL）]] で確認できます。"
        }
      ]
    }
  ];

  const MENTOR_DEMO_STEPS = [
    {
      stepIndex: 0,
      title: "ネットワーク構成でエラー箇所を確認",
      caption: "まずネットワーク管理を開き、赤く表示されている通信エラー箇所を確認します。",
      appId: "network",
      targetSelector: "[data-demo-target='network-broken-edge']",
      autoDurationMs: 4600
    },
    {
      stepIndex: 1,
      title: "ターミナルでAPI応答を確認",
      caption: "次にターミナルのコマンド候補からAPI確認を実行し、8081番ポートへの接続拒否を確かめます。",
      appId: "terminal",
      targetSelector: "[data-demo-target='terminal-curl-chip']",
      autoDurationMs: 4800
    },
    {
      stepIndex: 2,
      title: "ファイル管理から設定ファイルを開く",
      caption: "原因が分かったら、ファイル管理で infra/nginx.conf を選んでエディターで開きます。",
      appId: "file",
      targetSelector: "[data-demo-target='file-nginx-open']",
      autoDurationMs: 4600
    },
    {
      stepIndex: 3,
      title: "転送先ポートを8080へ修正して保存",
      caption: "18行目の 8081 を 8080 に修正して「保存」を押すと、通信が復旧します。",
      appId: "editor",
      targetSelector: "[data-demo-target='editor-save-btn']",
      openFile: "infra/nginx.conf",
      highlightLine: 18,
      autoDurationMs: 4800
    },
    {
      stepIndex: 4,
      title: "SQL管理で保留注文を確認して提出",
      caption: "最後にSQL管理で pending 注文を確認し、提出画面から上司へレビュー依頼を送ります。",
      appId: "sql",
      targetSelector: "[data-demo-target='sql-run-btn']",
      autoDurationMs: 4800
    }
  ];

  const PROGRESSIVE_HINTS = [
    {
      stage: 1,
      title: "ヒント1: まず確認する場所",
      body: "「ネットワーク」画面を開くと、どのサービス間の通信でエラーが起きているか一目で分かります。「ターミナル」で `curl -i http://localhost/api/orders` を試しても確認できます。"
    },
    {
      stage: 2,
      title: "ヒント2: 修正すべきファイルとポート番号",
      body: "Order API はポート `8080` で動いていますが、`infra/nginx.conf` の18行目が `8081` を向いています。エディターで `8080` に変更して保存してください。"
    },
    {
      stage: 3,
      title: "ヒント3: 復旧確認と提出の流れ",
      body: "保存後、「ネットワーク」でヘルスチェックを実行して 200 OK を確認し、「SQL管理」で `WHERE status = 'pending'` のクエリを実行してから「提出・レビュー」画面で提出しましょう。"
    }
  ];

  const INITIAL_CHANNELS = [
    {
      id: "dev-onboarding",
      name: "# dev-onboarding",
      unread: 1,
      messages: [
        {
          id: "m1",
          author: "佐藤（シニアエンジニア）",
          self: false,
          time: "09:35",
          text: "おはようございます！本日の担当チケット [[ticket:OPS-104|OPS-104]] を割り当てました。\n注文一覧APIで [[term:bad-gateway|502 Bad Gateway]] が出ているので、まずは原因調査をお願いできますか？"
        },
        {
          id: "m2",
          author: "佐藤（シニアエンジニア）",
          self: false,
          time: "09:36",
          text: "操作手順に迷ったら、画面上の「上司の実演を見る」か [[doc:runbook-502|502障害対応手順]] を見ながら進めて大丈夫ですよ。"
        }
      ]
    },
    {
      id: "incident-alert",
      name: "# incident-alert",
      unread: 0,
      messages: [
        {
          id: "m3",
          author: "Monitoring Bot",
          self: false,
          time: "09:28",
          text: "[Staging] GET /api/orders が 502 Bad Gateway を返却しています。関連: [[app:network|ネットワーク管理]]"
        }
      ]
    },
    {
      id: "dm-sato",
      name: "DM: 佐藤（上司）",
      unread: 0,
      messages: [
        {
          id: "m4",
          author: "佐藤（シニアエンジニア）",
          self: false,
          time: "09:05",
          text: "分からない専門用語があれば、画面上の青い点線をクリックするとその場で解説が見られます。気軽に聞いてくださいね。"
        }
      ]
    }
  ];

  const INITIAL_MAILS = [
    {
      id: "mail-1",
      unread: true,
      from: "monitoring@example-corp.jp",
      time: "09:28",
      subject: "[Alert] ステージング環境 /api/orders 502 Bad Gateway 検知",
      body: "09:25よりステージング環境の注文一覧APIにて [[term:bad-gateway|502 Bad Gateway]] が継続発生しています。\n\n対象チケット: [[ticket:OPS-104|OPS-104]]\n確認推奨画面: [[app:network|ネットワーク管理]] / [[file:infra/nginx.conf|infra/nginx.conf]]\n手順書: [[doc:runbook-502|502障害対応手順]]"
    },
    {
      id: "mail-2",
      unread: false,
      from: "sato@example-corp.jp",
      time: "09:00",
      subject: "本日の業務環境と開発ツールの案内",
      body: "開発部へようこそ！\nPC画面上部から「2画面分割」に切り替えると、チケットや資料を左に置きながら右でコード編集やターミナル操作ができます。\n自席（3Dオフィス）とPC画面は Alt+O でいつでも切り替え可能です。"
    }
  ];

  const data = {
    APPS,
    GLOSSARY,
    INITIAL_FILES,
    SQL_TABLES,
    DOCS_ARTICLES,
    MENTOR_DEMO_STEPS,
    PROGRESSIVE_HINTS,
    INITIAL_CHANNELS,
    INITIAL_MAILS
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = data;
  }
  if (globalScope) {
    globalScope.ITCS = globalScope.ITCS || {};
    globalScope.ITCS.ScenarioData = data;
  }
})(typeof window !== "undefined" ? window : globalThis);

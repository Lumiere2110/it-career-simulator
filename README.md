# IT Career Simulator

ゲーム基盤の技術検証版 0.7.0。Node.js が必要。リポジトリのルートで依存を導入し、 `node serve.mjs` を実行し、ブラウザーで <http://127.0.0.1:4173/> を開く。サーバーは起動用ファイルをループバックだけで配信する。業務の仮想コマンドと評価器は OS やネットワークを利用しない。

```text
npm ci --ignore-scripts
node --test phase0/phase0.mjs test/*.test.mjs test/virtual/*.test.mjs
```

- [決定済みの技術選定・担当表](docs/ADR-001.md)
- [仮想技術システムの共通契約 v1](phase0/COMMON-INTERFACE.md)
- [検証経過](docs/FOUNDATION.md)

- [仮想端末・Git と共通研修の検証](docs/TERMINAL-TRAINING.md)

- [仮想ネットワーク研修の検証](docs/NETWORK-TRAINING.md)

- [仮想ワークスペースと DB の統合](docs/VIRTUAL-INTEGRATION.md)

- [データベースエンジニア業務](docs/DBE-TRAINING.md)

- [DBE 12業務と SQL 実行環境の検証](docs/DBE-RELEASE.md)

- [ネットワーク職種と職種間連携](docs/NETWORK-CAREER.md)

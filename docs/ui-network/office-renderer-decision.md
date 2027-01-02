# 3Dオフィス描画基盤と本番接続

## 現状

現行オフィスは Canvas 2D に独自の遠近投影で箱型モデルの面を描き、距離で描画順を調整する。衝突、視点、画面内の対象選択も独自実装。小規模な部屋を依存関係なしで描く構成として維持できるが、面の交差や遮蔽を距離ソートだけで正確に表現しにくい。材質、実用的な照明と影、モデル・アニメーションの導入には独自実装が増える。

| 方式 | 適用判断 |
| --- | --- |
| 現行 Canvas 2D | WebGLが使えない環境の既存互換経路。低い導入コスト。モデル表現と深度処理の拡張コストが高い |
| Three.js + WebGL 2 | 新しいオフィスの第一候補。深度、照明、材質、glTF/GLBを利用し、操作・衝突はオフィス側で設計する。MIT |
| Babylon.js + WebGL 2 | 組み込みの衝突や幅広い機能が必要なら候補。描画と入力の分離を検証し、追加機能の配信サイズを計測する。Apache-2.0 |
| WebGPU | 後続の描画候補。試験版の必須条件にすると追加の実機検証が必要 |

新描画の試作はThree.jsとWebGL 2を採用候補とする。実装PRで計測と資産レビューを通過してから依存を固定する。現行の施設ボタンとPC導線を互換経路とし、GPUや描画初期化が失敗した場合はPCを開ける状態を確保する。

[Three.js WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer) · [GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html) · [Three.js MIT](https://github.com/mrdoob/three.js/blob/dev/LICENSE) · [Babylon.js仕様](https://www.babylonjs.com/specifications/) · [Babylon.js Apache-2.0](https://github.com/BabylonJS/Babylon.js/blob/master/license.md)

## 担当と接続契約

- Antigravityはオフィスのシーン、視点、移動、衝突、対象選択、描画負荷、アクセシビリティ、3D資産の台帳を担当する。
- Codexはキャリア画面、PCウィンドウ、ゲーム状態、セーブ、設定、配信、依存の採否、回帰テストと試験版の統合を担当する。
- オフィスファクトリーは canvas と onRoomChange、onInteract、getStatus を受け取り、setActive、teleportToFacility、updateSettings、getSettings を返す。失敗時は null または例外を返せる。初期化失敗前に確保した資源の解放は実装側が担当する。
- 施設IDと kind を安定した識別子として使う。mentor、rack、netlab、whiteboard、PCへの遷移はシェル側が処理する。オフィスから業務評価、デスクトップのウィンドウ状態、セーブを書き換えない。
- setActive(false) では保持キー、ドラッグ、捕捉ポインターと実行中の移動を解除する。PCから戻る際は同じオフィスインスタンスを使う。新しい描画でGPUコンテキストを失った場合も施設・PCの導線を維持する。
- 設定はセーブスロットと独立したブラウザー設定。現時点の実装項目は低モーション。画質プリセットは実装PRの負荷計測に合わせて仕様を追加する。

## 統合時に確認する項目

- 配信は自己ホストと固定バージョンを使用。必要な経路を配信許可リストへ追加し、CSPを維持する。glTFの外部URI、デコーダー、推移依存、配信サイズを確認する。
- 素材台帳には出典、作者、ライセンス、再配布条件、表示すべきクレジットを記録する。ライセンスを確認できるまで外部素材を配信に含めない。Three.jsとBabylon.js本体のライセンスは確認済み。このPRの追加ライブラリ・素材はゼロ。
- ChromeとFirefoxでPC往復、キーボード移動と操作、非表示時の入力停止、設定再読込、施設ボタンによる代替操作を検証する。新描画では実機のフレーム時間、読み込み、コンテキスト消失と復旧、入力の切り替えも比較する。
- 試験版0.8.2の基盤更新として低モーション保存と画面遷移時の入力管理を追加する。描画改善の成果物は別の統合レビューで確認する。

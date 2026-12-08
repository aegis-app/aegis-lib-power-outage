# aegis-lib-power-outage

停電情報 (一般送配電事業者10社の公開ページ) の取り込みライブラリ。
Aegis ハブ (aegis-alert-system) の `src/sources/power-outage.ts` /
`src/convert/power-outage.ts` から分離した種別ライブラリ
(判断記録 27 の種別。中国電力は判断記録 34、東京電力の XML 化は
判断記録 30、取得経路は判断記録 29・31)。

対象事業者: 東京電力パワーグリッド / 北海道電力ネットワーク /
東北電力ネットワーク / 北陸電力送配電 / 中部電力パワーグリッド /
四国電力送配電 / 九州電力送配電 / 関西電力送配電 /
中国電力ネットワーク / 沖縄電力 (全10社)。

- 変換 (`convert`): 事業者ごとの静的 HTML / XML / JSON を県単位の
  「市区町村 → (地区)」構造へそろえる。解釈健全性 (parse-health)
  の番人を持ち、ページの形が変わって市区町村数が基準から大きく
  外れた場合は `ok: false` を返す (壊れた解釈を「全復旧」と
  誤読させないため)
- 巡回 (`source`): `fetchPowerOutageSnapshots()` が県単位の下書き
  (PowerOutageDraft) と、健全に取得できたスコープ
  (事業者×都道府県) の集合 (fetchedScopes) を返す。失敗した
  スコープは fetchedScopes から外れ、呼び出し側が前回状態を
  保持する。地区別の詳細 (東京電力・東北・北陸・中国の二段目) は
  停電中の市区町村についてだけ追加取得し、失敗しても県の
  健全性は損なわない
- 型 (`types`): `PowerOutageEvent` / `PowerOutageDraft` /
  `PowerOutageUtilityId` (封筒 `A2sEventBase` は aegis-lib-core
  が正)

依存: `aegis-lib-core` (ログ・エラー展開・テキスト取得
= 403 時の curl フォールバックと送信プロキシ対応を含む)

Python 版: 兄弟リポジトリ `aegis-lib-power-outage-py` (同じ
フィクスチャを契約として、出力の一致を契約テストで固定している。
二言語方針は `https://github.com/aegis-app/aegis-lib-core/blob/main/SPLIT-PLAN.md` 参照)

📌 ハブ側に残るもの: ポーリング間隔の設定
(A2S_POWER_OUTAGE_INTERVAL_MS) とストア統合はハブの担当で、
本パッケージには含めない (ハブの設定テストもハブ側に残る)。

## 使い方

```ts
import { fetchPowerOutageSnapshots } from "aegis-lib-power-outage";

const snapshots = await fetchPowerOutageSnapshots();
for (const draft of snapshots.drafts) {
  console.log(draft.utilityName, draft.prefName, draft.totalHouseholdsLabel);
}
```

```python
# Python 版 (aegis-lib-power-outage-py)
from aegis_lib_power_outage import fetch_power_outage_snapshots

snapshots = fetch_power_outage_snapshots()
for draft in snapshots.drafts:
    print(draft.utility_name, draft.pref_name, draft.total_households_label)
```

## テスト

```sh
npm test   # tsc ビルド + node --test (56件、実フィクスチャ使用)
```

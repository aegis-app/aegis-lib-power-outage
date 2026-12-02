// ==========================================
// 🔌 停電情報のイベント型
// ==========================================
// 📌 ハブの types.ts から分離 (判断記録 27 の種別)。封筒
// (A2sEventBase) は aegis-lib-core が正で、本ファイルは停電
// 固有の形だけを持つ
import type { A2sEventBase } from "aegis-lib-core";

// 🏢 対象事業者の識別子 (キーとスコープに使う)
export type PowerOutageUtilityId =
  | "tepco-pg" // 東京電力パワーグリッド
  | "hepco-nw" // 北海道電力ネットワーク
  | "tohoku-nw" // 東北電力ネットワーク
  | "hokuriku-td" // 北陸電力送配電
  | "chuden-pg" // 中部電力パワーグリッド
  | "yonden-td" // 四国電力送配電
  | "kyuden-td" // 九州電力送配電
  | "kansai-td" // 関西電力送配電
  | "chugoku-nw" // 中国電力ネットワーク
  | "okiden"; // 沖縄電力

// 🔄 遷移の注記 (ハブが配信時にだけ付ける。保存はしない)
// 面側が通知要否の閾値を選べるよう、ポーリング前後比較で付ける
export type PowerOutageTransition =
  | "occurred" // 新規発生 (前回は県内に停電なし)
  | "grew" // 合計戸数が増えた
  | "shrank" // 合計戸数が減った (部分復旧)
  | "changed" // 戸数は同等だが内訳が変わった
  | "recovered"; // 全復旧 (このイベントは保存されず配信のみ)

// 🏘️ 地区 (町域) 単位の内訳。出典に地区別の情報がある場合のみ
export interface PowerOutageDistrict {
  // 🗾 地区名 (町域名・住所表記など出典の表記のまま)
  name: string;
  // 🔢 停電戸数 (出典が数値を出さない場合は null)
  households: number | null;
  // 🏷️ 表示用の戸数文字列 (例: "約200軒" / "10戸未満"。数値が無い場合は "")
  householdsLabel: string;
  // 🔢 「未満」表記かどうか (households は上限値として読む)
  lessThan: boolean;
}

// 🏙️ 市区町村単位の内訳 (停電中または戸数不明で影響があるものだけ)
export interface PowerOutageMunicipality {
  // 🗾 市区町村名 (出典の表記のまま。政令市の区は区まで含む)
  name: string;
  // 🔢 停電戸数 (出典が市区町村別の数値を出さない場合は null)
  households: number | null;
  // 🏷️ 表示用の戸数文字列 (例: "約1,200軒" / "10戸未満")
  householdsLabel: string;
  // 🔢 「未満」表記かどうか (households は上限値として読む)
  lessThan: boolean;
  // 🏘️ 地区別内訳 (出典にある場合のみ)
  districts?: PowerOutageDistrict[];
}

export interface PowerOutageEvent extends A2sEventBase {
  kind: "power-outage";
  // 🏢 事業者
  utilityId: PowerOutageUtilityId;
  // 🏢 事業者名 (表示用)
  utilityName: string;
  // 📍 都道府県コード (JIS X 0401 の2桁)
  prefCode: string;
  // 📍 都道府県名
  prefName: string;
  // 🔌 状態 (recovered は配信専用で保存されない)
  status: "ongoing" | "recovered";
  // 🏙️ 停電中の市区町村 (戸数が 0 の市区町村は含まない)
  municipalities: PowerOutageMunicipality[];
  // 🔢 県内の合計停電戸数 (出典の公表値の合計。丸め・未満を含む
  // ため目安値。数値が1件も取れない場合は null)
  totalHouseholds: number | null;
  // 🏷️ 合計の表示用文字列 (例: "約1,240軒"。合計が null の場合は "")
  totalHouseholdsLabel: string;
  // 🕐 出典データの時点 (ISO 8601。出典に時刻が無い場合は null)
  reportedAt: string | null;
  // 🕐 代表時刻 (= reportedAt。無い場合は "")
  time: string;
  // 🌐 出典ページの URL (代表)
  sourceUrl: string;
  // 🔄 遷移の注記 (ハブが配信時にだけ付ける。保存されない)
  transition?: PowerOutageTransition;
}

export type PowerOutageDraft = Omit<PowerOutageEvent, "id" | "source" | "sources" | "receivedAt" | "updatedAt" | "transition">;

// ==========================================
// 🧪 テスト: 停電情報の変換 (電力会社の公開ページ)
// ==========================================
// 📌 フィクスチャの由来:
// - 実データの実物 (2026-12-02 取得):
//   outage-tepco-chiba-nonzero.xml / outage-tepco-futtsu-nonzero.xml
//   (東京電力の地域別 XML。千葉県富津市で金谷地区20軒の実停電が
//   あった当日の県別・市区町村別 XML。判断記録 30)
// - 実ページの抜粋 (2026-12-02 取得。当日は全国的に停電がほぼ
//   無く、軒数 0 の状態が実物):
//   outage-hepco-zero.html (北海道電力 全道ページ・停電なし)
//   outage-hokuriku-toyama-zero.html (北陸電力 富山県ページ)
//   outage-hokuriku-toyama-zero-full.html (同 全文。時刻が
//   &nbsp; 区切りで出る実物の形を保持するためのもの。判断記録 30)
//   outage-hokuriku-district-zero.html (同 富山市の地区詳細)
//   outage-yonden-kagawa-zero.html (四国電力 香川県ページ)
//   outage-kyuden-c40.xml / outage-kyuden-40-01-zero.xml (九州電力
//   の県別・地方別 XML)
//   outage-tohoku-04-zero.json / outage-tohoku-city-zero.json
//   (東北電力 宮城県・仙台市青葉区 JSON)
//   outage-chuden-nonzero.html (中部電力 戸数速報。岐阜県で
//   約40戸の実停電があった当日の実物。他4県は停電なし)
// - 実ページの抜粋 (過去の停電時。Wayback Machine の保存):
//   outage-hepco-nonzero.html (2025-02-15 むかわ町 約30戸)
//   outage-yonden-kagawa-nonzero.html (2026-06-02/03 香川県の
//   複数事故。県合計 約1,090戸)
// - 合成 (実ページの抜粋に戸数だけを差し込んだもの。停電中の
//   実ページが当日取得できなかった事業者の形式確認用):
//   outage-hokuriku-toyama-nonzero.html
//   outage-hokuriku-district-nonzero.html
//   outage-kyuden-40-01-nonzero.xml / outage-tohoku-04-nonzero.json
//   outage-chuden-zero.html (実物から岐阜県の表を「停電なし」へ
//   差し替えたもの)
// - 関西電力送配電 (静的 JSON。2026-12-02 に実物を確認):
//   outage-kansai-00-zero.json (停電なし = {} の実物)
//   outage-kansai-lastmodified.json (最終更新の実物)
//   outage-kansai-00-nonzero.json / outage-kansai-27-nonzero.json /
//   outage-kansai-27100-nonzero.json は合成。アプリ本体の JS
//   (vue-components.js の translateNum / テンプレート) から
//   確定した {code, name, number, lessthan, children} 形式に
//   沿って作ったもので、停電中の実 JSON は当日取得できなかった
//   outage-kansai-00-nonzero-noroot.json / outage-kansai-29-nonzero.json
//   は 2026-12-08 の実物 (奈良県 五條市 10戸の停電中)。全域ファイルは
//   ルートから code / name が無くなった形式変更後の形で、県別ファイルの
//   ルートには従来通り code / name がある
// - 中国電力ネットワーク (2026-12-03 の実停電を捕捉。判断記録 34):
//   outage-chugoku-35-nonzero.html (山口県ページ全文。周南市 約170戸)
//   outage-chugoku-35215-modal-nonzero.html (周南市のモーダル全文。
//   大字単位の戸数表つき)
//   outage-chugoku-31-zero.html (鳥取県ページ全文。停電なし。台2
//   経由で当日取得した実物)
// - 沖縄電力 (静的 XML API。2026-12-02 に本番ホスト経由で実物を
//   確認。この VM の出口は Incapsula に遮断される):
//   outage-okiden-zero.xml (停電なしの実物)
//   outage-okiden-nonzero.xml / outage-okiden-disaster.xml は
//   合成。マップの JS (script.js の constructPCData /
//   constructPCDataDisa) が読む要素・属性の形式に沿って作った
//   もので、停電中の実 XML は当日取得できなかった
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  parseChudenPage,
  parseChugokuModalPage,
  parseChugokuPrefPage,
  parseHepcoPage,
  parseHokurikuDistrictPage,
  parseHokurikuPage,
  parseHouseholdLabel,
  parseKyudenRegionListXml,
  parseKyudenRegionXml,
  parseKyudenReleaseDate,
  parseTepcoCityXml,
  parseTepcoPrefXml,
  parseTohokuCityJson,
  parseTohokuPrefJson,
  parseYondenPage,
  kansaiTreeToParsed,
  parseKansaiLastModified,
  parseKansaiTree,
  parseOkidenDatetime,
  parseOkidenMapXml,
} from "../src/convert.js";

function fixtureText(name: string): string {
  return readFileSync(new URL(`../../tests/fixtures/${name}`, import.meta.url), "utf-8");
}

test("戸数表記の解釈: 約・未満・単位・0表記", () => {
  assert.deepEqual(parseHouseholdLabel("約200軒"), {
    households: 200,
    label: "約200軒",
    lessThan: false,
  });
  assert.deepEqual(parseHouseholdLabel("10戸未満"), {
    households: 10,
    label: "10戸未満",
    lessThan: true,
  });
  assert.deepEqual(parseHouseholdLabel("約1,600戸"), {
    households: 1600,
    label: "約1,600戸",
    lessThan: false,
  });
  assert.equal(parseHouseholdLabel("-").households, 0);
  assert.equal(parseHouseholdLabel("").households, 0);
  assert.equal(parseHouseholdLabel("0戸").households, 0);
  assert.equal(parseHouseholdLabel("調査中").households, null);
});

test("東京電力: 実停電の県別 XML は市区町村・戸数・更新日時が読める", () => {
  const parsed = parseTepcoPrefXml(fixtureText("outage-tepco-chiba-nonzero.xml"), 59);
  assert.ok(parsed.ok);
  assert.equal(parsed.value.municipalities.length, 59);
  assert.equal(parsed.value.totalHouseholds, 20);
  assert.equal(parsed.value.reportedAt, "2026-12-02T22:44:00+09:00");
  const futtsu = parsed.value.municipalities.find((m) => m.name === "富津市");
  assert.deepEqual(
    { h: futtsu?.households, l: futtsu?.householdsLabel, ref: futtsu?.detailRef },
    { h: 20, l: "約20戸", ref: "12226000000" },
  );
  // 📌 停電の無い市区町村は <停電軒数> の要素自体が無く、0 と読む
  const others = parsed.value.municipalities.filter((m) => m.name !== "富津市");
  assert.ok(others.every((m) => m.households === 0));
});

test("東京電力: 県別 XML の戸数を落とせば全市区町村0件で健全", () => {
  const zero = fixtureText("outage-tepco-chiba-nonzero.xml").replaceAll(
    "<停電軒数>20</停電軒数>",
    "",
  );
  const parsed = parseTepcoPrefXml(zero, 59);
  assert.ok(parsed.ok);
  assert.equal(parsed.value.totalHouseholds, 0);
  assert.ok(parsed.value.municipalities.every((m) => m.households === 0));
});

test("東京電力: 市区町村別 XML は地区別の内訳が読める", () => {
  const parsed = parseTepcoCityXml(fixtureText("outage-tepco-futtsu-nonzero.xml"));
  assert.ok(parsed.ok);
  assert.deepEqual(
    parsed.value.map((d) => [d.name, d.households, d.householdsLabel]),
    [["金谷", 20, "約20戸"]],
  );
});

test("東京電力: 形が崩れた XML は解釈健全性の失敗になる", () => {
  assert.equal(
    parseTepcoPrefXml("<html><body>メンテナンス中</body></html>", 59).ok,
    false,
  );
  // 📌 基準件数から大きく外れる場合も失敗 (途中までしか無い等)
  assert.equal(
    parseTepcoPrefXml(fixtureText("outage-tepco-chiba-nonzero.xml"), 20).ok,
    false,
  );
  assert.equal(
    parseTepcoCityXml("<html><body>メンテナンス中</body></html>").ok,
    false,
  );
});

test("北海道電力: 停電なしの実ページは空で健全", () => {
  const parsed = parseHepcoPage(
    fixtureText("outage-hepco-zero.html"),
    Date.parse("2026-12-02T10:00:00Z"),
  );
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value.municipalities, []);
  assert.equal(parsed.value.totalHouseholds, 0);
  assert.equal(parsed.value.reportedAt, "2026-12-02T18:35:00+09:00");
});

test("北海道電力: 過去の実停電ページは市区町村と地区 (住所) が読める", () => {
  const parsed = parseHepcoPage(
    fixtureText("outage-hepco-nonzero.html"),
    Date.parse("2025-02-15T10:00:00Z"),
  );
  assert.ok(parsed.ok);
  assert.equal(parsed.value.totalHouseholds, 30);
  const mukawa = parsed.value.municipalities.find((m) => m.name === "むかわ町");
  assert.equal(mukawa?.households, 30);
  assert.equal(mukawa?.householdsLabel, "約30戸");
  // 📌 住所は郡・市区町村名を除いた残りが地区になる (戸数は無い)
  assert.deepEqual(mukawa?.districts, [
    { name: "穂別稲里", households: null, householdsLabel: "", lessThan: false },
  ]);
});

test("北海道電力: 見出しの無いページは解釈健全性の失敗になる", () => {
  assert.equal(parseHepcoPage("<html><body>移転しました</body></html>").ok, false);
});

test("北陸電力: 0件の実ページは全市区町村が戸数0で取れる", () => {
  const parsed = parseHokurikuPage(fixtureText("outage-hokuriku-toyama-zero.html"), 15);
  assert.ok(parsed.ok);
  assert.equal(parsed.value.municipalities.length, 15);
  assert.ok(parsed.value.municipalities.every((m) => m.households === 0));
  assert.equal(parsed.value.totalHouseholds, 0);
});

test("北陸電力: 合成の停電ページは戸数と地区詳細への参照が読める", () => {
  const parsed = parseHokurikuPage(fixtureText("outage-hokuriku-toyama-nonzero.html"), 15);
  assert.ok(parsed.ok);
  assert.equal(parsed.value.totalHouseholds, 510);
  const toyama = parsed.value.municipalities.find((m) => m.name === "富山市");
  assert.equal(toyama?.households, 500);
  assert.equal(toyama?.householdsLabel, "約500戸");
  assert.equal(toyama?.detailRef, "otj050_16_201.html");
  const takaoka = parsed.value.municipalities.find((m) => m.name === "高岡市");
  assert.equal(takaoka?.lessThan, true);
});

test("北陸電力: &nbsp; 区切りの時刻も reportedAt に読める (実ページ全文)", () => {
  const parsed = parseHokurikuPage(
    fixtureText("outage-hokuriku-toyama-zero-full.html"),
    15,
  );
  assert.ok(parsed.ok);
  assert.equal(parsed.value.municipalities.length, 15);
  assert.ok(parsed.value.municipalities.every((m) => m.households === 0));
  // 📌 実ページの時刻は "2026/12/02 22:45&nbsp;現在" の形
  assert.equal(parsed.value.reportedAt, "2026-12-02T22:45:00+09:00");
});

test("北陸電力: 地区詳細は町域ごとに集約される", () => {
  const zero = parseHokurikuDistrictPage(fixtureText("outage-hokuriku-district-zero.html"));
  assert.ok(zero.ok);
  assert.deepEqual(zero.value, []);
  const nonzero = parseHokurikuDistrictPage(
    fixtureText("outage-hokuriku-district-nonzero.html"),
  );
  assert.ok(nonzero.ok);
  assert.deepEqual(nonzero.value, [
    { name: "呉羽町", households: 300, householdsLabel: "約300戸", lessThan: false },
    { name: "五福", households: 200, householdsLabel: "約200戸", lessThan: false },
  ]);
  assert.equal(parseHokurikuDistrictPage("<html></html>").ok, false);
});

test("四国電力: 停電なしの実ページは空で健全", () => {
  const parsed = parseYondenPage(fixtureText("outage-yonden-kagawa-zero.html"));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value.municipalities, []);
  assert.equal(parsed.value.totalHouseholds, 0);
  assert.equal(parsed.value.reportedAt, "2026-12-02T18:45:00+09:00");
});

test("四国電力: 過去の実停電ページは事故単位から市区町村へ集約される", () => {
  const parsed = parseYondenPage(fixtureText("outage-yonden-kagawa-nonzero.html"));
  assert.ok(parsed.ok);
  // 📌 県合計は事故単位の戸数の合計 (地域未特定の事故も含む)
  assert.equal(parsed.value.totalHouseholds, 1090);
  assert.equal(parsed.value.reportedAt, "2026-06-03T00:40:00+09:00");
  const mitoyo = parsed.value.municipalities.find((m) => m.name === "三豊市");
  assert.equal(mitoyo?.households, 860);
  // 📌 複数事故の合算には「未満」を付けない
  assert.equal(mitoyo?.lessThan, false);
  assert.equal(mitoyo?.householdsLabel, "約860戸");
  assert.ok((mitoyo?.districts?.length ?? 0) > 0);
  const takamatsu = parsed.value.municipalities.find((m) => m.name === "高松市");
  assert.equal(takamatsu?.households, 120);
});

test("四国電力: 形が崩れたページは解釈健全性の失敗になる", () => {
  assert.equal(parseYondenPage("<html><body>404</body></html>").ok, false);
});

test("四国電力: 定型文と戸数のある事故ブロックが同居したら解釈健全性の失敗になる", () => {
  // 📌 将来の JS 化で「停電情報はありません」の定型文だけが残り、
  // 実データが別に同居する形 (東京電力型の取りこぼし) への番人
  const mixed = `${fixtureText("outage-yonden-kagawa-nonzero.html")}<p>停電情報はありません</p>`;
  assert.equal(parseYondenPage(mixed).ok, false);
});

test("四国電力: 定型文が無く空の殻ブロックだけのページは解釈健全性の失敗になる", () => {
  const shell = fixtureText("outage-yonden-kagawa-zero.html").replaceAll(
    "停電情報はありません",
    "",
  );
  assert.equal(parseYondenPage(shell).ok, false);
});

test("九州電力: 県別 XML から地方一覧と発表時刻が取れる", () => {
  const xml = fixtureText("outage-kyuden-c40.xml");
  const regions = parseKyudenRegionListXml(xml);
  assert.ok(regions.ok);
  assert.deepEqual(
    regions.value.map((r) => r.id),
    ["01", "02", "03", "04"],
  );
  assert.equal(parseKyudenReleaseDate(xml), "2026-12-02T18:50:00+09:00");
});

test("九州電力: 地方別 XML は市区町村の戸数が読める", () => {
  const zero = parseKyudenRegionXml(fixtureText("outage-kyuden-40-01-zero.xml"), 23);
  assert.ok(zero.ok);
  assert.equal(zero.value.length, 23);
  assert.ok(zero.value.every((m) => m.households === 0));
  const nonzero = parseKyudenRegionXml(fixtureText("outage-kyuden-40-01-nonzero.xml"), 23);
  assert.ok(nonzero.ok);
  const higashi = nonzero.value.find((m) => m.name === "福岡市　東区");
  assert.equal(higashi?.households, 300);
  const chikushino = nonzero.value.find((m) => m.name === "筑紫野市");
  assert.equal(chikushino?.lessThan, true);
  // 📌 基準件数から外れたら解釈健全性の失敗
  assert.equal(parseKyudenRegionXml(fixtureText("outage-kyuden-40-01-zero.xml"), 5).ok, false);
});

test("東北電力: 県別 JSON は全市区町村と時点が読める", () => {
  const zero = parseTohokuPrefJson(fixtureText("outage-tohoku-04-zero.json"), "04", 39);
  assert.ok(zero.ok);
  assert.equal(zero.value.municipalities.length, 39);
  assert.equal(zero.value.totalHouseholds, 0);
  assert.equal(zero.value.reportedAt, "2026-12-02T18:35:00+09:00");
  const nonzero = parseTohokuPrefJson(fixtureText("outage-tohoku-04-nonzero.json"), "04", 39);
  assert.ok(nonzero.ok);
  assert.equal(nonzero.value.totalHouseholds, 165);
  const aoba = nonzero.value.municipalities.find((m) => m.name === "仙台市青葉区");
  assert.equal(aoba?.households, 120);
  assert.equal(aoba?.householdsLabel, "約120戸");
  assert.equal(aoba?.detailRef, "04101");
});

test("東北電力: 県コード不一致や壊れた JSON は解釈健全性の失敗になる", () => {
  assert.equal(parseTohokuPrefJson(fixtureText("outage-tohoku-04-zero.json"), "05", 25).ok, false);
  assert.equal(parseTohokuPrefJson("not json", "04", 39).ok, false);
});

test("東北電力: 市区町村別 JSON の地区 (0件は空配列)", () => {
  const parsed = parseTohokuCityJson(fixtureText("outage-tohoku-city-zero.json"));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value, []);
});

test("中部電力: 実ページは岐阜県の停電と他県の停電なしが読める", () => {
  const parsed = parseChudenPage(fixtureText("outage-chuden-nonzero.html"));
  assert.ok(parsed.ok);
  assert.equal(parsed.value.size, 5);
  const gifu = parsed.value.get("21");
  assert.equal(gifu?.totalHouseholds, 40);
  assert.equal(gifu?.reportedAt, "2026-12-02T18:00:00+09:00");
  const gujo = gifu?.municipalities.find((m) => m.name === "郡上市");
  assert.equal(gujo?.households, 10);
  assert.equal(gujo?.lessThan, true);
  assert.deepEqual(
    gujo?.districts?.map((d) => d.name),
    ["白鳥町 前谷", "高鷲町 鷲見"],
  );
  const takayama = gifu?.municipalities.find((m) => m.name === "高山市");
  assert.equal(takayama?.households, 30);
  assert.equal(parsed.value.get("23")?.totalHouseholds, 0);
});

test("中部電力: 全県停電なしと、県セクション欠落の失敗", () => {
  const zero = parseChudenPage(fixtureText("outage-chuden-zero.html"));
  assert.ok(zero.ok);
  assert.ok([...zero.value.values()].every((v) => v.totalHouseholds === 0));
  const broken = fixtureText("outage-chuden-zero.html").replace("<h3>長野県</h3>", "");
  assert.equal(parseChudenPage(broken).ok, false);
});

test("関西電力: 停電なしの全域ファイル (実物 {}) は健全で value=null", () => {
  const parsed = parseKansaiTree(fixtureText("outage-kansai-00-zero.json"), "00");
  assert.deepEqual(parsed, { ok: true, value: null });
});

test("関西電力: 全域ファイルは停電中の県だけが子に載る", () => {
  const parsed = parseKansaiTree(fixtureText("outage-kansai-00-nonzero.json"), "00");
  assert.ok(parsed.ok && parsed.value);
  assert.equal(parsed.value.households, 330);
  assert.deepEqual(
    parsed.value.children.map((c) => [c.code, c.name, c.households]),
    [["27", "大阪府", 330]],
  );
});

test("関西電力: ルートに code / name が無い全域ファイル (2026-12-08 の実物) も読める", () => {
  const parsed = parseKansaiTree(fixtureText("outage-kansai-00-nonzero-noroot.json"), "00");
  assert.ok(parsed.ok && parsed.value);
  // ルートの code は取得元 (00.json) から決まる期待値で補われる
  assert.equal(parsed.value.code, "00");
  assert.equal(parsed.value.households, 10);
  assert.deepEqual(
    parsed.value.children.map((c) => [c.code, c.name, c.households]),
    [["29", "奈良県", 10]],
  );
});

test("関西電力: ルートの補完はルートだけに効き、子の欠落と code 不一致は従来通り失敗する", () => {
  // 子ノードの code 欠落は補完されず失敗する
  assert.equal(
    parseKansaiTree('{"number":10,"children":[{"name":"奈良県","number":10}]}', "00").ok,
    false,
  );
  // ルートに code が存在して期待値と違えば従来通り失敗する
  assert.equal(
    parseKansaiTree('{"code":"27","name":"大阪府","number":10}', "00").ok,
    false,
  );
  // 県別ファイルでもルートの code 欠落は期待値で補われる
  const pref = parseKansaiTree(
    '{"name":"奈良県","number":10,"children":[{"code":"29207","name":"五條市","number":10}]}',
    "29",
  );
  assert.ok(pref.ok && pref.value);
  assert.equal(pref.value.code, "29");
});

test("関西電力: 未知の県コードや壊れた JSON は解釈健全性の失敗になる", () => {
  const unknown = parseKansaiTree(
    '{"code":"00","name":"全域","number":10,"children":[{"code":"99","name":"不明県","number":10}]}',
    "00",
  );
  assert.equal(unknown.ok, false);
  assert.equal(parseKansaiTree("<html>error</html>", "00").ok, false);
  assert.equal(
    parseKansaiTree('{"code":"26","name":"京都府","number":0}', "27").ok,
    false,
  );
  assert.equal(
    parseKansaiTree('{"code":"27","name":"大阪府","number":"三百"}', "27").ok,
    false,
  );
});

test("関西電力: 県の木は市区町村・地区・10戸未満・未集計が読める", () => {
  const parsed = parseKansaiTree(fixtureText("outage-kansai-27-nonzero.json"), "27");
  assert.ok(parsed.ok && parsed.value);
  const reportedAt = parseKansaiLastModified(fixtureText("outage-kansai-lastmodified.json"));
  assert.equal(reportedAt, "2026-12-02T19:28:00+09:00");
  const pref = kansaiTreeToParsed(parsed.value, reportedAt);
  assert.equal(pref.totalHouseholds, 330);
  assert.equal(pref.reportedAt, "2026-12-02T19:28:00+09:00");
  const byName = new Map(pref.municipalities.map((m) => [m.name, m]));
  assert.equal(byName.get("大阪市")?.households, 210);
  assert.equal(byName.get("大阪市")?.householdsLabel, "約210戸");
  assert.deepEqual(
    byName.get("豊中市")?.districts?.map((d) => [d.name, d.households, d.householdsLabel]),
    [
      ["本町", 30, "約30戸"],
      ["新千里東町", 20, "約20戸"],
    ],
  );
  // 10戸未満は表示側 (translateNum) と同じ閾値規則で寄せる (単位は「戸」に統一)
  assert.equal(byName.get("島本町")?.householdsLabel, "10戸未満");
  assert.equal(byName.get("島本町")?.lessThan, true);
  // 未集計 (number=null) は軒数なしで残る
  assert.equal(byName.get("能勢町")?.households, null);
  assert.equal(byName.get("能勢町")?.householdsLabel, "");
});

test("関西電力: 政令市の市別ファイルは区の木として読める", () => {
  const parsed = parseKansaiTree(fixtureText("outage-kansai-27100-nonzero.json"), "27100");
  assert.ok(parsed.ok && parsed.value);
  assert.deepEqual(
    parsed.value.children.map((c) => [c.code, c.name, c.households]),
    [
      ["27102", "北区", 120],
      ["27107", "中央区", 90],
    ],
  );
});

test("関西電力: 最終更新が壊れていれば null (失敗にはしない)", () => {
  assert.equal(parseKansaiLastModified("not json"), null);
  assert.equal(parseKansaiLastModified('{"datetime":123}'), null);
});

test("沖縄電力: 停電なしの実 XML は健全で市区町村なし", () => {
  const parsed = parseOkidenMapXml(fixtureText("outage-okiden-zero.xml"));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value.municipalities, []);
  assert.equal(parsed.value.totalHouseholds, 0);
  // 現在の断面の datetime はラベル (「現在の停電状況」) のため null
  assert.equal(parsed.value.reportedAt, null);
});

test("沖縄電力: 市町村・小字・丁目の前置・10戸未満が読める", () => {
  const parsed = parseOkidenMapXml(fixtureText("outage-okiden-nonzero.xml"));
  assert.ok(parsed.ok);
  assert.equal(parsed.value.totalHouseholds, 150);
  assert.equal(parsed.value.reportedAt, "2026-12-02T19:00:00+09:00");
  const byName = new Map(parsed.value.municipalities.map((m) => [m.name, m]));
  assert.equal(byName.get("那覇市")?.households, 120);
  assert.equal(byName.get("那覇市")?.householdsLabel, "約120戸");
  assert.deepEqual(
    byName.get("那覇市")?.districts?.map((d) => [d.name, d.households, d.householdsLabel]),
    [
      // 小字名が「○丁目」なら大字名を前置する (表示側と同じ)
      ["首里汀良町1丁目", 70, "約70戸"],
      ["首里汀良町2丁目", 5, "10戸未満"],
      ["古島", 45, "約45戸"],
    ],
  );
  assert.equal(byName.get("浦添市")?.households, 30);
});

test("沖縄電力: 災害時は _disa 系と disaster_flg=1 の市町村だけを見る", () => {
  const parsed = parseOkidenMapXml(fixtureText("outage-okiden-disaster.xml"));
  assert.ok(parsed.ok);
  assert.equal(parsed.value.totalHouseholds, 2400);
  assert.deepEqual(
    parsed.value.municipalities.map((m) => [m.name, m.households]),
    [["名護市", 2400]],
  );
});

test("沖縄電力: result_type 異常や合計の矛盾は解釈健全性の失敗になる", () => {
  const zero = fixtureText("outage-okiden-zero.xml");
  assert.equal(
    parseOkidenMapXml(zero.replace("<result_type>0</result_type>", "<result_type>1</result_type>")).ok,
    false,
  );
  assert.equal(parseOkidenMapXml("<html>error</html>").ok, false);
  // 県合計が停電ありなのに市町村が無い
  assert.equal(
    parseOkidenMapXml(
      zero.replace("<pref_power_cut_house>0</pref_power_cut_house>", "<pref_power_cut_house>100</pref_power_cut_house>"),
    ).ok,
    false,
  );
});

test("沖縄電力: datetime は日時形式のときだけ ISO 化される", () => {
  assert.equal(parseOkidenDatetime("2026年12月2日 19時現在"), "2026-12-02T19:00:00+09:00");
  assert.equal(parseOkidenDatetime("2026年12月2日 19時5分現在"), "2026-12-02T19:05:00+09:00");
  assert.equal(parseOkidenDatetime("現在の停電状況"), null);
});

test("中国電力: 実停電の県ページは市区町村・戸数・更新日時が読める", () => {
  const parsed = parseChugokuPrefPage(
    fixtureText("outage-chugoku-35-nonzero.html"),
    "山口県",
  );
  assert.ok(parsed.ok);
  assert.equal(parsed.value.totalHouseholds, 170);
  assert.equal(parsed.value.reportedAt, "2026-12-03T05:35:00+09:00");
  assert.deepEqual(
    parsed.value.municipalities.map((m) => [m.name, m.households, m.detailRef]),
    [["周南市", 170, "35215"]],
  );
  assert.equal(parsed.value.municipalities[0].householdsLabel, "約170戸");
  assert.equal(parsed.value.municipalities[0].lessThan, false);
});

test("中国電力: 実停電のモーダルは大字単位の戸数表が読める", () => {
  const parsed = parseChugokuModalPage(
    fixtureText("outage-chugoku-35215-modal-nonzero.html"),
  );
  assert.ok(parsed.ok);
  assert.equal(parsed.value.length, 13);
  const oomukai = parsed.value.find((d) => d.name === "大字大向");
  assert.equal(oomukai?.households, 40);
  assert.equal(oomukai?.householdsLabel, "約40戸");
  const tarumi = parsed.value.find((d) => d.name === "大字鹿野下垂門");
  assert.equal(tarumi?.households, 30);
  const oodori = parsed.value.find((d) => d.name === "大字大道理");
  assert.equal(oodori?.households, 10);
  assert.equal(oodori?.lessThan, true);
  assert.equal(oodori?.householdsLabel, "10戸未満");
});

test("中国電力: 停電なしの実ページは空で健全", () => {
  const parsed = parseChugokuPrefPage(
    fixtureText("outage-chugoku-31-zero.html"),
    "鳥取県",
  );
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value.municipalities, []);
  assert.equal(parsed.value.totalHouseholds, 0);
  assert.equal(parsed.value.reportedAt, "2026-12-03T05:40:00+09:00");
});

test("中国電力: 形が崩れたページは解釈健全性の失敗になる", () => {
  const zero = fixtureText("outage-chugoku-31-zero.html");
  const nonzero = fixtureText("outage-chugoku-35-nonzero.html");
  // 殻だけのページ (時刻も県名も定型文も無し)
  assert.equal(parseChugokuPrefPage("<html><body>404</body></html>", "山口県").ok, false);
  // 最終更新日時が無ければ失敗
  assert.equal(
    parseChugokuPrefPage(zero.replace("最終更新日時：2026年12月03日 05:40", ""), "鳥取県").ok,
    false,
  );
  // 県名の見出しが違えば失敗 (誤った県のページ)
  assert.equal(parseChugokuPrefPage(nonzero, "広島県").ok, false);
  // 定型文と停電行の同居は失敗 (東京電力型の取りこぼしへの番人)
  const mixed = nonzero.replace(
    '<div class="u-ovy-a u-h-100p">',
    '<div class="u-ovy-a u-h-100p"><p class="C u-mt-10 u-fz-09e">現在発生中の<br class="u-pc">停電はありません。</p>',
  );
  assert.equal(parseChugokuPrefPage(mixed, "山口県").ok, false);
  // 停電行の data-href が無ければ失敗
  const noHref = nonzero.replace(
    ' data-href="https://www.teideninfo.energia.co.jp/LWC31050/index/35215"',
    "",
  );
  assert.equal(parseChugokuPrefPage(noHref, "山口県").ok, false);
  // モーダルは見出しが無ければ失敗
  const modal = fixtureText("outage-chugoku-35215-modal-nonzero.html");
  assert.equal(
    parseChugokuModalPage(modal.replace("停電発生状況", "別の見出し")).ok,
    false,
  );
  assert.equal(parseChugokuModalPage("<html><body>404</body></html>").ok, false);
});

// ==========================================
// 🧪 テスト: 停電情報の取り込み (巡回・スコープ・健全性)
// ==========================================
// 📌 実 HTTP は使わず、URL で振り分けるスタブで各事業者の形式に
// 沿った最小ページを返す。形式の実物確認は convert のテスト
// (実フィクスチャ) が担い、ここでは巡回の作法を見る:
// - 全県 0 件なら下書きは無く、全スコープが取得済みになる
// - 取得失敗・解釈健全性の失敗はそのスコープだけが外れる
//   (他の県は通常どおり流れ、失敗スコープは「復旧」に化けない)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  CHUGOKU_PREFECTURES,
  HOKURIKU_PREFECTURES,
  KANSAI_PREFECTURES,
  KYUDEN_PREFECTURES,
  TEPCO_PREFECTURES,
  TOHOKU_PREFECTURES,
  fetchPowerOutageSnapshots,
} from "../src/source.js";
import { CHUDEN_PREFECTURES } from "../src/convert.js";

function fixtureText(name: string): string {
  return readFileSync(new URL(`../../tests/fixtures/${name}`, import.meta.url), "utf-8");
}

// 🗼 東京電力の最小県別 XML (全市区町村に <停電軒数> なし = 0件)
function tepcoPrefXml(prefCode: string, expectedUnits: number): string {
  let areas = "";
  for (let i = 0; i < expectedUnits; i++) {
    const code = `${prefCode}${String(100 + i)}000000`;
    areas += `<エリア コード="${code}"><名前>テスト市${i}</名前></エリア>`;
  }
  return `<?xml version="1.0" encoding="UTF-8" ?><東京電力停電情報><タイトル>テスト県</タイトル><停電軒数>0</停電軒数><更新日時>202612021900</更新日時>${areas}</東京電力停電情報>`;
}

// 🏘️ 東京電力の最小市区町村別 XML (地区1件)
function tepcoCityXml(households: number): string {
  return `<?xml version="1.0" encoding="UTF-8" ?><東京電力停電情報><タイトル>テスト市</タイトル><停電軒数>${households}</停電軒数><更新日時>202612021900</更新日時><エリア コード="99999999999"><名前>テスト地区</名前><停電軒数>${households}</停電軒数></エリア></東京電力停電情報>`;
}

// 🏔️ 北陸電力の最小ページ (全市区町村 0件)
function hokurikuPage(prefCode: string, expectedUnits: number): string {
  let rows = "";
  for (let i = 0; i < expectedUnits; i++) {
    rows += `<tr  data-href="otj050_${prefCode}_${200 + i}.html"><td class="marea">テスト市${i}</a></td>\n<td><div class="kosu"></div></td></tr>`;
  }
  return `<table>${rows}</table>`;
}

// 🌸 東北電力の最小 JSON (全市区町村 0件)
function tohokuJson(prefCode: string, expectedUnits: number): string {
  const details = Array.from({ length: expectedUnits }, (_, i) => ({
    code: `${prefCode}${String(100 + i)}`,
    name: `テスト市${i}`,
    count: 0,
  }));
  return JSON.stringify({
    pref_code: prefCode,
    pref_name: "テスト県",
    total: 0,
    time: "2026年12月2日 18:35 現在",
    details,
  });
}

// 🗻 中部電力の最小ページ (全県停電なし)
function chudenPage(): string {
  const sections = CHUDEN_PREFECTURES.map(
    (p) =>
      `<h3>${p.prefName}</h3><div class="noteiden"> 現在、広域にわたる停電は発生しておりません。 </div>`,
  ).join("");
  return `市町村別停電戸数の記録（毎正時断面） 2026年12月2日18時00分 ${sections}`;
}

// 🌋 九州電力の最小 XML 群
function kyudenListXml(prefCode: string): string {
  const pref = KYUDEN_PREFECTURES.find((p) => p.prefCode === prefCode);
  const regions = Object.keys(pref?.expectedCitiesByRegion ?? {})
    .map(
      (id) =>
        `<REGION><REGION_ID>${id}</REGION_ID><REGION_NAME>地方${id}</REGION_NAME><BLACKOUT_COUNT>0戸</BLACKOUT_COUNT></REGION>`,
    )
    .join("");
  return `<HEADER><RELEASE_DATE>20261202190000</RELEASE_DATE></HEADER><REGION_LIST>${regions}</REGION_LIST>`;
}
function kyudenRegionXml(prefCode: string, regionId: string): string {
  const pref = KYUDEN_PREFECTURES.find((p) => p.prefCode === prefCode);
  const count = pref?.expectedCitiesByRegion[regionId] ?? 0;
  const data = Array.from({ length: count }, (_, i) => ({
    id: i + 1,
  }))
    .map(
      (d) =>
        `<DATA><CITY_ID>${d.id}</CITY_ID><CITY_NAME>テスト市${d.id}</CITY_NAME><BLACKOUT_COUNT>0戸</BLACKOUT_COUNT></DATA>`,
    )
    .join("");
  return `<DATA_LIST>${data}</DATA_LIST>`;
}

// ⚡ 中国電力の最小ページ (停電なし)
function chugokuZeroPage(prefName: string): string {
  return `<h4 class="p-main_title p-main_titleList">${prefName}</h4><p>最終更新日時：2026年12月03日 05:40</p><p class="C u-mt-10 u-fz-09e">現在発生中の<br class="u-pc">停電はありません。</p>`;
}

// 🏘️ 中国電力の最小モーダル (地区1件)
function chugokuModal(): string {
  return `<h3 class="c-modaldiv_title">停電発生状況</h3><table><tbody><tr><td class="p-table-listValue01">テスト地区</td><td class="R p-table-listValue02">約 10 戸</td></tr></tbody></table>`;
}

// 🌐 URL で振り分ける既定スタブ (全事業者・全県 0 件)
function defaultPage(url: string): string {
  const tepco = TEPCO_PREFECTURES.find((p) => p.url === url);
  if (tepco) return tepcoPrefXml(tepco.prefCode, tepco.expectedUnits);
  if (/^https:\/\/teideninfo\.tepco\.co\.jp\/flash\/xml\/\d{11}\.xml$/.test(url)) {
    return tepcoCityXml(0);
  }
  if (url === "https://teiden-info.hepco.co.jp/municipality.html") {
    return "<p>現在、停電は発生しておりません</p>";
  }
  const tohoku = TOHOKU_PREFECTURES.find((p) => p.url === url);
  if (tohoku) return tohokuJson(tohoku.prefCode, tohoku.expectedUnits);
  if (/blackout\/\d{5}\.json$/.test(url)) return JSON.stringify({ details: [] });
  const hokuriku = HOKURIKU_PREFECTURES.find((p) => p.url === url);
  if (hokuriku) return hokurikuPage(hokuriku.prefCode, hokuriku.expectedUnits);
  if (url.includes("otj050_")) {
    return "<table><tr><th>町域名</th><th>発生日時</th><th>停電戸数</th></tr></table>";
  }
  if (url === "https://teiden.powergrid.chuden.co.jp/p/teiden_kosu/index.html") {
    return chudenPage();
  }
  if (url.startsWith("https://www.yonden.co.jp/")) return "<p>停電情報はありません</p>";
  const kyudenList = url.match(/xml\/c(\d{2})\.xml$/);
  if (kyudenList) return kyudenListXml(kyudenList[1]);
  const kyudenRegion = url.match(/xml\/(\d{2})_(\d{2})\.xml$/);
  if (kyudenRegion) return kyudenRegionXml(kyudenRegion[1], kyudenRegion[2]);
  if (url === "https://www.kansai-td.co.jp/interchange/teiden-info/ja/00.json") return "{}";
  if (url === "https://www.kansai-td.co.jp/interchange/teiden-info/ja/lastmodified-HP.json") {
    return '{"datetime":"2026-12-02 19:28"}';
  }
  const chugoku = CHUGOKU_PREFECTURES.find((p) => p.url === url);
  if (chugoku) return chugokuZeroPage(chugoku.prefName);
  if (/^https:\/\/www\.teideninfo\.energia\.co\.jp\/LWC31050\/index\/\d{5}$/.test(url)) {
    return chugokuModal();
  }
  if (url === "https://www.okidenmail.jp/bosai/api/xml_map_koazaBetsu.php") {
    return fixtureText("outage-okiden-zero.xml");
  }
  throw new Error(`未対応の URL です: ${url}`);
}

function stubFetch(overrides: Map<string, string | Error> = new Map()) {
  return async (url: string): Promise<string> => {
    const o = overrides.get(url);
    if (o instanceof Error) throw o;
    if (typeof o === "string") return o;
    return defaultPage(url);
  };
}

// 📦 全スコープ数: 東京電力9 + 北海道1 + 東北7 + 北陸4 + 中部5 +
// 四国4 + 九州7 + 関西9 + 中国5 + 沖縄1 = 52
const ALL_SCOPES = 52;

test("停電情報: 全県0件なら下書きなし・全スコープ取得済み・失敗なし", async () => {
  const snapshots = await fetchPowerOutageSnapshots({ fetchText: stubFetch() });
  assert.deepEqual(snapshots.drafts, []);
  assert.deepEqual(snapshots.failures, []);
  assert.equal(snapshots.fetchedScopes.length, ALL_SCOPES);
  assert.ok(snapshots.fetchedScopes.includes("tepco-pg:13"));
  assert.ok(snapshots.fetchedScopes.includes("chuden-pg:21"));
  assert.ok(snapshots.fetchedScopes.includes("kyuden-td:46"));
});

test("停電情報: 東京電力は実 XML から下書きになり、地区詳細と認証 Cookie が付く", async () => {
  const chiba = TEPCO_PREFECTURES.find((p) => p.prefCode === "12");
  assert.ok(chiba);
  const futtsuCityUrl = "https://teideninfo.tepco.co.jp/flash/xml/12226000000.xml";
  // 📨 取得ごとのヘッダを記録するスタブ (実フィクスチャを返す)
  const seenHeaders = new Map<string, Record<string, string> | undefined>();
  const fetchText = async (
    url: string,
    init?: { headers?: Record<string, string> },
  ): Promise<string> => {
    seenHeaders.set(url, init?.headers);
    if (url === chiba.url) return fixtureText("outage-tepco-chiba-nonzero.xml");
    if (url === futtsuCityUrl) return fixtureText("outage-tepco-futtsu-nonzero.xml");
    return defaultPage(url);
  };
  const snapshots = await fetchPowerOutageSnapshots({ fetchText });
  assert.deepEqual(snapshots.failures, []);
  assert.equal(snapshots.drafts.length, 1);
  const draft = snapshots.drafts[0];
  assert.equal(draft.key, "power-outage:tepco-pg:12");
  assert.equal(draft.utilityName, "東京電力パワーグリッド");
  assert.equal(draft.status, "ongoing");
  assert.equal(draft.totalHouseholds, 20);
  assert.equal(draft.totalHouseholdsLabel, "約20戸");
  // 📌 市区町村側の生成ラベルも「戸」で、合計と単位がそろう (監査 F9)
  assert.equal(draft.municipalities[0].householdsLabel, "約20戸");
  assert.equal(draft.reportedAt, "2026-12-02T22:44:00+09:00");
  assert.equal(draft.sourceUrl, "https://teideninfo.tepco.co.jp/html/12000000000.html");
  assert.equal(draft.municipalities.length, 1);
  assert.equal(draft.municipalities[0].name, "富津市");
  assert.deepEqual(
    draft.municipalities[0].districts?.map((d) => [d.name, d.households]),
    [["金谷", 20]],
  );
  // 🍪 認証 Cookie は東京電力の県別・市区町村別 XML にだけ付く
  assert.equal(seenHeaders.get(chiba.url)?.Cookie, "teideninfo-auth=sk3PT518");
  assert.equal(seenHeaders.get(futtsuCityUrl)?.Cookie, "teideninfo-auth=sk3PT518");
  assert.equal(seenHeaders.get(TOHOKU_PREFECTURES[0].url), undefined);
});

test("停電情報: 東京電力の県別 XML の市区町村数が基準から外れたらその県だけ見送る", async () => {
  const chiba = TEPCO_PREFECTURES.find((p) => p.prefCode === "12");
  assert.ok(chiba);
  const snapshots = await fetchPowerOutageSnapshots({
    fetchText: stubFetch(new Map([[chiba.url, tepcoPrefXml("12", 5)]])),
  });
  assert.ok(!snapshots.fetchedScopes.includes("tepco-pg:12"));
  assert.deepEqual(
    snapshots.failures.map((f) => f.scope),
    ["tepco-pg:12"],
  );
  assert.equal(snapshots.fetchedScopes.length, ALL_SCOPES - 1);
});

test("停電情報: 取得失敗はそのスコープだけが外れ、他は通常どおり流れる", async () => {
  const gunma = TEPCO_PREFECTURES.find((p) => p.prefCode === "10");
  assert.ok(gunma);
  const snapshots = await fetchPowerOutageSnapshots({
    fetchText: stubFetch(new Map([[gunma.url, new Error("network down")]])),
  });
  assert.equal(snapshots.fetchedScopes.length, ALL_SCOPES - 1);
  assert.ok(!snapshots.fetchedScopes.includes("tepco-pg:10"));
  assert.deepEqual(
    snapshots.failures.map((f) => f.scope),
    ["tepco-pg:10"],
  );
  assert.match(snapshots.failures[0].message, /network down/);
});

test("停電情報: 解釈健全性の失敗もスコープ単位で隔離される", async () => {
  const toyama = HOKURIKU_PREFECTURES.find((p) => p.prefCode === "16");
  assert.ok(toyama);
  // 📌 行数が基準から大きく外れたページ (形式変更の模擬)
  const snapshots = await fetchPowerOutageSnapshots({
    fetchText: stubFetch(new Map([[toyama.url, hokurikuPage("16", 3)]])),
  });
  assert.ok(!snapshots.fetchedScopes.includes("hokuriku-td:16"));
  assert.deepEqual(
    snapshots.failures.map((f) => f.scope),
    ["hokuriku-td:16"],
  );
  assert.equal(snapshots.drafts.filter((d) => d.utilityId === "hokuriku-td").length, 0);
});

test("停電情報: 北陸は停電中の市区町村の地区詳細が付く", async () => {
  const toyama = HOKURIKU_PREFECTURES.find((p) => p.prefCode === "16");
  assert.ok(toyama);
  const page = hokurikuPage("16", toyama.expectedUnits).replace(
    '<tr  data-href="otj050_16_200.html"><td class="marea">テスト市0</a></td>\n<td><div class="kosu"></div></td></tr>',
    '<tr  data-href="otj050_16_201.html"><td class="marea">富山市</a></td>\n<td><div class="kosu">約500戸</div></td></tr>',
  );
  const districtUrl = "https://www.rikuden.co.jp/nw/teiden/f1/now/otj050_16_201.html";
  const snapshots = await fetchPowerOutageSnapshots({
    fetchText: stubFetch(
      new Map([
        [toyama.url, page],
        [districtUrl, fixtureText("outage-hokuriku-district-nonzero.html")],
      ]),
    ),
  });
  const draft = snapshots.drafts.find((d) => d.key === "power-outage:hokuriku-td:16");
  assert.ok(draft);
  assert.equal(draft.totalHouseholds, 500);
  const city = draft.municipalities.find((m) => m.name === "富山市");
  assert.deepEqual(
    city?.districts?.map((d) => [d.name, d.households]),
    [
      ["呉羽町", 300],
      ["五福", 200],
    ],
  );
});

test("停電情報: 東北は停電中の市区町村の地区詳細 (JSON) が付く", async () => {
  const miyagi = TOHOKU_PREFECTURES.find((p) => p.prefCode === "04");
  assert.ok(miyagi);
  const data = JSON.parse(tohokuJson("04", miyagi.expectedUnits)) as {
    total: number;
    details: { code: string; name: string; count: number }[];
  };
  data.details[0] = { code: "04101", name: "仙台市青葉区", count: 120 };
  data.total = 120;
  const cityUrl = "https://nw.tohoku-epco.co.jp/teideninfo/blackout/04101.json";
  const snapshots = await fetchPowerOutageSnapshots({
    fetchText: stubFetch(
      new Map<string, string | Error>([
        [miyagi.url, JSON.stringify(data)],
        [cityUrl, JSON.stringify({ city_name: "仙台市青葉区", details: [{ name: "テスト地区", count: 50 }] })],
      ]),
    ),
  });
  const draft = snapshots.drafts.find((d) => d.key === "power-outage:tohoku-nw:04");
  assert.ok(draft);
  assert.equal(draft.totalHouseholds, 120);
  const aoba = draft.municipalities.find((m) => m.name === "仙台市青葉区");
  assert.deepEqual(aoba?.districts, [
    { name: "テスト地区", households: 50, householdsLabel: "約50戸", lessThan: false },
  ]);
});


const KANSAI_BASE = "https://www.kansai-td.co.jp/interchange/teiden-info/ja/";

test("停電情報: 関西は全域ファイルが空なら全県停電なしで取得済みになる", async () => {
  const snapshots = await fetchPowerOutageSnapshots({ fetchText: stubFetch() });
  for (const pref of KANSAI_PREFECTURES) {
    assert.ok(snapshots.fetchedScopes.includes(`kansai-td:${pref.prefCode}`));
  }
  assert.equal(snapshots.drafts.filter((d) => d.utilityId === "kansai-td").length, 0);
});

test("停電情報: 関西は停電のある県だけ県別 JSON を読み、政令市は区が付く", async () => {
  const snapshots = await fetchPowerOutageSnapshots({
    fetchText: stubFetch(
      new Map<string, string | Error>([
        [`${KANSAI_BASE}00.json`, fixtureText("outage-kansai-00-nonzero.json")],
        [`${KANSAI_BASE}27.json`, fixtureText("outage-kansai-27-nonzero.json")],
        [`${KANSAI_BASE}27100.json`, fixtureText("outage-kansai-27100-nonzero.json")],
      ]),
    ),
  });
  assert.deepEqual(snapshots.failures, []);
  const draft = snapshots.drafts.find((d) => d.key === "power-outage:kansai-td:27");
  assert.ok(draft);
  assert.equal(draft.utilityName, "関西電力送配電");
  assert.equal(draft.totalHouseholds, 330);
  assert.equal(draft.reportedAt, "2026-12-02T19:28:00+09:00");
  const osaka = draft.municipalities.find((m) => m.name === "大阪市");
  assert.deepEqual(
    osaka?.districts?.map((d) => [d.name, d.households]),
    [
      ["北区", 120],
      ["中央区", 90],
    ],
  );
  // 全域ファイルに載らない県は県別ファイルを取りに行かず停電なし
  assert.equal(
    snapshots.drafts.filter((d) => d.utilityId === "kansai-td").length,
    1,
  );
});

test("停電情報: 関西はルートに code が無い全域ファイル (2026-12-08 の実物) でも取り込める", async () => {
  const snapshots = await fetchPowerOutageSnapshots({
    fetchText: stubFetch(
      new Map<string, string | Error>([
        [`${KANSAI_BASE}00.json`, fixtureText("outage-kansai-00-nonzero-noroot.json")],
        [`${KANSAI_BASE}29.json`, fixtureText("outage-kansai-29-nonzero.json")],
      ]),
    ),
  });
  assert.deepEqual(
    snapshots.failures.filter((f) => f.scope.startsWith("kansai-td:")),
    [],
  );
  const draft = snapshots.drafts.find((d) => d.key === "power-outage:kansai-td:29");
  assert.ok(draft);
  assert.equal(draft.totalHouseholds, 10);
  assert.deepEqual(
    draft.municipalities.map((m) => [m.name, m.households]),
    [["五條市", 10]],
  );
});

test("停電情報: 関西の全域ファイルが読めなければ全県が見送られる", async () => {
  const snapshots = await fetchPowerOutageSnapshots({
    fetchText: stubFetch(new Map([[`${KANSAI_BASE}00.json`, new Error("network down")]])),
  });
  assert.equal(
    snapshots.fetchedScopes.filter((s) => s.startsWith("kansai-td:")).length,
    0,
  );
  assert.equal(
    snapshots.failures.filter((f) => f.scope.startsWith("kansai-td:")).length,
    KANSAI_PREFECTURES.length,
  );
  // 他事業者は通常どおり流れる
  assert.equal(snapshots.fetchedScopes.length, ALL_SCOPES - KANSAI_PREFECTURES.length);
});

const OKIDEN_API_URL = "https://www.okidenmail.jp/bosai/api/xml_map_koazaBetsu.php";

test("停電情報: 沖縄は停電なしの実 XML で取得済み・下書きなしになる", async () => {
  const snapshots = await fetchPowerOutageSnapshots({ fetchText: stubFetch() });
  assert.ok(snapshots.fetchedScopes.includes("okiden:47"));
  assert.equal(snapshots.drafts.filter((d) => d.utilityId === "okiden").length, 0);
});

test("停電情報: 沖縄は停電中の XML から下書きが作られる", async () => {
  const snapshots = await fetchPowerOutageSnapshots({
    fetchText: stubFetch(
      new Map([[OKIDEN_API_URL, fixtureText("outage-okiden-nonzero.xml")]]),
    ),
  });
  const draft = snapshots.drafts.find((d) => d.key === "power-outage:okiden:47");
  assert.ok(draft);
  assert.equal(draft.utilityName, "沖縄電力");
  assert.equal(draft.prefName, "沖縄県");
  assert.equal(draft.totalHouseholds, 150);
  assert.equal(draft.reportedAt, "2026-12-02T19:00:00+09:00");
  assert.deepEqual(
    draft.municipalities.map((m) => m.name),
    ["那覇市", "浦添市"],
  );
});

test("停電情報: 沖縄の取得失敗はそのスコープだけが外れる", async () => {
  const snapshots = await fetchPowerOutageSnapshots({
    fetchText: stubFetch(new Map([[OKIDEN_API_URL, new Error("network down")]])),
  });
  assert.ok(!snapshots.fetchedScopes.includes("okiden:47"));
  assert.deepEqual(
    snapshots.failures.map((f) => f.scope),
    ["okiden:47"],
  );
  assert.equal(snapshots.fetchedScopes.length, ALL_SCOPES - 1);
});

const CHUGOKU_YAMAGUCHI_URL = "https://www.teideninfo.energia.co.jp/LWC31235.html";
const CHUGOKU_SHUNAN_MODAL_URL = "https://www.teideninfo.energia.co.jp/LWC31050/index/35215";

test("停電情報: 中国は実ページから下書きになり、モーダルの地区詳細が付く", async () => {
  const snapshots = await fetchPowerOutageSnapshots({
    fetchText: stubFetch(
      new Map<string, string | Error>([
        [CHUGOKU_YAMAGUCHI_URL, fixtureText("outage-chugoku-35-nonzero.html")],
        [CHUGOKU_SHUNAN_MODAL_URL, fixtureText("outage-chugoku-35215-modal-nonzero.html")],
      ]),
    ),
  });
  assert.deepEqual(snapshots.failures, []);
  const draft = snapshots.drafts.find((d) => d.key === "power-outage:chugoku-nw:35");
  assert.ok(draft);
  assert.equal(draft.utilityName, "中国電力ネットワーク");
  assert.equal(draft.prefName, "山口県");
  assert.equal(draft.status, "ongoing");
  assert.equal(draft.totalHouseholds, 170);
  // 📌 合計の表示ラベルは toDraft が全事業者で「戸」に統一する
  // (市区町村側のラベルも出典の単位「戸」で、合計と単位がそろう。監査 F9)
  assert.equal(draft.totalHouseholdsLabel, "約170戸");
  assert.equal(draft.municipalities[0].householdsLabel, "約170戸");
  assert.equal(draft.reportedAt, "2026-12-03T05:35:00+09:00");
  assert.equal(draft.sourceUrl, CHUGOKU_YAMAGUCHI_URL);
  assert.equal(draft.municipalities.length, 1);
  assert.equal(draft.municipalities[0].name, "周南市");
  assert.deepEqual(
    draft.municipalities[0].districts?.map((d) => [d.name, d.households]),
    [
      ["大字大道理", 10],
      ["大字大道理字大久保", 10],
      ["大字大道理字田代上", 10],
      ["大字大道理字田代下", 10],
      ["大字大向", 40],
      ["大字大向字石の原", 20],
      ["大字大向字二俣下", 10],
      ["大字鹿野上上渋川", 10],
      ["大字鹿野下", 30],
      ["大字鹿野下大泉", 10],
      ["大字鹿野下小泉", 20],
      ["大字鹿野下垂門", 30],
      ["大字鹿野下細野", 10],
    ],
  );
});

test("停電情報: 中国は全県停電なしなら下書きなし・全スコープ取得済みになる", async () => {
  const snapshots = await fetchPowerOutageSnapshots({ fetchText: stubFetch() });
  for (const pref of CHUGOKU_PREFECTURES) {
    assert.ok(snapshots.fetchedScopes.includes(`chugoku-nw:${pref.prefCode}`));
  }
  assert.equal(snapshots.drafts.filter((d) => d.utilityId === "chugoku-nw").length, 0);
});

test("停電情報: 中国はモーダルの取得失敗でも県の下書きは地区なしで作られる", async () => {
  const snapshots = await fetchPowerOutageSnapshots({
    fetchText: stubFetch(
      new Map<string, string | Error>([
        [CHUGOKU_YAMAGUCHI_URL, fixtureText("outage-chugoku-35-nonzero.html")],
        [CHUGOKU_SHUNAN_MODAL_URL, new Error("network down")],
      ]),
    ),
  });
  assert.ok(snapshots.fetchedScopes.includes("chugoku-nw:35"));
  assert.deepEqual(snapshots.failures, []);
  const draft = snapshots.drafts.find((d) => d.key === "power-outage:chugoku-nw:35");
  assert.ok(draft);
  assert.equal(draft.totalHouseholds, 170);
  assert.equal(draft.municipalities[0].districts, undefined);
});

test("停電情報: 中国の県ページが壊れていればその県だけ見送られる", async () => {
  const snapshots = await fetchPowerOutageSnapshots({
    fetchText: stubFetch(
      new Map([[CHUGOKU_YAMAGUCHI_URL, "<html><body>404</body></html>"]]),
    ),
  });
  assert.ok(!snapshots.fetchedScopes.includes("chugoku-nw:35"));
  assert.deepEqual(
    snapshots.failures.map((f) => f.scope),
    ["chugoku-nw:35"],
  );
  assert.equal(snapshots.fetchedScopes.length, ALL_SCOPES - 1);
});

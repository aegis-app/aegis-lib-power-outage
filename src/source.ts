// ==========================================
// 🔌 停電情報 (電力会社の公開ページ) の取り込み
// ==========================================
// 📌 一般送配電事業者の停電情報ページを巡回し、県単位の下書きを
// 作る (判断記録 27)。変換は convert.ts が担い、
// 本ファイルは巡回と下書き化だけを行う。
// 📌 作法は有効集合型 (避難情報と同じ):
// - 事業者×都道府県をスコープとし、健全に取得できたスコープだけを
//   fetchedScopes に入れる
// - 取得・解釈に失敗したスコープは fetchedScopes から外し、
//   ストア側が前回状態を保持する (障害を「全復旧」と誤読しない)
// - 県内で停電中の市区町村が1つでもあれば下書きを作り、無ければ
//   下書きなし (ストア側が復旧イベントを1回だけ配信して閉じる)
// 📌 地区別の詳細 (北陸の地区ページ・東北の市区町村別 JSON・
// 東京電力の市区町村別 XML) は停電中の市区町村についてだけ
// 追加で取得する。詳細の取得失敗は県の健全性を損なわない
// (地区なしで下書きを作る)。
import { describeError, logWarn } from "aegis-lib-core";
import {
  createFetchText,
  outageProxyUrlFromEnv,
  type FetchTextFn,
} from "aegis-lib-core";
import {
  CHUDEN_PREFECTURES,
  KANSAI_WARD_CITY_CODES,
  formatHouseholdLabel,
  kansaiTreeToParsed,
  parseChudenPage,
  parseChugokuModalPage,
  parseChugokuPrefPage,
  parseKansaiLastModified,
  parseKansaiTree,
  parseHepcoPage,
  parseHokurikuDistrictPage,
  parseHokurikuPage,
  parseKyudenRegionListXml,
  parseKyudenRegionXml,
  parseKyudenReleaseDate,
  parseOkidenMapXml,
  parseTepcoCityXml,
  parseTepcoPrefXml,
  parseTohokuCityJson,
  parseTohokuPrefJson,
  parseYondenPage,
  sumKnown,
  type ParsedMunicipality,
  type ParsedPrefectureOutage,
} from "./convert.js";
import type {
  PowerOutageDraft,
  PowerOutageMunicipality,
  PowerOutageUtilityId,
} from "./types.js";

// 🌐 ページをテキストで取得する (403 のときは curl
// フォールバック。判断記録 29)。送信プロキシが設定されて
// いれば両経路ともプロキシ経由にする (判断記録 31)
const fetchTextDefault = createFetchText({
  label: "停電情報ページ",
  logTag: "power-outage",
  proxyUrl: outageProxyUrlFromEnv(),
});

export interface PowerOutageFetchOptions {
  fetchText?: FetchTextFn;
}

// ⚠️ スコープ単位の失敗 (ストアはこのスコープの前回状態を保持する)
export interface PowerOutageFailure {
  scope: string;
  message: string;
}

export interface PowerOutageSnapshots {
  drafts: PowerOutageDraft[];
  fetchedScopes: string[];
  failures: PowerOutageFailure[];
}

// 🏢 事業者の表示名
export const POWER_OUTAGE_UTILITY_NAMES: Record<PowerOutageUtilityId, string> = {
  "tepco-pg": "東京電力パワーグリッド",
  "hepco-nw": "北海道電力ネットワーク",
  "tohoku-nw": "東北電力ネットワーク",
  "hokuriku-td": "北陸電力送配電",
  "chuden-pg": "中部電力パワーグリッド",
  "yonden-td": "四国電力送配電",
  "kyuden-td": "九州電力送配電",
  "kansai-td": "関西電力送配電",
  "chugoku-nw": "中国電力ネットワーク",
  okiden: "沖縄電力",
};

// 🗾 静的 HTML 型の県別ページ設定 (expectedUnits は解釈健全性の
// 基準件数。2026-12-02 に実ページで確認した値)
interface HtmlPrefectureConfig {
  prefCode: string;
  prefName: string;
  url: string;
  expectedUnits: number;
}

// 🗼 東京電力パワーグリッド (地域別 XML、約10分間隔で更新)。
// 人間向け HTML の表は仮置きで実値を持たないため、ページの JS が
// 読む flash/xml/ の地域別 XML を直接読む (判断記録 30)。
// url は県別 XML (<県コード> + 0×9)。expectedUnits は県別 XML の
// 市区町村数 (2026-12-02 に実 XML で確認した値)
export const TEPCO_PREFECTURES: readonly HtmlPrefectureConfig[] = [
  { prefCode: "08", prefName: "茨城県", url: "https://teideninfo.tepco.co.jp/flash/xml/08000000000.xml", expectedUnits: 44 },
  { prefCode: "09", prefName: "栃木県", url: "https://teideninfo.tepco.co.jp/flash/xml/09000000000.xml", expectedUnits: 25 },
  { prefCode: "10", prefName: "群馬県", url: "https://teideninfo.tepco.co.jp/flash/xml/10000000000.xml", expectedUnits: 35 },
  { prefCode: "11", prefName: "埼玉県", url: "https://teideninfo.tepco.co.jp/flash/xml/11000000000.xml", expectedUnits: 72 },
  { prefCode: "12", prefName: "千葉県", url: "https://teideninfo.tepco.co.jp/flash/xml/12000000000.xml", expectedUnits: 59 },
  { prefCode: "13", prefName: "東京都", url: "https://teideninfo.tepco.co.jp/flash/xml/13000000000.xml", expectedUnits: 53 },
  { prefCode: "14", prefName: "神奈川県", url: "https://teideninfo.tepco.co.jp/flash/xml/14000000000.xml", expectedUnits: 58 },
  { prefCode: "19", prefName: "山梨県", url: "https://teideninfo.tepco.co.jp/flash/xml/19000000000.xml", expectedUnits: 27 },
  // 📌 静岡県は富士川以東のみ東京電力パワーグリッドのエリア
  { prefCode: "22", prefName: "静岡県", url: "https://teideninfo.tepco.co.jp/flash/xml/22000000000.xml", expectedUnits: 20 },
];

const TEPCO_XML_BASE = "https://teideninfo.tepco.co.jp/flash/xml/";
// 🍪 地域別 XML の取得に要る Cookie。サイト自身の JS
// (js/custom/blackout/address-city.js) が全訪問者へ公開する
// 固定値で、秘密情報ではない (判断記録 30)
const TEPCO_AUTH_HEADERS: Record<string, string> = {
  Cookie: "teideninfo-auth=sk3PT518",
};
// 🔗 利用者向けの県別ページ (下書きの出典 URL)
function tepcoPageUrl(prefCode: string): string {
  return `https://teideninfo.tepco.co.jp/html/${prefCode}000000000.html`;
}

// 🏔️ 北陸電力送配電 (県別ページ、約10分間隔で更新)
export const HOKURIKU_PREFECTURES: readonly HtmlPrefectureConfig[] = [
  { prefCode: "16", prefName: "富山県", url: "https://www.rikuden.co.jp/nw/teiden/f1/now/otj040_16.html", expectedUnits: 15 },
  { prefCode: "17", prefName: "石川県", url: "https://www.rikuden.co.jp/nw/teiden/f1/now/otj040_17.html", expectedUnits: 19 },
  { prefCode: "18", prefName: "福井県", url: "https://www.rikuden.co.jp/nw/teiden/f1/now/otj040_18.html", expectedUnits: 12 },
  // 📌 岐阜県は飛騨市・郡上市のみ北陸電力送配電のエリア
  { prefCode: "21", prefName: "岐阜県", url: "https://www.rikuden.co.jp/nw/teiden/f1/now/otj040_21.html", expectedUnits: 2 },
];

const HOKURIKU_BASE = "https://www.rikuden.co.jp/nw/teiden/f1/now/";

// 🌊 四国電力送配電 (県別ページ)
export const YONDEN_PREFECTURES: readonly HtmlPrefectureConfig[] = [
  { prefCode: "36", prefName: "徳島県", url: "https://www.yonden.co.jp/nw/teiden-info/tokushima.html", expectedUnits: 0 },
  { prefCode: "37", prefName: "香川県", url: "https://www.yonden.co.jp/nw/teiden-info/kagawa.html", expectedUnits: 0 },
  { prefCode: "38", prefName: "愛媛県", url: "https://www.yonden.co.jp/nw/teiden-info/ehime.html", expectedUnits: 0 },
  { prefCode: "39", prefName: "高知県", url: "https://www.yonden.co.jp/nw/teiden-info/kochi.html", expectedUnits: 0 },
];

// 🌸 東北電力ネットワーク (県別 JSON、約10分間隔で更新)
export const TOHOKU_PREFECTURES: readonly HtmlPrefectureConfig[] = [
  { prefCode: "02", prefName: "青森県", url: "https://nw.tohoku-epco.co.jp/teideninfo/blackout/02.json", expectedUnits: 40 },
  { prefCode: "03", prefName: "岩手県", url: "https://nw.tohoku-epco.co.jp/teideninfo/blackout/03.json", expectedUnits: 33 },
  { prefCode: "04", prefName: "宮城県", url: "https://nw.tohoku-epco.co.jp/teideninfo/blackout/04.json", expectedUnits: 39 },
  { prefCode: "05", prefName: "秋田県", url: "https://nw.tohoku-epco.co.jp/teideninfo/blackout/05.json", expectedUnits: 25 },
  { prefCode: "06", prefName: "山形県", url: "https://nw.tohoku-epco.co.jp/teideninfo/blackout/06.json", expectedUnits: 35 },
  { prefCode: "07", prefName: "福島県", url: "https://nw.tohoku-epco.co.jp/teideninfo/blackout/07.json", expectedUnits: 59 },
  { prefCode: "15", prefName: "新潟県", url: "https://nw.tohoku-epco.co.jp/teideninfo/blackout/15.json", expectedUnits: 37 },
];

const TOHOKU_BASE = "https://nw.tohoku-epco.co.jp/teideninfo/blackout/";

// 🌋 九州電力送配電 (県別 XML。地方ごとの市区町村数は解釈健全性の
// 基準。地方一覧自体は巡回ごとに c<県>.xml から取り直す)
export const KYUDEN_PREFECTURES: readonly {
  prefCode: string;
  prefName: string;
  expectedCitiesByRegion: Readonly<Record<string, number>>;
}[] = [
  { prefCode: "40", prefName: "福岡県", expectedCitiesByRegion: { "01": 23, "02": 15, "03": 19, "04": 15 } },
  { prefCode: "41", prefName: "佐賀県", expectedCitiesByRegion: { "01": 4, "02": 16 } },
  { prefCode: "42", prefName: "長崎県", expectedCitiesByRegion: { "01": 2, "02": 3, "03": 7, "04": 9 } },
  { prefCode: "43", prefName: "熊本県", expectedCitiesByRegion: { "01": 27, "02": 6, "03": 6, "04": 10 } },
  { prefCode: "44", prefName: "大分県", expectedCitiesByRegion: { "01": 5, "02": 5, "03": 5, "04": 3 } },
  { prefCode: "45", prefName: "宮崎県", expectedCitiesByRegion: { "01": 5, "02": 9, "03": 5, "04": 7 } },
  { prefCode: "46", prefName: "鹿児島県", expectedCitiesByRegion: { "01": 13, "02": 16, "03": 9, "04": 5 } },
];

const KYUDEN_BASE = "https://www.kyuden.co.jp/td_teiden/xml/";

// 🐙 関西電力送配電 (静的 JSON 群。県の有無は全域ファイル
// 00.json が決めるため、市区町村数の基準は置かず、木の構造
// 検証が解釈健全性になる)
export const KANSAI_PREFECTURES: readonly { prefCode: string; prefName: string }[] = [
  { prefCode: "27", prefName: "大阪府" },
  { prefCode: "26", prefName: "京都府" },
  { prefCode: "28", prefName: "兵庫県" },
  { prefCode: "29", prefName: "奈良県" },
  { prefCode: "30", prefName: "和歌山県" },
  { prefCode: "25", prefName: "滋賀県" },
  { prefCode: "18", prefName: "福井県" },
  { prefCode: "21", prefName: "岐阜県" },
  { prefCode: "24", prefName: "三重県" },
];

const KANSAI_BASE = "https://www.kansai-td.co.jp/interchange/teiden-info/ja/";
const KANSAI_INFO_URL = "https://www.kansai-td.co.jp/teiden-info/";

// ⚡ 中国電力ネットワーク (県別ページ。停電中の市区町村は
// モーダルの地区詳細も取る。判断記録 34)
export const CHUGOKU_PREFECTURES: readonly HtmlPrefectureConfig[] = [
  { prefCode: "31", prefName: "鳥取県", url: "https://www.teideninfo.energia.co.jp/LWC31231.html", expectedUnits: 0 },
  { prefCode: "32", prefName: "島根県", url: "https://www.teideninfo.energia.co.jp/LWC31232.html", expectedUnits: 0 },
  { prefCode: "33", prefName: "岡山県", url: "https://www.teideninfo.energia.co.jp/LWC31233.html", expectedUnits: 0 },
  { prefCode: "34", prefName: "広島県", url: "https://www.teideninfo.energia.co.jp/LWC31234.html", expectedUnits: 0 },
  { prefCode: "35", prefName: "山口県", url: "https://www.teideninfo.energia.co.jp/LWC31235.html", expectedUnits: 0 },
];

const CHUGOKU_MODAL_BASE = "https://www.teideninfo.energia.co.jp/LWC31050/index/";

// 🌺 沖縄電力 (静的 XML API。県は沖縄県のみ)
const OKIDEN_API_URL = "https://www.okidenmail.jp/bosai/api/xml_map_koazaBetsu.php";
const OKIDEN_INFO_URL = "https://www.okidenmail.jp/bosai/info/index.html";

// 🏔️ 北海道電力ネットワーク (全道1ページ)
const HEPCO_URL = "https://teiden-info.hepco.co.jp/municipality.html";

// 🗻 中部電力パワーグリッド (戸数速報ページ。5県分が1ページ)
const CHUDEN_URL = "https://teiden.powergrid.chuden.co.jp/p/teiden_kosu/index.html";

// 🔑 スコープ文字列 (ストアの有効集合の単位)
function scopeOf(utilityId: PowerOutageUtilityId, prefCode: string): string {
  return `${utilityId}:${prefCode}`;
}

// 📝 パース結果から下書きを作る。停電中の市区町村が無ければ null
// (スコープは取得済みとして扱い、ストア側が復旧として閉じる)
function toDraft(
  utilityId: PowerOutageUtilityId,
  prefCode: string,
  prefName: string,
  parsed: ParsedPrefectureOutage,
  sourceUrl: string,
): PowerOutageDraft | null {
  const municipalities: PowerOutageMunicipality[] = parsed.municipalities
    .filter((m) => m.households === null || m.households > 0)
    .map((m) => {
      const { detailRef: _detailRef, ...rest } = m;
      return rest;
    });
  if (municipalities.length === 0) return null;
  const total = parsed.totalHouseholds;
  return {
    kind: "power-outage",
    key: `power-outage:${utilityId}:${prefCode}`,
    utilityId,
    utilityName: POWER_OUTAGE_UTILITY_NAMES[utilityId],
    prefCode,
    prefName,
    status: "ongoing",
    municipalities,
    totalHouseholds: total,
    totalHouseholdsLabel:
      total !== null && total > 0
        ? formatHouseholdLabel(total, false, "軒", true)
        : "",
    reportedAt: parsed.reportedAt,
    time: parsed.reportedAt ?? "",
    sourceUrl,
  };
}

// 🔌 全事業者を巡回して県単位のスナップショットを集める
export async function fetchPowerOutageSnapshots(
  options: PowerOutageFetchOptions = {},
): Promise<PowerOutageSnapshots> {
  const fetchText = options.fetchText ?? fetchTextDefault;
  const drafts: PowerOutageDraft[] = [];
  const fetchedScopes: string[] = [];
  const failures: PowerOutageFailure[] = [];

  // 🧩 スコープ1件分の処理 (失敗は failures へ回し、スコープを
  // 取得済みにしない)
  const run = async (
    utilityId: PowerOutageUtilityId,
    prefCode: string,
    job: () => Promise<PowerOutageDraft | null>,
  ): Promise<void> => {
    const scope = scopeOf(utilityId, prefCode);
    try {
      const draft = await job();
      fetchedScopes.push(scope);
      if (draft) drafts.push(draft);
    } catch (error) {
      failures.push({ scope, message: describeError(error) });
    }
  };

  // 🗼 東京電力パワーグリッド (県別 XML → 停電中の市区町村は
  // 市区町村別 XML で地区詳細も取る。東北・北陸と同じ二段構え)
  for (const pref of TEPCO_PREFECTURES) {
    await run("tepco-pg", pref.prefCode, async () => {
      const parsed = parseTepcoPrefXml(
        await fetchText(pref.url, { headers: TEPCO_AUTH_HEADERS }),
        pref.expectedUnits,
      );
      if (!parsed.ok) throw new Error(parsed.reason);
      const value = parsed.value;
      for (const muni of value.municipalities) {
        if ((muni.households ?? 0) <= 0 || !muni.detailRef) continue;
        try {
          const detail = parseTepcoCityXml(
            await fetchText(`${TEPCO_XML_BASE}${muni.detailRef}.xml`, {
              headers: TEPCO_AUTH_HEADERS,
            }),
          );
          if (detail.ok && detail.value.length > 0) {
            muni.districts = detail.value.filter(
              (d) => d.households === null || d.households > 0,
            );
          }
        } catch (error) {
          logWarn(
            `東京電力パワーグリッド ${pref.prefName}${muni.name} の地区詳細を取得できませんでした: ${describeError(error)}`,
            "power-outage",
          );
        }
      }
      return toDraft(
        "tepco-pg",
        pref.prefCode,
        pref.prefName,
        value,
        tepcoPageUrl(pref.prefCode),
      );
    });
  }

  // 🏔️ 北海道電力ネットワーク
  await run("hepco-nw", "01", async () => {
    const parsed = parseHepcoPage(await fetchText(HEPCO_URL));
    if (!parsed.ok) throw new Error(parsed.reason);
    return toDraft("hepco-nw", "01", "北海道", parsed.value, HEPCO_URL);
  });

  // 🌸 東北電力ネットワーク (停電中の市区町村は地区詳細も取る)
  for (const pref of TOHOKU_PREFECTURES) {
    await run("tohoku-nw", pref.prefCode, async () => {
      const parsed = parseTohokuPrefJson(
        await fetchText(pref.url),
        pref.prefCode,
        pref.expectedUnits,
      );
      if (!parsed.ok) throw new Error(parsed.reason);
      const value = parsed.value;
      for (const muni of value.municipalities) {
        if ((muni.households ?? 0) <= 0 || !muni.detailRef) continue;
        try {
          const detail = parseTohokuCityJson(
            await fetchText(`${TOHOKU_BASE}${muni.detailRef}.json`),
          );
          if (detail.ok && detail.value.length > 0) {
            muni.districts = detail.value;
          }
        } catch (error) {
          logWarn(
            `東北電力ネットワーク ${pref.prefName}${muni.name} の地区詳細を取得できませんでした: ${describeError(error)}`,
            "power-outage",
          );
        }
      }
      return toDraft(
        "tohoku-nw",
        pref.prefCode,
        pref.prefName,
        value,
        "https://nw.tohoku-epco.co.jp/teideninfo/",
      );
    });
  }

  // 🏔️ 北陸電力送配電 (停電中の市区町村は地区詳細ページも取る)
  for (const pref of HOKURIKU_PREFECTURES) {
    await run("hokuriku-td", pref.prefCode, async () => {
      const parsed = parseHokurikuPage(await fetchText(pref.url), pref.expectedUnits);
      if (!parsed.ok) throw new Error(parsed.reason);
      const value = parsed.value;
      for (const muni of value.municipalities) {
        if ((muni.households ?? 0) <= 0 || !muni.detailRef) continue;
        try {
          const detail = parseHokurikuDistrictPage(
            await fetchText(`${HOKURIKU_BASE}${muni.detailRef}`),
          );
          if (detail.ok && detail.value.length > 0) {
            muni.districts = detail.value.filter(
              (d) => d.households === null || d.households > 0,
            );
          }
        } catch (error) {
          logWarn(
            `北陸電力送配電 ${pref.prefName}${muni.name} の地区詳細を取得できませんでした: ${describeError(error)}`,
            "power-outage",
          );
        }
      }
      return toDraft("hokuriku-td", pref.prefCode, pref.prefName, value, pref.url);
    });
  }

  // 🗻 中部電力パワーグリッド (1ページで5県分。ページ全体の
  // 取得・解釈に失敗したら5県とも取得済みにしない)
  {
    let chuden: Map<string, ParsedPrefectureOutage> | null = null;
    let chudenError: string | null = null;
    try {
      const parsed = parseChudenPage(await fetchText(CHUDEN_URL));
      if (!parsed.ok) throw new Error(parsed.reason);
      chuden = parsed.value;
    } catch (error) {
      chudenError = describeError(error);
    }
    for (const pref of CHUDEN_PREFECTURES) {
      const scope = scopeOf("chuden-pg", pref.prefCode);
      const value = chuden?.get(pref.prefCode);
      if (!value) {
        failures.push({
          scope,
          message: chudenError ?? `${pref.prefName} のセクションがありません`,
        });
        continue;
      }
      fetchedScopes.push(scope);
      const draft = toDraft("chuden-pg", pref.prefCode, pref.prefName, value, CHUDEN_URL);
      if (draft) drafts.push(draft);
    }
  }

  // 🌊 四国電力送配電
  for (const pref of YONDEN_PREFECTURES) {
    await run("yonden-td", pref.prefCode, async () => {
      const parsed = parseYondenPage(await fetchText(pref.url));
      if (!parsed.ok) throw new Error(parsed.reason);
      return toDraft("yonden-td", pref.prefCode, pref.prefName, parsed.value, pref.url);
    });
  }

  // 🌋 九州電力送配電 (県別 XML → 地方別 XML。地方が1つでも
  // 取れなければ県全体を見送る: 部分的な合計を完全な値として
  // 出さないため)
  for (const pref of KYUDEN_PREFECTURES) {
    await run("kyuden-td", pref.prefCode, async () => {
      const listXml = await fetchText(`${KYUDEN_BASE}c${pref.prefCode}.xml`);
      const regions = parseKyudenRegionListXml(listXml);
      if (!regions.ok) throw new Error(regions.reason);
      const municipalities: ParsedMunicipality[] = [];
      for (const region of regions.value) {
        const expected = pref.expectedCitiesByRegion[region.id] ?? null;
        const xml = await fetchText(`${KYUDEN_BASE}${pref.prefCode}_${region.id}.xml`);
        const parsed = parseKyudenRegionXml(xml, expected);
        if (!parsed.ok) {
          throw new Error(`${region.name}: ${parsed.reason}`);
        }
        municipalities.push(...parsed.value);
      }
      return toDraft(
        "kyuden-td",
        pref.prefCode,
        pref.prefName,
        {
          municipalities,
          totalHouseholds: sumKnown(municipalities),
          reportedAt: parseKyudenReleaseDate(listXml),
        },
        "https://www.kyuden.co.jp/td_teiden/",
      );
    });
  }

  // 🐙 関西電力送配電 (全域 JSON が県の有無を決め、停電のある
  // 県だけ県別 JSON を取りに行く。全域ファイルが読めない・
  // 壊れているときは全県を見送る: 中部電力の単一ページと同じ
  // 扱い。政令市の区は市別 JSON で補い、取れなければ市止まり)
  {
    let reportedAt: string | null = null;
    try {
      reportedAt = parseKansaiLastModified(
        await fetchText(`${KANSAI_BASE}lastmodified-HP.json`),
      );
    } catch {
      // 発表時刻は補助情報。取れなくても本体は流す
    }
    let rootChildren: { code: string }[] | null = null;
    let rootError: string | null = null;
    try {
      const parsed = parseKansaiTree(await fetchText(`${KANSAI_BASE}00.json`), "00");
      if (!parsed.ok) throw new Error(parsed.reason);
      rootChildren = parsed.value?.children ?? [];
    } catch (error) {
      rootError = describeError(error);
    }
    for (const pref of KANSAI_PREFECTURES) {
      await run("kansai-td", pref.prefCode, async () => {
        if (rootError !== null) throw new Error(`全域ファイル: ${rootError}`);
        const active = (rootChildren ?? []).some((c) => c.code === pref.prefCode);
        if (!active) return null; // この県は停電なし
        const parsed = parseKansaiTree(
          await fetchText(`${KANSAI_BASE}${pref.prefCode}.json`),
          pref.prefCode,
        );
        if (!parsed.ok) throw new Error(parsed.reason);
        if (!parsed.value) {
          throw new Error("全域ファイルで停電ありの県の県別ファイルが空です");
        }
        const tree = parsed.value;
        for (const city of tree.children) {
          if (KANSAI_WARD_CITY_CODES.includes(city.code) && city.children.length === 0) {
            try {
              const cityParsed = parseKansaiTree(
                await fetchText(`${KANSAI_BASE}${city.code}.json`),
                city.code,
              );
              if (cityParsed.ok && cityParsed.value) {
                city.children = cityParsed.value.children;
              }
            } catch (error) {
              logWarn(
                `関西電力送配電 ${city.name}の区別ファイルが読めません: ${describeError(error)}`,
              );
            }
          }
        }
        return toDraft(
          "kansai-td",
          pref.prefCode,
          pref.prefName,
          kansaiTreeToParsed(tree, reportedAt),
          KANSAI_INFO_URL,
        );
      });
    }
  }

  // ⚡ 中国電力ネットワーク (停電中の市区町村はモーダルで地区詳細も取る)
  for (const pref of CHUGOKU_PREFECTURES) {
    await run("chugoku-nw", pref.prefCode, async () => {
      const parsed = parseChugokuPrefPage(await fetchText(pref.url), pref.prefName);
      if (!parsed.ok) throw new Error(parsed.reason);
      const value = parsed.value;
      for (const muni of value.municipalities) {
        if ((muni.households ?? 0) <= 0 || !muni.detailRef) continue;
        try {
          const detail = parseChugokuModalPage(
            await fetchText(`${CHUGOKU_MODAL_BASE}${muni.detailRef}`),
          );
          if (detail.ok && detail.value.length > 0) {
            muni.districts = detail.value.filter(
              (d) => d.households === null || d.households > 0,
            );
          }
        } catch (error) {
          logWarn(
            `中国電力ネットワーク ${pref.prefName}${muni.name} の地区詳細を取得できませんでした: ${describeError(error)}`,
            "power-outage",
          );
        }
      }
      return toDraft("chugoku-nw", pref.prefCode, pref.prefName, value, pref.url);
    });
  }

  // 🌺 沖縄電力 (地図の裏側の静的 XML API。県は1つだけ)
  await run("okiden", "47", async () => {
    const parsed = parseOkidenMapXml(await fetchText(OKIDEN_API_URL));
    if (!parsed.ok) throw new Error(parsed.reason);
    return toDraft("okiden", "47", "沖縄県", parsed.value, OKIDEN_INFO_URL);
  });

  return { drafts, fetchedScopes, failures };
}

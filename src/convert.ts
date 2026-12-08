// ==========================================
// 🔌 停電情報ページの変換 (電力会社 → 構造化データ)
// ==========================================
// 📌 一般送配電事業者が公開する停電情報は、気象庁XML のような
// 統一形式が無く、事業者ごとに静的 HTML / 静的データファイルの
// 形で公開されている。本モジュールは事業者ごとのパーサを持ち、
// 県単位の「市区町村 → (地区) 」構造へそろえる (判断記録 27)。
// 📌 解釈健全性 (parse-health) が要: ページの形が変わって
// 市区町村数が基準から大きく外れた場合は ok: false を返し、
// 呼び出し側 (source.ts) はその県の更新を見送る。
// 壊れた解釈を「全復旧」と誤読させないための番人である。
// 📌 基準件数は 2026-12-02 に実ページで確認した値。市区町村の
// 統廃合や掲載範囲の変更で正当に前後しうるため、判定には幅を
// 持たせる (countDeviationOk)。
import type { PowerOutageDistrict } from "./types.js";

// 🏘️ パース済み地区 (出典に地区別戸数がある場合のみ)
export type ParsedDistrict = PowerOutageDistrict;

// 🏙️ パース済み市区町村 (戸数 0 のものも含む全件)
export interface ParsedMunicipality {
  name: string;
  // 🔢 停電戸数 (出典が数値を出さない場合は null)
  households: number | null;
  // 🏷️ 表示用の戸数文字列
  householdsLabel: string;
  // 🔢 「未満」表記かどうか
  lessThan: boolean;
  // 🏘️ 地区別内訳 (出典にある場合のみ)
  districts?: ParsedDistrict[];
  // 🔗 地区詳細の参照 (北陸: 詳細ページの相対パス / 東北: 市区町村コード)。
  // 下書き化の際に落とす内部用フィールド
  detailRef?: string;
}

// 🗾 県単位のパース結果
export interface ParsedPrefectureOutage {
  // 🏙️ 市区町村の全件 (戸数 0 を含む)
  municipalities: ParsedMunicipality[];
  // 🔢 県内の合計停電戸数 (数値が1件も無い場合は null)
  totalHouseholds: number | null;
  // 🕐 出典データの時点 (ISO 8601。出典に無い場合は null)
  reportedAt: string | null;
}

// ✅ パース結果 (ok: false は解釈健全性の失敗。理由はログ用)
export type OutageParse<T> =
  | { ok: true; value: T }
  | { ok: false; reason: string };

function fail<T>(reason: string): OutageParse<T> {
  return { ok: false, reason };
}

// 🔢 件数の基準乖離チェック (統廃合などの正当な変動は許す)
export function countDeviationOk(actual: number, expected: number): boolean {
  const tolerance = Math.max(3, Math.ceil(expected * 0.25));
  return Math.abs(actual - expected) <= tolerance;
}

// 🔢 数値が取れた市区町村だけの合計 (1件も無ければ null)
export function sumKnown(
  municipalities: readonly { households: number | null }[],
): number | null {
  let total: number | null = null;
  for (const m of municipalities) {
    if (m.households !== null) total = (total ?? 0) + m.households;
  }
  return total;
}

// 🏷️ 戸数の表示文字列を作る (例: 約1,200戸 / 10戸未満)。
// 📌 数値だけの出典から生成するラベルの単位は、全事業者で
// 「戸」に統一する (監査 F9: 合計の「軒」と市区町村の「戸」の混在解消)
export function formatHouseholdLabel(
  households: number,
  lessThan: boolean,
  unit: string,
  approx: boolean,
): string {
  if (households <= 0) return "";
  return `${approx ? "約" : ""}${households.toLocaleString("en-US")}${unit}${lessThan ? "未満" : ""}`;
}

// 🔢 戸数表記 ("約200軒" / "10戸未満" / "-" など) の解釈結果
export interface HouseholdCount {
  households: number | null;
  label: string;
  lessThan: boolean;
}

// 🔢 戸数表記を解釈する。解釈できない文字列は households: null
// (呼び出し側は原則として解釈健全性の失敗として扱う)。
// "-" や空は出典各社の「0」表記として 0 に読む
export function parseHouseholdLabel(
  raw: string,
  defaultUnit = "戸",
): HouseholdCount {
  const text = raw.replace(/[\s　]+/g, "");
  if (text === "" || text === "-" || text === "―") {
    return { households: 0, label: "", lessThan: false };
  }
  let body = text;
  let lessThan = false;
  if (body.endsWith("未満")) {
    lessThan = true;
    body = body.slice(0, -2);
  }
  let unit = defaultUnit;
  if (body.endsWith("軒") || body.endsWith("戸")) {
    unit = body.slice(-1);
    body = body.slice(0, -1);
  }
  let approx = false;
  if (body.startsWith("約")) {
    approx = true;
    body = body.slice(1);
  }
  const digits = body.replace(/,/g, "");
  if (!/^\d+$/.test(digits)) {
    return { households: null, label: raw.trim(), lessThan: false };
  }
  const households = Number(digits);
  return {
    households,
    label: formatHouseholdLabel(households, lessThan, unit, approx),
    lessThan,
  };
}

// 🕐 JST の ISO 8601 文字列を作る
export function jstIso(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:00+09:00`;
}

// 🕐 "2026年12月2日 18:35 現在" 形式の日時を ISO 化する (取れなければ null)
export function parseJapaneseDateTime(text: string): string | null {
  const m = text.match(
    /(\d{4})年(\d{1,2})月(\d{1,2})日\s*(\d{1,2})[時:](\d{1,2})分?/,
  );
  if (!m) return null;
  return jstIso(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]));
}

// 🧹 セルの HTML をテキスト化する
function cellText(html: string): string {
  return html
    .replace(/<br\s*\/?>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

// 📋 HTML テーブルを行×セルのテキストへ落とす (素朴な表向け)
export function tableRows(html: string): string[][] {
  const rows: string[][] = [];
  for (const tr of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells: string[] = [];
    for (const td of tr[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)) {
      cells.push(cellText(td[1]));
    }
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

// ==========================================
// 🗼 東京電力パワーグリッド
// ==========================================
// 📌 人間向けページ (teideninfo.tepco.co.jp/html/<県コード
// 11桁>.html) の表は静的 HTML では軒数セルが "-" の仮置きで、
// 実際の値はページの JS が地域別 XML
// (teideninfo.tepco.co.jp/flash/xml/<地域コード11桁>.xml) から
// 埋める。初期実装は HTML 側を読んでいたため、市区町村名だけ
// 取れて解釈健全性を通り、停電を恒常的に取りこぼしていた
// (2026-12-02 に千葉県富津市の実停電で発覚。判断記録 30)。
// 📌 XML の取得には、サイト自身の JS (js/custom/blackout/
// address-city.js) が公開する Cookie (teideninfo-auth) が要る。
// 値はサイトが全訪問者へ配る固定値で秘密情報ではない。
// 📌 構造 (県別・市区町村別とも同型):
//   <東京電力停電情報>
//     <タイトル>千葉県</タイトル> / <タイトル>富津市</タイトル>
//     <停電軒数>20</停電軒数>        県別では県合計
//     <更新日時>202612022244</更新日時>  (YYYYMMDDHHmm、JST)
//     <エリア コード="12226000000">  県別では市区町村、
//       <名前>富津市</名前>           市区町村別では地区
//       <停電軒数>20</停電軒数>      停電が無い地域には要素自体が無い (= 0)
//       <表示色>FFFF4C</表示色>
//     </エリア>
//   </東京電力停電情報>
// 県別 XML のエリアのコード (11桁) がそのまま市区町村別 XML の
// ファイル名になる。市区町村別の <地域詳細情報> は自由文で、
// 開始日時の解釈には使わない (日付の信頼性が無いため。
// reportedAt は <更新日時> を正とする)。

// 🕐 東京電力の <更新日時> (YYYYMMDDHHmm) を ISO 化する
export function parseTepcoUpdatedAt(xml: string): string | null {
  const m = xml.match(
    /<更新日時>(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})<\/更新日時>/,
  );
  if (!m) return null;
  return jstIso(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]));
}

// 🔢 東京電力 XML の <停電軒数> を読む。要素が無い地域は 0。
// 数値でない値が入っていたら解釈健全性の失敗として null を返す
function tepcoHouseholds(body: string): number | null {
  const m = body.match(/<停電軒数>([^<]*)<\/停電軒数>/);
  if (!m) return 0;
  const text = m[1].trim();
  if (!/^\d+$/.test(text)) return null;
  return Number(text);
}

// 🗾 県別 XML を県単位の結果へ落とす。市区町村の detailRef には
// 市区町村別 XML のファイル名になる地域コード (11桁) を入れる
export function parseTepcoPrefXml(
  xml: string,
  expectedUnits: number,
): OutageParse<ParsedPrefectureOutage> {
  if (!xml.includes("<東京電力停電情報>")) {
    return fail("東京電力: 県別 XML のルート要素がありません");
  }
  const municipalities: ParsedMunicipality[] = [];
  for (const m of xml.matchAll(/<エリア コード="(\d{11})">([\s\S]*?)<\/エリア>/g)) {
    const name = m[2].match(/<名前>([^<]+)<\/名前>/)?.[1]?.trim();
    if (!name) {
      return fail(`東京電力: コード ${m[1]} のエリアに名前がありません`);
    }
    const households = tepcoHouseholds(m[2]);
    if (households === null) {
      return fail(`東京電力: ${name} の停電軒数を解釈できません`);
    }
    municipalities.push({
      name,
      households,
      householdsLabel: formatHouseholdLabel(households, false, "戸", true),
      lessThan: false,
      detailRef: m[1],
    });
  }
  if (municipalities.length < 10) {
    return fail(`東京電力: 市区町村が ${municipalities.length} 件しか取れませんでした`);
  }
  if (!countDeviationOk(municipalities.length, expectedUnits)) {
    return fail(
      `東京電力: 市区町村数が基準 ${expectedUnits} から大きく外れています (${municipalities.length} 件)`,
    );
  }
  // 🔢 県合計は最初の <エリア> より前にあるルート直下の
  // <停電軒数>。取れなければ市区町村の合計で代替する
  const head = xml.split("<エリア")[0];
  const rootCount = head.match(/<停電軒数>(\d+)<\/停電軒数>/);
  return {
    ok: true,
    value: {
      municipalities,
      totalHouseholds: rootCount ? Number(rootCount[1]) : sumKnown(municipalities),
      reportedAt: parseTepcoUpdatedAt(xml),
    },
  };
}

// 🏘️ 市区町村別 XML を地区一覧へ落とす (形が想定と違う場合は
// 地区なしとして扱えるよう、呼び出し側で失敗を吸収する)
export function parseTepcoCityXml(xml: string): OutageParse<ParsedDistrict[]> {
  if (!xml.includes("<東京電力停電情報>")) {
    return fail("東京電力: 市区町村別 XML のルート要素がありません");
  }
  const districts: ParsedDistrict[] = [];
  for (const m of xml.matchAll(/<エリア コード="\d+">([\s\S]*?)<\/エリア>/g)) {
    const name = m[1].match(/<名前>([^<]+)<\/名前>/)?.[1]?.trim();
    if (!name) {
      return fail("東京電力: 市区町村別 XML のエリアに名前がありません");
    }
    const households = tepcoHouseholds(m[1]);
    if (households === null) {
      return fail(`東京電力: ${name} の停電軒数を解釈できません`);
    }
    districts.push({
      name,
      households,
      householdsLabel: formatHouseholdLabel(households, false, "戸", true),
      lessThan: false,
    });
  }
  if (districts.length === 0) {
    return fail("東京電力: 市区町村別 XML に地区がありません");
  }
  return { ok: true, value: districts };
}

// ==========================================
// 🏔️ 北海道電力ネットワーク
// ==========================================
// 📌 全道1ページ (teiden-info.hepco.co.jp/municipality.html)。
// 停電が無いときは「現在、停電は発生しておりません」の明示があり、
// あるときは 市区町村名|現在の停電戸数|現在停電中の住所 の表になる。
// 住所は郡・市区町村名を除いた残りを地区として持つ (戸数は無い)。
export function parseHepcoPage(
  html: string,
  nowMs: number = Date.now(),
): OutageParse<ParsedPrefectureOutage> {
  const reportedAt = parseHepcoUpdatedAt(html, nowMs);
  if (html.includes("現在、停電は発生しておりません")) {
    return {
      ok: true,
      value: { municipalities: [], totalHouseholds: 0, reportedAt },
    };
  }
  const rows = tableRows(html);
  const headerIdx = rows.findIndex(
    (r) => r.some((c) => c.includes("市区町村名")) && r.some((c) => c.includes("停電戸数")),
  );
  if (headerIdx < 0) {
    return fail("停電市区町村表の見出しが見つかりません");
  }
  const municipalities: ParsedMunicipality[] = [];
  for (const row of rows.slice(headerIdx + 1)) {
    if (row.length < 2 || !row[0]) continue;
    const count = parseHouseholdLabel(row[1], "戸");
    if (count.households === null) {
      return fail(`戸数を解釈できません: ${row[1]}`);
    }
    const districts: ParsedDistrict[] | undefined = row[2]
      ? row[2]
          .split(/[、,]/)
          .map((s) => s.trim())
          .filter(Boolean)
          .map((addr) => {
            const at = addr.indexOf(row[0]);
            return {
              name: at >= 0 ? addr.slice(at + row[0].length) : addr,
              households: null,
              householdsLabel: "",
              lessThan: false,
            };
          })
      : undefined;
    municipalities.push({
      name: row[0],
      households: count.households,
      householdsLabel: count.label,
      lessThan: count.lessThan,
      ...(districts && districts.length > 0 ? { districts } : {}),
    });
  }
  if (municipalities.length === 0) {
    return fail("停電市区町村表に行がありません");
  }
  return {
    ok: true,
    value: {
      municipalities,
      totalHouseholds: sumKnown(municipalities),
      reportedAt,
    },
  };
}

// 🕐 北海道電力の「M月D日 H時MM分現在」(年なし) を ISO 化する
function parseHepcoUpdatedAt(html: string, nowMs: number): string | null {
  const m = html.match(/(\d{1,2})月(\d{1,2})日\s*(\d{1,2})時(\d{1,2})分現在/);
  if (!m) return null;
  // 📅 年は JST の現在年。未来日になる場合は前年とみなす
  const jstNow = new Date(nowMs + 9 * 60 * 60 * 1000);
  let year = jstNow.getUTCFullYear();
  const candidate = Date.UTC(year, Number(m[1]) - 1, Number(m[2]));
  if (candidate - nowMs > 24 * 60 * 60 * 1000) year -= 1;
  return jstIso(year, Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]));
}

// ==========================================
// 🏔️ 北陸電力送配電
// ==========================================
// 📌 県別ページ (www.rikuden.co.jp/nw/teiden/f1/now/otj040_<県>.html) に
// 全市区町村の行 (data-href に地区詳細ページへのリンク、
// td.marea が市区町村名、div.kosu が戸数。空 = 0) が並ぶ。
// 県全域の合計行は data-href を持たないため自然に除外される。
export function parseHokurikuPage(
  html: string,
  expectedUnits: number,
): OutageParse<ParsedPrefectureOutage> {
  const municipalities: ParsedMunicipality[] = [];
  for (const m of html.matchAll(
    /<tr\s+data-href="(otj050_[^"]+)"><td class="marea">([^<]+)<\/a><\/td>\s*<td><div class="kosu">([^<]*)<\/div><\/td>/g,
  )) {
    const count = parseHouseholdLabel(m[3], "戸");
    if (count.households === null) {
      return fail(`戸数を解釈できません: ${m[3]}`);
    }
    municipalities.push({
      name: m[2].trim(),
      households: count.households,
      householdsLabel: count.label,
      lessThan: count.lessThan,
      detailRef: m[1],
    });
  }
  if (municipalities.length === 0) {
    return fail("市区町村行が取れませんでした");
  }
  if (!countDeviationOk(municipalities.length, expectedUnits)) {
    return fail(
      `市区町村数が基準 ${expectedUnits} から大きく外れています (${municipalities.length} 件)`,
    );
  }
  // 🕐 時刻は実ページでは "2026/12/02 22:45&nbsp;現在" と
  // エンティティ区切りで出る (2026-12-02 の実物で確認)。
  // そのままでは \s* が &nbsp; にマッチせず reportedAt が常時
  // null になっていたため、空白系エンティティを通常の空白へ
  // 置き換えてから探す (判断記録 30)
  const timeText = html.replace(/&nbsp;|&#0*160;|&#x0*[aA]0;/g, " ");
  const timeMatch = timeText.match(
    /(\d{4})\/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})\s*現在/,
  );
  return {
    ok: true,
    value: {
      municipalities,
      totalHouseholds: sumKnown(municipalities),
      reportedAt: timeMatch
        ? jstIso(
            Number(timeMatch[1]),
            Number(timeMatch[2]),
            Number(timeMatch[3]),
            Number(timeMatch[4]),
            Number(timeMatch[5]),
          )
        : null,
    },
  };
}

// 🏘️ 北陸の地区詳細ページ (町域名|発生日時|停電戸数|…) を地区別に
// 集約する。同じ町域に複数の事故がある場合は戸数を合算する
export function parseHokurikuDistrictPage(
  html: string,
): OutageParse<ParsedDistrict[]> {
  const rows = tableRows(html);
  const headerIdx = rows.findIndex((r) => r[0]?.includes("町域名"));
  if (headerIdx < 0) {
    return fail("地区別表の見出しが見つかりません");
  }
  const byName = new Map<
    string,
    { households: number; lessThan: boolean; approx: boolean; rows: number }
  >();
  for (const row of rows.slice(headerIdx + 1)) {
    if (row.length < 3 || !row[0]) continue;
    const count = parseHouseholdLabel(row[2], "戸");
    if (count.households === null) continue;
    const prev = byName.get(row[0]);
    if (prev) {
      prev.households += count.households;
      prev.lessThan = prev.lessThan || count.lessThan;
      prev.approx = prev.approx || count.label.startsWith("約");
      prev.rows += 1;
    } else {
      byName.set(row[0], {
        households: count.households,
        lessThan: count.lessThan,
        approx: count.label.startsWith("約"),
        rows: 1,
      });
    }
  }
  return {
    ok: true,
    value: [...byName.entries()].map(([name, v]) => {
      // 📌 複数行の合算値に「未満」は付けない (合計は上限値では
      // なくなるため)。未満が残るのは単一行の場合だけ
      const lessThan = v.rows === 1 && v.lessThan;
      return {
        name,
        households: v.households,
        householdsLabel: formatHouseholdLabel(v.households, lessThan, "戸", v.approx),
        lessThan,
      };
    }),
  };
}

// ==========================================
// 🌊 四国電力送配電
// ==========================================
// 📌 県別ページ (www.yonden.co.jp/nw/teiden-info/<県>.html)。停電が
// 無いときは「停電情報はありません」の明示。あるときは事故単位の
// ブロック (div.teiden_cont.detail) が並び、各ブロックに見出しの
// 停電戸数と 市区町村|町域 の表がある。表の市区町村が「―」の行は
// 地域未特定として県合計にだけ数える。
// 📌 市区町村別戸数は事故単位でしか出ないため、単一市区町村の
// 事故はその市区町村へ、複数市区町村にまたがる事故は県合計へ
// のみ数え、関係市区町村は戸数 null (地区のみ) で載せる。
export function parseYondenPage(
  html: string,
): OutageParse<ParsedPrefectureOutage> {
  const pubdate = html.match(/pubdate">([^<]+)</);
  const reportedAt = pubdate ? parseJapaneseDateTime(pubdate[1]) : null;
  // 🛡️ 解釈健全性の番人 (判断記録 30): 四国は市区町村数の基準を
  // 持たないため、「停電なし」と言えるのは定型文があり、かつ
  // 戸数の入った事故ブロックが1つも無いときに限る。将来サイトが
  // JS 化して定型文だけが残る形 (東京電力で起きた取りこぼしと
  // 同型) になっても、定型文と実データが同居する矛盾は失敗と
  // して検出する。逆に定型文が無ければ事故ブロックの厳密な
  // 解釈が必須で、空の殻ブロックだけのページは下で失敗する
  const hasOutageRows = /<em>停電戸数<\/em><i>[^<]+<\/i>/.test(html);
  if (html.includes("停電情報はありません")) {
    if (hasOutageRows) {
      return fail(
        "四国電力: 「停電情報はありません」と戸数のある事故ブロックが同居しています",
      );
    }
    return {
      ok: true,
      value: { municipalities: [], totalHouseholds: 0, reportedAt },
    };
  }
  const blocks = html.split('<div class="teiden_cont detail">').slice(1);
  if (blocks.length === 0) {
    return fail("停電情報ブロックが見つかりません");
  }
  let total = 0;
  const byCity = new Map<string, ParsedMunicipality>();
  // 🔢 市区町村ごとに戸数が帰属した事故の件数 (未満表記の扱い用)
  const contributions = new Map<string, number>();
  const ensure = (name: string): ParsedMunicipality => {
    let muni = byCity.get(name);
    if (!muni) {
      muni = { name, households: null, householdsLabel: "", lessThan: false };
      byCity.set(name, muni);
    }
    return muni;
  };
  for (const block of blocks) {
    const countMatch = block.match(/<em>停電戸数<\/em><i>([^<]+)<\/i>/);
    if (!countMatch) {
      return fail("事故ブロックに停電戸数がありません");
    }
    const incident = parseHouseholdLabel(countMatch[1], "戸");
    if (incident.households === null) {
      return fail(`停電戸数を解釈できません: ${countMatch[1]}`);
    }
    total += incident.households;
    if (!block.includes('class="city"')) {
      return fail("事故ブロックに地域表がありません");
    }
    const cities = [
      ...block.matchAll(/<td class="city">([^<]*)<\/td>\s*<td class="town">([\s\S]*?)<\/td>/g),
    ]
      .map((mm) => ({
        city: mm[1].trim(),
        // 📌 町域セルには HTML コメントや改行が混ざるため、タグを
        // 落としてから読点で割る
        towns: mm[2]
          .replace(/<!--[\s\S]*?-->/g, "")
          .replace(/<[^>]+>/g, "")
          .split(/[、,]/)
          .map((t) => t.replace(/[\s　]+/g, " ").trim())
          .filter(Boolean),
      }))
      .filter((c) => c.city && c.city !== "―");
    const addTowns = (muni: ParsedMunicipality, towns: string[]) => {
      if (towns.length === 0) return;
      muni.districts = [
        ...(muni.districts ?? []),
        ...towns.map((t) => ({
          name: t,
          households: null,
          householdsLabel: "",
          lessThan: false,
        })),
      ];
    };
    if (cities.length === 1) {
      const muni = ensure(cities[0].city);
      muni.households = (muni.households ?? 0) + incident.households;
      muni.lessThan = muni.lessThan || incident.lessThan;
      contributions.set(muni.name, (contributions.get(muni.name) ?? 0) + 1);
      addTowns(muni, cities[0].towns);
    } else {
      for (const c of cities) addTowns(ensure(c.city), c.towns);
    }
  }
  const municipalities = [...byCity.values()].map((m) => {
    // 📌 複数事故の合算値に「未満」は付けない (合計は上限値では
    // なくなるため)。未満が残るのは単一事故の場合だけ
    const lessThan = (contributions.get(m.name) ?? 0) === 1 && m.lessThan;
    return {
      ...m,
      lessThan,
      householdsLabel:
        m.households !== null
          ? formatHouseholdLabel(m.households, lessThan, "戸", true)
          : "",
    };
  });
  return {
    ok: true,
    value: { municipalities, totalHouseholds: total, reportedAt },
  };
}

// ==========================================
// 🌋 九州電力送配電
// ==========================================
// 📌 人間向けページは JS の殻だが、同じ内容を静的 XML で公開して
// いる (www.kyuden.co.jp/td_teiden/xml/)。県別ファイル c<県>.xml が
// 地方一覧を持ち、地方別ファイル <県>_<地方>.xml が市区町村別の
// 戸数を持つ。HTML ではないが「静的に取得できる公開データ」と
// して同格に扱う (判断記録 27)。
export function parseKyudenRegionListXml(
  xml: string,
): OutageParse<{ id: string; name: string }[]> {
  const regions: { id: string; name: string }[] = [];
  for (const m of xml.matchAll(
    /<REGION_ID>(\d+)<\/REGION_ID>\s*<REGION_NAME>([^<]+)<\/REGION_NAME>/g,
  )) {
    regions.push({ id: m[1], name: m[2] });
  }
  if (regions.length === 0) {
    return fail("地方一覧が取れませんでした");
  }
  return { ok: true, value: regions };
}

// 🕐 九州の RELEASE_DATE (yyyyMMddHHmmss) を ISO 化する
export function parseKyudenReleaseDate(xml: string): string | null {
  const m = xml.match(/<RELEASE_DATE>(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})<\/RELEASE_DATE>/);
  if (!m) return null;
  return jstIso(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]));
}

// 🏙️ 九州の地方別 XML を市区町村一覧へ落とす
// (expectedCities が null の地方は件数基準を持たないため
// 乖離チェックをしない)
export function parseKyudenRegionXml(
  xml: string,
  expectedCities: number | null,
): OutageParse<ParsedMunicipality[]> {
  const municipalities: ParsedMunicipality[] = [];
  for (const m of xml.matchAll(
    /<DATA>\s*<CITY_ID>(\d+)<\/CITY_ID>\s*<CITY_NAME>([^<]*)<\/CITY_NAME>\s*<BLACKOUT_COUNT>([^<]*)<\/BLACKOUT_COUNT>/g,
  )) {
    const count = parseHouseholdLabel(m[3], "戸");
    if (count.households === null) {
      return fail(`戸数を解釈できません: ${m[3]}`);
    }
    municipalities.push({
      name: m[2].trim(),
      households: count.households,
      householdsLabel: count.label,
      lessThan: count.lessThan,
    });
  }
  if (municipalities.length === 0) {
    return fail("市区町村が取れませんでした");
  }
  if (
    expectedCities !== null &&
    !countDeviationOk(municipalities.length, expectedCities)
  ) {
    return fail(
      `市区町村数が基準 ${expectedCities} から大きく外れています (${municipalities.length} 件)`,
    );
  }
  return { ok: true, value: municipalities };
}

// ==========================================
// 🌸 東北電力ネットワーク
// ==========================================
// 📌 人間向けページは JS の殻だが、裏側は静的 JSON
// (nw.tohoku-epco.co.jp/teideninfo/blackout/) で、県別ファイルに
// 全市区町村の戸数が入る。市区町村別ファイルには地区別の内訳が
// 入る (0 件のときは空配列)。九州と同じく静的データとして扱う。
export function parseTohokuPrefJson(
  text: string,
  prefCode: string,
  expectedUnits: number,
): OutageParse<ParsedPrefectureOutage> {
  let data: {
    pref_code?: unknown;
    total?: unknown;
    time?: unknown;
    details?: unknown;
  };
  try {
    data = JSON.parse(text) as typeof data;
  } catch {
    return fail("JSON として解釈できません");
  }
  if (String(data.pref_code) !== prefCode) {
    return fail(`pref_code が ${prefCode} ではありません`);
  }
  if (!Array.isArray(data.details)) {
    return fail("details が配列ではありません");
  }
  if (!countDeviationOk(data.details.length, expectedUnits)) {
    return fail(
      `市区町村数が基準 ${expectedUnits} から大きく外れています (${data.details.length} 件)`,
    );
  }
  const municipalities: ParsedMunicipality[] = [];
  for (const d of data.details as {
    code?: unknown;
    name?: unknown;
    count?: unknown;
  }[]) {
    if (typeof d.count !== "number" || typeof d.name !== "string") {
      return fail("details の要素に name / count がありません");
    }
    municipalities.push({
      name: d.name,
      households: d.count,
      householdsLabel: formatHouseholdLabel(d.count, false, "戸", true),
      lessThan: false,
      detailRef: typeof d.code === "string" ? d.code : undefined,
    });
  }
  return {
    ok: true,
    value: {
      municipalities,
      totalHouseholds:
        typeof data.total === "number" ? data.total : sumKnown(municipalities),
      reportedAt:
        typeof data.time === "string" ? parseJapaneseDateTime(data.time) : null,
    },
  };
}

// 🏘️ 東北の市区町村別 JSON を地区一覧へ落とす (形が想定と違う
// 場合は地区なしとして扱えるよう、呼び出し側で失敗を吸収する)
export function parseTohokuCityJson(text: string): OutageParse<ParsedDistrict[]> {
  let data: { details?: unknown };
  try {
    data = JSON.parse(text) as typeof data;
  } catch {
    return fail("JSON として解釈できません");
  }
  if (!Array.isArray(data.details)) {
    return fail("details が配列ではありません");
  }
  const districts: ParsedDistrict[] = [];
  for (const d of data.details as { name?: unknown; count?: unknown }[]) {
    if (typeof d.name !== "string" || !d.name) continue;
    const households = typeof d.count === "number" ? d.count : null;
    districts.push({
      name: d.name,
      households,
      householdsLabel:
        households !== null
          ? formatHouseholdLabel(households, false, "戸", true)
          : "",
      lessThan: false,
    });
  }
  return { ok: true, value: districts };
}

// ==========================================
// 🗻 中部電力パワーグリッド
// ==========================================
// 📌 本体サイトは JS 必須だが、停電戸数の速報ページ
// (teiden.powergrid.chuden.co.jp/p/teiden_kosu/) は
// サーバーレンダリングで、毎正時の断面として 県別セクション
// (h3) ごとに「停電なし」の明示か 市町村別表を持つ。表の列は
// 停電戸数(県別) | 市区町村 | 主な停電地域 | 停電戸数(市町村別)
// で、県別セルのみ rowspan で初行にだけ現れる。
// ⚠️ このページは広域停電のみが対象 (局所的な停電は載らない)。
export const CHUDEN_PREFECTURES: readonly { prefCode: string; prefName: string }[] = [
  { prefCode: "23", prefName: "愛知県" },
  { prefCode: "24", prefName: "三重県" },
  { prefCode: "21", prefName: "岐阜県" },
  { prefCode: "22", prefName: "静岡県" },
  { prefCode: "20", prefName: "長野県" },
];

export function parseChudenPage(
  html: string,
): OutageParse<Map<string, ParsedPrefectureOutage>> {
  // 🕐 日時は表題の直後にある断面時刻だけを拾う (ページ内の他の
  // 日付に引っ張られないよう、表題以降の範囲で探す)
  const titleAt = html.indexOf("市町村別停電戸数の記録");
  const reportedAt = parseJapaneseDateTime(
    titleAt >= 0 ? html.slice(titleAt) : html,
  );
  // 📄 県別セクション (h3) ごとに切り分ける
  const sections = new Map<string, string>();
  const heads = [...html.matchAll(/<h3>([^<]+)<\/h3>/g)];
  for (let i = 0; i < heads.length; i++) {
    const start = heads[i].index ?? 0;
    const end = i + 1 < heads.length ? (heads[i + 1].index ?? html.length) : html.length;
    sections.set(heads[i][1].trim(), html.slice(start, end));
  }
  const result = new Map<string, ParsedPrefectureOutage>();
  for (const pref of CHUDEN_PREFECTURES) {
    const section = sections.get(pref.prefName);
    if (section === undefined) {
      return fail(`${pref.prefName} のセクションが見つかりません`);
    }
    if (section.includes("広域にわたる停電は発生しておりません")) {
      result.set(pref.prefCode, {
        municipalities: [],
        totalHouseholds: 0,
        reportedAt,
      });
      continue;
    }
    const tableMatch = section.match(/<table class="chikitable"[^>]*>([\s\S]*?)<\/table>/);
    if (!tableMatch) {
      return fail(`${pref.prefName} に停電表も「停電なし」の明示もありません`);
    }
    const rows = tableRows(tableMatch[1]);
    if (rows.length < 2 || !rows[0].some((c) => c.includes("市町村別"))) {
      return fail(`${pref.prefName} の停電表の形が想定と違います`);
    }
    const municipalities: ParsedMunicipality[] = [];
    let prefTotal: number | null = null;
    for (const row of rows.slice(1)) {
      let muniName: string;
      let districtText: string;
      let countText: string;
      if (row.length === 4) {
        const totalCount = parseHouseholdLabel(row[0], "戸");
        prefTotal = totalCount.households;
        [, muniName, districtText, countText] = row;
      } else if (row.length === 3) {
        [muniName, districtText, countText] = row;
      } else {
        return fail(`${pref.prefName} の停電表の列数が想定と違います (${row.length})`);
      }
      const count = parseHouseholdLabel(countText, "戸");
      if (count.households === null) {
        return fail(`戸数を解釈できません: ${countText}`);
      }
      const districts: ParsedDistrict[] = districtText
        .split(/[、,]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((name) => ({
          name,
          households: null,
          householdsLabel: "",
          lessThan: false,
        }));
      municipalities.push({
        name: muniName,
        households: count.households,
        householdsLabel: count.label,
        lessThan: count.lessThan,
        ...(districts.length > 0 ? { districts } : {}),
      });
    }
    if (municipalities.length === 0) {
      return fail(`${pref.prefName} の停電表に行がありません`);
    }
    result.set(pref.prefCode, {
      municipalities,
      totalHouseholds: prefTotal ?? sumKnown(municipalities),
      reportedAt,
    });
  }
  return { ok: true, value: result };
}

// ==========================================
// 🐙 関西電力送配電
// ==========================================
// 📌 人間向けは Vue アプリ (www.kansai-td.co.jp/teiden-info/
// index.php?ScreenName=...) で、当初は「静的データなし」と
// 判断されたが、アプリ本体 (js/page.js / js/modules/
// vue-components.js) が axios で読む先は静的 JSON 群だった:
//   /interchange/teiden-info/ja/00.json          全域の木
//   /interchange/teiden-info/ja/<県コード>.json  県の木
//   /interchange/teiden-info/ja/<市コード>.json  政令市の区の木
//   /interchange/teiden-info/ja/lastmodified-HP.json
//                                                {datetime}
// 2026-12-02 に実物を確認: 停電のない時点では 00.json は {}
// (空オブジェクト)、lastmodified-HP.json は
// {"datetime":"2026-12-02 19:27"} を返す。
// 📌 各ノードは { code, name, number, lessthan, children }。
// number は軒数 (未集計は null)、lessthan は「10軒未満」の印。
// 表示側の translateNum は number<10 または lessthan=1 を
// 「10軒未満」と訳す。こちらも閾値の規則は同じに寄せるが、
// 単位は生成ラベルの統一 (監査 F9) で「戸」とする。
// 📌 木は停電中の地域だけが載る (00.json が {} = 全域停電なし、
// という作りからも明らか)。県別ファイルはその県に停電がある
// ときだけ生成されるようで、停電のない県のファイルは
// 404 になることがある (実測)。そのため県別ファイルは
// 全域ファイルで停電ありと示された県についてだけ取りに行く。

export interface KansaiAreaNode {
  code: string;
  name: string;
  households: number | null;
  lessThan: boolean;
  children: KansaiAreaNode[];
}

// 🗾 供給区域の県コード (表示順はサイトの府県ボタン順)
export const KANSAI_PREFECTURE_CODES: readonly string[] = [
  "27", // 大阪府
  "26", // 京都府
  "28", // 兵庫県
  "29", // 奈良県
  "30", // 和歌山県
  "25", // 滋賀県
  "18", // 福井県 (一部)
  "21", // 岐阜県 (一部)
  "24", // 三重県 (一部)
];

// 🏙️ 政令市 (市別 JSON に区の木がある)
export const KANSAI_WARD_CITY_CODES: readonly string[] = [
  "26100", // 京都市
  "27100", // 大阪市
  "27140", // 堺市
  "28100", // 神戸市
];

// 🏷️ 関西の戸数表記 (表示側 translateNum と同じ規則)
function kansaiHouseholdLabel(households: number | null, lessThan: boolean): string {
  if (households === null) return "";
  if (lessThan || households < 10) return "10戸未満";
  return formatHouseholdLabel(households, false, "戸", true);
}

// 🌳 JSON の生ノードを検証して KansaiAreaNode へ寄せる
// (形が崩れていたら解釈健全性の失敗として理由を返す)
function kansaiNode(
  raw: unknown,
  depth: number,
): { node: KansaiAreaNode } | { error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { error: "ノードがオブジェクトではありません" };
  }
  if (depth > 5) return { error: "木が深すぎます" };
  const r = raw as Record<string, unknown>;
  if (typeof r.code !== "string" || r.code === "") {
    return { error: "ノードに code がありません" };
  }
  if (typeof r.name !== "string" || r.name === "") {
    return { error: `ノード ${r.code} に name がありません` };
  }
  let households: number | null = null;
  if (r.number !== undefined && r.number !== null) {
    if (typeof r.number !== "number" || !Number.isFinite(r.number) || r.number < 0) {
      return { error: `ノード ${r.code} の number が数値ではありません` };
    }
    households = r.number;
  }
  const lessThan =
    r.lessthan === 1 || r.lessthan === true || (households !== null && households > 0 && households < 10);
  const children: KansaiAreaNode[] = [];
  if (r.children !== undefined && r.children !== null) {
    if (!Array.isArray(r.children)) {
      return { error: `ノード ${r.code} の children が配列ではありません` };
    }
    for (const child of r.children) {
      const parsed = kansaiNode(child, depth + 1);
      if ("error" in parsed) return parsed;
      children.push(parsed.node);
    }
  }
  return { node: { code: r.code, name: r.name, households, lessThan, children } };
}

// 🌳 関西の木 JSON を解釈する。空オブジェクト {} は「停電なし」
// として value=null で健全。expectedCode はルートの code の
// 期待値 (全域は "00"、県別は県コード、政令市は市コード)。
// 全域ファイルでは子 (県) のコードが供給区域の範囲内かも見る
export function parseKansaiTree(
  text: string,
  expectedCode: string,
): OutageParse<KansaiAreaNode | null> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, reason: "関西電力送配電: JSON として解釈できません" };
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { ok: false, reason: "関西電力送配電: ルートがオブジェクトではありません" };
  }
  if (Object.keys(data).length === 0) return { ok: true, value: null };
  // 2026-12-08 実測: 全域ファイル (00.json) のルートから code と
  // name が無くなった (関西電力送配電側の形式変更。2026-12-02 の
  // 実物確認時点ではルートに code "00" と name があった)。県別・
  // 市別ファイルのルートには従来通り code / name が残っている。
  // ファイルの同一性は取得元 URL で決まるため、ルートに限って
  // code が欠けていれば expectedCode を、name が欠けていれば
  // 仮の名前を補って受理する。code が存在する場合は従来通り
  // expectedCode との一致を要求し、子ノードの検証 (kansaiNode の
  // 再帰側) は従来通り厳密なままにする。
  const rootRaw = data as Record<string, unknown>;
  const rootFilled: Record<string, unknown> = { ...rootRaw };
  if (rootFilled.code === undefined || rootFilled.code === null) {
    rootFilled.code = expectedCode;
  }
  if (rootFilled.name === undefined || rootFilled.name === null) {
    rootFilled.name = "名称なし";
  }
  const parsed = kansaiNode(rootFilled, 0);
  if ("error" in parsed) {
    return { ok: false, reason: `関西電力送配電: ${parsed.error}` };
  }
  const root = parsed.node;
  if (root.code !== expectedCode) {
    return {
      ok: false,
      reason: `関西電力送配電: ルートの code が ${expectedCode} ではありません (${root.code})`,
    };
  }
  if (expectedCode === "00") {
    for (const pref of root.children) {
      if (!KANSAI_PREFECTURE_CODES.includes(pref.code)) {
        return {
          ok: false,
          reason: `関西電力送配電: 全域ファイルに未知の県コード ${pref.code} があります`,
        };
      }
    }
  }
  return { ok: true, value: root };
}

// 🕐 lastmodified-HP.json ({datetime: "2026-12-02 19:27"}) から
// 発表時刻 (JST) を作る。壊れていれば null (補助情報なので失敗にしない)
export function parseKansaiLastModified(text: string): string | null {
  try {
    const data = JSON.parse(text) as { datetime?: unknown };
    if (typeof data.datetime !== "string") return null;
    const m = data.datetime.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
    return m ? `${m[1]}T${m[2]}:00+09:00` : null;
  } catch {
    return null;
  }
}

// 🌳 県の木を ParsedPrefectureOutage へ寄せる
export function kansaiTreeToParsed(
  prefNode: KansaiAreaNode,
  reportedAt: string | null,
): ParsedPrefectureOutage {
  const municipalities: ParsedMunicipality[] = prefNode.children.map((city) => ({
    name: city.name,
    households: city.households,
    householdsLabel: kansaiHouseholdLabel(city.households, city.lessThan),
    lessThan: city.lessThan,
    districts: city.children.map((d) => ({
      name: d.name,
      households: d.households,
      householdsLabel: kansaiHouseholdLabel(d.households, d.lessThan),
      lessThan: d.lessThan,
    })),
  }));
  return {
    municipalities,
    totalHouseholds: prefNode.households ?? sumKnown(municipalities),
    reportedAt,
  };
}

// ==========================================
// 🌺 沖縄電力
// ==========================================
// 📌 人間向けは停電マップ (www.okidenmail.jp/bosai/) で、当初は
// 地図サービスと LINE 通知のみと見えたが、マップの JS
// (script.js の MapApp.API) が読む先は静的 XML API だった:
//   GET /bosai/api/xml_map_koazaBetsu.php
//     (引数なし = 現在の断面。?date_key=... で過去の断面)
//   GET /bosai/xml/history.xml (履歴一覧)
// 2026-12-02 に本番ホスト (台2) から実物を取得して確認した。
// この VM の出口 IP は Incapsula に遮断され全パス 403 になる
// (東京電力・中部電力がこの VM から 403 になるのと同じ構図で、
// 遮断されていないネットワークからは通常の GET で取れる)。
// 📌 構造: ルート <pref_okinawa>、<result_type> が 0 でなければ
// 応答エラー (アプリ自身も 0 以外を失敗として扱う)。停電が
// 無いときは <area> が1つも無い (実物で確認)。停電中の
// 市町村だけが <town> として載り、戸数は要素テキスト
// <power_cut_house>、地区は <oaza> 配下の <koaza> で属性
// k_tdnNum が現在戸数 (表示側は 9 以下を「10戸未満」に丸める。
// 小字名に「丁目」を含むときは大字名を前置して表示する)。
// 📌 災害時 (台風) は <cmn_disaster_flg> が 1 になり、戸数は
// _disa 系の要素、対象は disaster_flg=1 の市町村だけになる
// (アプリの constructPCData / constructPCDataDisa の使い分け
// と同じ寄せ方をする)。

// 🏷️ XML の属性並びを Map へ読む
function xmlAttrs(attrText: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const m of attrText.matchAll(/([\w-]+)="([^"]*)"/g)) {
    attrs.set(m[1], decodeXmlEntities(m[2]));
  }
  return attrs;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

// 🔢 カンマ区切りの数値テキストを読む (読めなければ null)
function parseCountText(text: string | undefined): number | null {
  if (text === undefined) return null;
  const cleaned = text.replace(/,/g, "").trim();
  if (!/^\d+$/.test(cleaned)) return null;
  return Number(cleaned);
}

// 🕐 沖縄の datetime (例: 2026年12月2日 19時現在) を ISO 化する。
// 現在の断面では「現在の停電状況」というラベルが入るため、
// 日時に読めなければ null
export function parseOkidenDatetime(text: string): string | null {
  const m = text.match(/(\d{4})年(\d{1,2})月(\d{1,2})日\s*(\d{1,2})時(?:(\d{1,2})分)?/);
  if (!m) return null;
  return jstIso(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5] ?? 0));
}

// 🌺 沖縄電力の地図 XML を解釈する (県は沖縄県のみ)
export function parseOkidenMapXml(xml: string): OutageParse<ParsedPrefectureOutage> {
  const resultType = xml.match(/<result_type>(\d+)<\/result_type>/);
  if (!resultType) {
    return fail("沖縄電力: result_type がありません");
  }
  if (resultType[1] !== "0") {
    return fail(`沖縄電力: result_type が 0 ではありません (${resultType[1]})`);
  }
  const disaster = /<cmn_disaster_flg>1<\/cmn_disaster_flg>/.test(xml);
  const totalTag = disaster ? "pref_power_cut_house_disa" : "pref_power_cut_house";
  const totalMatch = xml.match(new RegExp(`<${totalTag}>([^<]*)</${totalTag}>`));
  const total = parseCountText(totalMatch?.[1]);
  if (total === null) {
    return fail(`沖縄電力: ${totalTag} が数値として読めません`);
  }
  const datetimeText = xml.match(/<datetime>([^<]*)<\/datetime>/)?.[1] ?? "";
  const reportedAt = parseOkidenDatetime(datetimeText);

  const townTag = disaster ? "power_cut_house_disa" : "power_cut_house";
  const municipalities: ParsedMunicipality[] = [];
  for (const townMatch of xml.matchAll(/<town\s+([^>]*)>([\s\S]*?)<\/town>/g)) {
    const attrs = xmlAttrs(townMatch[1]);
    const body = townMatch[2];
    const name = attrs.get("name");
    if (!name) return fail("沖縄電力: town に name がありません");
    // 災害時は disaster_flg=1 の市町村だけが対象 (アプリと同じ)
    if (disaster && attrs.get("disaster_flg") !== "1") continue;
    const countMatch = body.match(new RegExp(`<${townTag}>([^<]*)</${townTag}>`));
    const households = parseCountText(countMatch?.[1]);
    if (households === null) {
      return fail(`沖縄電力: ${name} の ${townTag} が数値として読めません`);
    }
    // 地区は小字単位 (k_tdnNum が現在戸数。0 は復旧済みとして除く)
    const districts: ParsedMunicipality["districts"] = [];
    for (const oazaMatch of body.matchAll(/<oaza\s+([^>]*)>([\s\S]*?)<\/oaza>/g)) {
      const oazaName = xmlAttrs(oazaMatch[1]).get("name") ?? "";
      for (const koazaMatch of oazaMatch[2].matchAll(/<koaza\s+([^>]*?)\/?>/g)) {
        const kAttrs = xmlAttrs(koazaMatch[1]);
        const koazaName = kAttrs.get("name");
        if (!koazaName) continue;
        const kHouseholds = parseCountText(kAttrs.get("k_tdnNum"));
        if (kHouseholds === 0) continue;
        const lessThan = kHouseholds !== null && kHouseholds <= 9;
        districts.push({
          name: koazaName.includes("丁目") ? oazaName + koazaName : koazaName,
          households: kHouseholds,
          householdsLabel:
            kHouseholds === null
              ? ""
              : lessThan
                ? "10戸未満"
                : formatHouseholdLabel(kHouseholds, false, "戸", true),
          lessThan,
        });
      }
    }
    municipalities.push({
      name,
      households,
      householdsLabel:
        households === 0 ? "" : formatHouseholdLabel(households, false, "戸", true),
      lessThan: false,
      districts,
    });
  }

  const active = municipalities.filter((m) => m.households === null || m.households > 0);
  if (total > 0 && active.length === 0) {
    return fail("沖縄電力: 県合計は停電ありですが市町村が1つも取れません");
  }
  if (total === 0 && active.length > 0) {
    return fail("沖縄電力: 県合計が 0 なのに停電中の市町村があります");
  }
  return {
    ok: true,
    value: { municipalities: active, totalHouseholds: total, reportedAt },
  };
}

// ==========================================
// ⚡ 中国電力ネットワーク
// ==========================================
// 📌 県別ページ (www.teideninfo.energia.co.jp/LWC312<県コード
// 2桁>.html、対象 5県)。判断記録 27 では「停電中の詳細
// マークアップが観測できない」として保留していたが、2026-12-03
// 05:29 の山口県周南市 約170戸の実停電を捕捉して構造が確定した
// (判断記録 34)。表の形:
//   - 停電なし: 県別表そのものが無く、サイドパネルに
//     「現在発生中の<br>停電はありません。」だけが出る
//   - 停電あり: p-table-list 表 (見出し 市区町村名 / 停電戸数)
//     に停電中の市区町村だけが並び、各行は
//     <tr class="js-leanModal p-table-listLink"
//         data-href="https://www.teideninfo.energia.co.jp/
//           LWC31050/index/<市区町村コード5桁>">
//     で、市区町村名と「約 N 戸」が同一行に載る
//   - 時刻は「最終更新日時：2026年12月03日 05:35」
// 📌 地区別の内訳は行の data-href 先 (モーダル) を素の GET で
// 取る。応答は <h3 class="c-modaldiv_title">停電発生状況</h3>
// から始まる HTML 断片で、発生日時・原因・復旧目安の文言と
// 大字単位の戸数表 (p-table-listValue01 / 02) を含む。
// 戸数表示は「約 N 戸」「N 戸未満」の2形式 (数字と単位の間に
// 空白が入るが parseHouseholdLabel が空白を除くため読める)。
// モーダルの発生日時・原因の自由文は、東京電力の <地域詳細情報>
// と同じく日付の信頼性・転載の扱いから解釈せず、地区の戸数表
// だけを読む。
// 📌 この事業者は表に載るのが停電中の市区町村だけで、全市区町
// 村の件数基準を持たない。解釈健全性は構造の番人で代える:
// 最終更新日時・県名見出し・(表の見出し / 停電なしの定型文)
// の有無と、定型文と停電行の同居 (東京電力型の取りこぼしと
// 同型) を見る。

// 🗾 中国電力ネットワークの県別ページを県単位の結果へ落とす。
// 市区町村の detailRef にはモーダルの市区町村コード (5桁) を入れる
export function parseChugokuPrefPage(
  html: string,
  prefName: string,
): OutageParse<ParsedPrefectureOutage> {
  const updatedAt = html.match(
    /最終更新日時：(\d{4})年(\d{1,2})月(\d{1,2})日\s*(\d{1,2}):(\d{2})/,
  );
  if (!updatedAt) {
    return fail("中国電力: 最終更新日時がありません");
  }
  const title = html.match(
    /<h4 class="p-main_title p-main_titleList">([^<]+)<\/h4>/,
  );
  if (!title || title[1].trim() !== prefName) {
    return fail(
      `中国電力: 県名の見出しが ${prefName} ではありません (${title?.[1]?.trim() ?? "なし"})`,
    );
  }
  // 🛡️ 停電なしの定型文はサイドパネルにあり、途中に <br> が
  // 入るためタグと空白を落としてから見る
  const flatText = html
    .replace(/<[^>]+>/g, " ")
    .replace(/[\s　]+/g, "");
  const noOutage = flatText.includes("現在発生中の停電はありません。");
  const municipalities: ParsedMunicipality[] = [];
  for (const tr of html.matchAll(/<tr([^>]*)>([\s\S]*?)<\/tr>/g)) {
    const attrs = tr[1];
    if (!attrs.includes("js-leanModal")) continue;
    const href = attrs.match(
      /data-href="https:\/\/www\.teideninfo\.energia\.co\.jp\/LWC31050\/index\/(\d{5})"/,
    );
    if (!href) {
      return fail("中国電力: 停電行にモーダルへの data-href がありません");
    }
    const cells = [...tr[2].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) =>
      cellText(c[1]),
    );
    if (cells.length < 2 || !cells[0]) {
      return fail("中国電力: 停電行のセルが想定と違います");
    }
    const count = parseHouseholdLabel(cells[1], "戸");
    if (count.households === null) {
      return fail(`中国電力: ${cells[0]} の戸数を解釈できません: ${cells[1]}`);
    }
    municipalities.push({
      name: cells[0],
      households: count.households,
      householdsLabel: count.label,
      lessThan: count.lessThan,
      detailRef: href[1],
    });
  }
  // 🛡️ 定型文と停電行の同居は形式変更 (四国と同じ番人)
  if (noOutage && municipalities.length > 0) {
    return fail(
      "中国電力: 「現在発生中の停電はありません」と停電行が同居しています",
    );
  }
  if (!noOutage && municipalities.length === 0) {
    return fail("中国電力: 停電表も「停電なし」の明示もありません");
  }
  if (municipalities.length > 0) {
    if (!html.includes("市区町村名") || !html.includes("停電戸数")) {
      return fail("中国電力: 停電表の見出しが想定と違います");
    }
  }
  return {
    ok: true,
    value: {
      municipalities,
      // 📌 停電なしの県は合計 0。停電ありの県は市区町村の合計
      // (sumKnown は空リストで null になるため、ここでは 0 へ寄せる)
      totalHouseholds: municipalities.length > 0 ? sumKnown(municipalities) : 0,
      reportedAt: jstIso(
        Number(updatedAt[1]),
        Number(updatedAt[2]),
        Number(updatedAt[3]),
        Number(updatedAt[4]),
        Number(updatedAt[5]),
      ),
    },
  };
}

// 🏘️ 中国電力のモーダル (地区別の戸数表) を地区一覧へ落とす
export function parseChugokuModalPage(
  html: string,
): OutageParse<ParsedDistrict[]> {
  if (!html.includes('<h3 class="c-modaldiv_title">停電発生状況</h3>')) {
    return fail("中国電力: モーダルの見出しがありません");
  }
  const districts: ParsedDistrict[] = [];
  for (const m of html.matchAll(
    /<td class="p-table-listValue01">([^<]+)<\/td>\s*<td class="R p-table-listValue02">([^<]*)<\/td>/g,
  )) {
    const count = parseHouseholdLabel(m[2], "戸");
    if (count.households === null) {
      return fail(`中国電力: ${m[1].trim()} の戸数を解釈できません: ${m[2]}`);
    }
    districts.push({
      name: m[1].trim(),
      households: count.households,
      householdsLabel: count.label,
      lessThan: count.lessThan,
    });
  }
  if (districts.length === 0) {
    return fail("中国電力: モーダルに地区の行がありません");
  }
  return { ok: true, value: districts };
}

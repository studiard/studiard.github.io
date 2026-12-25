// Excel（.xlsx）の書き換え。Mac版の book_learning.py / bookmarks.py / replan.py と同じ結果を作る。
// .xlsx は中身が ZIP + XML なので、必要なセルの XML だけを書き換え、数式・書式・表・入力規則はそのまま残す。
const StudiardExcel = (() => {
  const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const NOFOLDERS = { createFolders: false };
  const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

  // ---- XML を文字列のまま扱う道具（ブラウザの XML 部品に頼らないので、Safari でも Chrome でも同じ動き） ----
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
  const escText = (s) => String(s).replace(/[&<>]/g, (c) => ESC[c]);
  const escAttr = (s) => String(s).replace(/[&<>"]/g, (c) => ESC[c]);
  const unesc = (s) => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_, e) =>
    e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'amp' ? '&' : e === 'quot' ? '"' : e === 'apos' ? "'" : String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))));
  function attrs(text) {
    const out = [], re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = re.exec(text))) out.push([m[1], unesc(m[2] ?? m[3])]);
    return out;
  }
  const attrStr = (list) => list.map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('');
  const getAttr = (list, name) => list.find(([k]) => k === name)?.[1];
  const setAttr = (list, name, v) => { const i = list.findIndex(([k]) => k === name); if (i >= 0) list[i] = [name, v]; else list.push([name, v]); };
  // <c ...>…</c> と <c ... />（名前空間の接頭辞つき <s:c> にも対応）
  const CELL = /<((?:[\w.-]+:)?)c\b([^>]*?)(\/>|>([\s\S]*?)<\/\1c>)/g;
  const ROW = /<((?:[\w.-]+:)?)row\b([^>]*?)(\/>|>([\s\S]*?)<\/\1row>)/g;
  const FORMULA = /<((?:[\w.-]+:)?)f\b([^>]*?)(\/>|>([\s\S]*?)<\/\1f>)/;
  const norm = (base, target) => {
    if (target.startsWith('/')) return target.slice(1);
    const parts = (base + '/' + target).split('/');
    const out = [];
    for (const p of parts) { if (p === '..') out.pop(); else if (p && p !== '.') out.push(p); }
    return out.join('/');
  };
  async function text(zip, path) {
    const f = zip.file(path);
    if (!f) throw new Error(`Excelの中に ${path} がありません。`);
    return f.async('string');
  }

  // シート名 → ZIP の中の XML の場所
  async function sheetMap(zip) {
    const wb = await text(zip, 'xl/workbook.xml');
    const rels = await text(zip, 'xl/_rels/workbook.xml.rels');
    const byId = {};
    for (const m of rels.matchAll(/<(?:[\w.-]+:)?Relationship\b([^>]*?)\/?>/g)) {
      const a = attrs(m[1]);
      byId[getAttr(a, 'Id')] = norm('xl', getAttr(a, 'Target'));
    }
    const out = {};
    for (const m of wb.matchAll(/<(?:[\w.-]+:)?sheet\b([^>]*?)\/?>/g)) {
      const a = attrs(m[1]);
      const rid = a.find(([k]) => k !== 'sheetId' && k.split(':').pop() === 'id')?.[1];
      out[getAttr(a, 'name')] = byId[rid];
    }
    return out;
  }

  const colNum = (ref) => [...ref.match(/^[A-Z]+/)[0]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const renderCell = (c) => (c.inner ? `<${c.p}c${attrStr(c.attrs)}>${c.inner}</${c.p}c>` : `<${c.p}c${attrStr(c.attrs)} />`);
  const inlineXml = (p, s) => `<${p}is><${p}t${/^\s|\s$/.test(s) ? ' xml:space="preserve"' : ''}>${escText(s)}</${p}t></${p}is>`;

  // シートの XML の中で、指定したセルだけを書き換える。edits: Map(セル番地 → (セル) => void)
  function patchSheet(xml, edits, create = false) {
    const byRow = new Map();
    for (const ref of edits.keys()) {
      const r = ref.match(/\d+$/)[0];
      if (!byRow.has(r)) byRow.set(r, []);
      byRow.get(r).push(ref);
    }
    const seen = new Set();
    const out = xml.replace(ROW, (whole, p, rowAttrs, end, content = '') => {
      const ra = attrs(rowAttrs);
      const wanted = byRow.get(getAttr(ra, 'r'));
      if (!wanted) return whole;
      const cells = [];
      for (const m of (end === '/>' ? '' : content).matchAll(CELL)) {
        cells.push({ p: m[1], attrs: attrs(m[2]), inner: m[3] === '/>' ? '' : m[4], raw: m[0], ref: getAttr(attrs(m[2]), 'r') });
      }
      for (const ref of wanted) {
        let c = cells.find((x) => x.ref === ref);
        if (!c) {
          if (!create) continue;
          c = { p, attrs: [['r', ref]], inner: '', ref };
          const at = cells.findIndex((x) => colNum(x.ref) > colNum(ref));
          cells.splice(at < 0 ? cells.length : at, 0, c);
          ra.splice(0, ra.length, ...ra.filter(([k]) => k !== 'spans'));
        }
        edits.get(ref)(c);
        c.raw = null;
        seen.add(ref);
      }
      return `<${p}row${attrStr(ra)}>${cells.map((c) => c.raw ?? renderCell(c)).join('')}</${p}row>`;
    });
    const missing = [...edits.keys()].filter((r) => !seen.has(r));
    return { xml: out, missing };
  }

  // openpyxl が数値を書くときの形（"%.16g"：有効数字16桁、末尾の0は付けない）
  function g16(n) {
    if (Number.isInteger(n) && Math.abs(n) < 1e16) return String(n);
    let [m, e] = n.toPrecision(16).split('e');
    if (m.includes('.')) m = m.replace(/0+$/, '').replace(/\.$/, '');
    if (e === undefined) return m;
    const x = Number(e);
    return `${m}e${x < 0 ? '-' : '+'}${String(Math.abs(x)).padStart(2, '0')}`;
  }

  // book_learning.py patch_workbook()：数式のあるセルは数式を残して「表示用の値」だけ、数式の無いセルは値を入れ替える
  async function patchTracking(buffer, payload, fixedFormulas = {}) {
    const zip = await JSZip.loadAsync(buffer);
    const map = await sheetMap(zip);
    for (const [name, values] of Object.entries(payload)) {
      const path = map[name];
      if (!path) throw new Error(`Excelに「${name}」シートがありません。`);
      const edits = new Map(Object.entries(values).map(([ref, val]) => [ref, (c) => {
        const f = FORMULA.exec(c.inner || '');
        c.attrs = c.attrs.filter(([k]) => k !== 't');
        const p = c.p;
        if (f) {
          const fixed = fixedFormulas[name]?.[ref];
          const fx = fixed ? `<${f[1]}f${f[2]}>${escText(fixed)}</${f[1]}f>` : f[0];
          if (typeof val === 'string') c.attrs.push(['t', 'str']);
          c.inner = `${fx}<${p}v>${escText(String(val ?? ''))}</${p}v>`;
        } else if (val === '' || val === null || val === undefined) {
          c.inner = ''; // 空にする（Mac版と同じく、値も型も持たないセル）
        } else if (typeof val === 'string') {
          c.attrs.push(['t', 'inlineStr']);
          c.inner = inlineXml(p, val);
        } else {
          c.attrs.push(['t', 'n']);
          c.inner = `<${p}v>${g16(val)}</${p}v>`;
        }
      }]));
      const { xml, missing } = patchSheet(await text(zip, path), edits);
      if (missing.length) throw new Error('Excelの予約行を超えました。履歴を拡張してください。');
      zip.file(path, xml, NOFOLDERS);
    }
    return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE', mimeType: XLSX_MIME });
  }

  // replan.py apply()：学習計画の「着手予定日」を動かし、元の日付を H 列に残す
  // added：空いている行に足す予定 [{ row, texts: { A, B, C, D, F }, day（シリアル値） }]
  async function patchPlan(buffer, sheetName, edits, header, added = []) {
    const zip = await JSZip.loadAsync(buffer);
    const map = await sheetMap(zip);
    const path = map[sheetName];
    if (!path) throw new Error(`学習計画.xlsx に「${sheetName}」シートがありません。`);
    let xml = await text(zip, path);
    const styleOf = (ref) => { const m = [...xml.matchAll(CELL)].find((x) => getAttr(attrs(x[2]), 'r') === ref); return m ? getAttr(attrs(m[2]), 's') : undefined; };
    const number = (num, style) => (c) => {
      c.attrs = c.attrs.filter(([k]) => k !== 't');
      if (style !== undefined) setAttr(c.attrs, 's', style);
      c.attrs.push(['t', 'n']);
      c.inner = `<${c.p}v>${num}</${c.p}v>`;
    };
    const map2 = new Map();
    if (header) {
      const s = styleOf(header.styleFrom);
      map2.set(header.ref, (c) => {
        c.attrs = c.attrs.filter(([k]) => k !== 't');
        if (s !== undefined) setAttr(c.attrs, 's', s);
        c.attrs.push(['t', 'inlineStr']);
        c.inner = inlineXml(c.p, header.text);
      });
    }
    const eStyles = new Map();
    for (const m of xml.matchAll(CELL)) { const a = attrs(m[2]); const r = getAttr(a, 'r'); if (/^E\d+$/.test(r)) eStyles.set(r, getAttr(a, 's')); }
    for (const e of edits) {
      map2.set(e.e, number(e.newE));
      if (e.newG !== undefined) map2.set(e.g, number(e.newG));
      if (e.newH !== undefined) map2.set(e.h, number(e.newH, eStyles.get(e.e)));
    }
    for (const x of added) {
      for (const [col, value] of Object.entries(x.texts)) {
        map2.set(col + x.row, (c) => { c.attrs = c.attrs.filter(([k]) => k !== 't'); c.attrs.push(['t', 'inlineStr']); c.inner = inlineXml(c.p, value); });
      }
      for (const col of ['E', 'G']) map2.set(col + x.row, number(x.day));
    }
    const res = patchSheet(xml, map2, true);
    if (res.missing.length) throw new Error('学習計画の行が見つかりません: ' + res.missing[0]);
    xml = res.xml;
    if (header) xml = widenCols(xml);
    zip.file(path, xml, NOFOLDERS);
    if (header) await widenTable(zip, path, header);
    return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE', mimeType: XLSX_MIME });
  }

  // H 列の見出しを新しく作ったときだけ：列幅（16）と表（テーブル）の範囲を H 列まで広げる
  function widenCols(xml) {
    const colsRe = /<((?:[\w.-]+:)?)cols\b[^>]*>([\s\S]*?)<\/\1cols>/;
    const m = colsRe.exec(xml);
    const newCol = (p) => `<${p}col min="8" max="8" width="16" customWidth="1" />`;
    if (!m) {
      const sd = /<((?:[\w.-]+:)?)sheetData\b/.exec(xml);
      return xml.slice(0, sd.index) + `<${sd[1]}cols>${newCol(sd[1])}</${sd[1]}cols>` + xml.slice(sd.index);
    }
    const p = m[1];
    let found = false;
    const inner = m[2].replace(/<((?:[\w.-]+:)?)col\b([^>]*?)\/?>/g, (w, cp, ca) => {
      const a = attrs(ca);
      if (getAttr(a, 'min') !== '8' || getAttr(a, 'max') !== '8') return w;
      found = true;
      setAttr(a, 'width', '16'); setAttr(a, 'customWidth', '1');
      return `<${cp}col${attrStr(a)} />`;
    });
    return xml.replace(colsRe, (w) => w.slice(0, w.indexOf('>') + 1) + (found ? inner : inner + newCol(p)) + `</${p}cols>`);
  }
  async function widenTable(zip, path, header) {
    const relPath = path.replace(/([^/]+)$/, '_rels/$1.rels');
    if (!zip.file(relPath)) return;
    const rels = await text(zip, relPath);
    for (const m of rels.matchAll(/<(?:[\w.-]+:)?Relationship\b([^>]*?)\/?>/g)) {
      const a = attrs(m[1]);
      if (!/\/table$/.test(getAttr(a, 'Type') || '')) continue;
      const tPath = norm(path.replace(/\/[^/]+$/, ''), getAttr(a, 'Target'));
      let t = await text(zip, tPath);
      const root = /<((?:[\w.-]+:)?)table\b([^>]*?)>/.exec(t);
      const ra = attrs(root[2]);
      const ref = getAttr(ra, 'ref') || '';
      if (!ref.startsWith('A5:G')) continue;
      const newRef = 'A5:H' + ref.split(':G')[1];
      setAttr(ra, 'ref', newRef);
      t = t.replace(root[0], `<${root[1]}table${attrStr(ra)}>`);
      t = t.replace(/(<(?:[\w.-]+:)?autoFilter\b[^>]*?\bref=")[^"]*(")/, `$1${newRef}$2`);
      t = t.replace(/<((?:[\w.-]+:)?)tableColumns\b([^>]*?)>([\s\S]*?)<\/\1tableColumns>/, (w, p, ta, inner) => {
        const list = attrs(ta);
        const n = (inner.match(/<(?:[\w.-]+:)?tableColumn\b/g) || []).length + 1;
        setAttr(list, 'count', String(n));
        return `<${p}tableColumns${attrStr(list)}>${inner}<${p}tableColumn id="8" name="${escAttr(header.text)}" /></${p}tableColumns>`;
      });
      zip.file(tPath, t, NOFOLDERS);
    }
  }

  // bookmarks.py export()：しおり一覧の .xlsx を新しく作る（閲覧用）
  const xmlEsc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const colName = (i) => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
  async function buildBookmarks(rows) {
    const HEADERS = ['問題ID', '大問', '小問', 'カテゴリ', 'ページ', 'しおりを挟んだ日', '覚えるポイント(メモ)', '最新の結果', '最新の学習日時'];
    const widths = [24, 22, 8, 18, 8, 16, 50, 18, 18];
    const cell = (r, c, v, s) => {
      const ref = colName(c) + r, st = s ? ` s="${s}"` : '';
      if (v === null || v === undefined) return s ? `<c r="${ref}"${st}/>` : '';
      if (typeof v === 'number') return `<c r="${ref}"${st} t="n"><v>${v}</v></c>`;
      const sp = /^\s|\s$/.test(v) ? ' xml:space="preserve"' : '';
      return `<c r="${ref}"${st} t="inlineStr"><is><t${sp}>${xmlEsc(v)}</t></is></c>`;
    };
    const lines = [];
    lines.push(`<row r="1">${cell(1, 0, 'しおり一覧(アプリから自動で書き出し。ここを編集してもアプリには戻りません)')}</row>`);
    lines.push(`<row r="3">${HEADERS.map((h, i) => cell(3, i, h, 1)).join('')}</row>`);
    rows.forEach((r, k) => { const n = k + 4; lines.push(`<row r="${n}">${r.map((v, i) => cell(n, i, v, i === 6 ? 2 : 0)).join('')}</row>`); });
    const sheet = `${DECL}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A4" sqref="A4"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${lines.join('')}</sheetData><pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5"/></worksheet>`;
    const styles = `${DECL}<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="00285B45"/><bgColor rgb="00285B45"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    const zip = new JSZip();
    zip.file('[Content_Types].xml', `${DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`, NOFOLDERS);
    zip.file('_rels/.rels', `${DECL}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`, NOFOLDERS);
    zip.file('xl/workbook.xml', `${DECL}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="しおり" sheetId="1" r:id="rId1"/></sheets></workbook>`, NOFOLDERS);
    zip.file('xl/_rels/workbook.xml.rels', `${DECL}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`, NOFOLDERS);
    zip.file('xl/worksheets/sheet1.xml', sheet, NOFOLDERS);
    zip.file('xl/styles.xml', styles, NOFOLDERS);
    return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE', mimeType: XLSX_MIME });
  }

  // 追加した本の学習実績など：複数シートの .xlsx を新しく作る（閲覧用）。sheets: [{ name, header, widths, rows }]
  async function buildWorkbook(sheets) {
    const cell = (r, c, v, s) => {
      const ref = colName(c) + r, st = s ? ` s="${s}"` : '';
      if (v === null || v === undefined || v === '') return '';
      if (typeof v === 'number') return `<c r="${ref}"${st} t="n"><v>${v}</v></c>`;
      return `<c r="${ref}"${st} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`;
    };
    const zip = new JSZip(), n = sheets.map((_, i) => i + 1);
    sheets.forEach((sh, i) => {
      const lines = [`<row r="1">${sh.header.map((h, c) => cell(1, c, h, 1)).join('')}</row>`, ...sh.rows.map((row, k) => `<row r="${k + 2}">${row.map((v, c) => cell(k + 2, c, v)).join('')}</row>`)];
      zip.file(`xl/worksheets/sheet${i + 1}.xml`, `${DECL}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${sh.widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${lines.join('')}</sheetData></worksheet>`, NOFOLDERS);
    });
    zip.file('xl/styles.xml', `${DECL}<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF285B45"/><bgColor rgb="FF285B45"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`, NOFOLDERS);
    zip.file('[Content_Types].xml', `${DECL}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${n.map((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`, NOFOLDERS);
    zip.file('_rels/.rels', `${DECL}<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`, NOFOLDERS);
    zip.file('xl/workbook.xml', `${DECL}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheets.map((sh, i) => `<sheet name="${xmlEsc(sh.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`, NOFOLDERS);
    zip.file('xl/_rels/workbook.xml.rels', `${DECL}<Relationships xmlns="${PKG}">${n.map((i) => `<Relationship Id="rId${i}" Type="${REL}/worksheet" Target="worksheets/sheet${i}.xml"/>`).join('')}<Relationship Id="rId${n.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`, NOFOLDERS);
    return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE', mimeType: XLSX_MIME });
  }

  return { patchTracking, patchPlan, buildBookmarks, buildWorkbook, XLSX_MIME };
})();

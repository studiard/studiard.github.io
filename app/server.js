// ブラウザの中で動く「サーバー」。
// Mac版の server.py / book_learning.py / timing.py と同じ答えを返す。
// 画面（ui/*.js）は今までどおり fetch('/api/...') を呼ぶだけで、ここが受け取って答える。
const StudiardServer = (() => {
  const CORRECT_LABELS = ['解けた', '時間はかかったが解けた', '時間があれば解けた'];
  const INCORRECT_LABELS = ['読み間違え', '計算間違え', '誤選択', '分からなかった'];
  const LABELS = [...CORRECT_LABELS, ...INCORRECT_LABELS, '理解した', '解説を読めばわかった', 'わからなかった'];
  const PLAN_SHEET = '史上最強SPI3';

  let source = null;   // { kind: 'drive', setup } または { kind: 'local', base }
  let questions = {};  // id → 問題
  let original = [];   // questions.json の並び順
  let state = null;    // Mac版 study.sqlite3 の中身と同じ形
  let legacy = [];     // 学習実績.xlsx の「学習履歴」
  let schedule = [];   // 学習計画.xlsx の予定

  const clone = (x) => JSON.parse(JSON.stringify(x));
  const nowIso = () => new Date().toISOString();

  // ---------- データの読み込み ----------
  // ドライブのファイルは、中身の指紋（md5）が前回と同じなら、端末に保存しておいたものを使う（ダウンロードを省く）
  const fileMd5 = {}; // 読み込んだときの指紋
  const kv = {
    get: async (k) => { try { return await StudiardKV.get(k); } catch { return undefined; } },
    set: async (k, v) => { try { await StudiardKV.set(k, v); } catch {} },
  };
  async function rememberFile(name, md5, data) {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data).buffer : data instanceof Blob ? await data.arrayBuffer() : data;
    fileMd5[name] = md5;
    await kv.set('file:' + name, { id: source.setup.files[name], md5, data: bytes.slice(0) });
  }
  async function readFile(name, as) {
    if (source.kind === 'local') {
      const res = await fetch(`${source.base}/${encodeURIComponent(name)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`${name} が見つかりません（開発用フォルダ）`);
      return as === 'buffer' ? res.arrayBuffer() : res.text();
    }
    const id = source.setup.files[name];
    if (!id) throw new Error(`ドライブに ${name} がありません。初期設定をやり直してください。`);
    const [m, cached] = await Promise.all([SakuraDrive.meta(id), kv.get('file:' + name)]);
    let data;
    if (cached && cached.id === id && cached.md5 && cached.md5 === m.md5Checksum) data = cached.data;
    else {
      data = await (await SakuraDrive.readBlob(id)).arrayBuffer();
      await kv.set('file:' + name, { id, md5: m.md5Checksum, data: data.slice(0) });
    }
    fileMd5[name] = m.md5Checksum;
    return as === 'buffer' ? data.slice(0) : new TextDecoder().decode(data);
  }

  // ドライブ上の state.json の中身の指紋（md5）。別の端末で中身が書き換えられたかの確認に使う。
  // （Drive の version は、中身が同じでもドライブ側の処理で増えることがあるため使わない）
  let stateMd5 = null;

  let stateWrapper = {}; // state.json の外側の情報（誰が保存したか：browser / migration など）
  async function readState() {
    const st = JSON.parse(await readFile('state.json'));
    stateWrapper = { source: st.source || '', savedAt: st.savedAt || '' };
    if (source.kind === 'drive') stateMd5 = fileMd5['state.json'];
    return st.format === 'studiard-state' ? st.state : st;
  }

  // 読み込んだ Excel の中身と指紋（md5）。書き込む直前に、ドライブ上で変わっていないかを確かめる。
  let resultsBuf = null, planBuf = null, resultsMd5 = null;
  let lastRow = 5, summaryNeedsUpdate = false;

  async function md5Of(name) {
    return source.kind === 'drive' ? (await SakuraDrive.meta(source.setup.files[name])).md5Checksum : null;
  }
  const readBook = (buf) => XLSX.read(buf, { type: 'array', cellNF: true, cellDates: false });

  function useResults(buf) {
    resultsBuf = buf;
    const wb = readBook(buf);
    legacy = readHistory(wb);
    const b5 = wb.Sheets['全体の学習実績']?.B5;
    summaryNeedsUpdate = (b5 ? b5.v : null) !== '着手した割合';
  }

  async function loadExcel() {
    const [rb, pb] = await Promise.all([readFile('学習実績.xlsx', 'buffer'), readFile('学習計画.xlsx', 'buffer')]);
    resultsMd5 = fileMd5['学習実績.xlsx'] ?? null;
    useResults(rb);
    planBuf = pb;
    refreshPlan(readBook(pb));
  }

  async function load(src) {
    source = src;
    for (const id of Object.keys(extras)) delete extras[id];
    if (source.kind === 'local' && !source.setup) {
      // 開発用：books.json があれば、追加した本の一覧として使う
      const res = await fetch(`${source.base}/books.json`, { cache: 'no-store' }).catch(() => null);
      source.setup = { files: {}, folders: {}, books: res?.ok ? await res.json() : {} };
    }
    // 読み込み直すときは、保存の状態をはじめからにする
    clearTimeout(flushTimer); clearTimeout(excelTimer);
    pendingChanges = 0; stopSaving = false; saveError = ''; retryMs = 2000; excelState = 'idle'; excelMessage = '';
    const [qText, st, rb, pb] = await Promise.all([readFile('questions.json'), readState(), readFile('学習実績.xlsx', 'buffer'), readFile('学習計画.xlsx', 'buffer')]);
    original = JSON.parse(qText);
    state = st;
    questions = Object.fromEntries(original.map((q) => [q.id, q]));
    for (const q of original) q.targetSeconds = targetSeconds(q, state.practiceTiming);
    resultsMd5 = fileMd5['学習実績.xlsx'] ?? null;
    useResults(rb);
    planBuf = pb;
    refreshPlan(readBook(pb));
    lastSavedAt = nowIso();
    // 前回、ドライブへ送りきれなかった記録がこの端末に残っていれば、合わせてから送る
    if (source.kind === 'drive') {
      const local = await kv.get('localState');
      if (local?.state && local.pending > 0 && local.setupId === source.setupId) {
        const migratedAt = Date.parse(source.setup.migratedAt || '') || 0;
        state = recoverInto(state, local.state, local.at < migratedAt);
        buildPlan();
        markDirty(local.pending);
      }
      scheduleExcel(800);
    }
    addRegisteredBooks();
    // 書き込めなくても、アプリは開けるようにする（次に開いたときにやり直す）
    try { await addSpiReviews(); } catch (e) { console.warn('復習の予定を足せませんでした', e); }
    setTimeout(prefetchPlanned, 1500);
  }

  // ---------- Excel の読み取り ----------
  const cellAt = (ws, r, c) => ws[XLSX.utils.encode_cell({ r, c })];
  const isDate = (cell) => !!cell && (cell.t === 'd' || (cell.t === 'n' && !!cell.z && XLSX.SSF.is_date(cell.z)));
  // Excelの日付（シリアル値）→ '2026-11-18T15:48:00'（Mac版 openpyxl と同じくミリ秒で丸め、
  // ミリ秒があるときは Python の isoformat と同じく '.123000' を付ける）
  function serialToIso(v) {
    const day = Math.floor(v);
    const ms = pyRound((v - day) * 86400 * 1000);
    const iso = new Date(Date.UTC(1899, 11, 30) + day * 86400000 + ms).toISOString();
    return iso.slice(0, 19) + (iso.slice(20, 23) !== '000' ? '.' + iso.slice(20, 23) + '000' : '');
  }
  const val = (cell) => (cell ? cell.v : null);

  function readHistory(wb) {
    const ws = wb.Sheets['学習履歴'];
    if (!ws) throw new Error('学習実績.xlsx に「学習履歴」シートがありません。');
    const range = XLSX.utils.decode_range(ws['!ref']);
    const out = [];
    lastRow = 5;
    for (let r = 5; r <= range.e.r; r++) {
      const i = r + 1;
      // book_learning.py と同じく、C〜G列のどこかに値がある最後の行を「最後の記録行」とする
      for (let c = 2; c <= 6; c++) { const x = cellAt(ws, r, c); if (x && x.v !== undefined && x.v !== null && x.t !== 'z') { lastRow = i; break; } }
      const qid = val(cellAt(ws, r, 2)), atCell = cellAt(ws, r, 3), u = val(cellAt(ws, r, 4));
      if (!(qid in questions) || !isDate(atCell) || !LABELS.includes(u)) continue;
      const at = serialToIso(atCell.v);
      out.push({
        id: `excel-row-${i}`, excelRow: i, questionId: qid, at, understanding: u,
        note: val(cellAt(ws, r, 5)) || '', planId: val(cellAt(ws, r, 6)) || '',
        category: questions[qid].category,
        correct: CORRECT_LABELS.includes(u) ? true : INCORRECT_LABELS.includes(u) ? false : null,
        seconds: 0, day: at.slice(0, 10),
      });
    }
    return out;
  }

  function refreshPlan(wb) {
    const ws = wb.Sheets[PLAN_SHEET];
    if (!ws) throw new Error(`学習計画.xlsx に「${PLAN_SHEET}」シートがありません。`);
    const range = XLSX.utils.decode_range(ws['!ref']);
    schedule = [];
    for (let r = 5; r <= range.e.r; r++) {
      const row = Array.from({ length: 8 }, (_, c) => cellAt(ws, r, c));
      const qid = val(row[1]);
      if (!(qid in questions) || !isDate(row[4])) continue;
      const day = serialToIso(row[4].v).slice(0, 10);
      const orig = isDate(row[7]) ? serialToIso(row[7].v).slice(0, 10) : '';
      schedule.push({
        id: val(row[0]), questionId: qid, category: val(row[2]), kind: val(row[3]), day,
        target: val(row[5]), deadline: isDate(row[6]) ? serialToIso(row[6].v).slice(0, 10) : val(row[6]),
        origDay: orig && orig !== day ? orig : '',
      });
    }
    buildPlan();
  }

  // ---------- 含める章・含めない章 ----------
  // 外した章は state.json の settings.excludedChapters（{ 本のID: [章の名前…] }）に保存する。
  // 外した章の問題は、学習計画の予定・本全体の問題数・計画変更から外す。学習計画.xlsx と解答記録はそのまま。
  // まだ章を選んだことが無いときは、以前の設定（ペーパーテスト限定を含める／含めない。無いときは含めない）から決める。
  const isPaper = (q) => !!q && q.eligibility === 'paper_only';
  const BOOK = 'book-spi3';
  const paperChapters = () => [...new Set(original.filter((q) => (q.bookId || BOOK) === BOOK && isPaper(q)).map((q) => q.category))];
  function excludedChapters() {
    const saved = state?.settings?.excludedChapters?.[BOOK];
    if (Array.isArray(saved)) return saved;
    return state?.settings?.includePaper === true ? [] : paperChapters();
  }
  const inScope = (q) => !!q && !((q.bookId || BOOK) === BOOK && excludedChapters().includes(q.category));
  const activeSchedule = () => { const ex = excludedChapters(); return ex.length ? schedule.filter((x) => inScope(questions[x.questionId])) : schedule; };

  // book_learning.py refresh_plan() の後半：予定から日ごとの計画を作る（記録した状態・メモは引き継ぐ）
  // 日の並びは全部の予定から作り（メモが消えないように）、問題数は除外後の予定で数える
  function buildPlan() {
    const old = Object.fromEntries(state.plan.map((p) => [p.day, p]));
    // 予定が全部ほかの日へ移っても、メモや学習時間を書いた日は残す
    const noted = state.bookPlanV2 ? state.plan.filter((p) => p.note || p.actualMinutes || (p.status && p.status !== '未着手')).map((p) => p.day) : [];
    const days = [...new Set([...schedule.map((x) => x.day), ...noted])].sort();
    const active = activeSchedule();
    state.plan = days.map((day, i) => {
      const records = active.filter((x) => x.day === day);
      const o = state.bookPlanV2 ? old[day] || {} : {};
      const fresh = records.filter((x) => x.kind === '初回').length;
      return {
        day, i, week: Math.floor(i / 7), title: `新規${fresh}問・復習${records.length - fresh}問`,
        detail: '学習計画Excelに基づく予定', minutes: 0, actualMinutes: o.actualMinutes ?? 0,
        status: o.status ?? '未着手', note: o.note ?? '', reviewCategory: '', reviewMinutes: 0,
      };
    });
    state.bookPlanV2 = true;
  }

  // ---------- timing.py ----------
  const FAST = new Set(['料金割引', '代金精算', '損益算', '仕事算', '分割払い']);
  function targetSeconds(q, settings) {
    settings ||= {};
    for (const v of [settings.questions?.[q.id], settings.chapters?.[q.category]]) {
      if (Number.isInteger(v) && v >= 1 && v <= 3600) return v;
    }
    return defaultSeconds(q);
  }
  function defaultSeconds(q) {
    if (q.defaultSeconds) return q.defaultSeconds; // 追加した本：本に書かれた1問あたりの時間
    const c = q.category || '', text = q.timingText || '';
    const has = (list, s) => list.some((x) => s.includes(x));
    if (c.includes('性格')) return 5;
    if (has(['語句の意味', '二語の関係', '複数の意味', '熟語の成り立ち'], c)) return 20;
    if (c.includes('文の並べ替え')) return 45;
    if (c.includes('空欄補充')) return 30;
    if (has(['長文読解', '構造的把握力', '模擬テスト'], c)) return 90;
    if (c.startsWith('推論') || c === '席決め・塗り分け') return 90;
    if (c === '集合' && has(['3つ', '3種類', '３つ', '３種類'], text)) return 90;
    if (c === '表の解釈' && q.complexTable) return 90;
    if (FAST.has(c)) return 40;
    return 60;
  }

  // ---------- book_learning.py の public() ----------
  const solved = (a) => [...CORRECT_LABELS, '理解した'].includes(a.understanding);
  function latest(attempts) {
    const sorted = [...attempts].sort((a, b) => {
      const x = a.at.slice(0, 19), y = b.at.slice(0, 19);
      return x < y ? -1 : x > y ? 1 : (a.excelRow ?? 1e6) - (b.excelRow ?? 1e6);
    });
    const out = {};
    for (const a of sorted) out[a.questionId] = a;
    return out;
  }
  const visibleAttempts = () => state.attempts.filter((a) => a.questionId in questions && !a.excelRow);

  function publicState() {
    const s = clone(state);
    s.attempts = [...visibleAttempts(), ...extraAttempts()];
    delete s.books;
    const bookIds = Object.keys(registry()), opened = bookIds.filter((id) => extras[id]);
    const last = latest([...legacy, ...visibleAttempts()]);
    const scope = original.filter(inScope);
    for (const m of s.materials) {
      if (m.id === 'book-spi3') Object.assign(m, {
        questionCount: scope.length, importStatus: '問題を登録済み',
        understood: Object.values(last).filter((a) => solved(a) && inScope(questions[a.questionId])).length, total: scope.length,
      });
      else if (registry()[m.id]) {
        const info = extraInfo(m.id);
        Object.assign(m, { questionCount: info.questionCount, importStatus: '問題を登録済み' });
        if (info.loaded) Object.assign(m, { understood: info.stats.green, total: info.questionCount });
      }
    }
    const C = window.STUDIARD_CURRICULUM || { lessons: {}, fermi: [] };
    return {
      state: s, sync: computeSync(), legacyCount: legacy.length, externalAttempts: legacy,
      workbook: 'Googleドライブ / Studiard / 学習実績.xlsx', questionCount: scope.length,
      excludedChapters: [...excludedChapters(), ...bookIds.flatMap(excludedOf)],
      bookInfo: Object.fromEntries(bookIds.map((id) => [id, extraInfo(id)])), bookDates: Object.fromEntries([BOOK, ...bookIds].map((id) => [id, dateInfo(id)])), bookPlans: Object.fromEntries(opened.map((id) => [id, extraPlanDays(id)])),
      paperCount: original.filter(isPaper).length,
      categories: [...new Set(original.map((q) => q.category))].sort(),
      questions: [...original, ...opened.flatMap((id) => extras[id].list)].map((q) => Object.fromEntries(['id', 'bookId', 'category', 'kind', 'page', 'source', 'eligibility', 'groupId', 'number', 'commonId'].map((k) => [k, q[k] ?? null]))),
      lessons: C.lessons, fermi: C.fermi,
      schedule: [...activeSchedule(), ...opened.flatMap((id) => extraRows(id))], planningWorkbook: 'Googleドライブ / Studiard / 学習計画.xlsx', bookMode: true,
    };
  }

  // ---------- 小さな道具（server.py と同じ動き） ----------
  class Bad extends Error {}       // Python の ValueError など → 400
  class Conflict extends Error {}  // → 409（画面は最新の状態を読み直す）
  const UNDERSTANDING = ['すぐにわかった', '時間をかければわかった', '説明を聞けばわかった', '説明があってもわからなかった'];
  const MISTAKES = ['', '計算ミス', '時間が足りなかった', '全然わからなかった'];
  const uuid = () => crypto.randomUUID();
  // datetime.now(JST).isoformat(timespec='seconds') → '2026-11-20T01:30:00+09:00'
  const now = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 19) + '+09:00';
  const todayJst = () => now().slice(0, 10);
  const plen = (s) => [...s].length;
  function clean(v, n = 2000) {
    if (typeof v !== 'string' || plen(v) > n) throw new Bad('入力が長すぎるか、形式が正しくありません。');
    return v.trim();
  }
  const key = (obj, k) => { if (obj == null || !(k in obj)) throw new Bad(`'${k}'`); return obj[k]; };
  function pyInt(v) {
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Bad('cannot convert float to integer'); return Math.trunc(v); }
    if (typeof v === 'string' && /^\s*[-+]?\d+(_\d+)*\s*$/.test(v)) return parseInt(v.replace(/_/g, ''), 10);
    throw new Bad(`invalid literal for int() with base 10: '${v}'`);
  }
  // Python の round()（ちょうど .5 のときは偶数へ）
  const pyRound = (x) => { const r = Math.round(x); return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r; };

  // 採点：server.py の norm / matches（分数・小数・記号の並び順の違いを同じ答えとみなす）
  const norm = (s) => String(s).normalize('NFKC').trim().toUpperCase().replaceAll(' ', '').replaceAll(',', '');
  // Mac版の Python 3.10 の Fraction と同じ書き方だけを数として認める（1_000 のような区切りは認めない）
  const FRACTION = /^\s*([-+]?)(?=\d|\.\d)(\d*)(?:(?:\/(\d+))?|(?:\.(\d*))?(?:E([-+]?\d+))?)\s*$/i;
  function fraction(s) {
    const m = FRACTION.exec(s);
    if (!m) return null;
    const digits = (x) => BigInt((x || '0').replace(/_/g, '') || '0');
    let n = digits(m[2]), d = 1n;
    if (m[3] !== undefined) { d = digits(m[3]); if (d === 0n) return null; }
    else {
      if (m[4] !== undefined) { const scale = 10n ** BigInt(m[4].replace(/_/g, '').length); n = n * scale + digits(m[4]); d *= scale; }
      if (m[5] !== undefined) {
        const e = Number(m[5].replace(/_/g, ''));
        if (Math.abs(e) > 400) return null;
        if (e >= 0) n *= 10n ** BigInt(e); else d *= 10n ** BigInt(-e);
      }
    }
    return { n: m[1] === '-' ? -n : n, d };
  }
  function matches(a, b) {
    const A = norm(a), B = norm(b);
    if (A === B) return true;
    if (/^[A-Z]+$/.test(B) && /^[A-Z]+$/.test(A)) return [...new Set(A)].sort().join('') === [...new Set(B)].sort().join('');
    const x = fraction(A), y = fraction(B);
    return !!x && !!y && x.n * y.d === y.n * x.d;
  }

  // timing.py
  function elapsedMs(body) {
    const value = 'elapsedMs' in body ? body.elapsedMs : Number(body.seconds ?? 0) * 1000;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 86_400_000) throw new Bad('解答時間を確認してください。');
    return pyRound(value);
  }
  const correctLabel = (elapsed, target) => (elapsed <= target * 1000 ? '解けた' : '時間はかかったが解けた');

  // ---------- 保存（ドライブの state.json） ----------
  let chain = Promise.resolve();
  function withLock(fn) { const p = chain.then(fn); chain = p.catch(() => {}); return p; }

  // ---- 自動保存：変更はまずこの端末に保存し、すぐ画面を進める。ドライブへは裏で送る ----
  let pendingChanges = 0;   // まだドライブに送れていない変更の数
  let flushing = false, flushTimer = null, retryMs = 2000;
  let saveError = '', lastSavedAt = null;
  let excelState = 'idle', excelMessage = '';
  const listeners = new Set();

  // 画面上の帯に出す状態（「保存済み」「保存中」「未保存」と、Excelへの反映）
  function computeSync() {
    if (source?.kind === 'local') return { state: excelState === 'error' ? 'error' : 'synced', message: excelState === 'error' ? excelMessage : '開発用：保存はこの画面の中だけ（ファイルは変更しません）', at: lastSavedAt };
    if (pendingChanges > 0) {
      return saveError
        ? { state: 'error', message: `未保存 ${pendingChanges}件（自動で再試行中：${saveError}）`, at: lastSavedAt }
        : { state: 'pending', message: '保存中…', at: lastSavedAt };
    }
    if (excelState === 'error') return { state: 'error', message: '✓ 保存済み（Excel：' + excelMessage + '）', at: lastSavedAt };
    if (excelState === 'running') return { state: 'pending', message: '✓ 保存済み・Excelへ反映中…', at: lastSavedAt };
    const bookError = Object.values(bookExcelErrors)[0];
    if (bookError) return { state: 'error', message: '✓ 保存済み（' + bookError + '）', at: lastSavedAt };
    return { state: 'synced', message: '✓ 保存済み', at: lastSavedAt };
  }
  function notify() {
    const info = computeSync();
    try { data.sync = info; syncStatus(); } catch {}
    for (const fn of listeners) { try { fn(info, pendingChanges); } catch {} }
  }

  function markDirty(n = 1) {
    if (source.kind === 'local') return;
    pendingChanges += n;
    kv.set('localState', { setupId: source.setupId, pending: pendingChanges, state: clone(state), at: Date.now() });
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, 300);
    notify();
  }

  // 本ごとの予定は、あとから組み直したほう（fitAt が新しいほう）を使う。同じなら b。日ごとのメモは両方を残す
  function mergeBooks(a = {}, b = {}) {
    const out = { ...a, ...b };
    for (const id of Object.keys(b)) if (a[id]) out[id] = { ...((a[id].fitAt || '') > (b[id].fitAt || '') ? a[id] : b[id]), days: { ...(a[id].days || {}), ...(b[id].days || {}) } };
    return out;
  }
  // 期限は新しく決めたほう、開始日は早いほうを使う
  function mergeDates(out, a, b) {
    if (a.deadlines || b.deadlines) {
      out.deadlines = { ...(a.deadlines || {}) };
      for (const [id, d] of Object.entries(b.deadlines || {})) if (!out.deadlines[id] || d.at >= out.deadlines[id].at) out.deadlines[id] = d;
    }
    if (a.starts || b.starts) {
      out.starts = { ...(a.starts || {}) };
      for (const [id, d] of Object.entries(b.starts || {})) if (!out.starts[id] || d < out.starts[id]) out.starts[id] = d;
    }
  }

  // 別の端末で同時に更新されていたときは、両方の記録を合わせる（記録は消さない）
  function mergeStates(base, mine) {
    const out = clone(mine);
    const union = (a = [], b = []) => {
      const ids = new Map(a.map((x) => [x.id, x]));
      const merged = a.map((x) => { const y = b.find((z) => z.id === x.id); return y ? (y.excelRow ? y : x.excelRow ? x : y) : x; });
      for (const y of b) if (!ids.has(y.id)) merged.push(y);
      return merged;
    };
    out.attempts = union(base.attempts, mine.attempts);
    out.sessions = union(base.sessions, mine.sessions);
    out.changes = union(base.changes, mine.changes);
    out.bookmarks = { ...(base.bookmarks || {}), ...(mine.bookmarks || {}) };
    out.practiceTiming = {
      chapters: { ...(base.practiceTiming?.chapters || {}), ...(mine.practiceTiming?.chapters || {}) },
      questions: { ...(base.practiceTiming?.questions || {}), ...(mine.practiceTiming?.questions || {}) },
    };
    if (base.books || mine.books) out.books = mergeBooks(base.books, mine.books);
    mergeDates(out, base, mine);
    if (base.reports || mine.reports) out.reports = union(base.reports, mine.reports);
    const inMine = new Set((mine.materials || []).map((m) => m.id));
    out.materials = [...(mine.materials || []), ...(base.materials || []).filter((m) => !inMine.has(m.id))];
    out.revision = Math.max(base.revision || 0, mine.revision || 0) + 1;
    return out;
  }

  // 開き直したとき：ドライブの内容を正として、この端末にだけ残っていた記録を足す
  function recoverInto(drive, local, afterMigration) {
    const out = clone(drive);
    for (const key of ['attempts', 'sessions', 'changes', 'reports']) {
      if (!local[key]) continue;
      const ids = new Set((out[key] || []).map((x) => x.id));
      for (const x of local[key] || []) {
        if (ids.has(x.id)) continue;
        const y = { ...x };
        if (afterMigration) delete y.excelRow; // 移行で Excel が置き換わったので、書き足し直す
        (out[key] ||= []).push(y);
      }
    }
    for (const [k, v] of Object.entries(local.bookmarks || {})) if (!(k in (out.bookmarks ||= {}))) out.bookmarks[k] = v;
    if (local.books) out.books = mergeBooks(local.books, out.books);
    mergeDates(out, drive, local);
    out.revision = Math.max(drive.revision || 0, local.revision || 0) + 1;
    return out;
  }

  let stopSaving = false; // 移行が行われたあとは、古い内容で上書きしない
  async function flush() {
    if (stopSaving) return;
    if (source.kind === 'local' || flushing || pendingChanges === 0) return;
    flushing = true;
    const sending = pendingChanges;
    const id = source.setup.files['state.json'];
    try {
      const m = await SakuraDrive.meta(id);
      if (m.md5Checksum !== stateMd5) {
        const fresh = await readState();
        if (stateWrapper.source === 'migration') {
          stopSaving = true;
          saveError = '移行が行われました。ページを再読み込みしてください（この端末の記録は再読み込み後に合わせて保存します）';
          return;
        }
        state = mergeStates(fresh, state);
        buildPlan();
      }
      const body = JSON.stringify({ format: 'studiard-state', version: 1, savedAt: now(), source: 'browser', state });
      const res = await SakuraDrive.upload({ fileId: id, data: body, mimeType: 'application/json' });
      stateMd5 = res.md5Checksum || (await SakuraDrive.meta(id)).md5Checksum;
      rememberFile('state.json', stateMd5, body);
      pendingChanges = Math.max(0, pendingChanges - sending);
      saveError = '';
      retryMs = 2000;
      lastSavedAt = nowIso();
      if (pendingChanges === 0) kv.set('localState', { setupId: source.setupId, pending: 0, at: Date.now() });
    } catch (e) {
      saveError = e.status === 401 ? 'ログインし直してください' : /ネット/.test(e.message) ? 'ネットに接続できません' : '保存できませんでした';
      clearTimeout(flushTimer);
      flushTimer = setTimeout(flush, retryMs);
      retryMs = Math.min(retryMs * 2, 60000);
    } finally {
      flushing = false;
      if (pendingChanges > 0 && !saveError && !stopSaving) { clearTimeout(flushTimer); flushTimer = setTimeout(flush, 300); }
      notify();
    }
  }
  // 「今すぐ保存」：送りきるまで待つ
  async function saveNow() {
    retryMs = 2000; saveError = '';
    for (let i = 0; i < 20 && pendingChanges > 0; i++) {
      if (!flushing) await flush(); else await new Promise((r) => setTimeout(r, 300));
      if (saveError) break;
    }
    return pendingChanges;
  }

  // server.py の mutate()：画面の版を確かめて変更する。失敗したら元に戻す。保存は裏で行う。
  function mutate(body, fn) {
    return withLock(async () => {
      if (body.revision !== state.revision) throw new Conflict('別の操作で更新されました。画面を更新してもう一度お試しください。');
      const previous = clone(state);
      try {
        await fn();
        state.revision += 1;
      } catch (e) {
        state = previous;
        throw e;
      }
      markDirty();
      scheduleExcel();
      return publicState();
    });
  }

  // ---------- Excel への書き込み（book_learning.py sync_excel） ----------
  const SUMMARY_FORMULA = `COUNTIF('史上最強SPI3'!E6:E671,"着手")/COUNTA('史上最強SPI3'!A6:A671)`;
  // '2026-11-20T01:30:00+09:00' → Excel のシリアル値（日本時間のまま）
  // Python の (datetime - datetime(1899,12,30)).total_seconds() / 86400 と同じ計算
  function serial(at) {
    const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.(\d{1,6}))?/.exec(at);
    const days = (Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86400000;
    const us = Number((m[7] || '').padEnd(6, '0'));
    return ((days * 86400 + (+m[4]) * 3600 + (+m[5]) * 60 + (+m[6])) * 1e6 + us) / 1e6 / 86400;
  }
  let excelTimer = null;
  let lastExcel = null; // 開発用モードの確認用（書き込んだはずの中身）

  let excelRunning = false, excelAgain = false;
  function scheduleExcel(ms = 2000) {
    clearTimeout(excelTimer);
    excelTimer = setTimeout(() => syncExcel().catch((e) => console.warn('Excelへの反映に失敗', e)), ms);
  }

  // ドライブの「バックアップ」フォルダ（1日1回、書き換える前の Excel を残す）
  async function backupOnce(name, label) {
    const folder = await SakuraDrive.folder('バックアップ', source.setup.folders.root);
    const fname = `${name.replace(/\.xlsx$/, '')}_${label}.xlsx`;
    if (await SakuraDrive.find(fname, folder.id)) return;
    await SakuraDrive.copy(source.setup.files[name], fname, folder.id);
  }
  const stamp = (withTime) => { const t = now(); return t.slice(0, 10).replaceAll('-', '') + (withTime ? '-' + t.slice(11, 19).replaceAll(':', '') : ''); };

  // Excel への書き込みは時間がかかるので、問題を解く操作は止めずに裏で行う
  async function syncExcel() {
    if (excelRunning) { excelAgain = true; return; }
    const pendingRows = visibleAttempts().map((a) => ({ ...a }));
    if (!pendingRows.length && !summaryNeedsUpdate) { if (excelState !== 'error') { excelState = 'idle'; notify(); } return; }
    excelRunning = true;
    excelState = 'running'; notify();
    try {
      if (source.kind === 'drive' && (await md5Of('学習実績.xlsx')) !== resultsMd5) {
        throw new Bad('Excelが更新されています。「Excelを再読込」で取り込んでください。');
      }
      if (lastRow + pendingRows.length > 3005) throw new Bad('学習履歴が3,000件に達しました。Excelの履歴行を拡張してください。');
      const attempts = clone(legacy);
      const payload = { '学習履歴': {}, '史上最強SPI3': {}, '全体の学習実績': {} };
      const cols = (start) => (j) => String.fromCharCode(start + j);
      pendingRows.forEach((a, k) => {
        const i = lastRow + 1 + k;
        attempts.push({ ...a, excelRow: i });
        [i - 5, '史上最強SPI3', a.questionId, serial(a.at), a.understanding, a.note ?? '', a.planId ?? '', 1, '記録済み']
          .forEach((v, j) => { payload['学習履歴'][`${cols(65)(j)}${i}`] = v; });
      });
      const last = latest(attempts);
      original.forEach((q, k) => {
        const r = 6 + k, a = last[q.id], count = attempts.filter((x) => x.questionId === q.id).length;
        [a ? '着手' : '未着手', a ? serial(a.at) : '', a ? a.understanding : '', count, a ? a.note ?? '' : '', a ? a.excelRow - 5 : 0, a ? serial(a.at) : 0]
          .forEach((v, j) => { payload['史上最強SPI3'][`${cols(69)(j)}${r}`] = v; });
      });
      Object.assign(payload['全体の学習実績'], {
        A2: '本ごとの着手率', A3: '着手した問題数 ÷ 登録済み全666問。理解度は各問題の最新結果で確認できます。',
        B5: '着手した割合', B6: Object.keys(last).length / original.length,
      });
      const next = await StudiardExcel.patchTracking(resultsBuf, payload, { '全体の学習実績': { B6: SUMMARY_FORMULA } });
      if (source.kind === 'drive') {
        await backupOnce('学習実績.xlsx', stamp(false));
        if ((await md5Of('学習実績.xlsx')) !== resultsMd5) throw new Bad('保存中にExcelが変更されました。再読込してください。');
        const res = await SakuraDrive.upload({ fileId: source.setup.files['学習実績.xlsx'], data: new Blob([next]), mimeType: StudiardExcel.XLSX_MIME });
        resultsMd5 = res.md5Checksum || (await md5Of('学習実績.xlsx'));
        rememberFile('学習実績.xlsx', resultsMd5, next);
      } else lastExcel = next;
      const rowOf = new Map(pendingRows.map((a, k) => [a.id, lastRow + 1 + k]));
      for (const a of state.attempts) if (rowOf.has(a.id) && !a.excelRow) a.excelRow = rowOf.get(a.id);
      useResults(next);
      markDirty();
      excelState = 'idle'; excelMessage = '';
    } catch (e) {
      excelState = 'error'; excelMessage = e.message;
    } finally {
      excelRunning = false;
      notify();
      if (excelAgain) { excelAgain = false; scheduleExcel(500); }
    }
  }

  // しおり.xlsx（bookmarks.py export）：しおりを変えるたびに書き出す閲覧用ファイル
  async function exportBookmarks() {
    // 開いていない本のしおりも、章やページを書き出せるように読み込んでおく
    for (const id of new Set(Object.keys(state.bookmarks || {}).map(extraIdOf).filter(Boolean))) if (!extras[id]) await withLock(() => openExtra(id)).catch(() => {});
    const lastBy = {};
    for (const a of [...legacy, ...state.attempts.filter((a) => !a.excelRow)].sort((x, y) => (String(x.at ?? '') < String(y.at ?? '') ? -1 : String(x.at ?? '') > String(y.at ?? '') ? 1 : 0))) lastBy[a.questionId] = a;
    const rows = Object.entries(state.bookmarks || {}).map(([qid, b]) => {
      const q = Q(qid) || {}, a = lastBy[qid];
      return [qid, q.groupId ?? '', String(q.number || ''), q.category ?? '', q.page ?? '', String(b.at ?? '').slice(0, 10), b.note ?? '',
        a ? a.understanding ?? '' : '未着手', a ? String(a.at ?? '').slice(0, 16).replace('T', ' ') : ''];
    });
    const key = (r) => String(r[4]).padStart(4, '0') + '\u0000' + r[0];
    rows.sort((x, y) => (key(x) < key(y) ? -1 : key(x) > key(y) ? 1 : 0));
    const bytes = await StudiardExcel.buildBookmarks(rows);
    if (source.kind === 'local') { lastExcel = bytes; return; }
    const id = source.setup.files['しおり.xlsx'];
    const res = await SakuraDrive.upload({ name: 'しおり.xlsx', parentId: source.setup.folders.root, fileId: id, data: new Blob([bytes]), mimeType: StudiardExcel.XLSX_MIME });
    if (!id) await saveSetup((s) => { s.files['しおり.xlsx'] = res.id; });
  }

  // ---------- 計画変更（replan.py） ----------
  const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  function attemptDay(at) {
    const s = String(at);
    if (/(Z|[+-]\d\d:?\d\d)$/.test(s)) return new Date(Date.parse(s) + 9 * 3600000).toISOString().slice(0, 10);
    return s.slice(0, 10);
  }
  // Python の json.dumps(..., ensure_ascii=False, sort_keys=True) と同じ文字列
  const pyDumps = (v) => Array.isArray(v) ? '[' + v.map(pyDumps).join(', ') + ']'
    : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ': ' + pyDumps(v[k])).join(', ') + '}'
    : JSON.stringify(v ?? null);
  async function sha1(text) {
    const buf = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  // 期限に合わせて組み直す：残っている問題 ÷ 今日から期限までの日数。
  // 順番は変えない。同じ文章の設問は同じ日に、同じ問題の復習はできるだけ別の日に入れる。
  // rows: [{ id, questionId, day, kind }]（残っているものだけ・順番どおり）→ Map(id → 日)
  function unitsOf(rows) {
    const units = [];
    for (const p of rows) {
      const g = Q(p.questionId)?.groupId, last = units.at(-1);
      if (g && last && last.g === g && last.kind === p.kind && last.day === p.day && !last.rows.some((x) => x.questionId === p.questionId)) last.rows.push(p);
      else units.push({ g, kind: p.kind, day: p.day, rows: [p] });
    }
    return units;
  }
  // 足す問題 b を、今の予定 a の順番を変えずに、まんべんなく混ぜる
  function weave(a, b) {
    const at = (list) => list.map((u, i) => [(i + 0.5) / list.length, u]);
    return [...at(unitsOf(a)), ...at(unitsOf(b))].sort((x, y) => x[0] - y[0]).flatMap((x) => x[1].rows);
  }
  function fitDays(rows, from, deadline) {
    const out = new Map(), days = Math.max(1, daysBetween(from, deadline) + 1);
    let queue = unitsOf(rows), placed = 0;
    for (let k = 0; k < days && queue.length; k++) {
      const target = Math.round((rows.length * (k + 1)) / days), used = new Set(), later = [];
      let full = false;
      queue.forEach((u) => {
        full ||= k < days - 1 && placed + u.rows.length / 2 > target;
        if (full || (k < days - 1 && u.rows.some((p) => used.has(p.questionId)))) later.push(u);
        else { for (const p of u.rows) out.set(p.id, addDays(from, k)); placed += u.rows.length; }
        for (const p of u.rows) used.add(p.questionId);
      });
      queue = later;
    }
    return out;
  }
  const doneChecker = (attempts) => {
    const planDone = new Set(attempts.map((a) => a.planId).filter(Boolean));
    const solvedOn = new Set(attempts.filter((a) => a.at).map((a) => a.questionId + '|' + attemptDay(a.at)));
    return (p) => planDone.has(p.id) || solvedOn.has(p.questionId + '|' + p.day);
  };
  function checkDeadline(day, today) {
    if (typeof day !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(day) || Number.isNaN(Date.parse(day)) || addDays(day, 0) !== day) throw new Bad('期限の日付を選んでください。');
    if (day < today) throw new Bad('期限は、今日か、今日より後の日付を選んでください。');
    if (daysBetween(today, day) > 730) throw new Bad('期限は、2年以内の日付を選んでください。');
    return day;
  }
  // 組み直しの結果を、確認画面に出す形にまとめる
  async function fitResult(before, after, info) {
    const old = new Map(before.map((p) => [p.id, p]));
    const moves = after.filter((p) => old.has(p.id) && old.get(p.id).day !== p.day).map((p) => ({ id: p.id, questionId: p.questionId, kind: p.kind, before: old.get(p.id).day, after: p.day }));
    const daysLeft = daysBetween(info.from, info.deadline) + 1;
    const signature = await sha1(pyDumps([info.today, info.deadline, info.remaining, after.map((p) => [p.id, p.day])]));
    return { ...info, moves, daysLeft, perDay: Math.ceil(info.remaining / daysLeft), signature, ...replanSummarize(before, after) };
  }

  function replanSummarize(rowsBefore, rowsAfter) {
    const count = (rows) => {
      const out = {};
      for (const p of rows) { const c = (out[p.day] ||= { fresh: 0, review: 0 }); c[p.kind === '初回' ? 'fresh' : 'review'] += 1; }
      return out;
    };
    const before = count(rowsBefore), after = count(rowsAfter), zero = { fresh: 0, review: 0 };
    const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().filter((d) => !same(before[d], after[d])).map((d) => ({ day: d, before: before[d] || zero, after: after[d] || zero }));
    const last = (o) => Object.keys(o).sort().at(-1) || null;
    return { days: changed, lastBefore: last(before), lastAfter: last(after) };
  }

  // SPI で、選んだ章なのに学習計画.xlsx に無かった問題は、「1回解き、間違えた問題だけ復習」の形で足す。
  // 予定の番号は、初回が 問題ID-P1、復習が 問題ID-R1, R2…（もとからある予定は 問題ID-01 など）
  const isAdded = (p) => p.id === `${p.questionId}-P1`;
  // 残っている予定と、まだ予定に無い問題（missing）、復習が要る問題（wrong）
  function spiLeft() {
    const attempts = spiAttempts(), done = doneChecker(attempts), last = latest(attempts), first = {};
    for (const a of attempts) { const d = attemptDay(a.at); if (!first[a.questionId] || d < first[a.questionId]) first[a.questionId] = d; }
    const active = activeSchedule(), has = new Set(schedule.map((p) => p.questionId));
    // 足した問題を予定とは別に解いたときは、終わったものとして数える
    const rest = active.filter((p) => !done(p) && !(isAdded(p) && first[p.questionId])), waiting = new Set(rest.map((p) => p.questionId));
    const missing = original.filter((q) => (q.bookId || BOOK) === BOOK && String(q.id).startsWith('SPI3-') && inScope(q) && !has.has(q.id) && !first[q.id]);
    const wrong = active.filter((p) => isAdded(p) && last[p.questionId] && !solved(last[p.questionId]) && !waiting.has(p.questionId)).map((p) => p.questionId);
    const solvedElsewhere = active.filter((p) => isAdded(p) && !done(p) && first[p.questionId]);
    return { active, rest, missing, wrong, solvedElsewhere, first, last };
  }
  const spiRow = (id, q, kind, day) => ({ id, questionId: q, category: questions[q].category, kind, day, target: '理解した', deadline: day, origDay: '' });
  function spiReview(qid, day) {
    const ids = new Set([...schedule.map((p) => p.id), ...spiAttempts().map((a) => a.planId)]);
    let n = 1;
    while (ids.has(`${qid}-R${n}`)) n++;
    return spiRow(`${qid}-R${n}`, qid, '復習', day);
  }

  // SPI：最新の学習計画.xlsx を読み直してから計算し、確認済みの内容と同じなら書き込む
  async function replan({ deadline, signature: applySignature } = {}, today = todayJst()) {
    if (source.kind === 'drive') planBuf = await readFile('学習計画.xlsx', 'buffer');
    const book = readBook(planBuf);
    refreshPlan(book);
    // 外した章の予定は、組み直しでも動かさない
    const end = checkDeadline(deadline ?? deadlineOf(BOOK), today), { active, rest, missing, wrong, solvedElsewhere, first } = spiLeft();
    const ordered = rest.map((p, i) => [p, i]).sort((x, y) => (x[0].day < y[0].day ? -1 : x[0].day > y[0].day ? 1 : x[1] - y[1])).map((x) => x[0]);
    const added = [...missing.map((q) => spiRow(`${q.id}-P1`, q.id, '初回', '')), ...wrong.map((q) => spiReview(q, ''))];
    const all = weave(ordered, added), to = fitDays(all, today, end);
    for (const p of solvedElsewhere) to.set(p.id, first[p.questionId]);
    for (const p of added) p.day = p.deadline = to.get(p.id);
    const result = await fitResult(active, [...active.map((p) => ({ ...p, day: to.get(p.id) ?? p.day })), ...added], { today, from: today, deadline: end, remaining: all.length });
    if (applySignature === undefined) return result;
    if (applySignature !== result.signature) throw new Bad('予定が変わりました。もう一度、期限と問題数を確認してください。');
    if (result.moves.length || added.length) await writePlan(book, result.moves, added, async () => {
      const folder = await SakuraDrive.folder('バックアップ', source.setup.folders.root);
      await SakuraDrive.copy(source.setup.files['学習計画.xlsx'], `学習計画_計画変更前_${stamp(true)}.xlsx`, folder.id);
    });
    return result;
  }

  // 学習計画.xlsx を書き換える。moves：日付を動かす予定、added：空いている行に足す予定、backup：書き換える前の控え
  async function writePlan(book, moved, added, backup) {
    const ws = book.Sheets[PLAN_SHEET];
    const moves = new Map(moved.map((m) => [m.id, m]));
    const header = val(ws.H5) !== '元の着手予定日' ? { ref: 'H5', styleFrom: 'G5', text: '元の着手予定日' } : null;
    const range = XLSX.utils.decode_range(ws['!ref']);
    const edits = [];
    let free = 6; // 最後に使っている行の次の行
    for (let r = 5; r <= range.e.r; r++) {
      const id = val(cellAt(ws, r, 0));
      if (id) free = r + 2;
      const m = moves.get(id);
      if (!m) continue;
      const n = r + 1, e = cellAt(ws, r, 4), g = cellAt(ws, r, 6), h = cellAt(ws, r, 7);
      const old = isDate(e) ? serialToIso(e.v).slice(0, 10) : null;
      if (!old || old !== m.before) throw new Bad('学習計画が変わったため反映できません。もう一度やり直してください。');
      const delta = daysBetween(old, m.after);
      const hEmpty = !h || h.v === undefined || h.v === null || h.v === '';
      edits.push({ e: `E${n}`, g: `G${n}`, h: `H${n}`, newE: daysBetween('1899-12-30', m.after), newG: isDate(g) ? g.v + delta : undefined, newH: hEmpty ? e.v : undefined });
    }
    if (edits.length !== moves.size) throw new Bad('学習計画の一部が見つかりません。もう一度やり直してください。');
    if (free + added.length - 1 > range.e.r + 1) throw new Bad('学習計画.xlsx の空いている行が足りません。');
    const rows = added.map((p, i) => ({ row: free + i, texts: { A: p.id, B: p.questionId, C: p.category, D: p.kind, F: p.target }, day: daysBetween('1899-12-30', p.day) }));
    const next = await StudiardExcel.patchPlan(planBuf, PLAN_SHEET, edits, header, rows);
    // 書いた結果を読み直して、足した分だけ増えているかを確かめてから保存する
    const check = readBook(next), used = (wb) => { const w = wb.Sheets[PLAN_SHEET], ids = []; for (let r = 5; r <= XLSX.utils.decode_range(w['!ref']).e.r; r++) { const id = val(cellAt(w, r, 0)); if (id) ids.push(id); } return ids; };
    if (JSON.stringify(used(check)) !== JSON.stringify([...used(book), ...added.map((p) => p.id)])) throw new Bad('学習計画.xlsx を正しく書き換えられなかったため、保存しませんでした。');
    if (source.kind === 'drive') {
      await backup();
      const up = await SakuraDrive.upload({ fileId: source.setup.files['学習計画.xlsx'], data: new Blob([next]), mimeType: StudiardExcel.XLSX_MIME });
      if (up.md5Checksum) await rememberFile('学習計画.xlsx', up.md5Checksum, next);
    } else lastExcel = next;
    planBuf = next;
    refreshPlan(check);
  }

  // アプリを開いたとき：前の日までに間違えた「足した問題」を、期限までの日のうち予定が少ない日に復習として足す
  async function addSpiReviews(today = todayJst()) {
    const due = () => { const { wrong, last } = spiLeft(); return wrong.filter((q) => attemptDay(last[q].at) < today); };
    const end = deadlineOf(BOOK);
    if (!end || today > end || !due().length) return 0;
    if (source.kind === 'drive') planBuf = await readFile('学習計画.xlsx', 'buffer');
    const book = readBook(planBuf);
    refreshPlan(book);
    const load = Object.fromEntries(dayRange(today, end).map((d) => [d, 0])), added = [];
    for (const p of activeSchedule()) if (p.day in load) load[p.day]++;
    for (const q of due()) {
      const day = Object.keys(load).reduce((a, b) => (load[b] < load[a] ? b : a));
      added.push(spiReview(q, day));
      load[day]++;
    }
    if (added.length) await writePlan(book, [], added, () => backupOnce('学習計画.xlsx', today.replaceAll('-', '')));
    return added.length;
  }

  // ---------- 追加した本（SPI 以外） ----------
  // ・本の一覧は setup.json の books（{ 本のID: { title, shortTitle, file, cover, prefix, questionCount, chapters, plan } }）。
  // ・問題は本ごとのファイル（book-〇〇.json）にあり、その本を開いたときだけ読み込む。
  // ・予定と日ごとのメモは state.books[本のID]（{ schedule, days, reviewFrozen }）に分けて保存する。SPI の予定・Excel には触らない。
  // ・解答記録は state.attempts に一緒に入る（問題IDの頭文字 prefix で、どの本の記録か分かる）。
  const extras = {}; // 読み込んだ本：id → { list, byId }
  const registry = () => source?.setup?.books || {};
  const extraIdOf = (qid) => Object.keys(registry()).find((id) => String(qid).startsWith(registry()[id].prefix)) || null;
  const Q = (id) => questions[id] || extras[extraIdOf(id)]?.byId[id];
  const bookState = (id) => { state.books ||= {}; const s = (state.books[id] ||= {}); s.schedule ||= []; s.days ||= {}; return s; };
  const excludedOf = (id) => { const x = state?.settings?.excludedChapters?.[id]; return Array.isArray(x) ? x : []; };
  const extraAttempts = (id) => state.attempts.filter((a) => (id ? String(a.questionId).startsWith(registry()[id].prefix) : extraIdOf(a.questionId) in extras));
  const dayRange = (a, b) => { const out = []; for (let d = a; d <= b; d = addDays(d, 1)) out.push(d); return out; };
  const maxDay = (a, b) => (a > b ? a : b);
  // 順番を保ったまま、日ごとの数がなるべく同じになるように割り振る。
  // 同じ文章の設問（groupId が同じで続いているもの）は、ひとまとまりにして同じ日に入れる。
  const spread = (items, days) => {
    const group = (i) => Q(items[i])?.groupId, out = [];
    for (let i = 0, end; i < items.length; i = end) {
      end = i + 1;
      while (end < items.length && group(i) && group(end) === group(i)) end++;
      const day = days[Math.floor((((i + end - 1) / 2) * days.length) / items.length)];
      for (let k = i; k < end; k++) out.push([items[k], day]);
    }
    return out;
  };
  const rowDone = (r, attempts) => attempts.some((a) => a.planId === r.id || (a.questionId === r.q && attemptDay(a.at) === r.d));

  function extraChapterOf(id) {
    const map = {};
    for (const c of registry()[id].chapters || []) map[c.name] = c.total;
    return map;
  }

  // 予定を作る：まだ予定に無い問題があれば、終わっていない問題と合わせて、残りの日に割り振り直す。
  // 最後の復習期間に入ったら、その時点で間違えている問題を復習の予定として固定する。変わったら true。
  function ensureExtraPlan(id) {
    const plan = registry()[id].plan;
    if (!plan || !extras[id]) return false;
    const s = bookState(id), today = todayJst(), attempts = extraAttempts(id);
    if (s.fitAt) return keepFitted(id, today); // 期限に合わせて組み直した本
    let changed = false;
    const have = new Set(s.schedule.filter((r) => r.k === '初回').map((r) => r.q));
    const rank = (q) => (q.kind === '模擬テスト' ? 1 : 0);
    const missing = extras[id].list.filter((q) => !have.has(q.id));
    if (missing.length) {
      const from = maxDay(plan.start, today);
      const keep = s.schedule.filter((r) => r.k !== '初回' || r.d < from || rowDone(r, attempts));
      const kept = new Set(keep.filter((r) => r.k === '初回').map((r) => r.q));
      const rest = extras[id].list.filter((q) => !kept.has(q.id)).map((q, i) => [q, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0].id);
      const last = from <= plan.newEnd ? plan.newEnd : maxDay(from, plan.reviewEnd);
      s.schedule = [...keep, ...spread(rest, dayRange(from, last)).map(([q, d]) => ({ id: `${q}-P1`, q, d, k: '初回' }))];
      changed = true;
    }
    const reviewStart = addDays(plan.newEnd, 1);
    if (!s.reviewFrozen && today >= reviewStart && today <= plan.reviewEnd) {
      s.schedule.push(...spread(wrongQuestions(id), dayRange(today, plan.reviewEnd)).map(([q, d]) => ({ id: `${q}-R1`, q, d, k: '復習' })));
      s.reviewFrozen = today;
      changed = true;
    }
    return changed;
  }
  function wrongQuestions(id) {
    const last = latest(extraAttempts(id));
    return extras[id].list.filter((q) => last[q.id] && !solved(last[q.id])).map((q) => q.id);
  }
  // 復習期間が始まるまでは、今の時点で間違えている問題を「仮の復習予定」として見せる（保存はしない）
  function previewReview(id) {
    const plan = registry()[id].plan, s = bookState(id);
    if (!plan || s.fitAt || s.reviewFrozen || !extras[id] || todayJst() > plan.newEnd) return [];
    return spread(wrongQuestions(id), dayRange(addDays(plan.newEnd, 1), plan.reviewEnd)).map(([q, d]) => ({ id: `${q}-R1`, q, d, k: '復習' }));
  }
  const fullRow = (r) => ({ id: r.id, questionId: r.q, category: Q(r.q)?.category || '', kind: r.k, day: r.d, target: '', deadline: r.d, origDay: r.o && r.o !== r.d ? r.o : '' });
  const extraInScope = (id) => (r) => !excludedOf(id).includes(Q(r.q)?.category);
  const extraRows = (id, preview = true) => (extras[id] ? [...bookState(id).schedule, ...(preview ? previewReview(id) : [])].filter((r) => r.q in extras[id].byId && extraInScope(id)(r)).map(fullRow) : []);
  function extraPlanDays(id) {
    const rows = extraRows(id), s = bookState(id);
    return [...new Set(rows.map((r) => r.day))].sort().map((day, i) => {
      const list = rows.filter((r) => r.day === day), fresh = list.filter((r) => r.kind === '初回').length, o = s.days[day] || {};
      return {
        day, i, week: Math.floor(i / 7), title: `新規${fresh}問・復習${list.length - fresh}問`, detail: '学習計画に基づく予定', minutes: 0,
        actualMinutes: o.actualMinutes ?? 0, status: o.status ?? '未着手', note: o.note ?? '', reviewCategory: '', reviewMinutes: 0,
      };
    });
  }
  // 本棚に出す数（本を開いていなくても、保存してある記録と予定から数える）
  function extraInfo(id) {
    const m = registry()[id], ex = excludedOf(id), today = todayJst(), attempts = extraAttempts(id);
    const chapters = extraChapterOf(id), total = Object.entries(chapters).reduce((n, [name, c]) => n + (ex.includes(name) ? 0 : c), 0);
    const last = Object.values(latest(attempts)).filter((a) => !ex.includes(a.category));
    const light = last.filter((a) => ['時間があれば解けた', '時間はかかったが解けた'].includes(a.understanding)).length;
    const green = last.filter(solved).length, red = last.length - green, pc = (n) => (total ? (100 * n) / total : 0);
    const rows = bookState(id).schedule, days = rows.map((r) => r.d).sort(), todays = rows.filter((r) => r.d === today);
    return {
      loaded: !!extras[id], plan: m.plan || null,
      chapters: Object.entries(chapters).map(([name, count]) => ({ name, total: count, started: Object.values(latest(attempts)).filter((a) => a.category === name).length })),
      questionCount: total, prefix: m.prefix, shortTitle: m.shortTitle || m.title,
      stats: { total, started: last.length, green, lightGreen: light, darkGreen: green - light, red, percent: pc(last.length), greenPercent: pc(green), darkGreenPercent: pc(green - light), lightGreenPercent: pc(light), redPercent: pc(red) },
      first: days[0] || m.plan?.start || '', last: m.plan ? maxDay(m.plan.reviewEnd, days.at(-1) || '') : days.at(-1) || '',
      today: todays.length, todayLeft: todays.filter((r) => !rowDone(r, attempts)).length,
      bookmarks: Object.keys(state.bookmarks || {}).filter((q) => String(q).startsWith(m.prefix)).length,
    };
  }

  async function openExtra(id) {
    const m = registry()[id];
    if (!m) throw new Bad('この本はまだ登録されていません。');
    if (!extras[id]) {
      const book = JSON.parse(await readFile(m.file));
      const list = Array.isArray(book) ? book : book.questions;
      for (const q of list) q.targetSeconds = targetSeconds(q, state.practiceTiming);
      extras[id] = { list, byId: Object.fromEntries(list.map((q) => [q.id, q])) };
      if (bookState(id).exported !== extraAttempts(id).length) scheduleBookExcel(id, 3000);
    }
    if (ensureExtraPlan(id)) markDirty();
    prefetchBook(id);
  }
  function prefetchBook(id) {
    const today = todayJst(), days = [...new Set(extraRows(id).map((r) => r.day))].sort().filter((d) => d >= today).slice(0, 2);
    for (const r of extraRows(id)) if (days.includes(r.day)) enqueue(imagesOf(Q(r.questionId)));
  }

  // 本棚に、登録済みの本を並べる（setup.json にあって、まだ本棚に無い本だけ足す）
  function addRegisteredBooks() {
    let added = 0;
    for (const [id, m] of Object.entries(registry())) {
      const old = state.materials.find((x) => x.id === id);
      if (!old) { state.materials.push({ id, title: m.title, cover: m.cover || '' }); added++; }
      else if (!old.cover && m.cover) { old.cover = m.cover; added++; }
    }
    if (added) markDirty();
  }

  // setup.json は、最新の内容を読み直してから必要なところだけ変えて保存する（ほかの画面での変更を消さない）
  async function saveSetup(change) {
    const fresh = JSON.parse(await SakuraDrive.readText(source.setupId));
    change(fresh);
    await SakuraDrive.upload({ fileId: source.setupId, data: JSON.stringify(fresh, null, 1), mimeType: 'application/json' });
    source.setup = fresh;
    await kv.set('setup', fresh);
  }

  // 学習実績_〇〇.xlsx：追加した本の記録。変わるたびに作り直す閲覧用のファイル
  const bookTimers = {}, bookExcelErrors = {};
  function scheduleBookExcel(id, ms = 4000) {
    clearTimeout(bookTimers[id]);
    bookTimers[id] = setTimeout(() => exportBook(id), ms);
  }
  async function buildBookExcel(id) {
    const { list, byId } = extras[id], attempts = extraAttempts(id).filter((a) => a.questionId in byId).sort((a, b) => (a.at < b.at ? -1 : 1));
    const last = latest(attempts), at = (a) => String(a?.at || '').slice(0, 16).replace('T', ' ');
    const chapters = [...new Set(list.map((q) => q.category))], ex = excludedOf(id);
    const pct = (n, t) => (t ? Math.round((1000 * n) / t) / 10 : 0);
    const summary = chapters.map((c) => {
      const qs = list.filter((q) => q.category === c), st = qs.filter((q) => last[q.id]), ok = st.filter((q) => solved(last[q.id]));
      return [c, qs.length, st.length, pct(st.length, qs.length), ok.length, st.length - ok.length, ex.includes(c) ? '外している' : '含める'];
    });
    const t = (k) => summary.reduce((n, r) => n + r[k], 0);
    summary.push(['合計', t(1), t(2), pct(t(2), t(1)), t(4), t(5), '']);
    return StudiardExcel.buildWorkbook([
      { name: '全体', header: ['章', '問題数', '着手', '着手率(%)', '解けた', '間違えた', '章の選択'], widths: [30, 10, 10, 12, 10, 10, 14], rows: summary },
      { name: '問題ごと', header: ['問題ID', '章', '種類', '番号', 'ページ', '状態', '最新の結果', '最終学習日時', '回数', 'メモ'], widths: [20, 26, 12, 8, 8, 10, 24, 18, 8, 40],
        rows: list.map((q) => { const a = last[q.id]; return [q.id, q.category, q.kind, String(q.number || ''), q.page, a ? '着手' : '未着手', a?.understanding || '', at(a), attempts.filter((x) => x.questionId === q.id).length, a?.note || '']; }) },
      { name: '学習履歴', header: ['番号', '学習日時', '問題ID', '章', '回答結果', '解答時間(秒)', 'メモ', '計画ID'], widths: [8, 18, 20, 26, 24, 14, 40, 22],
        rows: attempts.map((a, i) => [i + 1, at(a), a.questionId, a.category, a.understanding, Math.round(a.seconds || 0), a.note || '', a.planId || '']) },
      { name: '学習計画', header: ['日付', '問題ID', '章', '区分', '状態', '元の日付'], widths: [12, 20, 26, 10, 10, 12],
        rows: extraRows(id).sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)).map((r) => [r.day, r.questionId, r.category, r.kind, rowDone({ id: r.id, q: r.questionId, d: r.day }, attempts) ? '完了' : '', r.origDay]) },
    ]);
  }
  async function exportBook(id) {
    if (!extras[id]) return;
    const name = `学習実績_${registry()[id].shortTitle || registry()[id].title}.xlsx`, count = extraAttempts(id).length;
    try {
      const bytes = await buildBookExcel(id);
      if (source.kind === 'local') { lastExcel = bytes; return; }
      const fileId = source.setup.files[name];
      const res = await SakuraDrive.upload({ name, parentId: source.setup.folders.root, fileId, data: new Blob([bytes]), mimeType: StudiardExcel.XLSX_MIME });
      if (!fileId) await saveSetup((s) => { s.files[name] = res.id; });
      delete bookExcelErrors[id];
      if (bookState(id).exported !== count) { bookState(id).exported = count; markDirty(); }
    } catch (e) {
      bookExcelErrors[id] = `${name} に反映できませんでした（${e.message}）`;
      scheduleBookExcel(id, 60000);
    }
    notify();
  }

  // ---------- 開始日と期限 ----------
  // 期限は state.deadlines[本のID]（{ day, at }）、「この本を始める」を押した日は state.starts[本のID] に保存する。
  const spiAttempts = () => [...legacy, ...visibleAttempts()];
  const attemptsOf = (id) => (id === BOOK ? spiAttempts().filter((a) => String(a.questionId).startsWith('SPI3-')) : extraAttempts(id));
  function startOf(id) {
    const days = attemptsOf(id).filter((a) => a.at).map((a) => attemptDay(a.at));
    if (state.starts?.[id]) days.push(state.starts[id]);
    return days.sort()[0] || '';
  }
  function deadlineOf(id) {
    const set = state.deadlines?.[id]?.day;
    if (set) return set;
    const days = (id === BOOK ? activeSchedule().map((p) => p.day) : bookState(id).schedule.map((r) => r.d)).sort();
    return maxDay(days.at(-1) || '', (id !== BOOK && registry()[id]?.plan?.reviewEnd) || '');
  }
  // 残っている問題。SPI は予定に残っているもの（復習・定着確認も1問と数える）、追加した本は「まだ解いていない＋間違えたまま」
  function dateInfo(id) {
    const today = todayJst(), start = startOf(id), deadline = deadlineOf(id), attempts = attemptsOf(id);
    let remaining, overdue;
    if (id === BOOK) {
      const { rest, missing, wrong } = spiLeft();
      remaining = rest.length + missing.length + wrong.length; overdue = rest.filter((p) => p.day < today).length;
    } else {
      const { stats } = extraInfo(id);
      remaining = stats.total - stats.started + stats.red;
      const inScope = extraInScope(id);
      overdue = bookState(id).schedule.filter((r) => r.d < today && (!extras[id] || inScope(r)) && !rowDone(r, attempts)).length;
    }
    const last = attempts.filter((a) => a.at).map((a) => attemptDay(a.at)).sort().at(-1) || '', base = last > start ? last : start;
    return {
      start, deadline, remaining, overdue, fitted: !!(id !== BOOK && bookState(id).fitAt), daysLeft: deadline ? daysBetween(today, deadline) + 1 : 0,
      expired: !!deadline && deadline < today && remaining > 0,
      idleDays: base ? daysBetween(base, today) : 0,
      stale: !!start && overdue > 0 && daysBetween(base, today) >= 3,
    };
  }

  // 追加した本の残り：まだ解いていない問題（本の順番）→ 間違えたままの問題
  function fitExtraRows(id, from, deadline) {
    const s = bookState(id), attempts = extraAttempts(id), last = latest(attempts), inScope = extraInScope(id), byId = extras[id].byId;
    const first = {};
    for (const a of attempts) { const d = attemptDay(a.at); if (!first[a.questionId] || d < first[a.questionId]) first[a.questionId] = d; }
    const keep = [], rest = [], seen = new Set();
    for (const r of s.schedule) {
      if (r.k === '初回') seen.add(r.q);
      const early = r.d > from && attempts.find((a) => a.planId === r.id);
      if (early) keep.push({ ...r, d: attemptDay(early.at) }); // 予定の日より前に終えた問題は、解いた日の分にする
      else if (!(r.q in byId) || !inScope(r) || rowDone(r, attempts)) keep.push({ ...r });
      else if (r.k !== '初回') continue; // まだ解いていない復習は、下で作り直す
      else if (first[r.q]) keep.push({ ...r, d: first[r.q] }); // 予定とは別に解いた問題は、解いた日の分にする
      else rest.push({ ...r });
    }
    const rank = (r) => (byId[r.q].kind === '模擬テスト' ? 1 : 0);
    for (const q of extras[id].list) if (!seen.has(q.id)) (first[q.id] || !inScope({ q: q.id }) ? keep : rest).push({ id: `${q.id}-P1`, q: q.id, d: first[q.id] || from, k: '初回' });
    const at = new Map(extras[id].list.map((q, i) => [q.id, i]));
    rest.sort((x, y) => rank(x) - rank(y) || at.get(x.q) - at.get(y.q));
    for (const q of wrongQuestions(id)) if (inScope({ q })) rest.push(reviewRow(keep, q, from));
    const to = fitDays(rest.map((r) => ({ id: r.id, questionId: r.q, kind: r.k, day: '' })), from, deadline);
    for (const r of rest) { const d = to.get(r.id); if (r.d !== d && r.k === '初回') r.o ||= r.d; r.d = d; }
    return { schedule: [...keep, ...rest], remaining: rest.length };
  }
  // 復習の予定。前の復習と番号が重ならないようにする
  function reviewRow(rows, q, day) {
    const ids = new Set([...rows.map((r) => r.id), ...state.attempts.map((a) => a.planId)]);
    let n = 1;
    while (ids.has(`${q}-R${n}`)) n++;
    return { id: `${q}-R${n}`, q, d: day, k: '復習' };
  }
  // 組み直した本を開いたとき：前の日までに間違えた問題を、期限までの日のうち予定が少ない日に復習として足す
  function keepFitted(id, today) {
    const s = bookState(id), deadline = deadlineOf(id), attempts = extraAttempts(id), last = latest(attempts);
    let changed = false;
    if (extras[id].list.some((q) => !s.schedule.some((r) => r.q === q.id && r.k === '初回'))) {
      s.schedule = fitExtraRows(id, today, maxDay(deadline, today)).schedule;
      s.fitAt = now();
      changed = true;
    }
    if (today > deadline) return changed;
    const waiting = new Set(s.schedule.filter((r) => !rowDone(r, attempts)).map((r) => r.q)), load = Object.fromEntries(dayRange(today, deadline).map((d) => [d, 0]));
    for (const r of s.schedule) if (r.d in load) load[r.d]++;
    for (const q of wrongQuestions(id)) {
      if (waiting.has(q) || attemptDay(last[q].at) >= today || !extraInScope(id)({ q })) continue;
      const day = Object.keys(load).reduce((a, b) => (load[b] < load[a] ? b : a));
      s.schedule.push(reviewRow(s.schedule, q, day));
      load[day]++;
      changed = true;
    }
    return changed;
  }

  // 追加した本の組み直し。予定は state.books に保存する
  async function replanExtra(id, { deadline, signature: applySignature, start } = {}, today = todayJst()) {
    await openExtra(id);
    const end = checkDeadline(deadline ?? deadlineOf(id), today), days = bookState(id).schedule.map((r) => r.d).sort();
    // まだ始めていない本の期限だけを変えるときは、予定の始まりの日はそのままにする
    const from = !start && !startOf(id) && days[0] > today && days[0] <= end ? days[0] : today;
    const { schedule: rows, remaining } = fitExtraRows(id, from, end), shown = (list) => list.filter((r) => r.q in extras[id].byId && extraInScope(id)(r)).map(fullRow);
    const result = await fitResult(shown(bookState(id).schedule), shown(rows), { today, from, deadline: end, remaining });
    if (applySignature === undefined) return result;
    if (applySignature !== result.signature) throw new Bad('予定が変わりました。もう一度、期限と問題数を確認してください。');
    const s = bookState(id);
    if (start || !startOf(id)) for (const r of rows) delete r.o; // 始める前の仮の予定は「元の予定」として残さない
    s.schedule = rows;
    s.fitAt = now();
    scheduleBookExcel(id);
    return result;
  }
  const extraParam = (b) => { const id = b?.bookId; if (!id || id === BOOK) return null; if (!registry()[id]) throw new Bad('この本はまだ登録されていません。'); return id; };

  const pending = new Map(); // 採点したが、まだ結果（理解度）を選んでいない回答

  const hasPlan = (planId, qid) => schedule.some((p) => p.id === planId && p.questionId === qid) || Object.keys(extras).some((id) => extraRows(id).some((p) => p.id === planId && p.questionId === qid));
  const touched = (qid) => { const id = extraIdOf(qid); if (id && extras[id]) scheduleBookExcel(id); };

  // ---------- /api/... の受け付け ----------
  async function handle(method, path, b) {
    if (method === 'GET') {
      if (path === 'state') return [200, publicState()];
      if (path === 'sync-status') return [200, computeSync()];
      if (path === 'backup') return [200, { version: 1, state }];
      const open = path.match(/^book\/(.+)$/);
      if (open) { await withLock(() => openExtra(decodeURIComponent(open[1]))); return [200, publicState()]; }
      const m = path.match(/^(question|view)\/(.+)$/);
      if (m) {
        const qid = decodeURIComponent(m[2]), home = questions[qid] ? null : extraIdOf(qid);
        if (home && !extras[home]) await withLock(() => openExtra(home));
        const q = Q(qid);
        if (!q) return [404, { error: '問題が見つかりません' }];
        prefetchAround(q);
        if (m[1] === 'view') return [200, q];
        const out = Object.fromEntries(Object.entries(q).filter(([k]) => !['answer', 'explanation', 'answerImage', 'answerPage'].includes(k)));
        out.targetSeconds = targetSeconds(q, state.practiceTiming);
        return [200, out];
      }
      return [404, { error: 'Not found' }];
    }

    if (path === 'timing') {
      const scope = b.scope, k = b.key, value = b.seconds ?? null;
      if (!['chapters', 'questions'].includes(scope)) throw new Bad('設定対象を確認してください。');
      const valid = scope === 'questions' ? !!Q(k) : original.some((q) => q.category === k) || Object.values(extras).some((x) => x.list.some((q) => q.category === k));
      if (!valid) throw new Bad('設定対象が見つかりません。');
      if (value !== null && (!Number.isInteger(value) || value < 1 || value > 3600)) throw new Bad('目標時間は1〜3600秒で入力してください。');
      return [200, await mutate(b, () => {
        state.practiceTiming ||= {};
        const settings = (state.practiceTiming[scope] ||= {});
        if (value === null) delete settings[k]; else settings[k] = value;
      })];
    }

    if (path === 'grade') {
      const q = Q(key(b, 'questionId'));
      if (!q) throw new Bad(`'${b.questionId}'`);
      const answer = clean(b.answer ?? ''), unknown = !!b.unknown, token = uuid();
      if (!unknown && !answer) throw new Bad('回答を入力してください。');
      if (b.timed) {
        const run = clean(b.requestId ?? '', 100);
        if (!run) throw new Bad('問題を開き直してください。');
        const existing = state.attempts.find((a) => a.requestId === run);
        if (existing) {
          if (existing.questionId !== q.id) throw new Bad('問題と記録が一致しません。');
          return [200, { ...existing, saved: true, token: existing.token, expected: q.answer, answerImage: q.answerImage ?? null, manual: q.manual, ...publicState() }];
        }
        const target = targetSeconds(q, state.practiceTiming), elapsed = elapsedMs(b);
        const entry = {
          questionId: q.id, answer, unknown, correct: unknown ? false : q.manual ? null : matches(answer, q.answer),
          category: q.category, seconds: elapsed / 1000, elapsedMs: elapsed, targetSeconds: target,
          day: clean(b.day ?? '', 10), hint: !!b.hint, timed: true, requestId: run,
        };
        const result = { ...entry, token, expected: q.answer, explanation: '', answerImage: q.answerImage ?? null, manual: q.manual, saved: false };
        if (entry.correct === true) {
          const pub = await mutate(b, () => {
            const plan = clean(b.planId ?? '', 200);
            if (plan && !hasPlan(plan, q.id)) throw new Bad('問題と学習予定を確認してください。');
            Object.assign(entry, { id: uuid(), token, understanding: correctLabel(elapsed, target), mistake: '', note: '', at: now(), planId: plan });
            state.attempts.push(entry);
          });
          touched(q.id);
          Object.assign(result, { saved: true, understanding: entry.understanding }, pub);
        } else remember(token, entry);
        return [200, result];
      }
      const entry = {
        questionId: q.id, answer, unknown, correct: q.manual ? null : unknown ? false : matches(answer, q.answer),
        category: q.category, seconds: Math.max(0, Math.min(14400, pyInt(b.seconds ?? 0))), day: clean(b.day ?? '', 10), hint: !!b.hint,
      };
      remember(token, entry);
      return [200, { ...entry, token, expected: q.answer, explanation: q.verified || q.source === 'オリジナル' ? q.explanation : '', answerImage: q.answerImage ?? null, manual: q.manual }];
    }

    if (path === 'attempt') {
      const token = key(b, 'token');
      const result = await mutate(b, () => {
        if (state.attempts.some((x) => x.token === token)) return;
        if (!pending.has(token)) throw new Bad(`'${token}'`);
        const a = clone(pending.get(token));
        let u = b.understanding ?? null;
        if (a.unknown) a.correct = false;
        else if (a.correct === null) {
          if (typeof b.manualCorrect !== 'boolean') throw new Bad('原画像と照合して正誤を選んでください。');
          a.correct = b.manualCorrect;
        }
        if (a.correct && a.timed) u = correctLabel(a.elapsedMs, a.targetSeconds);
        if (!(a.correct ? CORRECT_LABELS : INCORRECT_LABELS).includes(u)) throw new Bad('正誤に合う回答結果を選んでください。');
        if (b.planId && !hasPlan(b.planId, a.questionId)) throw new Bad('問題と学習予定の対応を確認してください。');
        Object.assign(a, { id: uuid(), token, understanding: u, mistake: a.correct ? '' : u, note: clean('note' in b ? b.note : ''), at: now(), planId: clean(b.planId ?? '', 200) });
        state.attempts.push(a);
        touched(a.questionId);
      });
      pending.delete(token);
      return [200, result];
    }

    if (path === 'bookmark') {
      const ids = b.questionIds || [];
      if (!Array.isArray(ids) || !ids.length || ids.length > 50 || ids.some((i) => !Q(i))) throw new Bad('しおりの問題を確認してください。');
      let note = b.note ?? null;
      const on = b.on === undefined ? true : !!b.on;
      if (note !== null) note = clean(note, 500);
      return [200, await mutate(b, () => {
        const bm = (state.bookmarks ||= {});
        for (const i of ids) {
          if (on) {
            const x = (bm[i] ||= { at: now(), note: '' });
            if (note !== null && ids.length === 1) x.note = note;
          } else delete bm[i];
        }
      }).then((r) => { exportBookmarks().catch((e) => console.warn('しおりExcelの書き出しに失敗:', e)); return r; })];
    }

    if (path === 'day') {
      const extra = extraParam(b);
      return [200, await mutate(b, () => {
        const p = extra ? extraPlanDays(extra).some((x) => x.day === b.day) && (bookState(extra).days[b.day] ||= {}) : state.plan.find((p) => p.day === b.day);
        if (!p) throw new Bad('');
        const minutes = pyInt(b.actualMinutes ?? 0);
        if (minutes < 0 || minutes > 1440 || !['未着手', '学習中', '完了', '見送り'].includes(b.status)) throw new Bad('学習時間・状態を確認してください。');
        Object.assign(p, { status: b.status, actualMinutes: minutes, note: clean('note' in b ? b.note : '') });
      })];
    }

    if (path === 'material') return [200, await mutate(b, () => saveMaterial(b))];
    if (path === 'proposals') return [200, await mutate(b, () => 0)];

    if (path === 'decision') {
      return [200, await mutate(b, () => {
        const c = state.changes.find((c) => c.id === b.id);
        if (!c) throw new Bad('');
        if (c.status !== '確認待ち') throw new Bad('この提案は処理済みです。');
        if (b.approve) {
          for (const e of c.edits) {
            const p = state.plan.find((p) => p.day === e.day);
            if (!p) throw new Bad('');
            if (Object.entries(e.before).some(([k, v]) => JSON.stringify(p[k]) !== JSON.stringify(v))) throw new Bad('予定が変わったため、この提案は適用できません。見送って提案を作り直してください。');
            Object.assign(p, e.after);
          }
        }
        c.status = b.approve ? '承認済み' : '見送り';
        c.decided = now();
      })];
    }

    if (path === 'fermi') {
      return [200, await mutate(b, () => {
        state.sessions.push({ id: uuid(), at: now(), day: clean(key(b, 'day'), 10), topic: clean(key(b, 'topic'), 200), response: clean(key(b, 'response'), 5000), minutes: Math.max(0, Math.min(240, pyInt(b.minutes ?? 0))) });
      })];
    }

    if (path === 'migrate') {
      return [200, await mutate(b, () => { if (!state.migrated) throw new Bad('この操作はMac版で行ってください。'); })];
    }

    if (path === 'sync') { scheduleExcel(0); return [200, publicState()]; }

    if (path === 'settings') {
      const list = b.excludedChapters, extra = extraParam(b);
      const cats = new Set(extra ? Object.keys(extraChapterOf(extra)) : original.filter((q) => (q.bookId || BOOK) === BOOK).map((q) => q.category));
      if (!Array.isArray(list) || list.some((c) => typeof c !== 'string' || !cats.has(c))) throw new Bad('章の選び方を確認してください。');
      const ex = [...new Set(list)];
      if (ex.length >= cats.size) throw new Bad('少なくとも1つの章を選んでください。');
      return [200, await mutate(b, () => {
        if (extra) {
          state.settings = { ...(state.settings || {}), excludedChapters: { ...(state.settings?.excludedChapters || {}), [extra]: ex } };
          if (extras[extra]) scheduleBookExcel(extra);
          return;
        }
        const { includePaper, ...rest } = state.settings || {};
        state.settings = { ...rest, excludedChapters: { ...(rest.excludedChapters || {}), [BOOK]: ex } };
        buildPlan();
      })];
    }

    if (path === 'reload') {
      // server.py /api/reload：ドライブの Excel と問題データを読み直す
      return [200, await withLock(async () => {
        original = JSON.parse(await readFile('questions.json'));
        questions = Object.fromEntries(original.map((q) => [q.id, q]));
        for (const q of original) q.targetSeconds = targetSeconds(q, state.practiceTiming);
        await loadExcel();
        for (const id of Object.keys(extras)) { delete extras[id]; await openExtra(id); }
        state.revision += 1;
        markDirty();
        scheduleExcel(300);
        return publicState();
      })];
    }

    // 「この問題を報告」：答えや画像がおかしい問題を控えておく
    if (path === 'report') {
      return [200, await mutate(b, () => {
        state.reports ||= [];
        if (b.remove) { state.reports = state.reports.filter((r) => r.id !== b.remove); return; }
        const q = Q(key(b, 'questionId'));
        if (!q) throw new Bad('問題が見つかりません。');
        state.reports.push({ id: uuid(), questionId: q.id, at: now(), note: clean(b.note ?? '', 500) });
      })];
    }

    // 期限に合わせて組み直す（deadline が無いときは今の期限のまま）。start を付けると、その本を今日から始める
    if (path === 'replan-preview') {
      const extra = extraParam(b), opt = { deadline: b.deadline, start: !!b.start };
      return [200, await withLock(() => (extra ? replanExtra(extra, opt) : replan(opt)))];
    }
    if (path === 'replan-apply') {
      return [200, await withLock(async () => {
        const extra = extraParam(b), id = extra || BOOK, opt = { deadline: b.deadline, start: !!b.start, signature: clean(b.signature ?? '', 100) };
        const result = await (extra ? replanExtra(extra, opt) : replan(opt));
        (state.deadlines ||= {})[id] = { day: result.deadline, at: now() };
        if (b.start && !startOf(id)) (state.starts ||= {})[id] = todayJst();
        state.revision += 1;
        markDirty();
        return { ...publicState(), replan: result };
      })];
    }
    return [404, { error: 'Not found' }];
  }

  function remember(token, entry) {
    pending.set(token, entry);
    if (pending.size > 500) pending.delete(pending.keys().next().value);
  }

  // 教材の表紙（画像を縮めて、ドライブの app-assets に保存）
  async function saveMaterial(b) {
    const title = clean(b.title ?? '', 200);
    if (!title) throw new Bad('タイトルを入力してください。');
    const mid = b.id || uuid();
    const old = state.materials.find((m) => m.id === mid) || {};
    let cover = old.cover || '';
    if (b.removeCover) cover = '';
    if (b.coverData) {
      if (source.kind === 'local') throw new Bad('開発用モードでは表紙を変更できません。');
      const encoded = String(b.coverData).split(',')[1] || '';
      const raw = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
      if (raw.length > 2_000_000) throw new Bad('2MB以下の表紙画像を選んでください。');
      const bmp = await createImageBitmap(new Blob([raw]));
      const scale = Math.min(1, 600 / bmp.width, 900 / bmp.height);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bmp.width * scale)); canvas.height = Math.max(1, Math.round(bmp.height * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const jpg = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
      const name = uuid() + '.jpg';
      const res = await SakuraDrive.upload({ name, parentId: source.setup.folders.appAssets, data: jpg, mimeType: 'image/jpeg' });
      await saveSetup((s) => { s.appAssets[name] = res.id; });
      cover = '/assets/' + name;
    }
    const row = { ...old, id: mid, title, cover };
    state.materials = [...state.materials.filter((m) => m.id !== mid), row];
  }

  // ---------- 写真の先読み ----------
  const fetched = new Set();
  const queue = [];
  let running = 0;
  function imagesOf(q) {
    const out = new Set();
    const walk = (v) => {
      if (typeof v === 'string') {
        if (v.startsWith('/book-assets/')) out.add(v);
        else if (v.startsWith('[') || v.startsWith('{')) { try { walk(JSON.parse(v)); } catch {} }
      } else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(q);
    return [...out];
  }
  function enqueue(urls, front = false) {
    const fresh = urls.filter((u) => !fetched.has(u));
    fresh.forEach((u) => fetched.add(u));
    if (front) queue.unshift(...fresh); else queue.push(...fresh);
    pump();
  }
  function pump() {
    while (running < 3 && queue.length) {
      const url = queue.shift();
      running++;
      fetch(url).then((r) => { if (r.status === 401) { queue.length = 0; fetched.delete(url); } }).catch(() => fetched.delete(url)).finally(() => { running--; pump(); });
    }
  }
  // 開いた問題の画像（解答も含む）と、その後の数問ぶんを先に取っておく
  function prefetchAround(q) {
    enqueue(imagesOf(q), true);
    const list = original.includes(q) ? original : extras[extraIdOf(q.id)]?.list || [], i = list.indexOf(q);
    for (const next of list.slice(i + 1, i + 4)) enqueue(imagesOf(next));
  }
  // 前の学習日（前日の復習）・今日・次の学習日の予定の画像を取っておく
  function prefetchPlanned() {
    const active = activeSchedule();
    const days = [...new Set(active.map((x) => x.day))].sort();
    const today = todayJst();
    let idx = days.findIndex((d) => d >= today);
    if (idx < 0) idx = days.length;
    const pick = [days[idx], days[idx - 1], days[idx + 1]].filter(Boolean);
    for (const day of pick) for (const item of active.filter((x) => x.day === day)) if (questions[item.questionId]) enqueue(imagesOf(questions[item.questionId]));
  }

  // 「写真をすべて保存」：まだ端末に無い画像だけを取ってくる
  const CACHE = 'studiard-images-v1';
  const cacheKey = (name) => `${new URL('.', location.href).href}__img__/bookAssets/${encodeURIComponent(name)}`;
  async function imageStatus() {
    const names = source?.kind === 'drive' ? Object.keys(source.setup.bookAssets || {}) : [];
    const cache = await caches.open(CACHE);
    const have = new Set((await cache.keys()).map((r) => r.url));
    return { total: names.length, missing: names.filter((n) => !have.has(cacheKey(n))) };
  }
  async function downloadAll(onProgress) {
    const { total, missing } = await imageStatus();
    let done = total - missing.length, i = 0, stopped = false;
    onProgress(done, total);
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (!stopped && i < missing.length) {
        const name = missing[i++];
        try {
          const r = await fetch('/book-assets/' + encodeURIComponent(name));
          if (r.status === 401) { stopped = true; break; }
          if (r.ok) { await r.arrayBuffer(); done++; }
        } catch {}
        onProgress(done, total);
      }
    }));
    return { done, total, stopped };
  }

  function install() {
    const passthrough = window.fetch.bind(window);
    window.fetch = async (input, init = {}) => {
      const url = new URL(typeof input === 'string' ? input : input.url, location.href);
      if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return passthrough(input, init);
      const method = (init.method || (typeof input === 'string' ? 'GET' : input.method) || 'GET').toUpperCase();
      let status, body;
      try {
        if (!state) [status, body] = [503, { error: 'まだデータを読み込んでいます。' }];
        else [status, body] = await handle(method, url.pathname.slice(5), init.body ? JSON.parse(init.body) : {});
      } catch (e) {
        if (e instanceof Conflict) [status, body] = [409, { error: e.message }];
        else if (e instanceof Bad) [status, body] = [400, { error: e.message || '入力を確認してください。' }];
        else [status, body] = [500, { error: '保存できませんでした。' + e.message }];
      }
      return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
    };
  }

  return { load, install, publicState, imageStatus, downloadAll, saveNow, onStatus: (fn) => listeners.add(fn), get unsaved() { return pendingChanges; }, _test: { matches, fraction, norm, syncExcel, mergeStates, recoverInto, saveNow, openExtra, ensureExtraPlan, extraRows, replanExtra, exportBook, bookState, get pending() { return pendingChanges; }, replan: (opt, today) => withLock(() => replan(opt, today)), fitDays, weave, dateInfo, keepFitted, addSpiReviews, exportBookmarks, get lastExcel() { return lastExcel; }, get sync() { return computeSync(); }, setBookmarks: (b) => { state.bookmarks = b; } }, get loaded() { return !!state; } };
})();

/**
 * 浏览器端数据层：sql.js(WASM SQLite) + IndexedDB 持久化。
 * 由原 Node 版 server/db.js 迁移而来，查询与业务计算逻辑保持一致。
 */
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import SEED_DB_URL from '../assets/customs.db?url';

const IDB_NAME = 'customs-ledger';
const IDB_STORE = 'files';
const IDB_KEY = 'customs.db';
const PERSIST_DELAY = 300;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS declaration_items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  part_no       TEXT NOT NULL,
  decl_date     TEXT,
  year          INTEGER,
  decl_no       TEXT,
  item_no       TEXT,
  description   TEXT,
  model         TEXT,
  hs_code       TEXT,
  origin_country TEXT,
  quantity      REAL,
  unit          TEXT,
  unit_price    REAL,
  amount        REAL,
  currency      TEXT,
  supplier      TEXT,
  transport_mode TEXT,
  bl_no         TEXT,
  remark        TEXT,
  source_file   TEXT,
  source_row    INTEGER,
  fingerprint   TEXT UNIQUE,
  created_at    TEXT
);

CREATE INDEX IF NOT EXISTS idx_items_part   ON declaration_items(part_no);
CREATE INDEX IF NOT EXISTS idx_items_year   ON declaration_items(year);
CREATE INDEX IF NOT EXISTS idx_items_declno ON declaration_items(decl_no);
CREATE INDEX IF NOT EXISTS idx_items_date   ON declaration_items(decl_date);
CREATE INDEX IF NOT EXISTS idx_items_origin ON declaration_items(origin_country);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS import_batches (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  file_name     TEXT,
  sheet_name    TEXT,
  total_rows    INTEGER,
  inserted_rows INTEGER,
  skipped_rows  INTEGER,
  mapping       TEXT,
  created_at    TEXT
);

CREATE TABLE IF NOT EXISTS imported_files (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  file_path   TEXT UNIQUE,
  file_name   TEXT,
  size        INTEGER,
  mtime       INTEGER,
  status      TEXT,
  inserted    INTEGER,
  updated     INTEGER,
  message     TEXT,
  imported_at TEXT
);
`;

const DEFAULT_RATES = {
  CNY: 1,
  USD: 7.2,
  EUR: 7.8,
  JPY: 0.048,
  HKD: 0.92,
  GBP: 9.1,
  KRW: 0.0053,
  TWD: 0.225,
  SGD: 5.35,
  AUD: 4.75,
  CAD: 5.25,
  CHF: 8.1,
  THB: 0.2,
  MYR: 1.55,
  VND: 0.00029,
  INR: 0.086,
};

let SQL = null;
let database = null;
let initPromise = null;
let idbPromise = null;
let idbUsable = false;
let persistTimer = null;

/* ------------------------------ IndexedDB ------------------------------ */

function openIdb() {
  if (!idbPromise) {
    idbPromise = new Promise((resolve) => {
      let settled = false;
      const done = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      // 某些环境（file:// 协议、隐私模式）IndexedDB 打开后既不成功也不报错，
      // 给一个超时兜底，降级为纯内存运行，避免页面一直卡在加载中。
      const timer = setTimeout(() => done(null), 3000);
      if (typeof indexedDB === 'undefined') {
        clearTimeout(timer);
        done(null);
        return;
      }
      let req;
      try {
        req = indexedDB.open(IDB_NAME, 1);
      } catch (err) {
        clearTimeout(timer);
        done(null);
        return;
      }
      req.onupgradeneeded = () => {
        const idb = req.result;
        if (!idb.objectStoreNames.contains(IDB_STORE)) {
          idb.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        clearTimeout(timer);
        idbUsable = true;
        done(req.result);
      };
      req.onerror = () => {
        clearTimeout(timer);
        done(null);
      };
      req.onblocked = () => {
        clearTimeout(timer);
        done(null);
      };
    });
  }
  return idbPromise;
}

async function readStoredBytes() {
  const idb = await openIdb();
  if (!idb) return null;
  try {
    const raw = await new Promise((resolve, reject) => {
      const req = idb.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (!raw) return null;
    return raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  } catch (err) {
    return null;
  }
}

async function writeStoredBytes(bytes) {
  const idb = await openIdb();
  if (!idb) return;
  try {
    await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(bytes, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch (err) {
    // 持久化失败不影响内存中的使用
  }
}

/* --------------------------- sql.js 语句 helper --------------------------- */

// sql.js 不接受 undefined 绑定，统一转成 null（保持与空值语义一致）
function normalize(params) {
  return params.map((v) => (v === undefined ? null : v));
}

function all(sql, params = []) {
  const stmt = database.prepare(sql);
  try {
    stmt.bind(normalize(params));
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

function get(sql, params = []) {
  const stmt = database.prepare(sql);
  try {
    stmt.bind(normalize(params));
    if (stmt.step()) return stmt.getAsObject();
    return undefined;
  } finally {
    stmt.free();
  }
}

function run(sql, params = []) {
  database.run(sql, normalize(params));
  const changes = database.getRowsModified();
  const row = get('SELECT last_insert_rowid() AS id');
  return { changes, lastInsertRowid: row ? row.id : null };
}

/* ------------------------------ 持久化调度 ------------------------------ */

function schedulePersist() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistNow().catch((err) => console.error('[db] 持久化失败', err));
  }, PERSIST_DELAY);
}

/** 立即把当前数据库写入 IndexedDB */
export async function persistNow() {
  if (!database) return;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  await writeStoredBytes(database.export());
}

/** 导出数据库二进制，用于备份下载 */
export function exportDatabaseBytes() {
  if (!database) throw new Error('数据库尚未初始化');
  return database.export();
}

/** 用给定字节替换当前数据库并持久化 */
export async function replaceDatabase(bytes) {
  if (!SQL) throw new Error('数据库尚未初始化');
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (database) {
    database.close();
    database = null;
  }
  database = new SQL.Database(data);
  database.exec(SCHEMA_SQL);
  ensureColumn('declaration_items', 'model', 'TEXT');
  ensureColumn('declaration_items', 'hs_code', 'TEXT');
  await persistNow();
}

/** 底层 sql.js Database 实例，调试用 */
/** 当前是否能把数据持久化到浏览器 IndexedDB（file:// 下可能不可用） */
export function isPersistent() {
  return idbUsable;
}

export function getDb() {
  return database;
}

/* -------------------------------- 初始化 -------------------------------- */

/** 把内联的 data: URL 或普通 URL 都转成字节，file:// 双击时不依赖任何网络请求 */
function dataUrlToBytes(url) {
  const comma = url.indexOf(',');
  if (comma < 0) throw new Error('无效的内联资源');
  const meta = url.slice(0, comma);
  const payload = url.slice(comma + 1);
  if (meta.includes(';base64')) {
    const binary = atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  const decoded = decodeURIComponent(payload);
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i += 1) bytes[i] = decoded.charCodeAt(i);
  return bytes;
}

async function loadAssetBytes(url) {
  if (url.startsWith('data:')) return dataUrlToBytes(url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`资源加载失败：${url}（HTTP ${res.status}）`);
  return new Uint8Array(await res.arrayBuffer());
}

async function doInit() {
  SQL = await initSqlJs({ wasmBinary: await loadAssetBytes(wasmUrl) });

  let bytes = await readStoredBytes();
  if (!bytes) {
    bytes = await loadAssetBytes(SEED_DB_URL);
    await writeStoredBytes(bytes);
  }

  database = new SQL.Database(bytes);

  try {
    // sql.js 是内存库，WAL 无实际意义，失败时忽略
    database.exec('PRAGMA journal_mode = WAL;');
  } catch {
    /* noop */
  }

  database.exec(SCHEMA_SQL);

  ensureColumn('declaration_items', 'model', 'TEXT');
  ensureColumn('declaration_items', 'hs_code', 'TEXT');

  return database;
}

export async function initDb() {
  if (!initPromise) {
    initPromise = doInit().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

/** 旧库升级：补齐后加的列 */
function ensureColumn(table, column, type) {
  const columns = all(`PRAGMA table_info(${table})`);
  if (!columns.some((c) => c.name === column)) {
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  }
}

/* -------------------------------- 设置项 -------------------------------- */

function getSetting(key, fallback) {
  const row = get('SELECT value FROM settings WHERE key = ?', [key]);
  if (!row) return fallback;
  try {
    return JSON.parse(row.value);
  } catch {
    return fallback;
  }
}

function setSetting(key, value) {
  run(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, JSON.stringify(value)]
  );
  schedulePersist();
}

function getRates() {
  return { ...DEFAULT_RATES, ...(getSetting('currency_rates', {}) || {}) };
}

function toCny(amount, currency, rates) {
  if (amount == null) return 0;
  const rate = rates[String(currency || 'CNY').toUpperCase()] ?? rates['CNY'] ?? 1;
  return amount * rate;
}

/* -------------------------------- 台账查询 -------------------------------- */

/**
 * 台账查询，支持关键词、料号、年份、日期区间、原产国、报关单号、币制筛选与排序分页。
 */
function listItems(opts = {}) {
  const {
    keyword = '',
    partNo = '',
    year = '',
    from = '',
    to = '',
    country = '',
    declNo = '',
    currency = '',
    page = 1,
    pageSize = 50,
    sort = 'decl_date',
    order = 'desc',
  } = opts;

  const where = [];
  const params = [];

  if (keyword) {
    where.push('(part_no LIKE ? OR description LIKE ? OR decl_no LIKE ? OR supplier LIKE ?)');
    const like = `%${keyword}%`;
    params.push(like, like, like, like);
  }
  if (partNo) {
    where.push('(part_no LIKE ? OR part_no = ?)');
    params.push(`%${partNo}%`, partNo);
  }
  if (year) {
    where.push('year = ?');
    params.push(Number(year));
  }
  if (from) {
    where.push('decl_date >= ?');
    params.push(from);
  }
  if (to) {
    where.push('decl_date <= ?');
    params.push(to);
  }
  if (country) {
    where.push('origin_country LIKE ?');
    params.push(`%${country}%`);
  }
  if (declNo) {
    where.push('decl_no LIKE ?');
    params.push(`%${declNo}%`);
  }
  if (currency) {
    where.push('UPPER(currency) = ?');
    params.push(String(currency).toUpperCase());
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const allowedSort = ['decl_date', 'year', 'part_no', 'decl_no', 'quantity', 'unit_price', 'amount', 'origin_country', 'id'];
  const sortCol = allowedSort.includes(sort) ? sort : 'decl_date';
  const sortDir = String(order).toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  const safePage = Math.max(1, Number(page) || 1);
  const safeSize = Math.min(500, Math.max(1, Number(pageSize) || 50));
  const offset = (safePage - 1) * safeSize;

  const total = get(`SELECT COUNT(*) AS c FROM declaration_items ${whereSql}`, params).c;
  const items = all(
    `SELECT * FROM declaration_items ${whereSql}
       ORDER BY ${sortCol} ${sortDir}, id DESC
       LIMIT ? OFFSET ?`,
    [...params, safeSize, offset]
  );

  const sumRow = get(
    `SELECT COALESCE(SUM(quantity),0) AS qty, COALESCE(SUM(amount),0) AS amt,
              COUNT(*) AS rows, COUNT(DISTINCT decl_no) AS decls, COUNT(DISTINCT part_no) AS parts
       FROM declaration_items ${whereSql}`,
    params
  );

  return { total, page: safePage, pageSize: safeSize, items, aggregate: sumRow };
}

function getYears() {
  return all(
    'SELECT year, COUNT(*) AS rows FROM declaration_items WHERE year IS NOT NULL GROUP BY year ORDER BY year DESC'
  );
}

function getCurrencies() {
  return all("SELECT DISTINCT UPPER(COALESCE(currency,'CNY')) AS c FROM declaration_items ORDER BY c").map((r) => r.c);
}

function getCountries() {
  return all(
    "SELECT origin_country AS c, COUNT(*) AS n FROM declaration_items WHERE origin_country IS NOT NULL AND origin_country <> '' GROUP BY origin_country ORDER BY n DESC"
  );
}

/* -------------------------------- 汇总统计 -------------------------------- */

/**
 * 年度汇总：按年 + 币种聚合，再折算人民币。
 */
function summaryByYear() {
  const rates = getRates();
  const rows = all(
    `SELECT year, UPPER(COALESCE(currency,'CNY')) AS currency,
              COUNT(*) AS row_count,
              COUNT(DISTINCT decl_no) AS decl_count,
              COUNT(DISTINCT part_no) AS part_count,
              COALESCE(SUM(quantity),0) AS total_qty,
              COALESCE(SUM(amount),0) AS total_amount
       FROM declaration_items
       WHERE year IS NOT NULL
       GROUP BY year, currency
       ORDER BY year DESC`
  );

  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.year)) {
      map.set(r.year, {
        year: r.year,
        rowCount: 0,
        declCount: 0,
        partCount: 0,
        totalQty: 0,
        amountCny: 0,
        declCountSet: new Set(),
        partCountSet: new Set(),
        currencies: {},
      });
    }
    const y = map.get(r.year);
    y.rowCount += r.row_count;
    y.totalQty += r.total_qty;
    y.amountCny += toCny(r.total_amount, r.currency, rates);
    y.currencies[r.currency] = {
      amount: (y.currencies[r.currency]?.amount || 0) + r.total_amount,
      qty: (y.currencies[r.currency]?.qty || 0) + r.total_qty,
      rate: rates[r.currency] ?? null,
    };
  }

  const declStats = all(
    `SELECT year, COUNT(DISTINCT decl_no) AS decls, COUNT(DISTINCT part_no) AS parts
       FROM declaration_items WHERE year IS NOT NULL GROUP BY year`
  );
  for (const d of declStats) {
    const y = map.get(d.year);
    if (y) {
      y.declCount = d.decls;
      y.partCount = d.parts;
    }
  }

  return Array.from(map.values())
    .map(({ declCountSet, partCountSet, ...rest }) => ({
      ...rest,
      amountCny: Math.round(rest.amountCny * 100) / 100,
    }))
    .sort((a, b) => b.year - a.year);
}

/**
 * 按年度汇总数量：年度 × 料号 明细，可选限定年份。
 */
function summaryByYearPart(year) {
  const rates = getRates();
  const params = [];
  let where = 'WHERE year IS NOT NULL';
  if (year) {
    where += ' AND year = ?';
    params.push(Number(year));
  }

  const rows = all(
    `SELECT year, part_no, MAX(description) AS description,
              UPPER(COALESCE(currency,'CNY')) AS currency,
              COUNT(*) AS row_count,
              COUNT(DISTINCT decl_no) AS decl_count,
              COALESCE(SUM(quantity),0) AS total_qty,
              COALESCE(SUM(amount),0) AS total_amount,
              SUM(COALESCE(unit_price,0) * COALESCE(quantity,0)) AS price_qty
       FROM declaration_items
       ${where}
       GROUP BY year, part_no, currency
       ORDER BY year DESC, total_qty DESC`,
    params
  );

  const map = new Map();
  for (const r of rows) {
    const key = `${r.year}::${r.part_no}`;
    if (!map.has(key)) {
      map.set(key, {
        year: r.year,
        partNo: r.part_no,
        description: r.description || '',
        totalQty: 0,
        amountCny: 0,
        rowCount: 0,
        declCount: 0,
        priceQtySum: 0,
        qtyForPrice: 0,
        currencies: {},
      });
    }
    const item = map.get(key);
    item.totalQty += r.total_qty;
    item.rowCount += r.row_count;
    item.declCount = Math.max(item.declCount, r.decl_count);
    item.amountCny += toCny(r.total_amount, r.currency, rates);
    item.priceQtySum += r.price_qty;
    item.qtyForPrice += r.total_qty;
    item.currencies[r.currency] = (item.currencies[r.currency] || 0) + r.total_amount;
  }

  return Array.from(map.values()).map((it) => ({
    ...it,
    avgPrice: it.qtyForPrice ? Math.round((it.priceQtySum / it.qtyForPrice) * 10000) / 10000 : null,
    amountCny: Math.round(it.amountCny * 100) / 100,
  }));
}

/**
 * 单个料号的历史报关记录、价格趋势、原产国与供应商分布。
 */
function partDetail(partNo) {
  const rows = all(
    `SELECT * FROM declaration_items WHERE part_no = ?
       ORDER BY COALESCE(decl_date, '') ASC, id ASC`,
    [partNo]
  );

  if (!rows.length) return null;

  const rates = getRates();
  const byYear = new Map();
  const byCountry = new Map();
  const bySupplier = new Map();
  const byCurrency = new Map();
  const countryDetail = new Map();

  for (const r of rows) {
    const y = r.year || 0;
    if (!byYear.has(y)) byYear.set(y, { year: y, qty: 0, amountCny: 0, count: 0, prices: [] });
    const yi = byYear.get(y);
    yi.qty += r.quantity || 0;
    yi.amountCny += toCny(r.amount, r.currency, rates);
    yi.count += 1;
    if (r.unit_price != null) yi.prices.push({ price: r.unit_price, currency: r.currency || 'CNY', date: r.decl_date });

    if (r.origin_country) byCountry.set(r.origin_country, (byCountry.get(r.origin_country) || 0) + (r.quantity || 0));
    if (r.supplier) bySupplier.set(r.supplier, (bySupplier.get(r.supplier) || 0) + (r.quantity || 0));
    byCurrency.set(r.currency || 'CNY', (byCurrency.get(r.currency || 'CNY') || 0) + (r.amount || 0));

    const countryKey = r.origin_country || '未知';
    if (!countryDetail.has(countryKey)) {
      countryDetail.set(countryKey, {
        country: countryKey,
        records: 0,
        decls: new Set(),
        qty: 0,
        amountCny: 0,
        currencies: {},
        priceCnyQty: 0,
        priceQty: 0,
        minPriceCny: null,
        maxPriceCny: null,
        lastPrice: null,
        lastCurrency: null,
        lastDate: null,
        firstDate: null,
      });
    }
    const cd = countryDetail.get(countryKey);
    cd.records += 1;
    if (r.decl_no) cd.decls.add(r.decl_no);
    cd.qty += r.quantity || 0;
    cd.amountCny += toCny(r.amount, r.currency, rates);
    cd.currencies[r.currency || 'CNY'] = (cd.currencies[r.currency || 'CNY'] || 0) + (r.amount || 0);

    const rate = rates[String(r.currency || 'CNY').toUpperCase()] ?? 1;
    const priceCny = r.unit_price != null ? r.unit_price * rate : null;
    if (priceCny != null) {
      const weight = r.quantity || 1;
      cd.priceCnyQty += priceCny * weight;
      cd.priceQty += weight;
      if (cd.minPriceCny == null || priceCny < cd.minPriceCny) cd.minPriceCny = priceCny;
      if (cd.maxPriceCny == null || priceCny > cd.maxPriceCny) cd.maxPriceCny = priceCny;
    }
    if (r.decl_date) {
      if (!cd.firstDate || r.decl_date < cd.firstDate) cd.firstDate = r.decl_date;
      if (!cd.lastDate || r.decl_date >= cd.lastDate) {
        cd.lastDate = r.decl_date;
        cd.lastPrice = r.unit_price;
        cd.lastCurrency = r.currency || 'CNY';
      }
    }
  }

  const totalQty = rows.reduce((s, r) => s + (r.quantity || 0), 0);

  return {
    partNo,
    description: rows.map((r) => r.description).filter(Boolean).pop() || '',
    model: rows.map((r) => r.model).filter(Boolean).pop() || '',
    hsCode: rows.map((r) => r.hs_code).filter(Boolean).pop() || '',
    rows,
    records: rows.length,
    totalQty,
    totalAmountCny: Math.round(rows.reduce((s, r) => s + toCny(r.amount, r.currency, rates), 0) * 100) / 100,
    firstDate: rows.find((r) => r.decl_date)?.decl_date || null,
    lastDate: [...rows].reverse().find((r) => r.decl_date)?.decl_date || null,
    byYear: Array.from(byYear.values()).sort((a, b) => b.year - a.year),
    byCountry: Array.from(byCountry.entries()).map(([country, qty]) => ({ country, qty })).sort((a, b) => b.qty - a.qty),
    byCountryDetail: Array.from(countryDetail.values())
      .map((c) => ({
        country: c.country,
        records: c.records,
        declCount: c.decls.size,
        qty: c.qty,
        qtyShare: totalQty ? Math.round((c.qty / totalQty) * 10000) / 100 : 0,
        amountCny: Math.round(c.amountCny * 100) / 100,
        avgPriceCny: c.priceQty ? Math.round((c.priceCnyQty / c.priceQty) * 10000) / 10000 : null,
        minPriceCny: c.minPriceCny == null ? null : Math.round(c.minPriceCny * 10000) / 10000,
        maxPriceCny: c.maxPriceCny == null ? null : Math.round(c.maxPriceCny * 10000) / 10000,
        lastPrice: c.lastPrice,
        lastCurrency: c.lastCurrency,
        lastDate: c.lastDate,
        firstDate: c.firstDate,
        currencies: c.currencies,
      }))
      .sort((a, b) => b.qty - a.qty),
    bySupplier: Array.from(bySupplier.entries()).map(([supplier, qty]) => ({ supplier, qty })).sort((a, b) => b.qty - a.qty),
    byCurrency: Array.from(byCurrency.entries()).map(([currency, amount]) => ({ currency, amount })),
    priceHistory: rows
      .filter((r) => r.unit_price != null && r.decl_date)
      .map((r) => ({ date: r.decl_date, price: r.unit_price, currency: r.currency || 'CNY', qty: r.quantity || 0 })),
  };
}

/**
 * 同一料号存在多个原产国的清单，用于直观对比。
 */
function multiOriginSummary(limit = 100) {
  const rows = all(
    `SELECT part_no, MAX(description) AS description, origin_country,
              COALESCE(SUM(quantity),0) AS qty, COUNT(*) AS records,
              COALESCE(SUM(amount),0) AS amount
       FROM declaration_items
       WHERE origin_country IS NOT NULL AND origin_country <> ''
       GROUP BY part_no, origin_country`
  );

  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.part_no)) {
      map.set(r.part_no, { partNo: r.part_no, description: r.description || '', totalQty: 0, countries: [] });
    }
    const item = map.get(r.part_no);
    item.totalQty += r.qty || 0;
    item.countries.push({ country: r.origin_country, qty: r.qty || 0, records: r.records });
  }

  return Array.from(map.values())
    .filter((p) => p.countries.length >= 2)
    .map((p) => ({
      ...p,
      countryCount: p.countries.length,
      countries: p.countries.sort((a, b) => b.qty - a.qty),
    }))
    .sort((a, b) => b.countryCount - a.countryCount || b.totalQty - a.totalQty)
    .slice(0, Math.min(500, Number(limit) || 100));
}

/**
 * 原产国变更分析：同一料号在时间轴上出现过不同原产国的情况。
 * 返回按「切换次数」排序的料号清单，含压缩后的国家序列与各国家汇总。
 */
function originChangeSummary(limit = 500) {
  const rates = getRates();
  const rows = all(
    `SELECT part_no, description, decl_date, origin_country, quantity, unit_price, amount, currency, decl_no
       FROM declaration_items
       WHERE origin_country IS NOT NULL AND origin_country <> ''
       ORDER BY part_no, COALESCE(decl_date, ''), id`
  );

  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.part_no)) {
      map.set(r.part_no, { partNo: r.part_no, description: '', events: [], countryStats: new Map() });
    }
    const item = map.get(r.part_no);
    if (r.description) item.description = r.description;
    item.events.push(r);

    if (!item.countryStats.has(r.origin_country)) {
      item.countryStats.set(r.origin_country, {
        country: r.origin_country,
        qty: 0,
        records: 0,
        amountCny: 0,
        firstDate: null,
        lastDate: null,
      });
    }
    const c = item.countryStats.get(r.origin_country);
    c.qty += r.quantity || 0;
    c.records += 1;
    c.amountCny += toCny(r.amount, r.currency, rates);
    if (r.decl_date) {
      if (!c.firstDate || r.decl_date < c.firstDate) c.firstDate = r.decl_date;
      if (!c.lastDate || r.decl_date > c.lastDate) c.lastDate = r.decl_date;
    }
  }

  const result = [];
  for (const item of map.values()) {
    const stats = Array.from(item.countryStats.values());
    if (stats.length < 2) continue;

    // 按时间顺序压缩连续相同的原产国
    const sequence = [];
    for (const e of item.events) {
      const country = e.origin_country;
      const last = sequence[sequence.length - 1];
      if (last && last.country === country) {
        last.to = e.decl_date || last.to;
        last.records += 1;
        last.qty += e.quantity || 0;
      } else {
        sequence.push({
          country,
          from: e.decl_date || null,
          to: e.decl_date || null,
          records: 1,
          qty: e.quantity || 0,
        });
      }
    }
    if (sequence.length < 2) continue;

    const totalQty = stats.reduce((s, c) => s + c.qty, 0);
    result.push({
      partNo: item.partNo,
      description: item.description,
      countries: stats.map((c) => c.country),
      countryCount: stats.length,
      changeCount: sequence.length - 1,
      firstCountry: sequence[0].country,
      lastCountry: sequence[sequence.length - 1].country,
      lastChangeDate: sequence[sequence.length - 1].from,
      firstDate: sequence[0].from,
      totalQty,
      sequence,
      countryStats: stats
        .map((c) => ({
          ...c,
          amountCny: Math.round(c.amountCny * 100) / 100,
          qtyShare: totalQty ? Math.round((c.qty / totalQty) * 10000) / 100 : 0,
        }))
        .sort((a, b) => b.qty - a.qty),
    });
  }

  return result
    .sort((a, b) => b.changeCount - a.changeCount || String(b.lastChangeDate || '').localeCompare(String(a.lastChangeDate || '')))
    .slice(0, Math.min(2000, Number(limit) || 500));
}

function partList(opts = {}) {
  const { keyword = '', limit = 200 } = opts;
  const params = [];
  let where = "WHERE part_no IS NOT NULL AND part_no <> ''";
  if (keyword) {
    where += ' AND (part_no LIKE ? OR description LIKE ?)';
    params.push(`%${keyword}%`, `%${keyword}%`);
  }
  const rows = all(
    `SELECT part_no, MAX(description) AS description, COUNT(*) AS records,
              COUNT(DISTINCT decl_no) AS decl_count,
              MIN(decl_date) AS first_date, MAX(decl_date) AS last_date,
              COALESCE(SUM(quantity),0) AS total_qty
       FROM declaration_items ${where}
       GROUP BY part_no
       ORDER BY records DESC
       LIMIT ?`,
    [...params, Math.min(2000, Number(limit) || 200)]
  );
  return rows;
}

function getStats() {
  const r = get(
    `SELECT COUNT(*) AS rows, COUNT(DISTINCT part_no) AS parts,
              COUNT(DISTINCT decl_no) AS decls, COUNT(DISTINCT origin_country) AS countries,
              MIN(decl_date) AS first_date, MAX(decl_date) AS last_date
       FROM declaration_items`
  );
  const byYear = all('SELECT year, COUNT(*) AS n FROM declaration_items WHERE year IS NOT NULL GROUP BY year ORDER BY year');
  return { ...r, byYear };
}

/* -------------------------------- 写操作 -------------------------------- */

function insertRows(rows, meta = {}) {
  const insert = database.prepare(
    `INSERT INTO declaration_items
     (part_no, decl_date, year, decl_no, item_no, description, model, hs_code,
      origin_country, quantity, unit, unit_price, amount, currency, supplier,
      transport_mode, bl_no, remark, source_file, source_row, fingerprint, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(fingerprint) DO UPDATE SET
       decl_date      = excluded.decl_date,
       year           = excluded.year,
       item_no        = excluded.item_no,
       description    = excluded.description,
       model          = excluded.model,
       hs_code        = excluded.hs_code,
       origin_country = excluded.origin_country,
       quantity       = excluded.quantity,
       unit           = excluded.unit,
       unit_price     = excluded.unit_price,
       amount         = excluded.amount,
       currency       = excluded.currency,
       supplier       = excluded.supplier,
       transport_mode = excluded.transport_mode,
       bl_no          = excluded.bl_no,
       remark         = excluded.remark,
       source_file    = excluded.source_file,
       source_row     = excluded.source_row`
  );

  const existing = new Set(all('SELECT fingerprint FROM declaration_items').map((r) => r.fingerprint));

  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  const now = new Date().toISOString();

  database.exec('BEGIN');
  try {
    for (const r of rows) {
      const isNew = !existing.has(r.fingerprint);
      insert.bind(
        normalize([
          r.partNo,
          r.declDate,
          r.year,
          r.declNo,
          r.itemNo,
          r.description,
          r.model,
          r.hsCode,
          r.originCountry,
          r.quantity,
          r.unit,
          r.unitPrice,
          r.amount,
          r.currency,
          r.supplier,
          r.transportMode,
          r.blNo,
          r.remark,
          meta.fileName || r.sourceFile || null,
          r.sourceRow || null,
          r.fingerprint,
          now,
        ])
      );
      insert.step();
      if (isNew) inserted += 1;
      else updated += 1;
    }
    database.exec('COMMIT');
  } catch (err) {
    database.exec('ROLLBACK');
    throw err;
  } finally {
    insert.free();
  }

  unchanged = 0;
  const skipped = updated;

  const batch = run(
    `INSERT INTO import_batches (file_name, sheet_name, total_rows, inserted_rows, skipped_rows, mapping, created_at)
       VALUES (?,?,?,?,?,?,?)`,
    [
      meta.fileName || null,
      meta.sheetName || null,
      rows.length,
      inserted,
      skipped,
      JSON.stringify(meta.mapping || {}),
      now,
    ]
  );

  schedulePersist();

  return { inserted, updated, unchanged, skipped, batchId: Number(batch.lastInsertRowid) };
}

function updateItem(id, data) {
  const allowed = [
    'part_no', 'decl_date', 'year', 'decl_no', 'item_no', 'description', 'model', 'hs_code',
    'origin_country', 'quantity', 'unit', 'unit_price', 'amount', 'currency', 'supplier',
    'transport_mode', 'bl_no', 'remark',
  ];
  const sets = [];
  const params = [];
  for (const k of allowed) {
    if (Object.prototype.hasOwnProperty.call(data, k)) {
      sets.push(`${k} = ?`);
      params.push(data[k] === '' ? null : data[k]);
    }
  }
  if (!sets.length) return { changes: 0 };
  params.push(id);
  const res = run(`UPDATE declaration_items SET ${sets.join(', ')} WHERE id = ?`, params);
  schedulePersist();
  return { changes: res.changes };
}

function deleteItem(id) {
  const res = run('DELETE FROM declaration_items WHERE id = ?', [id]);
  schedulePersist();
  return { changes: res.changes };
}

function listBatches(limit = 20) {
  return all('SELECT * FROM import_batches ORDER BY id DESC LIMIT ?', [Math.min(200, Number(limit) || 20)]);
}

function deleteBatch(batchId) {
  // 仅删除批次记录，不删除明细，避免误删其他来源数据
  const res = run('DELETE FROM import_batches WHERE id = ?', [batchId]);
  schedulePersist();
  return { changes: res.changes };
}

/** 文件夹自动导入：记录已处理文件的状态 */
function getImportedFile(filePath) {
  return get('SELECT * FROM imported_files WHERE file_path = ?', [filePath]);
}

function saveImportedFile(data) {
  run(
    `INSERT INTO imported_files (file_path, file_name, size, mtime, status, inserted, updated, message, imported_at)
     VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(file_path) DO UPDATE SET
       file_name = excluded.file_name,
       size      = excluded.size,
       mtime     = excluded.mtime,
       status    = excluded.status,
       inserted  = excluded.inserted,
       updated   = excluded.updated,
       message   = excluded.message,
       imported_at = excluded.imported_at`,
    [
      data.filePath,
      data.fileName || null,
      data.size || 0,
      data.mtime || 0,
      data.status || 'ok',
      data.inserted || 0,
      data.updated || 0,
      data.message || null,
      data.importedAt || new Date().toISOString(),
    ]
  );
  schedulePersist();
}

function listImportedFiles(limit = 30) {
  return all('SELECT * FROM imported_files ORDER BY imported_at DESC LIMIT ?', [Math.min(200, Number(limit) || 30)]);
}

function allRowsForExport(filters = {}) {
  const { keyword = '', partNo = '', year = '', from = '', to = '', country = '', declNo = '', currency = '' } = filters;
  const where = [];
  const params = [];
  if (keyword) {
    where.push('(part_no LIKE ? OR description LIKE ? OR decl_no LIKE ? OR supplier LIKE ?)');
    const like = `%${keyword}%`;
    params.push(like, like, like, like);
  }
  if (partNo) { where.push('(part_no LIKE ? OR part_no = ?)'); params.push(`%${partNo}%`, partNo); }
  if (year) { where.push('year = ?'); params.push(Number(year)); }
  if (from) { where.push('decl_date >= ?'); params.push(from); }
  if (to) { where.push('decl_date <= ?'); params.push(to); }
  if (country) { where.push('origin_country LIKE ?'); params.push(`%${country}%`); }
  if (declNo) { where.push('decl_no LIKE ?'); params.push(`%${declNo}%`); }
  if (currency) { where.push('UPPER(currency) = ?'); params.push(String(currency).toUpperCase()); }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return all(`SELECT * FROM declaration_items ${whereSql} ORDER BY decl_date DESC, id DESC`, params);
}

export {
  DEFAULT_RATES,
  getSetting,
  setSetting,
  getRates,
  listItems,
  getYears,
  getCurrencies,
  getCountries,
  summaryByYear,
  summaryByYearPart,
  partDetail,
  partList,
  multiOriginSummary,
  originChangeSummary,
  getStats,
  insertRows,
  updateItem,
  deleteItem,
  listBatches,
  deleteBatch,
  getImportedFile,
  saveImportedFile,
  listImportedFiles,
  allRowsForExport,
  toCny,
};

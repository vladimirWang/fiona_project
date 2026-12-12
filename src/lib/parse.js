/**
 * 浏览器端报关 Excel/CSV 解析：由原 Node 版 server/parse.js 迁移而来。
 * 用 SheetJS 替代 exceljs，全程不依赖 Buffer / fs / path 等 Node API。
 */
import * as XLSX from 'xlsx';
import { countryName } from './countries.js';

/** 字段别名表：用于自动识别表头，覆盖常见报关单/ERP 导出格式 */
const FIELD_ALIASES = {
  partNo: [
    '料号', '物料号', '物料编码', '物料编号', '料件号', '料件编号', '零件号', '零件编号',
    '产品编号', '产品编码', '商品料号', '货号', '图号', '型号', '编码', '品号',
    'partno', 'partnumber', 'itemno', 'itemcode', 'material', 'materialcode', 'sku', 'model',
  ],
  declDate: [
    '报关日期', '申报日期', '进口日期', '出口日期', '放行日期', '日期', '海关放行时间',
    '放行时间', '申报时间', '清关日期',
    'date', 'decldate', 'declarationdate', 'importdate', 'exportdate', 'releasedate',
  ],
  declNo: [
    '报关单号', '报关单编号', '报关单编码', '报关单号转关单号', '海关编号', '报关单', '单号', '关单号',
    'declno', 'declarationno', 'customsno', 'customsdeclarationno',
  ],
  itemNo: ['项号', '序号', '商品序号', '项次', 'itemno', 'itemseq', 'seq', 'no'],
  description: [
    '品名', '商品名称', '货物名称', '产品名称', '品名规格', '货物描述',
    'description', 'goods', 'goodsname', 'productname', 'commodity',
  ],
  originCountry: [
    '原产国', '原产国地区', '原产地', '起运国', '起运国地区', '生产国', '产地', '制造国',
    '原产国地区标准码', '原产国标准码', '原产国代码', '原产国地区代码',
    'countryoforigin', 'origin', 'madein', 'origincountry', 'countrycode',
  ],
  quantity: [
    '数量', '成交数量', '法定数量', '第二数量', '进口数量',
    'qty', 'quantity', 'amountofqty',
  ],
  unit: ['单位', '成交单位', '法定单位', '计量单位', 'unit', 'uom', 'unitofmeasure'],
  unitPrice: [
    '单价', '成交单价', '申报单价', '历史价格', '价格', '单价原币', '原币单价',
    'unitprice', 'price', 'unitpricefc', 'declaredprice',
  ],
  amount: [
    '总价', '成交总价', '申报总价', '总金额', '金额', '货值', '价值',
    'amount', 'total', 'totalprice', 'value', 'totalamount',
  ],
  currency: [
    '币制', '币种', '货币', '成交币制', '原币币制', '总金额实际币制', '实际币制',
    'currency', 'ccy',
  ],
  model: ['规格型号', '型号规格', '规格', '规格描述', 'model', 'spec', 'specification'],
  hsCode: ['商品编号', '商品编码', 'HS编码', '税则号列', 'hs编码', 'hscode', 'hs'],
  supplier: [
    '供应商', '供货商', '卖方', '境外发货人', '发货人', '供应商名称', '厂商',
    '境外收发货人名称', '境外收发货人', '收发货人名称', '收发货人',
    'supplier', 'vendor', 'shipper', 'seller',
  ],
  transportMode: ['运输方式', '运输工具', '运输模式', 'transport', 'transportmode', 'mode'],
  blNo: ['提单号', '运单号', '提运单号', '提单号码', 'blno', 'billofading', 'billoflading', 'awbno'],
  remark: ['备注', '说明', 'remark', 'note', 'comments'],
};

/** 前端展示用的字段定义 */
const FIELD_DEFS = [
  { key: 'partNo', label: '料号', required: true, type: 'text' },
  { key: 'declDate', label: '报关日期', required: true, type: 'date' },
  { key: 'declNo', label: '报关单号', required: false, type: 'text' },
  { key: 'itemNo', label: '项号', required: false, type: 'text' },
  { key: 'description', label: '品名', required: false, type: 'text' },
  { key: 'model', label: '规格型号', required: false, type: 'text' },
  { key: 'hsCode', label: '商品编号(HS)', required: false, type: 'text' },
  { key: 'originCountry', label: '原产国', required: false, type: 'text' },
  { key: 'quantity', label: '数量', required: false, type: 'number' },
  { key: 'unit', label: '单位', required: false, type: 'text' },
  { key: 'unitPrice', label: '单价', required: false, type: 'number' },
  { key: 'amount', label: '总价/金额', required: false, type: 'number' },
  { key: 'currency', label: '币制', required: false, type: 'text' },
  { key: 'supplier', label: '供应商', required: false, type: 'text' },
  { key: 'transportMode', label: '运输方式', required: false, type: 'text' },
  { key: 'blNo', label: '提单号', required: false, type: 'text' },
  { key: 'remark', label: '备注', required: false, type: 'text' },
];

/** 中文币种名 → ISO 代码 */
const CURRENCY_NAMES = {
  人民币: 'CNY', 元: 'CNY', 美元: 'USD', 美金: 'USD', 欧元: 'EUR', 日元: 'JPY',
  日圆: 'JPY', 港币: 'HKD', 港元: 'HKD', 英镑: 'GBP', 台币: 'TWD', 新台币: 'TWD',
  韩元: 'KRW', 新加坡元: 'SGD', 泰铢: 'THB', 马来币: 'MYR', 越南盾: 'VND',
  印度卢比: 'INR', 澳元: 'AUD', 加元: 'CAD', 瑞士法郎: 'CHF',
};

// 长名称优先，避免「美元 / 欧元 / 日元 / 新加坡元」被「元」抢先匹配
const CURRENCY_ENTRIES = Object.entries(CURRENCY_NAMES).sort((a, b) => b[0].length - a[0].length);

/** 从 "19111.01USD" / "USD" / "美元" 中提取币制代码 */
function parseCurrencyValue(value) {
  if (value == null) return null;
  const text = String(value).replace(/\u3000/g, ' ').trim().toUpperCase();
  if (!text) return null;
  const iso = text.match(/([A-Z]{3})\s*$/);
  if (iso) return iso[1];
  // 按名称长度倒序匹配，避免「美元 / 欧元 / 日元」被较短的「元」抢先命中
  for (const [name, code] of CURRENCY_ENTRIES) {
    if (text.includes(name.toUpperCase())) return code;
  }
  if (text.length === 3 && /^[A-Z]{3}$/.test(text)) return text;
  return null;
}

/**
 * 从报关单规格型号中提取料号。
 * 报关单常见格式：4|3|属性|品牌|型号|量产，型号位置不固定且有干扰段，
 * 规则：从后往前找第一段「含字母 + 含数字 + 长度≥4 + 非单位」的内容。
 */
function extractPartNoFromSpec(spec) {
  if (spec == null) return null;
  const raw = String(spec).replace(/\u3000/g, ' ').trim();
  if (!raw) return null;
  if (!raw.includes('|')) return raw;

  const segments = raw
    .split('|')
    .map((s) => s.replace(/[\u4e00-\u9fa5]/g, '').trim())
    .filter(Boolean);

  const unitLike = /^\d+(\.\d+)?(GB|MB|TB|MM|CM|W|V|A|MA|HZ|KHZ|MHZ|KG|G|MG|PCS|个|只)$/i;

  for (let i = segments.length - 1; i >= 0; i -= 1) {
    const seg = segments[i];
    if (seg.length < 4) continue;
    if (!/[A-Za-z]/.test(seg)) continue;
    if (!/\d/.test(seg)) continue;
    if (unitLike.test(seg)) continue;
    if (/^\d+\*+\d+$/.test(seg)) continue;
    return seg;
  }

  return segments[segments.length - 1] || raw.split('|').pop().trim();
}

/** 从报关单号推断年份：关区4位 + 年份4位 + 序号 */
function yearFromDeclNo(declNo) {
  if (!declNo) return null;
  const m = String(declNo).match(/^\d{4}(20\d{2})\d/);
  if (m) return Number(m[1]);
  const m2 = String(declNo).match(/(20\d{2})/);
  return m2 ? Number(m2[1]) : null;
}

function normalizeHeader(value) {
  return String(value == null ? '' : value)
    .replace(/[\s\u3000]/g, '')
    .replace(/[（）()【】\[\]：:、,，.。\-\/\\]/g, '')
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .toLowerCase();
}

/** 为每个已知字段构建归一化别名集合 */
const ALIAS_INDEX = (() => {
  const index = new Map();
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    for (const alias of aliases) {
      const key = normalizeHeader(alias);
      if (!index.has(key)) index.set(key, []);
      const list = index.get(key);
      if (!list.includes(field)) list.push(field);
    }
  }
  return index;
})();

function matchHeaderField(header) {
  const key = normalizeHeader(header);
  if (!key) return null;
  const exact = ALIAS_INDEX.get(key);
  if (exact && exact.length) return exact[0];

  // 包含匹配：只使用长度≥3的别名，避免「价格影响确认」被匹配成「价格」
  for (const [aliasKey, fields] of ALIAS_INDEX) {
    if (aliasKey.length >= 3 && key.includes(aliasKey)) return fields[0];
  }
  return null;
}

/* ------------------------------ 文本 / CSV ------------------------------ */

function decodeWith(encoding, bytes) {
  return new TextDecoder(encoding).decode(bytes);
}

/** 与 Node 版一致：识别 BOM，UTF-8 解码失败时回退 GB18030 / GBK */
function decodeText(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return decodeWith('utf-8', bytes.subarray(3));
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return decodeWith('utf-16le', bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return decodeWith('utf-16be', bytes.subarray(2));
  }

  const utf8 = decodeWith('utf-8', bytes);
  const badCount = (utf8.match(/\uFFFD/g) || []).length;
  if (badCount > 0 && badCount / Math.max(1, utf8.length) > 0.0005) {
    for (const encoding of ['gb18030', 'gbk']) {
      try {
        const text = decodeWith(encoding, bytes);
        if (text && !text.includes('\uFFFD')) return text;
      } catch {
        /* 尝试下一种编码 */
      }
    }
  }
  return utf8;
}

/**
 * 最小 CSV 矩阵解析，等价于原 Node 版的
 * csv-parse({ relaxColumnCount:true, skipEmptyLines:false, bom:true, relaxQuotes:true })。
 */
function parseCsvMatrix(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === '') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === ',') {
      row.push(field);
      field = '';
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }

  // 文件末尾没有换行时补最后一行；有换行则不再产生多余空行
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

/* ------------------------------ 工作表读取 ------------------------------ */

/** 判断 Excel 数字格式是否为日期/时间格式（替代 exceljs 的日期识别） */
function isDateFormat(format) {
  if (!format) return false;
  const text = String(format)
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[[^\]]*\]/g, '')
    .trim();
  if (!text || /^general$/i.test(text)) return false;
  return /[ymdhs]/i.test(text);
}

/**
 * Excel 序列号 → UTC 零点 Date。
 * 直接用 SheetJS cellDates 生成的 Date 会受运行环境时区历史偏移影响
 * （如 Asia/Shanghai 会得到前一天 23:59:59），因此按序列号精确换算。
 */
function serialToDate(serial, date1904) {
  if (typeof serial !== 'number' || !Number.isFinite(serial)) return null;
  let days = Math.floor(serial) + (date1904 ? 1462 : 0);
  // 1900 日期系统包含不存在的 1900-02-29（序列号 60），之后需要回退一天
  if (days > 60) days -= 1;
  const date = new Date(Date.UTC(1899, 11, 31) + days * 86400000);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** 单个 SheetJS 单元格 → 基础值（Date / number / string / boolean / ''） */
function cellToPrimitive(cell, date1904) {
  if (!cell) return '';
  if (cell.t === 'd') return cell.v instanceof Date ? cell.v : '';
  if (cell.t === 'n') {
    if (typeof cell.v !== 'number') return '';
    if (isDateFormat(cell.z)) {
      const date = serialToDate(cell.v, date1904);
      if (date) return date;
    }
    return cell.v;
  }
  if (cell.t === 'b') return cell.v === true || cell.v === false ? cell.v : '';
  if (cell.t === 'e') return '';
  if (cell.v == null) return '';
  return cell.v;
}

/** 合并单元格索引：行号 → 覆盖该行的合并区域，用于把左上角值填满整个区域 */
function buildMergeIndex(merges) {
  const index = new Map();
  for (const merge of merges || []) {
    for (let r = merge.s.r; r <= merge.e.r; r += 1) {
      let list = index.get(r);
      if (!list) {
        list = [];
        index.set(r, list);
      }
      list.push(merge);
    }
  }
  return index;
}

function mergedMaster(mergeIndex, r, c) {
  const list = mergeIndex.get(r);
  if (!list) return null;
  for (const merge of list) {
    if (c >= merge.s.c && c <= merge.e.c && (r !== merge.s.r || c !== merge.s.c)) {
      return merge;
    }
  }
  return null;
}

/** 工作表 → 二维数组 + 对应 Excel 真实行号（跳过整行空白，与 exceljs eachRow 行为一致） */
function sheetToMatrix(worksheet, date1904) {
  const matrix = [];
  const rowNumbers = [];
  if (!worksheet || !worksheet['!ref']) return { matrix, rowNumbers };

  const range = XLSX.utils.decode_range(worksheet['!ref']);
  const mergeIndex = buildMergeIndex(worksheet['!merges']);

  for (let r = range.s.r; r <= range.e.r; r += 1) {
    const line = [];
    for (let c = range.s.c; c <= range.e.c; c += 1) {
      const address = XLSX.utils.encode_cell({ r, c });
      let value = cellToPrimitive(worksheet[address], date1904);
      if (value === '' || value == null) {
        const merge = mergedMaster(mergeIndex, r, c);
        if (merge) {
          value = cellToPrimitive(worksheet[XLSX.utils.encode_cell(merge.s)], date1904);
        }
      }
      line.push(value);
    }
    if (line.every((cell) => String(cell == null ? '' : cell).trim() === '')) continue;
    matrix.push(line);
    rowNumbers.push(r + 1);
  }

  return { matrix, rowNumbers };
}

function extname(fileName) {
  const text = String(fileName || '');
  const idx = text.lastIndexOf('.');
  return idx >= 0 ? text.slice(idx).toLowerCase() : '';
}

function toUint8Array(input) {
  if (input == null) throw new Error('未收到文件内容');
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  throw new Error('文件内容格式不支持，请传入 ArrayBuffer 或 Uint8Array');
}

/**
 * 读取文件字节为工作表列表。
 * @param {ArrayBuffer|Uint8Array} input 文件二进制内容
 * @param {string} fileName 文件名（用于判断扩展名）
 * @returns {Promise<Array<{name: string, matrix: Array<Array<any>>, rowNumbers: number[]}>>}
 */
async function readWorkbook(input, fileName = '') {
  const bytes = toUint8Array(input);
  if (!bytes.length) throw new Error('文件内容为空');

  const ext = extname(fileName);

  if (ext === '.csv' || ext === '.txt') {
    const matrix = parseCsvMatrix(decodeText(bytes));
    return [{ name: 'CSV', matrix, rowNumbers: matrix.map((_, i) => i + 1) }];
  }

  if (ext && ext !== '.xlsx' && ext !== '.xlsm') {
    throw new Error('仅支持 .xlsx / .xlsm / .csv 文件。老版 .xls 请先用 Excel 另存为 .xlsx');
  }

  // cellNF 保留数字格式（用于识别日期单元格）；不使用 cellDates，避免时区偏移导致日期错一天
  const workbook = XLSX.read(bytes, { type: 'array', cellNF: true, cellDates: false });
  const date1904 = Boolean(
    workbook.Workbook && workbook.Workbook.WBProps && workbook.Workbook.WBProps.date1904
  );

  const sheets = [];
  for (const name of workbook.SheetNames) {
    const { matrix, rowNumbers } = sheetToMatrix(workbook.Sheets[name], date1904);
    sheets.push({ name, matrix, rowNumbers });
  }

  return sheets;
}

/* ------------------------------ 表头与映射 ------------------------------ */

function isEmptyRow(row) {
  return !row || row.every((cell) => String(cell == null ? '' : cell).trim() === '');
}

function detectHeaderRow(matrix) {
  let best = { index: -1, score: 0 };
  const scanLimit = Math.min(matrix.length, 25);
  for (let i = 0; i < scanLimit; i += 1) {
    const row = matrix[i];
    if (isEmptyRow(row)) continue;
    let score = 0;
    const seen = new Set();
    for (const cell of row) {
      const field = matchHeaderField(cell);
      if (field && !seen.has(field)) {
        seen.add(field);
        score += field === 'partNo' || field === 'declDate' ? 2 : 1;
      }
    }
    if (score > best.score) best = { index: i, score };
  }
  return best.score >= 2 ? best.index : Math.max(0, matrix.findIndex((r) => !isEmptyRow(r)));
}

function buildSheetPreview(matrix, rowNumbers) {
  const headerIndex = detectHeaderRow(matrix);
  const headerRow = matrix[headerIndex] || [];
  const headers = headerRow.map((hh, i) => {
    const text = String(hh == null ? '' : hh).trim();
    return text || `第${i + 1}列`;
  });

  const rows = [];
  for (let i = headerIndex + 1; i < matrix.length; i += 1) {
    const row = matrix[i];
    if (isEmptyRow(row)) continue;
    rows.push({
      sourceRow: rowNumbers ? rowNumbers[i] : i + 1,
      cells: headers.map((_, idx) => row[idx] ?? ''),
    });
  }

  const mapping = {};
  const usedIndex = new Set();
  headers.forEach((header, idx) => {
    const field = matchHeaderField(header);
    if (field && mapping[field] == null && !usedIndex.has(idx)) {
      mapping[field] = idx;
      usedIndex.add(idx);
    }
  });

  // 没有独立料号列、但有规格型号列时，从规格型号中提取料号
  let partNoFromModel = false;
  if (mapping.partNo == null && mapping.model != null) {
    mapping.partNo = mapping.model;
    partNoFromModel = true;
  }

  return {
    headerIndex,
    headerRowNumber: rowNumbers ? rowNumbers[headerIndex] : headerIndex + 1,
    headers,
    previewRows: rows.slice(0, 15),
    totalRows: rows.length,
    mapping,
    partNoFromModel,
  };
}

/** 从表头下一行开始提取数据行，保留 Excel 中的真实行号 */
function matrixToRows(matrix, rowNumbers, headerIndex) {
  const rows = [];
  for (let i = headerIndex + 1; i < matrix.length; i += 1) {
    const row = matrix[i];
    if (isEmptyRow(row)) continue;
    rows.push({ sourceRow: rowNumbers ? rowNumbers[i] : i + 1, cells: row });
  }
  return rows;
}

/* ------------------------------ 值解析 ------------------------------ */

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatUtcDate(date) {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** 解析日期为 yyyy-mm-dd，无法解析返回 null */
function parseDateValue(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return formatUtcDate(value);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value > 20000 && value < 60000) {
      const ms = Math.round((value - 25569) * 86400000);
      const date = new Date(ms);
      if (!Number.isNaN(date.getTime())) return formatUtcDate(date);
    }
    return null;
  }

  let text = String(value).trim();
  if (!text) return null;
  text = text.replace(/[年月\.]/g, '-').replace(/日/g, '').replace(/\//g, '-').trim();

  let m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;

  m = text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;

  m = text.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a > 12 && b <= 12) return `${m[3]}-${pad2(b)}-${pad2(a)}`;
    return `${m[3]}-${pad2(a)}-${pad2(b)}`;
  }

  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) return formatUtcDate(parsed);
  return null;
}

function parseNumberValue(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = String(value).replace(/[\s,，￥¥$€£]/g, '');
  if (!text) return null;
  const m = text.match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const num = Number(m[0]);
  return Number.isFinite(num) ? num : null;
}

function cleanText(value) {
  if (value == null) return null;
  const text = String(value).replace(/\u3000/g, ' ').trim();
  return text === '' ? null : text;
}

/* ------------------------------ 指纹（MD5） ------------------------------ */

/** MD5（浏览器 WebCrypto 不支持摘要 MD5，这里内置实现以保持与原指纹一致） */
const MD5_SHIFTS = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K = (() => {
  const table = new Uint32Array(64);
  for (let i = 0; i < 64; i += 1) {
    table[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
  }
  return table;
})();

function rotl(x, n) {
  return (x << n) | (x >>> (32 - n));
}

function wordToLeHex(word) {
  let out = '';
  for (let i = 0; i < 4; i += 1) {
    out += ((word >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
  }
  return out;
}

function md5Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const len = bytes.length;
  const blocks = (len + 8) >> 6;
  const totalBlocks = blocks + 1;
  const words = new Uint32Array(totalBlocks * 16);

  for (let i = 0; i < len; i += 1) {
    words[i >> 2] |= bytes[i] << ((i % 4) * 8);
  }
  words[len >> 2] |= 0x80 << ((len % 4) * 8);
  words[totalBlocks * 16 - 2] = (len * 8) >>> 0;
  words[totalBlocks * 16 - 1] = Math.floor(len / 536870912);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  const block = new Uint32Array(16);
  for (let i = 0; i < totalBlocks; i += 1) {
    for (let j = 0; j < 16; j += 1) block[j] = words[i * 16 + j];

    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;

    for (let j = 0; j < 64; j += 1) {
      let f;
      let g;
      if (j < 16) {
        f = (b & c) | (~b & d);
        g = j;
      } else if (j < 32) {
        f = (d & b) | (~d & c);
        g = (5 * j + 1) % 16;
      } else if (j < 48) {
        f = b ^ c ^ d;
        g = (3 * j + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * j) % 16;
      }
      const sum = (f + a + MD5_K[j] + block[g]) >>> 0;
      a = d;
      d = c;
      c = b;
      b = (b + rotl(sum, MD5_SHIFTS[j])) >>> 0;
    }

    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  return wordToLeHex(a0) + wordToLeHex(b0) + wordToLeHex(c0) + wordToLeHex(d0);
}

/**
 * 业务主键：报关单 + 料号 + 型号 + 原产国 + 商品编号 + 数量 + 单价。
 * 完全相同的行（导出 join 产生的重复）会合并；同一料号同型号的不同批次/不同原产国会分别保留。
 */
function buildFingerprint(row) {
  const base = row.declNo
    ? ['N', row.declNo, row.partNo || '', row.model || '', row.originCountry || '',
       row.itemNo || '', row.hsCode || '',
       row.quantity == null ? '' : row.quantity,
       row.unitPrice == null ? '' : row.unitPrice,
       row.currency || '']
    : ['D', row.declDate || '', row.partNo || '', row.model || '', row.originCountry || '',
       row.itemNo || '', row.hsCode || '',
       row.quantity == null ? '' : row.quantity,
       row.unitPrice == null ? '' : row.unitPrice, row.currency || ''];
  return md5Hex(base.join('|'));
}

/**
 * 依据字段映射把原始行转换为标准记录。
 * @returns {{records: Array, errors: Array, skippedEmpty: number}}
 */
function mapRows(rows, mapping, options = {}) {
  const defaultCurrency = String(options.defaultCurrency || 'CNY').toUpperCase();
  const records = [];
  const errors = [];
  let skippedEmpty = 0;

  for (const raw of rows) {
    const cells = raw.cells || raw;
    const get = (field) => {
      const idx = mapping[field];
      if (idx == null || idx === '' || idx === -1) return '';
      return cells[idx];
    };

    const declNo = cleanText(get('declNo'));
    const rawPart = cleanText(get('partNo'));
    const partNo = rawPart
      ? (rawPart.includes('|') ? extractPartNoFromSpec(rawPart) : rawPart)
      : null;
    const declDate = parseDateValue(get('declDate'));
    const yearFromNo = yearFromDeclNo(declNo);

    if (!rawPart && !declNo && !declDate) {
      skippedEmpty += 1;
      continue;
    }

    if (!partNo) {
      errors.push({ row: raw.sourceRow || null, message: '缺少料号' });
      continue;
    }
    if (!declDate && !yearFromNo) {
      errors.push({ row: raw.sourceRow || null, message: `料号 ${partNo} 缺少有效报关日期` });
      continue;
    }

    let quantity = parseNumberValue(get('quantity'));
    let unitPrice = parseNumberValue(get('unitPrice'));
    let amount = parseNumberValue(get('amount'));
    let currency = parseCurrencyValue(get('currency'));

    if (quantity != null && quantity < 0) quantity = Math.abs(quantity);
    if (unitPrice != null && unitPrice < 0) unitPrice = Math.abs(unitPrice);
    if (amount != null && amount < 0) amount = Math.abs(amount);

    // 行金额优先用「单价 × 数量」，避免把报关单级总金额按行重复累加
    if (unitPrice != null && quantity != null) {
      amount = Math.round(unitPrice * quantity * 100) / 100;
    } else if (unitPrice == null && amount != null && quantity) {
      unitPrice = Math.round((amount / quantity) * 1000000) / 1000000;
    }

    currency = currency || defaultCurrency;

    // 「千个」等复合单位统一换算为「个」，避免年度数量汇总口径错乱
    let unit = cleanText(get('unit'));
    const UNIT_SCALE = { 千个: 1000, 千只: 1000, 千件: 1000, 千套: 1000, KPCS: 1000 };
    if (unit && UNIT_SCALE[unit] && quantity != null) {
      quantity = Math.round(quantity * UNIT_SCALE[unit] * 1000) / 1000;
      unit = '个';
    }

    const originRaw = cleanText(get('originCountry'));
    const model = cleanText(get('model')) || (rawPart && rawPart.includes('|') ? rawPart : null);

    const record = {
      partNo,
      declDate,
      year: declDate ? Number(declDate.slice(0, 4)) : yearFromNo,
      declNo,
      itemNo: cleanText(get('itemNo')),
      description: cleanText(get('description')),
      model,
      hsCode: cleanText(get('hsCode')),
      originCountry: countryName(originRaw),
      quantity,
      unit,
      unitPrice,
      amount,
      currency,
      supplier: cleanText(get('supplier')),
      transportMode: cleanText(get('transportMode')),
      blNo: cleanText(get('blNo')),
      remark: cleanText(get('remark')),
      sourceRow: raw.sourceRow || null,
    };
    record.fingerprint = buildFingerprint(record);
    records.push(record);
  }

  return { records, errors, skippedEmpty };
}

/* ------------------------------ 一体化入口 ------------------------------ */

/**
 * 一次性完成「读取文件 → 选定工作表 → 识别表头/字段映射 → 生成标准记录」。
 * @param {ArrayBuffer|Uint8Array} input 文件二进制内容
 * @param {string} fileName 文件名
 * @param {{sheetName?: string, mapping?: Object, defaultCurrency?: string}} options
 * @returns {Promise<{
 *   fileName: string,
 *   sheetName: string,
 *   sheets: Array<Object>,
 *   headerIndex: number,
 *   headerRowNumber: number,
 *   headers: string[],
 *   previewRows: Array<{sourceRow: number, cells: Array}>,
 *   totalRows: number,
 *   mapping: Object,
 *   partNoFromModel: boolean,
 *   rows: Array<{sourceRow: number, cells: Array}>,
 *   records: Array<Object>,
 *   errors: Array<{row: number|null, message: string}>,
 *   skippedEmpty: number,
 *   warnings: string[],
 * }>}
 */
async function parseFile(input, fileName = '', options = {}) {
  const sheets = await readWorkbook(input, fileName);
  if (!sheets.length) throw new Error('文件中没有可读取的工作表');

  const previews = sheets.map((sheet) => ({
    name: sheet.name,
    ...buildSheetPreview(sheet.matrix, sheet.rowNumbers),
  }));

  const warnings = [];
  let index = -1;

  if (options.sheetName) {
    index = previews.findIndex((p) => p.name === options.sheetName);
    if (index < 0) warnings.push(`未找到工作表「${options.sheetName}」，已自动选择`);
  }
  if (index < 0) {
    index = previews.findIndex((p) => p.mapping.partNo != null && p.mapping.declDate != null);
    if (index < 0) {
      index = 0;
      warnings.push('未能自动识别料号或报关日期列，请手动调整字段映射');
    }
  }

  const sheet = sheets[index];
  const preview = previews[index];
  const rows = matrixToRows(sheet.matrix, sheet.rowNumbers, preview.headerIndex);
  const mapping = options.mapping || preview.mapping;
  const { records, errors, skippedEmpty } = mapRows(rows, mapping, {
    defaultCurrency: options.defaultCurrency,
  });

  if (!records.length) warnings.push('没有解析出有效数据行');

  return {
    fileName: fileName || '',
    sheetName: sheet.name,
    sheets: previews,
    headerIndex: preview.headerIndex,
    headerRowNumber: preview.headerRowNumber,
    headers: preview.headers,
    previewRows: preview.previewRows,
    totalRows: preview.totalRows,
    mapping,
    partNoFromModel: preview.partNoFromModel,
    rows,
    records,
    errors,
    skippedEmpty,
    warnings,
  };
}

export {
  FIELD_DEFS,
  FIELD_ALIASES,
  CURRENCY_NAMES,
  readWorkbook,
  sheetToMatrix,
  buildSheetPreview,
  matrixToRows,
  mapRows,
  parseFile,
  parseDateValue,
  parseNumberValue,
  parseCurrencyValue,
  parseCsvMatrix,
  extractPartNoFromSpec,
  yearFromDeclNo,
  matchHeaderField,
  md5Hex,
};

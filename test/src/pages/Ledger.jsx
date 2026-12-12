import { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  listItems,
  updateItem,
  deleteItem,
  multiOriginSummary,
  allRowsForExport,
  getYears,
  getCurrencies,
} from '../lib/db';
import { num, text } from '../lib/format';
import { Empty, Modal, Pager, toast } from '../components/ui';

const EMPTY_FILTERS = {
  keyword: '',
  partNo: '',
  year: '',
  from: '',
  to: '',
  country: '',
  declNo: '',
  currency: '',
};

const PAGE_SIZES = [20, 50, 100, 200];

const EXPORT_COLUMNS = [
  { header: '料号', key: 'part_no', width: 18 },
  { header: '品名', key: 'description', width: 24 },
  { header: '规格型号', key: 'model', width: 30 },
  { header: '报关日期', key: 'decl_date', width: 14 },
  { header: '报关单号', key: 'decl_no', width: 22 },
  { header: '项号', key: 'item_no', width: 8 },
  { header: '原产国', key: 'origin_country', width: 14 },
  { header: '数量', key: 'quantity', width: 12 },
  { header: '单位', key: 'unit', width: 8 },
  { header: '单价', key: 'unit_price', width: 12 },
  { header: '总价', key: 'amount', width: 14 },
  { header: '币制', key: 'currency', width: 8 },
  { header: '供应商', key: 'supplier', width: 24 },
];

const EDIT_KEYS = [
  'part_no',
  'decl_date',
  'decl_no',
  'item_no',
  'description',
  'origin_country',
  'quantity',
  'unit',
  'unit_price',
  'amount',
  'currency',
  'supplier',
  'transport_mode',
  'bl_no',
  'remark',
];

function toForm(row) {
  const form = {};
  for (const key of EDIT_KEYS) form[key] = row[key] == null ? '' : String(row[key]);
  return form;
}

function toNumber(value) {
  const trimmed = String(value ?? '').trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

function SortableTh({ col, label, className = '', sort, order, onSort }) {
  const active = sort === col;
  return (
    <th
      className={`sortable ${className} ${active ? 'sorted' : ''}`}
      onClick={() => onSort(col)}
    >
      {label}
      <span className="arrow">{active ? (order === 'asc' ? '↑' : '↓') : '↕'}</span>
    </th>
  );
}

export default function Ledger() {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [sort, setSort] = useState('decl_date');
  const [order, setOrder] = useState('desc');
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(null);

  const years = useMemo(() => getYears(), [version]);
  const currencies = useMemo(() => getCurrencies(), [version]);
  const multiSet = useMemo(
    () => new Set(multiOriginSummary(5000).map((part) => part.partNo)),
    [version]
  );
  const data = useMemo(
    () => listItems({ ...filters, page, pageSize, sort, order }),
    [filters, page, pageSize, sort, order, version]
  );

  const hasFilters = Object.values(filters).some((value) => value !== '');

  const patchFilter = (key, value) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPage(1);
  };

  const handleSort = (col) => {
    if (sort === col) setOrder(order === 'asc' ? 'desc' : 'asc');
    else {
      setSort(col);
      setOrder('asc');
    }
  };

  const openEdit = (row) => {
    setEditing(row);
    setForm(toForm(row));
  };

  const closeEdit = () => {
    setEditing(null);
    setForm(null);
  };

  const saveEdit = () => {
    const payload = {
      part_no: form.part_no.trim(),
      decl_date: form.decl_date.trim(),
      decl_no: form.decl_no.trim(),
      item_no: form.item_no.trim(),
      description: form.description.trim(),
      origin_country: form.origin_country.trim(),
      quantity: toNumber(form.quantity),
      unit: form.unit.trim(),
      unit_price: toNumber(form.unit_price),
      amount: toNumber(form.amount),
      currency: form.currency.trim(),
      supplier: form.supplier.trim(),
      transport_mode: form.transport_mode.trim(),
      bl_no: form.bl_no.trim(),
      remark: form.remark.trim(),
    };
    if (!payload.part_no || !payload.decl_date) {
      toast('料号与报关日期不能为空', 'err');
      return;
    }
    payload.year = Number(payload.decl_date.slice(0, 4)) || null;

    const res = updateItem(editing.id, payload);
    if (res.changes) toast('已保存', 'ok');
    closeEdit();
    setVersion((v) => v + 1);
  };

  const removeRow = (row) => {
    const ok = window.confirm(
      `确认删除这条记录？\n料号：${row.part_no || ''}\n报关单号：${row.decl_no || ''}`
    );
    if (!ok) return;
    const res = deleteItem(row.id);
    if (res.changes) toast('已删除', 'ok');
    if (data.items.length <= 1 && page > 1) setPage(page - 1);
    setVersion((v) => v + 1);
  };

  const exportFiltered = () => {
    try {
      const rows = allRowsForExport(filters);
      if (!rows.length) {
        toast('当前筛选没有可导出的记录', 'err');
        return;
      }
      const sheetData = rows.map((row) => {
        const item = {};
        for (const column of EXPORT_COLUMNS) {
          item[column.header] = row[column.key] == null ? '' : row[column.key];
        }
        return item;
      });
      const sheet = XLSX.utils.json_to_sheet(sheetData);
      sheet['!cols'] = EXPORT_COLUMNS.map((column) => ({ wch: column.width }));
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, '报关明细');
      XLSX.writeFile(book, `报关台账_筛选结果_${new Date().toISOString().slice(0, 10)}.xlsx`);
      toast(`已导出 ${rows.length} 条明细`, 'ok');
    } catch (err) {
      toast(err.message || '导出失败', 'err');
    }
  };

  const emptyState = hasFilters ? (
    <Empty icon="⌕" title="没有匹配的记录">
      调整筛选条件后再试，也可以前往
      <a href="#/import" style={{ color: 'var(--brand)' }}>
        数据导入
      </a>
      补充更多报关资料。
    </Empty>
  ) : (
    <Empty icon="▤" title="还没有报关记录">
      前往
      <a href="#/import" style={{ color: 'var(--brand)' }}>
        数据导入
      </a>
      导入历史报关资料（Excel / CSV），即可在这里逐条查看料号、日期、报关单号、价格与原产国。
    </Empty>
  );

  return (
    <div className="card">
      <form
        className="filters"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setVersion((v) => v + 1);
        }}
      >
        <div className="field" style={{ minWidth: 210 }}>
          <label>关键词</label>
          <div className="search-box">
            <input
              type="search"
              placeholder="料号 / 品名 / 报关单号 / 供应商"
              value={filters.keyword}
              onChange={(e) => patchFilter('keyword', e.target.value)}
            />
          </div>
        </div>
        <div className="field" style={{ width: 140 }}>
          <label>料号</label>
          <input
            type="text"
            value={filters.partNo}
            onChange={(e) => patchFilter('partNo', e.target.value)}
          />
        </div>
        <div className="field" style={{ width: 120 }}>
          <label>年份</label>
          <select value={filters.year} onChange={(e) => patchFilter('year', e.target.value)}>
            <option value="">全部</option>
            {years.map((y) => (
              <option value={y.year} key={y.year}>
                {y.year}
              </option>
            ))}
          </select>
        </div>
        <div className="field" style={{ width: 145 }}>
          <label>起始日期</label>
          <input
            type="date"
            value={filters.from}
            onChange={(e) => patchFilter('from', e.target.value)}
          />
        </div>
        <div className="field" style={{ width: 145 }}>
          <label>结束日期</label>
          <input
            type="date"
            value={filters.to}
            onChange={(e) => patchFilter('to', e.target.value)}
          />
        </div>
        <div className="field" style={{ width: 140 }}>
          <label>原产国</label>
          <input
            type="text"
            placeholder="如 日本"
            value={filters.country}
            onChange={(e) => patchFilter('country', e.target.value)}
          />
        </div>
        <div className="field" style={{ width: 150 }}>
          <label>报关单号</label>
          <input
            type="text"
            value={filters.declNo}
            onChange={(e) => patchFilter('declNo', e.target.value)}
          />
        </div>
        <div className="field" style={{ width: 110 }}>
          <label>币制</label>
          <select
            value={filters.currency}
            onChange={(e) => patchFilter('currency', e.target.value)}
          >
            <option value="">全部</option>
            {currencies.map((code) => (
              <option value={code} key={code}>
                {code}
              </option>
            ))}
          </select>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="submit" className="btn btn-primary">
            查询
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setFilters(EMPTY_FILTERS);
              setPage(1);
            }}
          >
            重置
          </button>
        </div>
      </form>

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '11px 18px',
          borderBottom: '1px solid var(--line-soft)',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <div className="hint-line">
          共 <strong>{num(data.total, 0)}</strong> 条记录 · 数量合计{' '}
          <strong>{num(data.aggregate.qty, 2)}</strong> · 报关单{' '}
          <strong>{num(data.aggregate.decls, 0)}</strong> 张 · 料号{' '}
          <strong>{num(data.aggregate.parts, 0)}</strong> 个
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className="muted" style={{ fontSize: 12 }}>
            每页
          </span>
          <select
            style={{ height: 28, padding: '0 6px', fontSize: 12 }}
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
          >
            {PAGE_SIZES.map((size) => (
              <option value={size} key={size}>
                {size}
              </option>
            ))}
          </select>
          <button type="button" className="btn btn-sm" onClick={exportFiltered}>
            导出当前筛选结果
          </button>
        </div>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <SortableTh col="part_no" label="料号" sort={sort} order={order} onSort={handleSort} />
              <th>品名</th>
              <th>规格型号</th>
              <SortableTh col="decl_date" label="报关日期" sort={sort} order={order} onSort={handleSort} />
              <SortableTh col="decl_no" label="报关单号" sort={sort} order={order} onSort={handleSort} />
              <th>项号</th>
              <SortableTh col="origin_country" label="原产国" sort={sort} order={order} onSort={handleSort} />
              <SortableTh
                col="quantity"
                label="数量"
                className="num"
                sort={sort}
                order={order}
                onSort={handleSort}
              />
              <th>单位</th>
              <SortableTh
                col="unit_price"
                label="单价"
                className="num"
                sort={sort}
                order={order}
                onSort={handleSort}
              />
              <SortableTh
                col="amount"
                label="总价"
                className="num"
                sort={sort}
                order={order}
                onSort={handleSort}
              />
              <th>币制</th>
              <th>供应商</th>
              <th style={{ width: 96 }}>操作</th>
            </tr>
          </thead>
          <tbody>
            {data.items.length ? (
              data.items.map((row) => (
                <tr key={row.id}>
                  <td className="mono strong">
                    {text(row.part_no)}
                    {multiSet.has(row.part_no) ? (
                      <span
                        className="tag tag-amber"
                        title="该料号存在多个原产国"
                        style={{ fontSize: 10.5, padding: '1px 6px', marginLeft: 4 }}
                      >
                        多国
                      </span>
                    ) : null}
                  </td>
                  <td className="truncate" title={row.description || ''}>
                    {text(row.description)}
                  </td>
                  <td className="truncate muted" title={row.model || ''} style={{ maxWidth: 200 }}>
                    {text(row.model)}
                  </td>
                  <td>{text(row.decl_date)}</td>
                  <td className="mono">{text(row.decl_no)}</td>
                  <td className="muted">{text(row.item_no)}</td>
                  <td>
                    {row.origin_country ? (
                      <span className="tag tag-teal">{row.origin_country}</span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="num">{num(row.quantity, 3)}</td>
                  <td className="muted">{text(row.unit)}</td>
                  <td className="num mono">{num(row.unit_price, 4)}</td>
                  <td className="num">{num(row.amount, 2)}</td>
                  <td>
                    <span className="tag tag-blue">{row.currency || 'CNY'}</span>
                  </td>
                  <td className="truncate" title={row.supplier || ''}>
                    {text(row.supplier)}
                  </td>
                  <td>
                    <button type="button" className="btn btn-sm" onClick={() => openEdit(row)}>
                      编辑
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      title="删除"
                      onClick={() => removeRow(row)}
                    >
                      删
                    </button>
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={14}>{emptyState}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Pager
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        onChange={(next) => setPage(next)}
      />

      {editing && form ? (
        <Modal
          title="编辑报关记录"
          onClose={closeEdit}
          footer={
            <>
              <button type="button" className="btn" onClick={closeEdit}>
                取消
              </button>
              <button type="button" className="btn btn-primary" onClick={saveEdit}>
                保存修改
              </button>
            </>
          }
        >
          <div className="form-grid">
            <div className="field">
              <label>料号 *</label>
              <input type="text" value={form.part_no} onChange={(e) => setForm({ ...form, part_no: e.target.value })} />
            </div>
            <div className="field">
              <label>报关日期 *</label>
              <input type="date" value={form.decl_date} onChange={(e) => setForm({ ...form, decl_date: e.target.value })} />
            </div>
            <div className="field">
              <label>报关单号</label>
              <input type="text" value={form.decl_no} onChange={(e) => setForm({ ...form, decl_no: e.target.value })} />
            </div>
            <div className="field">
              <label>项号</label>
              <input type="text" value={form.item_no} onChange={(e) => setForm({ ...form, item_no: e.target.value })} />
            </div>
            <div className="field full">
              <label>品名</label>
              <input
                type="text"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </div>
            <div className="field">
              <label>原产国</label>
              <input
                type="text"
                value={form.origin_country}
                onChange={(e) => setForm({ ...form, origin_country: e.target.value })}
              />
            </div>
            <div className="field">
              <label>数量</label>
              <input
                type="number"
                step="any"
                value={form.quantity}
                onChange={(e) => setForm({ ...form, quantity: e.target.value })}
              />
            </div>
            <div className="field">
              <label>单位</label>
              <input type="text" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} />
            </div>
            <div className="field">
              <label>单价</label>
              <input
                type="number"
                step="any"
                value={form.unit_price}
                onChange={(e) => setForm({ ...form, unit_price: e.target.value })}
              />
            </div>
            <div className="field">
              <label>总价</label>
              <input
                type="number"
                step="any"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
              />
            </div>
            <div className="field">
              <label>币制</label>
              <input
                type="text"
                value={form.currency}
                onChange={(e) => setForm({ ...form, currency: e.target.value })}
              />
            </div>
            <div className="field">
              <label>供应商</label>
              <input
                type="text"
                value={form.supplier}
                onChange={(e) => setForm({ ...form, supplier: e.target.value })}
              />
            </div>
            <div className="field">
              <label>运输方式</label>
              <input
                type="text"
                value={form.transport_mode}
                onChange={(e) => setForm({ ...form, transport_mode: e.target.value })}
              />
            </div>
            <div className="field">
              <label>提单号</label>
              <input type="text" value={form.bl_no} onChange={(e) => setForm({ ...form, bl_no: e.target.value })} />
            </div>
            <div className="field full">
              <label>备注</label>
              <textarea
                rows={2}
                value={form.remark}
                onChange={(e) => setForm({ ...form, remark: e.target.value })}
              />
            </div>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

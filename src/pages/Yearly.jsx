import { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { summaryByYear, summaryByYearPart, allRowsForExport } from '../lib/db';
import { num } from '../lib/format';
import { Empty, Loading, toast } from '../components/ui';
import { BarChartV } from './Overview';

const EXPORT_COLUMNS = [
  { header: '料号', key: 'part_no', width: 18 },
  { header: '报关日期', key: 'decl_date', width: 14 },
  { header: '年份', key: 'year', width: 8 },
  { header: '报关单号', key: 'decl_no', width: 22 },
  { header: '项号', key: 'item_no', width: 8 },
  { header: '品名', key: 'description', width: 24 },
  { header: '规格型号', key: 'model', width: 30 },
  { header: '商品编号', key: 'hs_code', width: 14 },
  { header: '原产国', key: 'origin_country', width: 14 },
  { header: '数量', key: 'quantity', width: 12 },
  { header: '单位', key: 'unit', width: 8 },
  { header: '单价', key: 'unit_price', width: 12 },
  { header: '总价', key: 'amount', width: 14 },
  { header: '币制', key: 'currency', width: 8 },
  { header: '供应商', key: 'supplier', width: 24 },
  { header: '运输方式', key: 'transport_mode', width: 12 },
  { header: '提单号', key: 'bl_no', width: 18 },
  { header: '备注', key: 'remark', width: 20 },
];

function exportDetails(year) {
  try {
    const rows = allRowsForExport(year ? { year } : {});
    if (!rows.length) {
      toast(year ? `${year} 年暂无明细可导出` : '暂无可导出的明细', 'err');
      return;
    }
    const data = rows.map((row) => {
      const item = {};
      for (const column of EXPORT_COLUMNS) {
        item[column.header] = row[column.key] == null ? '' : row[column.key];
      }
      return item;
    });
    const sheet = XLSX.utils.json_to_sheet(data);
    sheet['!cols'] = EXPORT_COLUMNS.map((column) => ({ wch: column.width }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, '报关明细');
    XLSX.writeFile(book, `报关台账_${year || '全部'}_${new Date().toISOString().slice(0, 10)}.xlsx`);
    toast(`已导出 ${rows.length} 条明细`, 'ok');
  } catch (err) {
    toast(err.message || '导出失败', 'err');
  }
}

export default function Yearly() {
  const [years, setYears] = useState(null);
  const [selectedYear, setSelectedYear] = useState('');
  const [partRows, setPartRows] = useState([]);

  useEffect(() => {
    const rows = summaryByYear();
    setYears(rows);
    if (rows.length) setSelectedYear(String(rows[0].year));
  }, []);

  useEffect(() => {
    if (!years) return;
    setPartRows(summaryByYearPart(selectedYear || undefined));
  }, [years, selectedYear]);

  if (!years) return <Loading />;

  if (!years.length) {
    return (
      <div className="card">
        <Empty icon="▥" title="还没有年度汇总数据">
          导入报关资料后，系统会按年度与料号汇总数量、金额与均价。
        </Empty>
        <div style={{ textAlign: 'center', paddingBottom: 24 }}>
          <a className="btn btn-primary" href="#/import">
            导入报关资料
          </a>
        </div>
      </div>
    );
  }

  const chartItems = [...years]
    .sort((a, b) => a.year - b.year)
    .map((y) => ({ label: String(y.year), value: y.amountCny, qty: y.totalQty }));

  const maxQty = Math.max(1, ...partRows.map((row) => row.totalQty || 0));
  const totalQty = partRows.reduce((sum, row) => sum + (row.totalQty || 0), 0);
  const totalCny = partRows.reduce((sum, row) => sum + (row.amountCny || 0), 0);

  return (
    <div>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <h2>年度总览</h2>
          <span className="hint">金额为各币种按设置汇率折算人民币合计</span>
        </div>
        <div className="card-body">
          <BarChartV items={chartItems} height={280} secondaryKey="qty" secondaryLabel="数量" />
          <div className="table-wrap" style={{ marginTop: 8 }}>
            <table>
              <thead>
                <tr>
                  <th>年份</th>
                  <th className="num">报关单数</th>
                  <th className="num">料号数</th>
                  <th className="num">明细行数</th>
                  <th className="num">数量合计</th>
                  <th className="num">金额（折人民币）</th>
                  <th>原币构成</th>
                  <th style={{ width: 110 }} />
                </tr>
              </thead>
              <tbody>
                {years.map((y) => (
                  <tr key={y.year}>
                    <td className="strong">{y.year}</td>
                    <td className="num">{num(y.declCount, 0)}</td>
                    <td className="num">{num(y.partCount, 0)}</td>
                    <td className="num">{num(y.rowCount, 0)}</td>
                    <td className="num">{num(y.totalQty, 2)}</td>
                    <td className="num strong">{num(y.amountCny, 2)}</td>
                    <td>
                      {Object.entries(y.currencies).map(([code, value]) => (
                        <span className="tag" key={code} style={{ marginRight: 4 }}>
                          {code} {num(value.amount, 2)}
                        </span>
                      ))}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setSelectedYear(String(y.year))}
                      >
                        查看明细
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>年度 × 料号 数量汇总</h2>
          <div style={{ display: 'flex', gap: 9, alignItems: 'center' }}>
            <select value={selectedYear} onChange={(e) => setSelectedYear(e.target.value)}>
              <option value="">全部年份</option>
              {years.map((y) => (
                <option value={String(y.year)} key={y.year}>
                  {y.year} 年
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-sm" onClick={() => exportDetails(selectedYear)}>
              {selectedYear ? '导出该年度明细' : '导出全部明细'}
            </button>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            gap: 26,
            padding: '14px 18px',
            borderBottom: '1px solid var(--line-soft)',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <div className="muted" style={{ fontSize: 11.5 }}>
              料号数
            </div>
            <div style={{ fontSize: 18, fontWeight: 640 }}>{num(partRows.length, 0)}</div>
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11.5 }}>
              数量合计
            </div>
            <div style={{ fontSize: 18, fontWeight: 640 }}>{num(totalQty, 2)}</div>
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11.5 }}>
              金额合计（折人民币）
            </div>
            <div style={{ fontSize: 18, fontWeight: 640 }}>{num(totalCny, 2)}</div>
          </div>
        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>料号</th>
                <th>品名</th>
                <th className="num">数量合计</th>
                <th>占比</th>
                <th className="num">加权均价</th>
                <th className="num">金额（折人民币）</th>
                <th className="num">报关单数</th>
                <th className="num">明细行数</th>
                <th>原币</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {partRows.length ? (
                partRows.map((row) => (
                  <tr key={`${row.year}-${row.partNo}`}>
                    <td className="mono strong">{row.partNo}</td>
                    <td className="truncate">{row.description || '—'}</td>
                    <td className="num strong">{num(row.totalQty, 3)}</td>
                    <td style={{ minWidth: 120 }}>
                      <div className="bar-track">
                        <div
                          className="bar-fill"
                          style={{ width: `${Math.max(1, ((row.totalQty || 0) / maxQty) * 100)}%` }}
                        />
                      </div>
                    </td>
                    <td className="num mono">{num(row.avgPrice, 4)}</td>
                    <td className="num">{num(row.amountCny, 2)}</td>
                    <td className="num">{num(row.declCount, 0)}</td>
                    <td className="num muted">{num(row.rowCount, 0)}</td>
                    <td>
                      {Object.entries(row.currencies).map(([code, amount]) => (
                        <span className="tag" key={code} style={{ marginRight: 4 }}>
                          {code} {num(amount, 2)}
                        </span>
                      ))}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          window.location.hash = '#/parts';
                        }}
                      >
                        分析
                      </button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={10}>
                    <Empty title="暂无数据">当前年份下没有料号汇总数据。</Empty>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

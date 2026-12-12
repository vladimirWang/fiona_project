import { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  allRowsForExport,
  deleteBatch,
  exportDatabaseBytes,
  getCurrencies,
  getRates,
  getStats,
  listBatches,
  listImportedFiles,
  replaceDatabase,
  setSetting,
} from '../lib/db';
import { num, text } from '../lib/format';
import { Empty, Modal, toast } from '../components/ui';

const EXPORT_COLUMNS = [
  { header: '料号', key: 'part_no', width: 18 },
  { header: '品名', key: 'description', width: 24 },
  { header: '规格型号', key: 'model', width: 28 },
  { header: '商品编号(HS)', key: 'hs_code', width: 14 },
  { header: '报关日期', key: 'decl_date', width: 14 },
  { header: '年份', key: 'year', width: 8 },
  { header: '报关单号', key: 'decl_no', width: 22 },
  { header: '项号', key: 'item_no', width: 8 },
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
  { header: '来源文件', key: 'source_file', width: 26 },
];

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** 生成 YYYYMMDD 时间戳，用于备份文件名 */
function dayStamp() {
  const now = new Date();
  return `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
}

function timeText(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN');
}

/** 汇率表单初值：全部转成字符串便于受控输入 */
function initialRateForm() {
  const rates = getRates();
  const form = {};
  for (const [code, value] of Object.entries(rates)) form[code] = String(value);
  return form;
}

export default function Settings() {
  const restoreRef = useRef(null);

  const [version, setVersion] = useState(0);
  const [form, setForm] = useState(initialRateForm);
  const [pendingBatch, setPendingBatch] = useState(null);
  const [restoreFile, setRestoreFile] = useState(null);
  const [needReload, setNeedReload] = useState(false);

  const rates = useMemo(() => getRates(), [version]);
  const codes = useMemo(
    () => Array.from(new Set([...Object.keys(rates), ...getCurrencies()])).sort(),
    [rates, version]
  );
  const stats = useMemo(() => getStats(), [version]);
  const batches = useMemo(() => listBatches(20), [version]);
  const importedFiles = useMemo(() => listImportedFiles(10), [version]);

  const saveRates = () => {
    const payload = {};
    for (const code of codes) {
      if (code === 'CNY') continue;
      const raw = String(form[code] ?? '').trim();
      if (raw === '') continue;
      const value = Number(raw);
      if (!Number.isFinite(value) || value <= 0) {
        toast(`${code} 汇率必须是大于 0 的数字`, 'err');
        return;
      }
      payload[code] = value;
    }
    setSetting('currency_rates', payload);
    setVersion((v) => v + 1);
    toast('汇率已保存，年度汇总金额将按新汇率重新计算', 'ok');
  };

  const exportAll = () => {
    try {
      const rows = allRowsForExport();
      if (!rows.length) {
        toast('还没有可导出的记录', 'err');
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
      XLSX.writeFile(book, `报关台账_全部明细_${dayStamp()}.xlsx`);
      toast(`已导出 ${rows.length} 条明细`, 'ok');
    } catch (err) {
      toast(err.message || '导出失败', 'err');
    }
  };

  const downloadBackup = () => {
    try {
      const bytes = exportDatabaseBytes();
      const blob = new Blob([bytes], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `customs-${dayStamp()}.db`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('数据库备份已开始下载', 'ok');
    } catch (err) {
      toast(err.message || '备份失败', 'err');
    }
  };

  const pickRestoreFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const header = new TextDecoder().decode(bytes.subarray(0, 15));
      if (header !== 'SQLite format 3') {
        toast('这不是有效的 SQLite 数据库文件', 'err');
        return;
      }
      setRestoreFile({ name: file.name, bytes });
    } catch (err) {
      toast(err.message || '读取备份文件失败', 'err');
    }
  };

  const confirmRestore = async () => {
    if (!restoreFile) return;
    try {
      await replaceDatabase(restoreFile.bytes);
      setRestoreFile(null);
      setNeedReload(true);
      setVersion((v) => v + 1);
      toast('备份已恢复，请刷新页面以加载最新数据', 'ok');
    } catch (err) {
      toast(err.message || '恢复备份失败', 'err');
    }
  };

  const removeBatch = () => {
    if (!pendingBatch) return;
    const res = deleteBatch(pendingBatch.id);
    setPendingBatch(null);
    setVersion((v) => v + 1);
    toast(res.changes ? '批次记录已删除' : '批次记录不存在', res.changes ? 'ok' : 'err');
  };

  return (
    <>
      {needReload ? (
        <div className="warn-line" style={{ marginBottom: 16, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>数据库已替换，页面上的统计仍是旧数据，请刷新页面。</span>
          <button type="button" className="btn btn-sm" onClick={() => window.location.reload()}>
            立即刷新
          </button>
        </div>
      ) : null}

      <div className="grid grid-2">
        <div className="card">
          <div className="card-head">
            <h2>币制汇率（折算人民币）</h2>
            <span className="hint">用于年度金额汇总</span>
          </div>
          <div className="card-body">
            <div className="hint-line" style={{ marginBottom: 12 }}>
              修改后点击保存。系统内所有「折人民币」金额会按此汇率重新计算；留空表示沿用默认汇率。
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))',
                gap: 10,
              }}
            >
              {codes.map((code) => (
                <div className="field" key={code}>
                  <label>1 {code} = ? CNY</label>
                  <input
                    type="number"
                    step="0.0001"
                    min="0"
                    disabled={code === 'CNY'}
                    value={code === 'CNY' ? '1' : form[code] ?? ''}
                    onChange={(e) => setForm({ ...form, [code]: e.target.value })}
                  />
                </div>
              ))}
            </div>
            <div style={{ marginTop: 16 }}>
              <button type="button" className="btn btn-primary" onClick={saveRates}>
                保存汇率
              </button>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <h2>数据与备份</h2>
          </div>
          <div className="card-body">
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button type="button" className="btn" onClick={exportAll}>
                导出全部明细（Excel）
              </button>
              <button type="button" className="btn" onClick={downloadBackup}>
                下载数据库备份
              </button>
              <button type="button" className="btn btn-danger" onClick={() => restoreRef.current?.click()}>
                恢复数据库备份
              </button>
              <input
                ref={restoreRef}
                type="file"
                accept=".db,.sqlite,.sqlite3"
                style={{ display: 'none' }}
                onChange={pickRestoreFile}
              />
            </div>
            <div className="divider" />
            <dl className="kv-list">
              <dt>数据记录</dt>
              <dd>{num(stats.rows, 0)} 条</dd>
              <dt>报关单</dt>
              <dd>{num(stats.decls, 0)} 张</dd>
              <dt>料号</dt>
              <dd>{num(stats.parts, 0)} 个</dd>
              <dt>数据区间</dt>
              <dd>
                {text(stats.first_date)} ~ {text(stats.last_date)}
              </dd>
              <dt>存储位置</dt>
              <dd className="mono">浏览器 IndexedDB · customs.db</dd>
            </dl>
            <div className="hint-line" style={{ marginTop: 12 }}>
              建议每周下载一次数据库备份并另存到共享盘；恢复备份会覆盖当前浏览器内的全部数据。
            </div>
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head">
          <h2>导入批次</h2>
          <span className="hint">最近 {batches.length} 次</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>时间</th>
                <th>文件</th>
                <th>工作表</th>
                <th className="num">总行数</th>
                <th className="num">写入</th>
                <th className="num">跳过</th>
                <th style={{ width: 90 }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {batches.length ? (
                batches.map((batch) => (
                  <tr key={batch.id}>
                    <td className="muted">{timeText(batch.created_at)}</td>
                    <td className="truncate" title={batch.file_name || ''}>
                      {text(batch.file_name)}
                    </td>
                    <td>{text(batch.sheet_name)}</td>
                    <td className="num">{num(batch.total_rows, 0)}</td>
                    <td className="num strong">{num(batch.inserted_rows, 0)}</td>
                    <td className="num muted">{num(batch.skipped_rows, 0)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => setPendingBatch(batch)}
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7}>
                    <Empty icon="▤" title="还没有导入批次">
                      前往 <a href="#/import" style={{ color: 'var(--brand)' }}>数据导入</a> 导入 Excel / CSV 后会生成批次记录。
                    </Empty>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head">
          <h2>导入记录</h2>
          <span className="hint">最近 {importedFiles.length} 个文件</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>时间</th>
                <th>文件</th>
                <th>状态</th>
                <th className="num">写入</th>
                <th className="num">更新</th>
              </tr>
            </thead>
            <tbody>
              {importedFiles.length ? (
                importedFiles.map((file) => (
                  <tr key={file.id}>
                    <td className="muted">{timeText(file.imported_at)}</td>
                    <td className="truncate" title={file.file_name || ''}>
                      {text(file.file_name)}
                    </td>
                    <td>
                      <span className={`tag ${file.status === 'ok' ? 'tag-green' : 'tag-amber'}`}>
                        {file.status === 'ok' ? '成功' : text(file.status)}
                      </span>
                    </td>
                    <td className="num strong">{num(file.inserted, 0)}</td>
                    <td className="num muted">{num(file.updated, 0)}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={5}>
                    <Empty icon="⇪" title="还没有导入记录">
                      浏览器版本不会自动扫描文件夹，每次导入的结果都会记录在这里。
                    </Empty>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {pendingBatch ? (
        <Modal
          title="删除导入批次"
          onClose={() => setPendingBatch(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setPendingBatch(null)}>
                取消
              </button>
              <button type="button" className="btn btn-primary" onClick={removeBatch}>
                确认删除
              </button>
            </>
          }
        >
          <div className="warn-line">
            仅删除该批次记录，不会删除已导入的报关明细。删除后批次列表中将不再显示本次导入。
          </div>
          <dl className="kv-list" style={{ marginTop: 14 }}>
            <dt>文件</dt>
            <dd className="truncate">{text(pendingBatch.file_name)}</dd>
            <dt>时间</dt>
            <dd>{timeText(pendingBatch.created_at)}</dd>
            <dt>写入</dt>
            <dd>{num(pendingBatch.inserted_rows, 0)} 行</dd>
          </dl>
        </Modal>
      ) : null}

      {restoreFile ? (
        <Modal
          title="恢复数据库备份"
          onClose={() => setRestoreFile(null)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setRestoreFile(null)}>
                取消
              </button>
              <button type="button" className="btn btn-danger" onClick={confirmRestore}>
                确认覆盖当前数据
              </button>
            </>
          }
        >
          <div className="warn-line">
            恢复会用备份文件的内容完全覆盖当前浏览器内的数据库，现有数据将无法找回。建议先「下载数据库备份」。
          </div>
          <dl className="kv-list" style={{ marginTop: 14 }}>
            <dt>备份文件</dt>
            <dd className="mono truncate">{restoreFile.name}</dd>
            <dt>文件大小</dt>
            <dd>{num(restoreFile.bytes.length / 1024, 1)} KB</dd>
          </dl>
        </Modal>
      ) : null}
    </>
  );
}

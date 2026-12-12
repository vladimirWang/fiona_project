import { Fragment, useMemo, useRef, useState } from 'react';
import { FIELD_DEFS, parseFile } from '../lib/parse';
import {
  DEFAULT_RATES,
  deleteBatch,
  insertRows,
  listBatches,
  listImportedFiles,
  saveImportedFile,
} from '../lib/db';
import { num, text } from '../lib/format';
import { Empty, Loading, Modal, toast } from '../components/ui';

const ACCEPT_EXT = ['.xlsx', '.xlsm', '.csv'];
const CURRENCY_OPTIONS = ['CNY', ...Object.keys(DEFAULT_RATES).filter((code) => code !== 'CNY').sort()];
const STEPS = ['选择文件', '字段映射', '确认导入'];

function StepBar({ step }) {
  return (
    <div className="steps">
      {STEPS.map((label, i) => (
        <Fragment key={label}>
          <div className={`step ${step === i + 1 ? 'active' : ''} ${step > i + 1 ? 'done' : ''}`}>
            <span className="idx">{step > i + 1 ? '✓' : i + 1}</span>
            {label}
          </div>
          {i < STEPS.length - 1 ? <span className="step-sep" /> : null}
        </Fragment>
      ))}
    </div>
  );
}

function formatCell(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (value == null) return '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return String(value);
}

function timeText(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('zh-CN');
}

/** 过滤出支持的文件类型，忽略隐藏文件与 Excel 临时文件 */
function pickSupported(fileList) {
  return Array.from(fileList || []).filter((file) => {
    const name = file.name || '';
    if (!name || name.startsWith('.') || name.startsWith('~$')) return false;
    const idx = name.lastIndexOf('.');
    const ext = idx >= 0 ? name.slice(idx).toLowerCase() : '';
    return ACCEPT_EXT.includes(ext);
  });
}

export default function Import() {
  const fileRef = useRef(null);
  const folderRef = useRef(null);

  const [step, setStep] = useState(1);
  const [queue, setQueue] = useState([]);
  const [current, setCurrent] = useState(null);
  const [mapping, setMapping] = useState({});
  const [currency, setCurrency] = useState('CNY');
  const [results, setResults] = useState([]);
  const [busy, setBusy] = useState('');
  const [dragging, setDragging] = useState(false);
  const [version, setVersion] = useState(0);
  const [pendingBatch, setPendingBatch] = useState(null);

  const importedFiles = useMemo(() => listImportedFiles(30), [version]);
  const batches = useMemo(() => listBatches(20), [version]);

  const parsed = current ? current.parsed : null;
  const missing = [];
  if (mapping.partNo == null) missing.push('料号');
  if (mapping.declDate == null) missing.push('报关日期');

  const summary = results.reduce(
    (acc, item) => ({
      inserted: acc.inserted + item.inserted,
      skipped: acc.skipped + item.skipped,
      invalid: acc.invalid + item.invalidRows,
      rows: acc.rows + item.totalRows,
    }),
    { inserted: 0, skipped: 0, invalid: 0, rows: 0 }
  );

  const errorList = results.flatMap((item) =>
    item.errors.map((err) => ({ fileName: item.fileName, row: err.row, message: err.message }))
  );

  const resetAll = () => {
    setStep(1);
    setCurrent(null);
    setQueue([]);
    setMapping({});
    setResults([]);
    setBusy('');
  };

  const loadFile = async (file, rest) => {
    setBusy(`正在解析 ${file.name}…`);
    try {
      const bytes = await file.arrayBuffer();
      const next = await parseFile(bytes, file.name, { defaultCurrency: currency });
      setCurrent({ file, bytes, parsed: next });
      setMapping({ ...next.mapping });
      setQueue(rest);
      setStep(2);
    } catch (err) {
      toast(`${file.name} 解析失败：${err.message || err}`, 'err');
      if (rest.length) {
        await loadFile(rest[0], rest.slice(1));
        return;
      }
      setCurrent(null);
      setQueue([]);
      setStep(1);
    } finally {
      setBusy('');
    }
  };

  const handleFiles = async (fileList) => {
    const picked = pickSupported(fileList);
    if (!picked.length) {
      toast('未找到可导入的文件，仅支持 .xlsx / .xlsm / .csv', 'err');
      return;
    }
    setResults([]);
    await loadFile(picked[0], picked.slice(1));
  };

  const onPick = async (event) => {
    const list = event.target.files;
    event.target.value = '';
    await handleFiles(list);
  };

  const switchSheet = async (name) => {
    if (!current) return;
    setBusy(`正在读取工作表 ${name}…`);
    try {
      const next = await parseFile(current.bytes, current.file.name, {
        sheetName: name,
        defaultCurrency: currency,
      });
      setCurrent({ ...current, parsed: next });
      setMapping({ ...next.mapping });
    } catch (err) {
      toast(err.message || '切换工作表失败', 'err');
    } finally {
      setBusy('');
    }
  };

  const patchMapping = (key, value) => {
    setMapping((prev) => {
      const next = { ...prev };
      if (value === '') {
        delete next[key];
        return next;
      }
      const index = Number(value);
      // 同一列不能被两个字段同时占用
      Object.keys(next).forEach((other) => {
        if (other !== key && Number(next[other]) === index) delete next[other];
      });
      next[key] = index;
      return next;
    });
  };

  const skipCurrent = async () => {
    if (!queue.length) return;
    await loadFile(queue[0], queue.slice(1));
  };

  const runImport = async () => {
    if (!current || missing.length) return;
    setBusy('正在导入…');
    try {
      const next = await parseFile(current.bytes, current.file.name, {
        sheetName: parsed.sheetName,
        mapping,
        defaultCurrency: currency,
      });
      if (!next.records.length) {
        toast('没有可导入的有效数据行，请检查字段映射', 'err');
        return;
      }
      const inserted = insertRows(next.records, {
        fileName: current.file.name,
        sheetName: next.sheetName,
        mapping,
      });
      saveImportedFile({
        // 浏览器环境拿不到完整路径，用文件名作为唯一键
        filePath: current.file.name,
        fileName: current.file.name,
        size: current.file.size,
        mtime: current.file.lastModified,
        status: 'ok',
        inserted: inserted.inserted,
        updated: inserted.skipped,
        message: `工作表 ${next.sheetName} · 解析 ${next.totalRows} 行 · 无效 ${next.errors.length} 行`,
      });
      setResults((prev) => [
        ...prev,
        {
          fileName: current.file.name,
          sheetName: next.sheetName,
          totalRows: next.totalRows,
          inserted: inserted.inserted,
          skipped: inserted.skipped,
          invalidRows: next.errors.length,
          skippedEmpty: next.skippedEmpty,
          errors: next.errors,
          warnings: next.warnings,
        },
      ]);
      setVersion((v) => v + 1);
      toast(`已导入 ${inserted.inserted} 行`, 'ok');
      if (queue.length) {
        await loadFile(queue[0], queue.slice(1));
      } else {
        setStep(3);
      }
    } catch (err) {
      toast(err.message || '导入失败', 'err');
    } finally {
      setBusy('');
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
      {step === 1 ? (
        <div className="card">
          <StepBar step={1} />
          <div className="card-body">
            <div
              className={`dropzone ${dragging ? 'dragover' : ''}`}
              onClick={() => fileRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={async (e) => {
                e.preventDefault();
                setDragging(false);
                await handleFiles(e.dataTransfer.files);
              }}
            >
              <div className="dz-ico">⇪</div>
              <h3>拖入 Excel / CSV 文件，或点击选择</h3>
              <p>支持 .xlsx / .xlsm / .csv；表头会自动识别，也可手动调整</p>
              <div style={{ marginTop: 14, display: 'flex', gap: 9, justifyContent: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={(e) => {
                    e.stopPropagation();
                    fileRef.current?.click();
                  }}
                >
                  选择文件
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    folderRef.current?.click();
                  }}
                >
                  选择文件夹
                </button>
              </div>
            </div>
            {/* 隐藏的选择器放在 dropzone 之外，避免 click 事件冒泡导致重复打开选择框 */}
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,.xlsm,.csv"
              multiple
              style={{ display: 'none' }}
              onChange={onPick}
            />
            <input
              ref={folderRef}
              type="file"
              multiple
              webkitdirectory=""
              style={{ display: 'none' }}
              onChange={onPick}
            />
            <div className="hint-line" style={{ marginTop: 10 }}>
              浏览器版无法像桌面版那样自动监听文件夹，需手动选择文件或文件夹；文件夹中仅导入 .xlsx / .xlsm / .csv。
            </div>
            {busy ? <Loading text={busy} /> : null}
            <div className="divider" />
            <div className="section-title">导入说明</div>
            <ul className="hint-line" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.9 }}>
              <li>系统会自动识别表头中的料号、报关日期、报关单号、单价、数量、原产国、币制等列，识别不出的可手动指定。</li>
              <li>「料号」与「报关日期」为必填字段；缺少任一字段的行会被跳过并提示。</li>
              <li>重复导入同一批数据会自动去重（按报关单号 + 料号 + 项号 + 日期 + 数量 + 单价判断）。</li>
              <li>如果单价为空但有总价和数量，系统会自动倒算单价；反之亦然。</li>
              <li>老版 .xls 文件请先用 Excel 另存为 .xlsx 后再导入。</li>
            </ul>
          </div>
        </div>
      ) : null}

      {step === 2 && current && parsed ? (
        <div className="card">
          <StepBar step={2} />
          <div className="card-body">
            {busy ? <Loading text={busy} /> : null}
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                flexWrap: 'wrap',
                marginBottom: 14,
              }}
            >
              <div>
                <div className="section-title" style={{ margin: 0 }}>
                  文件：{current.file.name}
                </div>
                <div className="hint-line">
                  表头位于第 {parsed.headerRowNumber} 行 · 检测到 {parsed.totalRows} 行数据
                  {queue.length ? ` · 后续还有 ${queue.length} 个文件待处理` : ''}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
                {parsed.sheets.length > 1 ? (
                  <div className="field">
                    <label>工作表</label>
                    <select value={parsed.sheetName} onChange={(e) => switchSheet(e.target.value)}>
                      {parsed.sheets.map((sheet) => (
                        <option key={sheet.name} value={sheet.name}>
                          {sheet.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                <div className="field">
                  <label>缺省币制</label>
                  <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                    {CURRENCY_OPTIONS.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {parsed.partNoFromModel ? (
              <div className="warn-line" style={{ marginBottom: 12 }}>
                未发现独立的「料号」列，系统将从「规格型号」中自动提取料号（例如 4|3|VISHAY|SSB44HE3-A/H →
                SSB44HE3-A/H），原始规格型号会一并保存。
              </div>
            ) : null}
            {parsed.warnings.map((warning) => (
              <div className="warn-line" key={warning} style={{ marginBottom: 12 }}>
                {warning}
              </div>
            ))}

            <div className="section-title">
              字段映射 <span className="hint-line" style={{ fontWeight: 400 }}>（* 为必填）</span>
            </div>
            <div className="mapping-grid">
              {FIELD_DEFS.map((def) => (
                <div className={`map-item ${def.required ? 'req' : ''}`} key={def.key}>
                  <div className="map-label">
                    <span>
                      {def.label} {def.required ? <span className="req-mark">*</span> : null}
                    </span>
                    {mapping[def.key] != null ? <span className="tag tag-green">已匹配</span> : null}
                  </div>
                  <select
                    value={mapping[def.key] == null ? '' : mapping[def.key]}
                    onChange={(e) => patchMapping(def.key, e.target.value)}
                  >
                    <option value="">— 不导入 —</option>
                    {parsed.headers.map((header, idx) => (
                      <option key={`${def.key}-${idx}`} value={idx}>
                        {header}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            <div className="divider" />
            <div className="section-title">数据预览（前 {Math.min(8, parsed.previewRows.length)} 行）</div>
            <div
              className="table-wrap"
              style={{ border: '1px solid var(--line)', borderRadius: 9, maxHeight: 300 }}
            >
              <table className="preview-table">
                <thead>
                  <tr>
                    <th>行号</th>
                    {parsed.headers.map((header, idx) => {
                      const mapped = FIELD_DEFS.find((def) => Number(mapping[def.key]) === idx);
                      return (
                        <th key={`${header}-${idx}`} className={mapped ? 'sorted' : ''}>
                          {header}
                          {mapped ? (
                            <div style={{ fontSize: 10, color: 'var(--brand)', fontWeight: 500 }}>
                              → {mapped.label}
                            </div>
                          ) : null}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {parsed.previewRows.slice(0, 8).map((row) => (
                    <tr key={row.sourceRow}>
                      <td className="muted">{row.sourceRow}</td>
                      {row.cells.map((cell, idx) => {
                        const mapped = FIELD_DEFS.find((def) => Number(mapping[def.key]) === idx);
                        return (
                          <td
                            key={`${row.sourceRow}-${idx}`}
                            className={mapped ? 'strong' : 'muted'}
                            style={mapped ? { background: '#f3f8ff' } : undefined}
                          >
                            {formatCell(cell)}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginTop: 18,
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', gap: 9 }}>
                <button type="button" className="btn" onClick={resetAll}>
                  ← 重新选择文件
                </button>
                {queue.length ? (
                  <button type="button" className="btn" onClick={skipCurrent} disabled={Boolean(busy)}>
                    跳过此文件
                  </button>
                ) : null}
              </div>
              <div style={{ display: 'flex', gap: 9, alignItems: 'center' }}>
                {missing.length ? (
                  <span className="hint-line" style={{ color: 'var(--red)' }}>
                    请先指定：{missing.join('、')}
                  </span>
                ) : null}
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={missing.length > 0 || Boolean(busy)}
                  onClick={runImport}
                >
                  确认导入 {parsed.totalRows} 行
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="card">
          <StepBar step={3} />
          <div className="card-body">
            {results.length ? (
              <>
                <div className="result-box ok">
                  <div className="result-stat">
                    <div className="n" style={{ color: '#15803d' }}>
                      {num(summary.inserted, 0)}
                    </div>
                    <div className="l">成功写入</div>
                  </div>
                  <div className="result-stat">
                    <div className="n" style={{ color: '#b45309' }}>
                      {num(summary.skipped, 0)}
                    </div>
                    <div className="l">重复跳过</div>
                  </div>
                  <div className="result-stat">
                    <div className="n" style={{ color: '#b91c1c' }}>
                      {num(summary.invalid, 0)}
                    </div>
                    <div className="l">无效行</div>
                  </div>
                  <div className="result-stat">
                    <div className="n">{num(summary.rows, 0)}</div>
                    <div className="l">解析数据行</div>
                  </div>
                  <div style={{ marginLeft: 'auto', fontSize: 12.5, color: '#4b6b57' }}>
                    {results.length > 1
                      ? `共 ${results.length} 个文件`
                      : `文件：${results[0].fileName}`}
                  </div>
                </div>

                {results.length > 1 ? (
                  <div style={{ marginTop: 16 }}>
                    <div className="section-title">各文件结果</div>
                    <div
                      className="table-wrap"
                      style={{ border: '1px solid var(--line)', borderRadius: 9 }}
                    >
                      <table>
                        <thead>
                          <tr>
                            <th>文件</th>
                            <th>工作表</th>
                            <th className="num">解析行</th>
                            <th className="num">写入</th>
                            <th className="num">跳过</th>
                            <th className="num">无效</th>
                          </tr>
                        </thead>
                        <tbody>
                          {results.map((item, idx) => (
                            <tr key={`${item.fileName}-${idx}`}>
                              <td className="truncate" title={item.fileName}>
                                {item.fileName}
                              </td>
                              <td>{text(item.sheetName)}</td>
                              <td className="num">{num(item.totalRows, 0)}</td>
                              <td className="num strong">{num(item.inserted, 0)}</td>
                              <td className="num muted">{num(item.skipped, 0)}</td>
                              <td className="num muted">{num(item.invalidRows, 0)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}

                {errorList.length ? (
                  <div style={{ marginTop: 16 }}>
                    <div className="section-title">
                      未导入的行（前 {Math.min(100, errorList.length)} 条
                      {errorList.length > 100 ? `，共 ${errorList.length} 条` : ''}）
                    </div>
                    <div
                      className="table-wrap"
                      style={{ border: '1px solid var(--line)', borderRadius: 9, maxHeight: 240 }}
                    >
                      <table>
                        <thead>
                          <tr>
                            {results.length > 1 ? <th>文件</th> : null}
                            <th>行号</th>
                            <th>原因</th>
                          </tr>
                        </thead>
                        <tbody>
                          {errorList.slice(0, 100).map((err, idx) => (
                            <tr key={`${err.fileName}-${err.row}-${idx}`}>
                              {results.length > 1 ? (
                                <td className="truncate" title={err.fileName}>
                                  {err.fileName}
                                </td>
                              ) : null}
                              <td className="muted">{text(err.row)}</td>
                              <td>{err.message}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="hint-line" style={{ marginTop: 8 }}>
                      这些行通常缺少料号或报关日期，补齐后重新导入即可（不会产生重复数据）。
                    </div>
                  </div>
                ) : null}

                <div style={{ display: 'flex', gap: 10, marginTop: 20, flexWrap: 'wrap' }}>
                  <a className="btn btn-primary" href="#/ledger">
                    查看台账
                  </a>
                  <a className="btn" href="#/summary">
                    查看年度汇总
                  </a>
                  <button type="button" className="btn" onClick={resetAll}>
                    继续导入其他文件
                  </button>
                </div>
              </>
            ) : (
              <Empty icon="⇪" title="本次没有导入任何数据">
                所有文件都被跳过了，可以重新选择文件再试一次。
                <br />
                <button type="button" className="btn btn-primary" style={{ marginTop: 14 }} onClick={resetAll}>
                  继续导入其他文件
                </button>
              </Empty>
            )}
          </div>
        </div>
      ) : null}

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head">
          <h2>导入历史</h2>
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
                <th>说明</th>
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
                    <td className="truncate muted" title={file.message || ''} style={{ maxWidth: 320 }}>
                      {text(file.message)}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6}>
                    <Empty icon="⇪" title="还没有导入记录">
                      选择 Excel / CSV 文件导入后，这里会留下每个文件的处理结果。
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
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => setPendingBatch(batch)}>
                        删除
                      </button>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7}>
                    <Empty icon="▤" title="还没有导入批次">
                      每次确认导入都会生成一条批次记录，包含文件、工作表与写入行数。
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
    </>
  );
}

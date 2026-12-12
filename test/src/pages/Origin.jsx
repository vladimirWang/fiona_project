import { Fragment, useEffect, useState } from 'react';
import { originChangeSummary } from '../lib/db';
import { num } from '../lib/format';
import { Empty, Kpi, Loading, toast } from '../components/ui';

function partsLink(partNo) {
  return `#/parts?kw=${encodeURIComponent(partNo)}`;
}

export default function Origin() {
  const [rows, setRows] = useState(null);

  useEffect(() => {
    try {
      setRows(originChangeSummary(2000));
    } catch (err) {
      toast(err.message || '原产国变更数据加载失败', 'err');
      setRows([]);
    }
  }, []);

  if (!rows) return <Loading />;

  if (!rows.length) {
    return (
      <div className="card">
        <Empty icon="⇄" title="没有检测到原产国变更">
          当前数据中，每个料号的原产国都保持一致。导入更多历史报关资料后，系统会自动比对同一料号前后报关的原产国是否发生变化。
        </Empty>
      </div>
    );
  }

  const totalChanges = rows.reduce((sum, r) => sum + r.changeCount, 0);
  const countrySet = new Set(rows.flatMap((r) => r.countries));

  const countryMap = new Map();
  for (const r of rows) {
    for (const c of r.countryStats) {
      if (!countryMap.has(c.country)) {
        countryMap.set(c.country, { country: c.country, qty: 0, records: 0, parts: new Set() });
      }
      const item = countryMap.get(c.country);
      item.qty += c.qty;
      item.records += c.records;
      item.parts.add(r.partNo);
    }
  }
  const countryRows = Array.from(countryMap.values())
    .map((c) => ({ country: c.country, qty: c.qty, records: c.records, partCount: c.parts.size }))
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 15);
  const maxQty = Math.max(1, ...countryRows.map((c) => c.qty));

  return (
    <div>
      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <Kpi
          label="原产国变更料号"
          value={num(rows.length, 0)}
          unit="个"
          foot="存在前后不同原产国"
          tone="warn"
        />
        <Kpi
          label="累计切换次数"
          value={num(totalChanges, 0)}
          unit="次"
          foot="按报关时间顺序统计"
        />
        <Kpi
          label="涉及原产国"
          value={num(countrySet.size, 0)}
          unit="个"
          foot="这些料号涉及的国家"
          tone="accent"
        />
        <Kpi
          label="切换最多料号"
          value={<span style={{ fontSize: 17 }}>{rows[0].partNo}</span>}
          foot={`${rows[0].changeCount} 次切换`}
          tone="ok"
        />
      </div>

      <div className="card">
        <div className="card-head">
          <h2>原产国变更清单</h2>
          <span className="hint">按报关日期排序，连续相同国家合并为一段</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>料号</th>
                <th>品名</th>
                <th>原产国变更序列</th>
                <th className="num">切换次数</th>
                <th>首次 → 当前</th>
                <th>最近变更</th>
                <th className="num">数量合计</th>
                <th style={{ width: 80 }} />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.partNo}>
                  <td>
                    <a className="mono strong" href={partsLink(r.partNo)} style={{ color: 'var(--brand)' }}>
                      {r.partNo}
                    </a>
                  </td>
                  <td className="truncate">{r.description || '—'}</td>
                  <td>
                    <div
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 4,
                        alignItems: 'center',
                        maxWidth: 360,
                      }}
                    >
                      {r.sequence.slice(0, 5).map((seg, i) => (
                        <Fragment key={`${r.partNo}-${i}`}>
                          {i > 0 ? (
                            <span className="muted" style={{ fontSize: 11 }}>
                              →
                            </span>
                          ) : null}
                          <span
                            className={`tag ${i === Math.min(r.sequence.length, 5) - 1 ? 'tag-blue' : 'tag-teal'}`}
                            title={`${seg.from || ''} ~ ${seg.to || ''}，${seg.records} 条`}
                          >
                            {seg.country}
                            {seg.records > 1 ? ` ×${seg.records}` : ''}
                          </span>
                        </Fragment>
                      ))}
                      {r.sequence.length > 5 ? (
                        <span className="tag" style={{ background: '#f3f6fb' }}>
                          … 共 {r.sequence.length} 段
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td
                    className="num strong"
                    style={{ color: r.changeCount > 3 ? 'var(--red)' : 'var(--ink)' }}
                  >
                    {r.changeCount}
                  </td>
                  <td>
                    {r.firstCountry} <span className="muted">→</span> {r.lastCountry}
                  </td>
                  <td className="muted">{r.lastChangeDate || '—'}</td>
                  <td className="num">{num(r.totalQty, 2)}</td>
                  <td>
                    <a className="btn btn-sm" href={partsLink(r.partNo)}>
                      查看
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head">
          <h2>变更料号的国家分布汇总</h2>
          <span className="hint">这些料号在各原产国的数量合计</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>原产国</th>
                <th className="num">料号数</th>
                <th className="num">报关记录数</th>
                <th className="num">数量合计</th>
                <th>占比</th>
              </tr>
            </thead>
            <tbody>
              {countryRows.map((c) => (
                <tr key={c.country}>
                  <td>
                    <span className="tag tag-teal">{c.country}</span>
                  </td>
                  <td className="num">{num(c.partCount, 0)}</td>
                  <td className="num">{num(c.records, 0)}</td>
                  <td className="num strong">{num(c.qty, 2)}</td>
                  <td style={{ minWidth: 160 }}>
                    <div className="bar-track">
                      <div
                        className="bar-fill"
                        style={{ width: `${Math.max(1, (c.qty / maxQty) * 100)}%` }}
                      />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { summaryByYear, summaryByYearPart, multiOriginSummary, getStats, getCountries, getRates, toCny } from '../lib/db';
import { num, shortMoney } from '../lib/format';
import { Empty, Kpi, Loading } from '../components/ui';

const COLOR_MAIN = '#2563eb';
const COLOR_ALT = '#0e9aa7';

/** 年度柱状图（金额 + 可选第二序列数量），对应旧版 barChartV */
export function BarChartV({
  items,
  height = 260,
  width = 1000,
  valueFormatter = shortMoney,
  labelKey = 'label',
  valueKey = 'value',
  secondaryKey = null,
  secondaryLabel = '',
}) {
  if (!items.length) {
    return <Empty title="暂无数据">导入报关资料后即可查看趋势。</Empty>;
  }

  const padL = 76;
  const padR = 20;
  const padT = 18;
  const padB = 46;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const max = Math.max(
    1,
    ...items.map((d) => Number(d[valueKey]) || 0),
    ...(secondaryKey ? items.map((d) => Number(d[secondaryKey]) || 0) : [0])
  );
  const slot = plotW / items.length;
  const barW = Math.min(56, slot * (secondaryKey ? 0.3 : 0.5));

  return (
    <div>
      <svg className="chart" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet">
        {[0, 1, 2, 3, 4].map((i) => {
          const y = padT + (plotH / 4) * i;
          return (
            <g key={`grid-${i}`}>
              <line className="grid-line" x1={padL} y1={y} x2={width - padR} y2={y} />
              <text x={padL - 10} y={y + 4} textAnchor="end">
                {valueFormatter(max - (max / 4) * i, true)}
              </text>
            </g>
          );
        })}

        {items.map((item, index) => {
          const cx = padL + slot * index + slot / 2;
          const value = Number(item[valueKey]) || 0;
          const barH = Math.max(2, (value / max) * plotH);
          const x = secondaryKey ? cx - barW - 3 : cx - barW / 2;
          const y = padT + plotH - barH;
          const secondary = secondaryKey ? Number(item[secondaryKey]) || 0 : 0;
          const secondaryH = Math.max(2, (secondary / max) * plotH);

          return (
            <g key={`bar-${index}-${item[labelKey]}`}>
              <rect className="bar" x={x} y={y} width={barW} height={barH} rx={3} fill={COLOR_MAIN}>
                <title>{`${item[labelKey]}：${valueFormatter(value)}`}</title>
              </rect>
              {secondaryKey ? (
                <rect
                  className="bar"
                  x={cx + 3}
                  y={padT + plotH - secondaryH}
                  width={barW}
                  height={secondaryH}
                  rx={3}
                  fill={COLOR_ALT}
                >
                  <title>{`${item[labelKey]} ${secondaryLabel}：${valueFormatter(secondary)}`}</title>
                </rect>
              ) : null}
              <text className="bar-label" x={cx} y={y - 6} textAnchor="middle">
                {valueFormatter(value, true)}
              </text>
              <text x={cx} y={height - padB + 20} textAnchor="middle">
                {item[labelKey]}
              </text>
            </g>
          );
        })}

        <line className="axis-line" x1={padL} y1={padT + plotH} x2={width - padR} y2={padT + plotH} />
      </svg>

      {secondaryKey ? (
        <div className="legend" style={{ marginTop: 8, justifyContent: 'center' }}>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: COLOR_MAIN }} />
            金额
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: COLOR_ALT }} />
            {secondaryLabel || '数量'}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** 横向占比条列表，对应旧版 hbarList */
export function BarList({ items, labelKey = 'label', valueKey = 'value', formatter = (v) => num(v, 2), color = COLOR_ALT }) {
  if (!items.length) return <div className="hint-line">暂无数据</div>;
  const max = Math.max(1, ...items.map((item) => Number(item[valueKey]) || 0));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
      {items.map((item) => (
        <div key={item[labelKey]}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, marginBottom: 4 }}>
            <span>{item[labelKey]}</span>
            <span className="muted">{formatter(item[valueKey])}</span>
          </div>
          <div className="bar-track">
            <div
              className="bar-fill"
              style={{
                width: `${Math.max(2, ((Number(item[valueKey]) || 0) / max) * 100)}%`,
                background: color,
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function loadOverview() {
  const stats = getStats();
  if (!stats.rows) return { empty: true };

  const years = summaryByYear();
  const latest = years[0];
  const prev = years[1];
  const rates = getRates();

  const currencyTotals = new Map();
  for (const y of years) {
    for (const [code, value] of Object.entries(y.currencies)) {
      const acc = currencyTotals.get(code) || { amount: 0, amountCny: 0 };
      acc.amount += value.amount || 0;
      acc.amountCny += toCny(value.amount, code, rates);
      currencyTotals.set(code, acc);
    }
  }

  return {
    empty: false,
    stats,
    years,
    latest,
    prev,
    multiOrigin: multiOriginSummary(6),
    latestPartRows: latest ? summaryByYearPart(latest.year) : [],
    currencyItems: Array.from(currencyTotals.entries())
      .map(([code, value]) => ({ label: code, value: Math.round(value.amountCny * 100) / 100 }))
      .sort((a, b) => b.value - a.value),
    countryItems: getCountries()
      .slice(0, 8)
      .map((row) => ({ label: row.c, value: row.n })),
  };
}

export default function Overview() {
  const [state, setState] = useState(null);

  useEffect(() => {
    setState(loadOverview());
  }, []);

  if (!state) return <Loading />;

  if (state.empty) {
    return (
      <div className="card">
        <Empty icon="▤" title="还没有报关数据">
          把历史报关资料（Excel / CSV）导入进来，系统会自动识别料号、日期、报关单号、单价、原产国与数量，并生成年度汇总。
        </Empty>
        <div style={{ textAlign: 'center', paddingBottom: 24 }}>
          <a className="btn btn-primary" href="#/import">
            导入报关资料
          </a>
        </div>
      </div>
    );
  }

  const { stats, years, latest, prev, multiOrigin, latestPartRows, currencyItems, countryItems } = state;

  const yoy = latest && prev && prev.amountCny ? ((latest.amountCny - prev.amountCny) / prev.amountCny) * 100 : null;
  const totalQty = years.reduce((sum, y) => sum + (y.totalQty || 0), 0);
  const totalCny = years.reduce((sum, y) => sum + (y.amountCny || 0), 0);

  const chartItems = [...years]
    .sort((a, b) => a.year - b.year)
    .map((y) => ({ label: String(y.year), value: y.amountCny, qty: y.totalQty }));

  const topByQty = [...latestPartRows]
    .sort((a, b) => (b.totalQty || 0) - (a.totalQty || 0))
    .slice(0, 6)
    .map((row) => ({ label: row.partNo, value: row.totalQty }));

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 14 }}>
        <a className="btn btn-primary" href="#/import">
          导入数据
        </a>
      </div>

      <div className="grid grid-4" style={{ marginBottom: 16 }}>
        <Kpi
          label="报关明细记录"
          value={num(stats.rows, 0)}
          unit="条"
          foot={`覆盖 ${num(stats.decls, 0)} 张报关单`}
        />
        <Kpi
          label="涉及料号"
          value={num(stats.parts, 0)}
          unit="个"
          foot={`原产国 ${num(stats.countries, 0)} 个`}
          tone="accent"
        />
        <Kpi
          label="累计数量"
          value={shortMoney(totalQty)}
          foot={`${stats.first_date || '—'} 至 ${stats.last_date || '—'}`}
          tone="ok"
        />
        <Kpi
          label="累计金额（折人民币）"
          value={shortMoney(totalCny)}
          foot={latest ? `${latest.year} 年 ${yoy == null ? '—' : `${yoy >= 0 ? '+' : ''}${yoy.toFixed(1)}% 同比`}` : '—'}
          tone="warn"
        />
      </div>

      <div className="grid grid-2">
        <div className="card">
          <div className="card-head">
            <h2>年度金额与数量趋势</h2>
            <span className="hint">金额按设置汇率折算人民币</span>
          </div>
          <div className="card-body">
            <BarChartV items={chartItems} height={300} secondaryKey="qty" secondaryLabel="数量" />
          </div>
        </div>
        <div className="card">
          <div className="card-head">
            <h2>{latest ? `${latest.year} 年数量 TOP 料号` : '数量 TOP 料号'}</h2>
            <a className="btn btn-sm btn-ghost" href="#/summary">
              查看全部 →
            </a>
          </div>
          <div className="card-body">
            <BarList items={topByQty} formatter={(v) => num(v, 2)} />
          </div>
        </div>
      </div>

      <div className="grid grid-2" style={{ marginTop: 16 }}>
        <div className="card">
          <div className="card-head">
            <h2>币种构成</h2>
            <span className="hint">金额按设置汇率折算人民币</span>
          </div>
          <div className="card-body">
            <BarList items={currencyItems} formatter={(v) => shortMoney(v)} color={COLOR_MAIN} />
          </div>
        </div>
        <div className="card">
          <div className="card-head">
            <h2>原产国分布 TOP 8</h2>
            <span className="hint">按报关明细行数排序</span>
          </div>
          <div className="card-body">
            <BarList items={countryItems} formatter={(v) => `${num(v, 0)} 行`} />
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head">
          <h2>年度汇总速览</h2>
          <a className="btn btn-sm btn-ghost" href="#/summary">
            进入年度汇总 →
          </a>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>年份</th>
                <th className="num">报关单数</th>
                <th className="num">料号数</th>
                <th className="num">明细行数</th>
                <th className="num">总数量</th>
                <th className="num">金额（折人民币）</th>
                <th>原币构成</th>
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
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head">
          <h2>多原产国料号</h2>
          <span className="hint">同一料号来自多个原产国，点击料号查看数量与价格对比</span>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>料号</th>
                <th>品名</th>
                <th>原产国分布</th>
                <th className="num">国家数</th>
                <th className="num">数量合计</th>
              </tr>
            </thead>
            <tbody>
              {multiOrigin.length ? (
                multiOrigin.map((part) => (
                  <tr key={part.partNo}>
                    <td>
                      <a className="mono strong" href="#/parts" style={{ color: 'var(--brand)' }}>
                        {part.partNo}
                      </a>
                    </td>
                    <td className="truncate">{part.description || '—'}</td>
                    <td>
                      {part.countries.map((c) => (
                        <span className="tag tag-teal" key={c.country} style={{ marginRight: 4 }}>
                          {c.country} {shortMoney(c.qty)}
                        </span>
                      ))}
                    </td>
                    <td className="num">{part.countryCount}</td>
                    <td className="num">{num(part.totalQty, 0)}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={5}>
                    <Empty title="暂无多原产国料号">同一料号出现多个原产国后会在这里显示。</Empty>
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

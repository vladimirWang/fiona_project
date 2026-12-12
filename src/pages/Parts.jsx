import { useEffect, useState } from 'react';
import { partList, partDetail } from '../lib/db';
import { num, shortMoney } from '../lib/format';
import { Empty, Loading, toast } from '../components/ui';
import { BarChartV, BarList } from './Overview';

const COLOR_MAIN = '#2563eb';
const COLOR_ALT = '#0e9aa7';

/** 从 hash 中读取 kw= 关键词（Origin 页「查看」按钮会带过来） */
function hashKeyword() {
  const query = window.location.hash.split('?')[1] || '';
  return new URLSearchParams(query).get('kw') || '';
}

/** 历史价格折线，对应旧版 lineChart */
function PriceLineChart({ points, height = 250, width = 900, color = COLOR_MAIN }) {
  if (!points.length) {
    return <Empty title="暂无价格记录">该料号还没有可用的单价记录。</Empty>;
  }

  const padL = 64;
  const padR = 24;
  const padT = 20;
  const padB = 44;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const values = points.map((p) => Number(p.price) || 0);
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (max === min) {
    max = min + Math.max(1, min * 0.1);
    min = Math.max(0, min - Math.max(1, min * 0.1));
  }
  const padding = (max - min) * 0.15;
  min = Math.max(0, min - padding);
  max += padding;

  const xAt = (i) => (points.length === 1 ? padL + plotW / 2 : padL + (plotW / (points.length - 1)) * i);
  const yAt = (v) => padT + plotH - ((v - min) / (max - min)) * plotH;

  const line = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(Number(p.price)).toFixed(1)}`)
    .join(' ');
  const area = `${line} L${xAt(points.length - 1).toFixed(1)},${padT + plotH} L${xAt(0).toFixed(1)},${padT + plotH} Z`;
  const step = Math.max(1, Math.ceil(points.length / 10));

  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet">
      <defs>
        <linearGradient id="price-line-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.18" />
          <stop offset="100%" stopColor={color} stopOpacity="0.01" />
        </linearGradient>
      </defs>

      {[0, 1, 2, 3, 4].map((i) => {
        const y = padT + (plotH / 4) * i;
        return (
          <g key={`grid-${i}`}>
            <line className="grid-line" x1={padL} y1={y} x2={width - padR} y2={y} />
            <text x={padL - 10} y={y + 4} textAnchor="end">
              {num(max - ((max - min) / 4) * i, 4)}
            </text>
          </g>
        );
      })}

      <path d={area} fill="url(#price-line-fill)" />
      <path d={line} fill="none" stroke={color} strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />

      {points.map((p, i) => (
        <g key={`${p.date}-${i}`}>
          <circle cx={xAt(i)} cy={yAt(Number(p.price))} r="3.4" fill="#fff" stroke={color} strokeWidth="2">
            <title>{`${p.date} · ${num(p.price, 4)} ${p.currency} · 数量 ${num(p.qty, 2)}`}</title>
          </circle>
          {i % step === 0 || i === points.length - 1 ? (
            <text x={xAt(i)} y={height - padB + 20} textAnchor="middle">
              {p.date || ''}
            </text>
          ) : null}
        </g>
      ))}

      <line className="axis-line" x1={padL} y1={padT + plotH} x2={width - padR} y2={padT + plotH} />
    </svg>
  );
}

function PartDetail({ detail }) {
  const d = detail;
  const countryRows = d.byCountryDetail || [];
  const yearItems = [...d.byYear]
    .sort((a, b) => a.year - b.year)
    .map((y) => ({ label: String(y.year), value: y.qty, amount: y.amountCny }));

  const prices = d.priceHistory;
  const cur = prices.length ? prices[prices.length - 1].currency : '';
  const first = prices.length ? prices[0].price : null;
  const last = prices.length ? prices[prices.length - 1].price : null;
  const change = first && last ? ((last - first) / first) * 100 : null;

  return (
    <div>
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-body">
          <div className="detail-head">
            <div>
              <div className="detail-title mono">{d.partNo}</div>
              <div className="detail-sub">
                {d.description || '未填写品名'} · 原产国{' '}
                {d.byCountry
                  .map((c) => c.country)
                  .slice(0, 3)
                  .join(' / ') || '—'}
              </div>
            </div>
            <div className="stat-strip">
              <div className="s">
                <div className="v">{num(d.totalQty, 2)}</div>
                <div className="k">累计数量</div>
              </div>
              <div className="s">
                <div className="v">{num(d.totalAmountCny, 0)}</div>
                <div className="k">累计金额（CNY）</div>
              </div>
              <div className="s">
                <div className="v">{num(d.records, 0)}</div>
                <div className="k">报关记录</div>
              </div>
              <div className="s">
                <div className="v">{d.firstDate || '—'}</div>
                <div className="k">首次报关</div>
              </div>
              <div className="s">
                <div className="v">{d.lastDate || '—'}</div>
                <div className="k">最近报关</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="card-head">
          <h2>原产国对比</h2>
          <span className="hint">
            {countryRows.length > 1
              ? `该料号来自 ${countryRows.length} 个原产国，数量与价格对照如下`
              : '该料号目前只有一个原产国'}
          </span>
        </div>
        {countryRows.length > 1 ? (
          <div className="card-body" style={{ paddingBottom: 4 }}>
            <div className="grid grid-2">
              <div>
                <div className="section-title">数量分布（按原产国）</div>
                <BarList
                  items={countryRows.map((c) => ({ label: c.country, value: c.qty }))}
                  formatter={(v) => num(v, 0)}
                />
              </div>
              <div>
                <div className="section-title">加权均价（折人民币）</div>
                <BarList
                  items={countryRows.map((c) => ({ label: c.country, value: c.avgPriceCny || 0 }))}
                  formatter={(v) => num(v, 4)}
                  color={COLOR_MAIN}
                />
              </div>
            </div>
          </div>
        ) : null}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>原产国</th>
                <th className="num">报关次数</th>
                <th className="num">数量</th>
                <th>数量占比</th>
                <th className="num">均价(CNY)</th>
                <th className="num">最低价</th>
                <th className="num">最高价</th>
                <th className="num">最近单价</th>
                <th>最近日期</th>
              </tr>
            </thead>
            <tbody>
              {countryRows.map((c) => (
                <tr key={c.country}>
                  <td>
                    <span className="tag tag-teal">{c.country}</span>
                  </td>
                  <td className="num">{num(c.records, 0)}</td>
                  <td className="num strong">{num(c.qty, 2)}</td>
                  <td style={{ minWidth: 120 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div className="bar-track" style={{ flex: 1 }}>
                        <div className="bar-fill" style={{ width: `${Math.max(1, c.qtyShare)}%` }} />
                      </div>
                      <span className="muted" style={{ fontSize: 11, width: 42, textAlign: 'right' }}>
                        {c.qtyShare}%
                      </span>
                    </div>
                  </td>
                  <td className="num mono">{num(c.avgPriceCny, 4)}</td>
                  <td className="num muted">{num(c.minPriceCny, 4)}</td>
                  <td className="num muted">{num(c.maxPriceCny, 4)}</td>
                  <td className="num">
                    {num(c.lastPrice, 4)} <span className="muted">{c.lastCurrency || ''}</span>
                  </td>
                  <td className="muted">{c.lastDate || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-2" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-head">
            <h2>历史价格走势</h2>
            <span className="hint">
              {prices.length
                ? `${prices.length} 次 · ${cur}${change == null ? '' : ` · 首末${change >= 0 ? '上涨' : '下跌'} ${Math.abs(change).toFixed(1)}%`}`
                : ''}
            </span>
          </div>
          <div className="card-body">
            <PriceLineChart points={prices} height={250} />
          </div>
        </div>
        <div className="card">
          <div className="card-head">
            <h2>年度数量</h2>
          </div>
          <div className="card-body">
            <BarChartV items={yearItems} height={250} valueFormatter={(v) => num(v, 0)} />
          </div>
        </div>
      </div>

      <div className="grid grid-2" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="card-head">
            <h2>供应商分布（按数量）</h2>
          </div>
          <div className="card-body">
            <BarList
              items={d.bySupplier.map((c) => ({ label: c.supplier, value: c.qty }))}
              formatter={(v) => num(v, 2)}
              color={COLOR_MAIN}
            />
          </div>
        </div>
        <div className="card">
          <div className="card-head">
            <h2>币种构成</h2>
          </div>
          <div className="card-body">
            <BarList
              items={(d.byCurrency || []).map((c) => ({ label: c.currency, value: c.amount }))}
              formatter={(v) => num(v, 2)}
              color={COLOR_ALT}
            />
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>报关记录明细</h2>
          <span className="hint">按日期升序，共 {d.records} 条</span>
        </div>
        <div className="table-wrap" style={{ maxHeight: 420 }}>
          <table>
            <thead>
              <tr>
                <th>报关日期</th>
                <th>报关单号</th>
                <th>项号</th>
                <th>原产国</th>
                <th className="num">数量</th>
                <th>单位</th>
                <th className="num">单价</th>
                <th className="num">总价</th>
                <th>币制</th>
                <th>供应商</th>
              </tr>
            </thead>
            <tbody>
              {d.rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.decl_date || '—'}</td>
                  <td className="mono">{r.decl_no || '—'}</td>
                  <td className="muted">{r.item_no || '—'}</td>
                  <td>
                    {r.origin_country ? <span className="tag tag-teal">{r.origin_country}</span> : '—'}
                  </td>
                  <td className="num">{num(r.quantity, 3)}</td>
                  <td className="muted">{r.unit || '—'}</td>
                  <td className="num mono">{num(r.unit_price, 4)}</td>
                  <td className="num">{num(r.amount, 2)}</td>
                  <td>
                    <span className="tag tag-blue">{r.currency || 'CNY'}</span>
                  </td>
                  <td className="truncate">{r.supplier || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/** 保留当前选中项；否则优先匹配完整关键词，再退回列表首项 */
function pickSelection(rows, query, prev) {
  if (prev && rows.some((p) => p.part_no === prev)) return prev;
  const exact = rows.find((p) => p.part_no === query);
  return (exact && exact.part_no) || (rows[0] && rows[0].part_no) || '';
}

export default function Parts() {
  // URL 带入的关键词只在挂载时读取一次
  const [keyword, setKeyword] = useState(hashKeyword);
  const [query, setQuery] = useState(() => hashKeyword().trim());
  const [list, setList] = useState([]);
  const [selected, setSelected] = useState('');
  const [detail, setDetail] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setQuery(keyword.trim()), 260);
    return () => clearTimeout(timer);
  }, [keyword]);

  useEffect(() => {
    const rows = partList({ keyword: query, limit: 300 });
    setList(rows);
    setSelected((prev) => pickSelection(rows, query, prev));
    setReady(true);
  }, [query]);

  useEffect(() => {
    if (!selected) {
      setDetail(null);
      return;
    }
    try {
      setDetail(partDetail(selected));
    } catch (err) {
      toast(err.message || '料号详情加载失败', 'err');
    }
  }, [selected]);

  const current = detail && detail.partNo === selected ? detail : null;

  if (!ready) return <Loading />;

  const listPanel = (
    <div className="card" style={{ alignSelf: 'start' }}>
      <div className="card-head" style={{ paddingBottom: 12 }}>
        <h2>料号列表</h2>
        <span className="hint">{list.length} 个</span>
      </div>
      <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--line-soft)' }}>
        <div className="search-box">
          <input
            type="search"
            placeholder="搜索料号或品名"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
          />
        </div>
      </div>
      <div style={{ maxHeight: 'calc(100vh - 300px)', overflow: 'auto' }}>
        {list.length ? (
          list.map((p) => (
            <div
              key={p.part_no}
              className={`part-list-item ${selected === p.part_no ? 'active' : ''}`}
              onClick={() => setSelected(p.part_no)}
            >
              <div>
                <div className="pn mono">{p.part_no}</div>
                <div className="pd">
                  {p.records} 条记录 · {p.last_date || '—'}
                </div>
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                {shortMoney(p.total_qty)}
              </div>
            </div>
          ))
        ) : (
          <div className="empty" style={{ padding: '30px 10px' }}>
            <p>无匹配料号</p>
          </div>
        )}
      </div>
    </div>
  );

  const detailPanel = current ? (
    <PartDetail detail={current} />
  ) : selected ? (
    <Loading text="加载料号详情…" />
  ) : (
    <div className="card">
      <Empty icon="◈" title="暂无料号">
        导入报关数据后即可查看每个料号的价格与年度数量。
      </Empty>
      <div style={{ textAlign: 'center', paddingBottom: 24 }}>
        <a className="btn btn-primary" href="#/import">
          去导入
        </a>
      </div>
    </div>
  );

  return (
    <div className="parts-layout" style={{ display: 'grid', gridTemplateColumns: '280px minmax(0,1fr)', gap: 16 }}>
      {listPanel}
      <div id="part-detail">{detailPanel}</div>
    </div>
  );
}

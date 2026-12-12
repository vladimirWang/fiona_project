import { useEffect, useState } from 'react';
import { initDb, persistNow, isPersistent } from './lib/db';
import { ToastHost } from './components/ui';
import Overview from './pages/Overview';
import Ledger from './pages/Ledger';
import Yearly from './pages/Yearly';
import Parts from './pages/Parts';
import Origin from './pages/Origin';
import ImportPage from './pages/Import';
import Settings from './pages/Settings';

const NAV = [
  ['dashboard', '总览', '◧'],
  ['ledger', '报关台账', '▤'],
  ['summary', '年度汇总', '▥'],
  ['parts', '料号分析', '◈'],
  ['origin', '原产国变更', '⇄'],
  ['import', '数据导入', '⇪'],
  ['settings', '设置', '⚙'],
];

const TITLES = {
  dashboard: ['总览', '报关数据全局情况与年度趋势'],
  ledger: ['报关台账', '料号 / 日期 / 报关单号 / 价格 / 原产国逐条对应'],
  summary: ['年度汇总', '按年度与料号汇总数量、金额与均价'],
  parts: ['料号分析', '单个料号的历史价格、原产国与年度数量'],
  origin: ['原产国变更', '同一料号在时间轴上换过原产国的情况与汇总'],
  import: ['数据导入', '批量导入 Excel / CSV 历史报关资料'],
  settings: ['设置', '汇率、导出、备份与导入记录'],
};

const PAGES = {
  dashboard: Overview,
  ledger: Ledger,
  summary: Yearly,
  parts: Parts,
  origin: Origin,
  import: ImportPage,
  settings: Settings,
};

function currentRoute() {
  const key = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  return PAGES[key] ? key : 'dashboard';
}

export default function App() {
  const [route, setRoute] = useState(currentRoute);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [persistent, setPersistent] = useState(true);

  useEffect(() => {
    initDb()
      .then(() => {
        setPersistent(isPersistent());
        setReady(true);
      })
      .catch((err) => setError(err.message || String(err)));
  }, []);

  useEffect(() => {
    const onHash = () => setRoute(currentRoute());
    const onUnload = () => persistNow();
    window.addEventListener('hashchange', onHash);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, []);

  if (error) {
    return (
      <div style={{ padding: 48, fontFamily: 'system-ui, sans-serif', color: '#b42318' }}>
        <h2>数据加载失败</h2>
        <p style={{ color: '#475467' }}>{error}</p>
      </div>
    );
  }

  if (!ready) {
    return (
      <div
        style={{
          height: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: 'system-ui, sans-serif',
          color: '#667085',
          gap: 10,
        }}
      >
        <span className="spinner" /> 正在加载本地数据库…
      </div>
    );
  }

  const [title, sub] = TITLES[route];
  const Page = PAGES[route];

  return (
    <>
      <div className="app">
        <aside className="sidebar">
          <div className="brand">
            <div className="brand-mark">CT</div>
            <div className="brand-text">
              <strong>报关台账系统</strong>
              <span>Customs Ledger</span>
            </div>
          </div>
          <nav className="nav">
            {NAV.map(([key, label, icon]) => (
              <a
                key={key}
                href={`#/${key}`}
                className={route === key ? 'active' : ''}
                onClick={(e) => {
                  e.preventDefault();
                  window.location.hash = `#/${key}`;
                }}
              >
                <span className="nav-ico">{icon}</span>
                {label}
              </a>
            ))}
          </nav>
          <div className="sidebar-foot">
            <div className="dot" />
            <span>纯前端 · 本地存储</span>
          </div>
        </aside>

        <main className="main">
          <header className="topbar">
            <div>
              <h1>{title}</h1>
              <p className="page-sub">{sub}</p>
            </div>
          </header>
          <div className="view">
            {!persistent ? (
              <div className="warn-line" style={{ marginBottom: 16 }}>
                当前浏览器不允许本地存储，数据只保存在内存中，关闭页面后会丢失。建议用内网 http 方式打开，或在「设置」页及时导出备份。
              </div>
            ) : null}
            <Page />
          </div>
        </main>
      </div>
      <ToastHost />
    </>
  );
}

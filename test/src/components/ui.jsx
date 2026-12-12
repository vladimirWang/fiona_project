import { useEffect, useState } from 'react';

export function toast(message, type = '') {
  window.dispatchEvent(new CustomEvent('app-toast', { detail: { message, type } }));
}

export function ToastHost() {
  const [state, setState] = useState({ message: '', type: '', show: false });

  useEffect(() => {
    let timer = null;
    const onToast = (event) => {
      setState({ message: event.detail.message, type: event.detail.type || '', show: true });
      clearTimeout(timer);
      timer = setTimeout(() => setState((prev) => ({ ...prev, show: false })), 2800);
    };
    window.addEventListener('app-toast', onToast);
    return () => {
      window.removeEventListener('app-toast', onToast);
      clearTimeout(timer);
    };
  }, []);

  return <div className={`toast ${state.show ? 'show' : ''} ${state.type}`}>{state.message}</div>;
}

export function Kpi({ label, value, unit, foot, tone }) {
  return (
    <div className={`card kpi ${tone || ''}`}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">
        {value}
        {unit ? <span className="kpi-unit">{unit}</span> : null}
      </div>
      {foot ? <div className="kpi-foot">{foot}</div> : null}
    </div>
  );
}

export function Empty({ icon = '▦', title, children }) {
  return (
    <div className="empty">
      <div className="empty-ico">{icon}</div>
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}

export function Loading({ text = '加载中…' }) {
  return (
    <div className="loading">
      <span className="spinner" />
      {text}
    </div>
  );
}

export function Modal({ title, onClose, children, footer }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Pager({ page, pageSize, total, onChange }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="pager">
      <span className="muted">
        共 {total} 条 · 第 {page} / {pages} 页
      </span>
      <div className="pager-btns">
        <button type="button" className="btn btn-sm" disabled={page <= 1} onClick={() => onChange(1)}>
          首页
        </button>
        <button type="button" className="btn btn-sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>
          上一页
        </button>
        <button type="button" className="btn btn-sm" disabled={page >= pages} onClick={() => onChange(page + 1)}>
          下一页
        </button>
        <button type="button" className="btn btn-sm" disabled={page >= pages} onClick={() => onChange(pages)}>
          末页
        </button>
      </div>
    </div>
  );
}

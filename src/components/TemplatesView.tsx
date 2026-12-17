// Templates gallery: ready-made workflows. "Use template" hands a fresh gpflow/v1 document to the editor.
import { useMemo, useState } from 'react';
import { CATEGORIES, TEMPLATES, instantiate, nodeSummary, searchTemplates, templateErrors, type Template } from '../lib/templateGallery';
import './templates.css';

export type FlowDoc = ReturnType<typeof instantiate>;

export default function TemplatesView({ onUse }: { onUse: (doc: FlowDoc) => void }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useMemo(() => searchTemplates(query, category), [query, category]);
  const selected = TEMPLATES.find((t) => t.id === openId) || null;

  return (
    <div className="tpl-view">
      <header className="tpl-head">
        <div>
          <h2>Templates</h2>
          <p className="tpl-sub">{TEMPLATES.length} ready-made workflows. Pick one, check the setup it needs, then edit it like any flow.</p>
        </div>
        <input className="tpl-search" type="search" placeholder="Search templates…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search templates" />
      </header>
      <nav className="tpl-cats" aria-label="Categories">
        {['All', ...CATEGORIES].map((c) => (
          <button key={c} className={c === category ? 'on' : ''} onClick={() => setCategory(c)}>{c}</button>
        ))}
      </nav>
      {templateErrors.length > 0 && <p className="tpl-warn">{templateErrors.length} template file(s) could not be loaded; see the browser console.</p>}
      <div className="tpl-body">
        <div className="tpl-grid">
          {list.length === 0 && <p className="tpl-empty">No templates match “{query}”.</p>}
          {list.map((t) => (
            <button key={t.id} className={'tpl-card' + (t.id === openId ? ' on' : '')} onClick={() => setOpenId(t.id)}>
              <span className="tpl-icon" aria-hidden>{t.icon}</span>
              <span className="tpl-card-text">
                <strong>{t.name}</strong>
                <span className="tpl-cat">{t.category} · {t.flow.nodes.length} nodes</span>
                <span className="tpl-desc">{t.description}</span>
              </span>
            </button>
          ))}
        </div>
        {selected && <Preview t={selected} onUse={() => onUse(instantiate(selected))} onClose={() => setOpenId(null)} />}
      </div>
    </div>
  );
}

function Preview({ t, onUse, onClose }: { t: Template; onUse: () => void; onClose: () => void }) {
  const nodes = nodeSummary(t);
  const label = (id: string) => nodes.find((n) => n.id === id)?.label || id;
  return (
    <aside className="tpl-preview" aria-label={`${t.name} preview`}>
      <div className="tpl-preview-head">
        <span className="tpl-icon big" aria-hidden>{t.icon}</span>
        <div><h3>{t.name}</h3><span className="tpl-cat">{t.category}</span></div>
        <button className="tpl-x" onClick={onClose} aria-label="Close preview">×</button>
      </div>
      <p>{t.description}</p>
      <h4>Nodes</h4>
      <ol className="tpl-nodes">
        {nodes.map((n) => (
          <li key={n.id} style={{ borderLeftColor: n.color }}>
            <strong>{n.label}</strong> <span className="tpl-kind">{n.title}</span>
          </li>
        ))}
      </ol>
      <h4>Connections</h4>
      <ul className="tpl-edges">
        {t.flow.edges.map((e) => (
          <li key={e.id}>{label(e.source)} → {label(e.target)}{e.sourceHandle ? ` (if ${e.sourceHandle})` : ''}</li>
        ))}
      </ul>
      {t.setup.length > 0 && <>
        <h4>Setup needed</h4>
        <ul className="tpl-setup">{t.setup.map((s) => <li key={s}>{s}</li>)}</ul>
      </>}
      <p className="tpl-note">Opens as a new, unsaved flow. Your current flow is replaced in the editor, so save it first.</p>
      <button className="tpl-use" onClick={onUse}>Use template</button>
    </aside>
  );
}

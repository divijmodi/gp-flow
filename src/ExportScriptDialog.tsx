import { useEffect, useState } from 'react';
import type { Export } from './lib/appsScript';

export function ExportScriptDialog({ ex, onClose }: { ex: Export; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  const download = () => {
    const url = URL.createObjectURL(new Blob([ex.code], { type: 'text/plain' }));
    const a = document.createElement('a'); a.href = url; a.download = ex.fileName; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <div className="af-modal-bg" role="dialog" aria-modal="true" aria-labelledby="af-export-title" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="af-modal af-export">
        <div className="af-modal-tag">Export to Google Apps Script</div>
        <h2 id="af-export-title">Run this flow on Google, 24/7</h2>
        {ex.warnings.length > 0 && <div className="af-output error"><h3>Check first</h3><ul>{ex.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
        <h3>Deploy it yourself</h3>
        <ol className="af-steps">{ex.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
        <textarea readOnly value={ex.code} aria-label="Apps Script code" />
        <div className="af-modal-actions">
          <button onClick={onClose}>Close</button>
          <button onClick={download}>Download {ex.fileName}</button>
          <button className="af-primary" onClick={async () => { await navigator.clipboard.writeText(ex.code); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>{copied ? 'Copied ✓' : 'Copy code'}</button>
        </div>
      </div>
    </div>
  );
}

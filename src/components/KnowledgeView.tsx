// Knowledge screen: manage local knowledge bases (Document Q&A). Mounted by App.tsx: see INTEGRATION.md.
import { useCallback, useEffect, useRef, useState } from 'react';
import * as rag from '../lib/rag';

type Props = { models: string[]; signedIn: boolean };
const MODEL_KEY = 'gpflow.knowledgeModel';

export function KnowledgeView({ models, signedIn }: Props) {
  const [kbs, setKbs] = useState<rag.KnowledgeBase[]>([]);
  const [sel, setSel] = useState<string>('');
  const [docs, setDocs] = useState<rag.DocRecord[]>([]);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [model, setModel] = useState(localStorage.getItem(MODEL_KEY) || '');
  const [driveFiles, setDriveFiles] = useState<{ id: string; name: string }[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const kb = kbs.find((k) => k.id === sel);

  const refresh = useCallback(async (keep?: string) => {
    const all = await rag.listKbs(); setKbs(all);
    const id = keep ?? sel; const cur = all.find((k) => k.id === id) || all[0];
    setSel(cur?.id || ''); setDocs(cur ? await rag.listDocs(cur.id) : []);
  }, [sel]);
  useEffect(() => { refresh().catch((e) => setMsg(String(e?.message || e))); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const job = async (label: string, fn: (signal: AbortSignal) => Promise<void>) => {
    abort.current = new AbortController(); setBusy(label); setMsg('');
    try { await fn(abort.current.signal); } catch (e: any) { setMsg(e?.name === 'AbortError' ? 'Stopped' : e?.message || String(e)); }
    finally { setBusy(''); abort.current = null; }
  };

  const addFiles = (files: FileList) => job('Adding', async (signal) => {
    if (!kb) throw new Error('Create or pick a knowledge base first');
    const notes: string[] = [];
    for (const f of Array.from(files)) {
      try {
        const text = await rag.readFileText(f);
        const r = await rag.addDocument(kb.name, f.name, text, { signal, onProgress: (d, t) => setBusy(`Embedding ${f.name}: ${d}/${t}`) });
        notes.push(`Added ${f.name} (${r.doc.chunks} chunks)`);
      } catch (e: any) { if (e?.name === 'AbortError') throw e; notes.push(e?.message || String(e)); }
    }
    setMsg(notes.join('\n')); await refresh(kb.id);
  });

  return (
    <div style={{ padding: 16, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 900 }}>
      <h2 style={{ margin: 0 }}>Knowledge</h2>
      <div className="af-hint">Documents are split, embedded by nomic-embed-text on your local AI and kept on this device. Text, Markdown, PDF (its text layer) and images (read with offline OCR, English).</div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <select value={sel} onChange={(e) => refresh(e.target.value)} disabled={!kbs.length}>
          {!kbs.length && <option value="">(no knowledge bases yet)</option>}
          {kbs.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
        </select>
        <input className="af-name" placeholder="New knowledge base name" value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button disabled={!newName.trim() || !!busy} onClick={() => job('Creating', async () => { const k = await rag.createKb(newName, rag.EMBED_MODEL); setNewName(''); await refresh(k.id); })}>Create</button>
        {kb && <button disabled={!!busy} onClick={() => { if (confirm(`Delete the knowledge base "${kb.name}" and all its documents from this device?`)) job('Deleting', async () => { await rag.deleteKb(kb.id); await refresh(''); }); }}>Delete knowledge base</button>}
      </div>

      {kb && (
        <>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input ref={fileRef} type="file" multiple hidden accept=".txt,.md,.markdown,.csv,.json,.html,.htm,.log,text/*,.pdf,application/pdf,image/png,image/jpeg,image/webp,image/bmp,image/gif" onChange={(e) => { if (e.target.files?.length) addFiles(e.target.files); e.target.value = ''; }} />
            <button className="af-primary" disabled={!!busy} onClick={() => fileRef.current?.click()}>Add files…</button>
            {signedIn && <button disabled={!!busy} onClick={() => job('Exporting', async () => { await rag.exportKbToDrive(kb.name); setMsg(`Saved "${kb.name}" to Drive`); })}>Export to Drive</button>}
            {busy && <><span className="af-status">{busy}…</span><button onClick={() => abort.current?.abort()}>Stop</button></>}
          </div>
          <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 13 }}>
            <thead><tr style={{ textAlign: 'left' }}><th>Document</th><th>Chunks</th><th>Characters</th><th>Added</th><th /></tr></thead>
            <tbody>
              {!docs.length && <tr><td colSpan={5} className="af-hint">No documents yet.</td></tr>}
              {docs.map((d) => (
                <tr key={d.id} style={{ borderTop: '1px solid var(--border)' }}>
                  <td>{d.name}</td><td>{d.chunks}</td><td>{d.chars.toLocaleString()}</td><td>{new Date(d.added).toLocaleString()}</td>
                  <td><button disabled={!!busy} onClick={() => job('Deleting', async () => { await rag.deleteDocument(d.id); await refresh(kb.id); })}>Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3 style={{ margin: '8px 0 0' }}>Try a question</h3>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <select value={model} onChange={(e) => { setModel(e.target.value); localStorage.setItem(MODEL_KEY, e.target.value); }}>
              <option value="">Pick a model</option>
              {models.map((m) => <option key={m}>{m}</option>)}
            </select>
            <input className="af-name" style={{ flex: 1, minWidth: 220 }} placeholder="Ask something about these documents" value={question} onChange={(e) => setQuestion(e.target.value)} />
            <button className="af-primary" disabled={!!busy || !question.trim() || !model} onClick={() => job('Thinking', async (signal) => { setAnswer((await rag.ask(kb.name, question, model, { signal })).answer); })}>Ask</button>
          </div>
          {answer && <pre style={{ whiteSpace: 'pre-wrap', background: 'var(--surface)', padding: 12, borderRadius: 10 }}>{answer}</pre>}
        </>
      )}

      {signedIn && (
        <div>
          <button disabled={!!busy} onClick={() => job('Listing', async () => setDriveFiles(await rag.listKbFilesOnDrive()))}>Import from Drive…</button>
          {driveFiles && (driveFiles.length ? driveFiles.map((f) => (
            <button key={f.id} style={{ marginLeft: 6 }} disabled={!!busy} onClick={() => job('Importing', async () => { const k = await rag.importKbFromDrive(f.id); setDriveFiles(null); setMsg(`Imported "${k.name}"`); await refresh(k.id); })}>{f.name}</button>
          )) : <span className="af-hint"> No knowledge bases on Drive yet.</span>)}
        </div>
      )}
      {msg && <pre className="af-status" style={{ whiteSpace: 'pre-wrap' }}>{msg}</pre>}
    </div>
  );
}

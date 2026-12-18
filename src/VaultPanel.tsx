import { useEffect, useState } from 'react';
import * as vault from './lib/vault';
import * as g from './lib/google';
import * as rn from './lib/runner';
import type { Approval } from './lib/run';

type Props = { signedIn: boolean; approve: (a: Approval) => Promise<boolean>; onClose: () => void };

export function VaultPanel({ signedIn, approve, onClose }: Props) {
  const [, force] = useState(0);
  useEffect(() => vault.onVaultChange(() => force((n) => n + 1)), []);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const act = async (fn: () => Promise<void>, done = '') => {
    setBusy(true); setMsg('');
    try { await fn(); setMsg(done); } catch (e: any) { setMsg(e?.message || String(e)); }
    finally { setBusy(false); }
  };
  const clearPw = () => { setPw(''); setPw2(''); };

  const fromDrive = () => act(async () => {
    const f = await g.loadVaultFromDrive();
    if (!f) throw new Error('No vault in Drive yet');
    await vault.unlock(pw, f); clearPw();
  }, 'Unlocked the vault from Drive');

  const download = () => {
    const f = vault.exportFile(); if (!f) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(f, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'vault.rioflow.json'; a.click(); URL.revokeObjectURL(url);
  };
  const fromFile = (file?: File) => file && act(async () => {
    const f = JSON.parse(await file.text());
    await vault.unlock(pw, f); clearPw();
  }, 'Unlocked the vault from the file');

  const [drive, setDrive] = useState<string | null>(null);
  useEffect(() => { if (rn.isPaired() && !rn.recentlyDown()) rn.status().then((s) => setDrive(s.driveVault || null), () => {}); }, []);
  const header = (
    <>
      <h3>🔒 Vault</h3>
      {drive && drive !== 'not set up' && (
        <div className="af-output af-drive-main">
          <b>GP's drive vault is the main vault: add secrets there (GP → Vault). This browser vault is optional.</b>
          {drive === 'unlocked' && <span className="ob-ok">✓ Connected and unlocked: the background runner can use its secrets (memory only).</span>}
          {drive === 'locked' && <span className="af-hint">Connected but locked: unlock GP so the runner can use its secrets.</span>}
          {drive !== 'unlocked' && drive !== 'locked' && <span className="af-hint">GP's vault: {drive}.</span>}
          {vault.hasVault() && <button className="af-primary" onClick={download}>Download vault file (to import into GP)</button>}
        </div>)}
      <p className="af-hint">Keeps tokens and keys encrypted (AES-256-GCM, key from your master password).
        Your password is never stored or sent anywhere; if you forget it, the vault cannot be opened.</p>
    </>
  );
  const footer = (<>{msg && <p className="af-status">{msg}</p>}<button onClick={onClose}>Close</button></>);

  if (!vault.isUnlocked()) {
    const exists = vault.hasVault();
    return (
      <>
        {header}
        <form onSubmit={(e) => { e.preventDefault(); act(async () => {
          if (exists) await vault.unlock(pw);
          else { if (pw !== pw2) throw new Error('The passwords do not match'); await vault.create(pw); }
          clearPw();
        }, exists ? 'Unlocked' : 'Vault created'); }}>
          <label>Master password<input type="password" autoComplete={exists ? 'current-password' : 'new-password'}
            value={pw} onChange={(e) => setPw(e.target.value)} /></label>
          {!exists && <label>Repeat password<input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>}
          {!exists && <p className="af-hint">At least {vault.MIN_PASSWORD} characters. A long phrase is best.</p>}
          <button className="af-primary" disabled={busy || !pw} type="submit">{busy ? 'Working…' : exists ? 'Unlock' : 'Create vault'}</button>
        </form>
        {signedIn && <button disabled={busy || !pw} onClick={fromDrive}>Unlock the vault saved in Drive</button>}
        <label className="af-btn">Unlock a vault file…<input type="file" accept=".json" hidden onChange={(e) => fromFile(e.target.files?.[0])} /></label>
        {exists && <button onClick={async () => {
          if (await approve({ title: 'Remove the vault from this browser?', detail: 'The encrypted copy in this browser is deleted. Copies in Drive or saved files are kept. Without another copy, the secrets are lost.', danger: true }))
            vault.forgetLocalCopy();
        }}>Remove from this browser</button>}
        {footer}
      </>
    );
  }

  const names = vault.secretNames();
  return (
    <>
      {header}
      <p className="af-hint">Unlocked. Locks itself after 15 idle minutes. Use a secret in an HTTP request as {'{{secret.name}}'};
        you are asked before it is sent, and its value is hidden in outputs.</p>
      <ul className="af-secrets">
        {names.length === 0 && <li className="af-hint">No secrets yet.</li>}
        {names.map((n) => (
          <li key={n}><code>{n}</code> <span className="af-hint">••••••</span>
            <button onClick={async () => {
              if (await approve({ title: `Delete secret "${n}"?`, detail: 'It is removed from the vault. This cannot be undone unless you have another copy of the vault.', danger: true }))
                act(() => vault.deleteSecret(n), `Deleted ${n}`);
            }}>Delete</button></li>
        ))}
      </ul>
      <form onSubmit={(e) => { e.preventDefault(); act(async () => { await vault.setSecret(name.trim(), value); setName(''); setValue(''); }, 'Saved'); }}>
        <label>Name<input value={name} placeholder="telegram_bot" onChange={(e) => setName(e.target.value)} /></label>
        <label>Value<input type="password" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} /></label>
        <button disabled={busy || !name.trim() || !value} type="submit">{names.includes(name.trim()) ? 'Replace secret' : 'Add secret'}</button>
      </form>
      <h3>Backup (encrypted)</h3>
      {signedIn
        ? <button disabled={busy} onClick={() => act(async () => g.saveVaultToDrive(vault.exportFile()), 'Saved the encrypted vault to Drive (GP Flow/vault.rioflow.json)')}>Save encrypted copy to Drive</button>
        : <p className="af-hint">Sign in with Google to keep an encrypted copy in Drive.</p>}
      <button onClick={download}>Download encrypted file</button>
      <button onClick={() => { vault.lock(); setMsg('Locked'); }}>Lock now</button>
      {footer}
    </>
  );
}

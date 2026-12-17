import { useEffect, useRef, useState } from 'react';
import type { Approval } from './lib/run';

type Pending = Approval & { resolve: (ok: boolean) => void };

/** Promise-based approval dialog. Nothing that changes something runs until the owner clicks Allow. */
export function useApproval() {
  const [pending, setPending] = useState<Pending | null>(null);
  const approve = (a: Approval) => new Promise<boolean>((resolve) => setPending({ ...a, resolve }));
  const close = (ok: boolean) => { pending?.resolve(ok); setPending(null); };
  const dialog = pending ? <ApprovalDialog a={pending} onClose={close} /> : null;
  return { approve, dialog };
}

function ApprovalDialog({ a, onClose }: { a: Approval; onClose: (ok: boolean) => void }) {
  const deny = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    deny.current?.focus(); // Safe default: Enter denies.
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(false); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="af-modal-bg" role="dialog" aria-modal="true" aria-labelledby="af-approval-title">
      <div className={'af-modal' + (a.danger ? ' danger' : '')}>
        <div className="af-modal-tag">Approval needed</div>
        <h2 id="af-approval-title">{a.title}</h2>
        <pre>{a.detail}</pre>
        <div className="af-modal-actions">
          <button ref={deny} onClick={() => onClose(false)}>Deny</button>
          <button className="af-primary" onClick={() => onClose(true)}>Allow once</button>
        </div>
      </div>
    </div>
  );
}

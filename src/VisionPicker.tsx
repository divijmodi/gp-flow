import { useRef, useState } from 'react';
import { VISION_HINT } from './lib/ollama';

/** Picks an image for the Describe image node (kept in the flow, so keep it small), and lists vision models found. */
export function VisionPicker({ image, models, onPick }: { image: string; models: string[]; onPick: (patch: Record<string, string>) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState('');
  const vision = models.filter((m) => VISION_HINT.test(m));
  return (
    <div className="af-mcp">
      <p className={vision.length ? 'af-hint' : 'af-status'}>{vision.length ? `Vision models here: ${vision.join(', ')}` :
        'No vision model is installed in the local AI yet. To add one, run "ollama pull moondream" (about 1.7 GB) with the drive\'s engine, then pick it above.'}</p>
      <input ref={ref} type="file" accept="image/*" hidden onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
        if (f.size > 4e6) { setErr('Please use an image under 4 MB (it is saved inside the flow).'); return; }
        const url = await new Promise<string>((res) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.readAsDataURL(f); });
        setErr(''); onPick({ image: url });
      }} />
      <button onClick={() => ref.current?.click()}>Choose an image…</button>
      {image.startsWith('data:image/') && <img src={image} alt="Chosen" className="af-vision-preview" />}
      {err && <p className="af-status">{err}</p>}
    </div>
  );
}

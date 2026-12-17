"""Transcribe one audio file with the drive's Whisper model (faster-whisper, CPU). Offline.
Usage: python -I transcribe.py <audio file> [language]
Prints JSON: {"text": "...", "language": "en", "seconds": 3.2}"""
import json, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / "AI-Companion"   # E:\AI-Companion
MODEL = ROOT / "models" / "whisper-small"

def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "no audio file"})); return 2
    lang = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] != "auto" else None
    t0 = time.time()
    # The drive's PyAV is older than faster-whisper expects: drop the one argument it may not know
    # (it only changes how bad metadata is reported, so dropping it is harmless).
    import av
    _open = av.open
    def _compat_open(*a, **k):
        k.pop("metadata_errors", None)
        return _open(*a, **k)
    av.open = _compat_open
    from faster_whisper import WhisperModel
    model = WhisperModel(str(MODEL), device="cpu", compute_type="int8")
    segs, info = model.transcribe(sys.argv[1], language=lang, beam_size=1, vad_filter=True)
    text = " ".join(s.text.strip() for s in segs).strip()
    print(json.dumps({"text": text, "language": info.language, "seconds": round(time.time() - t0, 1)}))
    return 0

if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:  # report, don't crash the runner
        print(json.dumps({"error": f"{type(e).__name__}: {e}"})); sys.exit(1)

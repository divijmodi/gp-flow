# GP Flow vault file format (`rioflow-vault/v1`)

GP Flow's encrypted vault (browser, Drive copy `GP Flow/vault.rioflow.json`, or a downloaded file) is one
JSON object. The GP drive vault (`E:\AI-Companion\data\vault.gpvault`) can use the same format, so either
app can open the other's file with the same master password.

```json
{
  "format": "rioflow-vault/v1",
  "kdf":    { "name": "PBKDF2", "hash": "SHA-256", "iterations": 600000, "salt": "<base64, 16 random bytes>" },
  "cipher": { "name": "AES-GCM", "iv": "<base64, 12 random bytes>" },
  "data":   "<base64: AES-GCM ciphertext followed by the 16-byte tag>",
  "updated": "2026-12-18T12:00:00.000Z"
}
```

| Part | Value |
|---|---|
| Format tag | `rioflow-vault/v1` (kept for old files; it is also GP Flow's current tag) |
| Key | PBKDF2-HMAC-SHA-256 of the master password (UTF-8 bytes), 32-byte output; `iterations` from the file (600,000 when GP Flow writes it); `salt` from the file |
| Cipher | AES-256-GCM, 12-byte IV, 128-bit tag, **no** additional authenticated data |
| `data` | Standard base64 (with padding) of `ciphertext ‖ tag`, exactly what WebCrypto's `encrypt` returns |
| Plaintext | UTF-8 JSON object: `{ "<secret name>": "<value>", … }`. Names match `[\w.-]{1,64}`; values are strings |
| On every save | A **new random IV**; the salt stays the same until the master password changes (then a new salt too) |

Rules both apps follow: the master password and the derived key are never written to disk, logs or the
network; a wrong password shows up as a failed GCM tag check ("wrong password or damaged file"); a file with a
different `format` is refused rather than guessed.

## Reading it in Python (checked against a file made by GP Flow)

```python
import base64, json
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

def open_vault(path, password):
    f = json.load(open(path, encoding="utf-8"))
    assert f["format"] == "rioflow-vault/v1"
    key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32,
                     salt=base64.b64decode(f["kdf"]["salt"]), iterations=f["kdf"]["iterations"]).derive(password.encode("utf-8"))
    plain = AESGCM(key).decrypt(base64.b64decode(f["cipher"]["iv"]), base64.b64decode(f["data"]), None)  # raises if wrong
    return json.loads(plain.decode("utf-8"))
```

Writing: a new 12-byte IV from `os.urandom(12)`, `AESGCM(key).encrypt(iv, json.dumps(secrets).encode("utf-8"), None)`,
then the same JSON layout with `updated` set to the current UTC time in ISO format.

## Handing secrets to the GP Flow runner (proposed contract)

While GP is unlocked, it can lend secrets to the GP Flow runner without either app writing them to disk:

1. GP starts the runner (or tells it at start) with two **environment variables**, held in process memory only:
   `GPFLOW_DRIVE_VAULT_URL` (for example `http://127.0.0.1:8765/gpflow-vault`) and `GPFLOW_DRIVE_VAULT_TOKEN`
   (a random token GP makes for that run of the runner).
2. The runner calls, with `Authorization: Bearer <token>`:
   - `GET {url}/status` → `{ "unlocked": true|false }`
   - `GET {url}/secrets/<name>` → `{ "value": "…" }`, or 404 if there is no such secret, or 423 if GP is locked.
3. GP's endpoint listens on 127.0.0.1 only, accepts only that token, and refuses requests that carry an `Origin`
   header (only local processes, never web pages).
4. The runner keeps the values in memory, asks again every 30 s whether GP is still unlocked, and forgets every
   value as soon as GP locks, the endpoint stops answering, or the runner stops. Values are hidden as
   `[secret:name]` in every output, log and run history.

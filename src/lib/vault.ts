// Encrypted credentials vault.
// - Key: PBKDF2-SHA-256 (600,000 iterations, random 16-byte salt) from the owner's master password.
// - Cipher: AES-256-GCM, fresh random 12-byte IV on every save.
// - The master password and the key are never stored or sent anywhere. The key lives in memory as a
//   non-extractable CryptoKey and is dropped on lock (also after 15 idle minutes).
// - Only the encrypted blob is stored: in this browser (localStorage) and, if you choose, in Drive.

export const VAULT_FORMAT = 'rioflow-vault/v1';
const LS_KEY = 'rioflow.vault';
const ITERATIONS = 600_000;
const AUTO_LOCK_MS = 15 * 60 * 1000;
export const MIN_PASSWORD = 12;

export type VaultFile = {
  format: typeof VAULT_FORMAT;
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string };
  cipher: { name: 'AES-GCM'; iv: string };
  data: string;
  updated: string;
};
type Secrets = Record<string, string>;

const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))));
const unb64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

let key: CryptoKey | null = null;
let salt: Uint8Array<ArrayBuffer> | null = null;
let iterations = ITERATIONS;
let secrets: Secrets = {};
let lockTimer: number | undefined;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
export const onVaultChange = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

async function deriveKey(password: string, s: Uint8Array<ArrayBuffer>, iters: number) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: s, iterations: iters }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

function touch() {
  window.clearTimeout(lockTimer);
  lockTimer = window.setTimeout(lock, AUTO_LOCK_MS);
}

export const isUnlocked = () => !!key;
export const storedVault = (): VaultFile | null => {
  try { const v = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); return v?.format === VAULT_FORMAT ? v : null; } catch { return null; }
};
export const hasVault = () => !!storedVault();
export const secretNames = () => Object.keys(secrets).sort();

export function lock() {
  key = null; salt = null; secrets = {};
  window.clearTimeout(lockTimer);
  emit();
}

async function seal(): Promise<VaultFile> {
  if (!key || !salt) throw new Error('Vault is locked');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(secrets)));
  const file: VaultFile = {
    format: VAULT_FORMAT,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: b64(salt) },
    cipher: { name: 'AES-GCM', iv: b64(iv) },
    data: b64(ct),
    updated: new Date().toISOString(),
  };
  localStorage.setItem(LS_KEY, JSON.stringify(file));
  return file;
}

export async function create(password: string) {
  if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters`);
  salt = crypto.getRandomValues(new Uint8Array(16));
  iterations = ITERATIONS;
  key = await deriveKey(password, salt, iterations);
  secrets = {};
  await seal(); touch(); emit();
}

/** Unlock a vault file (from this browser, a file or Drive). Wrong password → error, nothing changes. */
export async function unlock(password: string, file: VaultFile | null = storedVault()) {
  if (!file || file.format !== VAULT_FORMAT) throw new Error('No vault found');
  const s = unb64(file.kdf.salt);
  const k = await deriveKey(password, s, file.kdf.iterations);
  let plain: ArrayBuffer;
  try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.cipher.iv) }, k, unb64(file.data)); }
  catch { throw new Error('Wrong master password (or the vault file is damaged)'); }
  key = k; salt = s; iterations = file.kdf.iterations;
  secrets = JSON.parse(dec.decode(plain));
  localStorage.setItem(LS_KEY, JSON.stringify(file));
  touch(); emit();
}

export async function setSecret(name: string, value: string) {
  if (!/^[\w.-]{1,64}$/.test(name)) throw new Error('Name: letters, numbers, _ . - only');
  if (!key) throw new Error('Vault is locked');
  secrets = { ...secrets, [name]: value };
  await seal(); touch(); emit();
}

export async function deleteSecret(name: string) {
  if (!key) throw new Error('Vault is locked');
  const { [name]: _gone, ...rest } = secrets; secrets = rest;
  await seal(); touch(); emit();
}

/** Re-encrypt under a new master password (new salt). */
export async function changePassword(current: string, next: string) {
  if (next.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters`);
  await unlock(current);
  salt = crypto.getRandomValues(new Uint8Array(16)); iterations = ITERATIONS;
  key = await deriveKey(next, salt, iterations);
  await seal(); touch(); emit();
}

/** The encrypted file, for Drive or a download. Contains no readable secret. */
export const exportFile = (): VaultFile | null => storedVault();

/** Secrets lent by the GP drive vault to the background runner (memory only; see docs/vault-format.md). */
const external = (): Map<string, string> | undefined => (globalThis as any).__gpExternalSecrets;

/** Used by nodes that need a secret: this browser's unlocked vault, or (on the runner) the GP drive vault. */
export function getSecret(name: string): string | undefined {
  if (!key) return external()?.get(name);
  touch();
  return secrets[name];
}

/** Replace every secret value in text with [secret:name], so it never shows in outputs or logs. */
export function redact(text: string): string {
  let t = text;
  for (const [n, v] of Object.entries(secrets)) if (v && v.length >= 4) t = t.split(v).join(`[secret:${n}]`);
  for (const [n, v] of external() || []) if (v && v.length >= 4) t = t.split(v).join(`[secret:${n}]`);
  return t;
}

export function forgetLocalCopy() {
  lock();
  localStorage.removeItem(LS_KEY);
  emit();
}

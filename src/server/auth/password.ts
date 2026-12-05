const KEY_LENGTH = 64;
const SALT_LENGTH = 16;
const ITERATIONS = 100_000;
const PREFIX = 'pbkdf2';

function getRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4));
  const binary = atob(padded + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password.normalize('NFKC')),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' },
    keyMaterial,
    KEY_LENGTH * 8,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = getRandomBytes(SALT_LENGTH);
  const derived = await derive(password, salt, ITERATIONS);
  return [PREFIX, ITERATIONS, toBase64Url(salt), toBase64Url(derived)].join('$');
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts[0] !== PREFIX || parts.length !== 4) return false;

  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1000 || iterations > 1_000_000) return false;

  try {
    const salt = fromBase64Url(parts[2]!);
    const expected = fromBase64Url(parts[3]!);
    if (salt.length !== SALT_LENGTH || expected.length !== KEY_LENGTH) return false;

    const derived = await derive(password, salt, iterations);
    if (derived.length !== expected.length) return false;

    // Constant-time comparison
    let diff = 0;
    for (let i = 0; i < derived.length; i++) diff |= derived[i]! ^ expected[i]!;
    return diff === 0;
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | null = null;

export async function verifyAgainstDummy(password: string): Promise<false> {
  dummyHash ??= hashPassword('lifeline-bridge-dummy-password');
  await verifyPassword(password, await dummyHash);
  return false;
}

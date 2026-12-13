import { createCipheriv, createDecipheriv, randomBytes, scrypt as scryptCallback, type ScryptOptions } from 'node:crypto';
import type { Database } from 'sqlite3';
import { z } from 'zod';
import type { EntryField, TemplateVariable } from '../shared/types.js';
import { VaultHeaderSchema, type VaultHeader, type VaultStatus } from '../shared/vault.js';
import { EntryFieldsSchema, TemplateVariableSchema } from '../shared/validators.js';
import { all, run } from './entryRepository.js';

// Protected entries are encrypted with a random data key. The data key is stored wrapped (encrypted) by a key
// derived from the user's password, so changing the password only rewraps the data key, and an exported
// library carries its own wrapped key that another install can unwrap with the same password.

const SETTINGS_KEY = 'vault';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SECRET_PREFIX = 'v1:';
// 64 MiB of memory per derivation: slow enough to resist guessing, fast enough for an interactive unlock.
const DEFAULT_KDF = { N: 2 ** 16, r: 8, p: 1 } as const;

export const MIN_PASSWORD_LENGTH = 8;

export interface EntrySecret {
    content: string;
    fields: EntryField[];
    variables: TemplateVariable[];
}

const EntrySecretSchema = z.object({
    content: z.string().max(500000),
    fields: EntryFieldsSchema,
    variables: z.array(TemplateVariableSchema).max(100),
});

export class VaultLockedError extends Error {
    constructor() {
        super('Protected entries are locked. Unlock them with your password first.');
        this.name = 'VaultLockedError';
    }
}

// The unlocked data key lives only in this process's memory, keyed by connection.
const keys = new WeakMap<Database, Buffer>();

function scrypt(password: string, salt: Buffer, params: { N: number; r: number; p: number }): Promise<Buffer> {
    const options: ScryptOptions = { ...params, maxmem: 256 * params.N * params.r + 1024 * 1024 };
    return new Promise((resolve, reject) => {
        scryptCallback(password.normalize('NFC'), salt, KEY_BYTES, options, (error, key) => (error ? reject(error) : resolve(key)));
    });
}

function seal(key: Buffer, plaintext: Buffer): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

// Throws when the key is wrong or the data was altered: GCM authenticates every byte.
function open(key: Buffer, sealed: string): Buffer {
    const raw = Buffer.from(sealed, 'base64');
    if (raw.length < IV_BYTES + TAG_BYTES) {
        throw new Error('Encrypted data is damaged.');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, IV_BYTES));
    decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]);
}

export async function wrapDataKey(dataKey: Buffer, password: string): Promise<VaultHeader> {
    const salt = randomBytes(16);
    const kek = await scrypt(password, salt, DEFAULT_KDF);
    return { version: 1, kdf: 'scrypt', ...DEFAULT_KDF, salt: salt.toString('base64'), wrapped_key: seal(kek, dataKey) };
}

export async function unwrapDataKey(header: VaultHeader, password: string): Promise<Buffer> {
    const kek = await scrypt(password, Buffer.from(header.salt, 'base64'), header);
    try {
        const key = open(kek, header.wrapped_key);
        if (key.length !== KEY_BYTES) {
            throw new Error('bad key length');
        }
        return key;
    } catch {
        throw new Error('Incorrect password.');
    }
}

export function encryptSecretWith(key: Buffer, secret: EntrySecret): string {
    return SECRET_PREFIX + seal(key, Buffer.from(JSON.stringify(secret), 'utf8'));
}

export function decryptSecretWith(key: Buffer, sealed: string): EntrySecret {
    if (!sealed.startsWith(SECRET_PREFIX)) {
        throw new Error('Unsupported encrypted entry format.');
    }
    const plaintext = open(key, sealed.slice(SECRET_PREFIX.length));
    return EntrySecretSchema.parse(JSON.parse(plaintext.toString('utf8')));
}

export async function readVaultHeader(db: Database): Promise<VaultHeader | null> {
    const rows = await all(db, 'SELECT value FROM settings WHERE key = ?', [SETTINGS_KEY]);
    if (rows.length === 0) {
        return null;
    }
    return VaultHeaderSchema.parse(JSON.parse(String(rows[0].value)));
}

export async function writeVaultHeader(db: Database, header: VaultHeader): Promise<void> {
    await run(db, 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [
        SETTINGS_KEY,
        JSON.stringify(VaultHeaderSchema.parse(header)),
    ]);
}

export function sameVault(a: VaultHeader | null | undefined, b: VaultHeader | null | undefined): boolean {
    return Boolean(a && b && a.salt === b.salt && a.wrapped_key === b.wrapped_key);
}

function checkPassword(password: string): void {
    if (password.length < MIN_PASSWORD_LENGTH) {
        throw new Error(`Use at least ${MIN_PASSWORD_LENGTH} characters for the password.`);
    }
}

export async function vaultStatus(db: Database): Promise<VaultStatus> {
    return { configured: (await readVaultHeader(db)) !== null, unlocked: keys.has(db) };
}

export async function setupVault(db: Database, password: string): Promise<VaultStatus> {
    checkPassword(password);
    if (await readVaultHeader(db)) {
        throw new Error('A password is already set. Change it instead.');
    }
    const dataKey = randomBytes(KEY_BYTES);
    await writeVaultHeader(db, await wrapDataKey(dataKey, password));
    keys.set(db, dataKey);
    return vaultStatus(db);
}

export async function unlockVault(db: Database, password: string): Promise<VaultStatus> {
    const header = await readVaultHeader(db);
    if (!header) {
        throw new Error('No password has been set yet.');
    }
    keys.set(db, await unwrapDataKey(header, password));
    return vaultStatus(db);
}

export function lockVault(db: Database): void {
    keys.get(db)?.fill(0);
    keys.delete(db);
}

export async function changeVaultPassword(db: Database, current: string, next: string): Promise<VaultStatus> {
    checkPassword(next);
    const header = await readVaultHeader(db);
    if (!header) {
        throw new Error('No password has been set yet.');
    }
    const dataKey = await unwrapDataKey(header, current);
    await writeVaultHeader(db, await wrapDataKey(dataKey, next));
    keys.set(db, dataKey);
    return vaultStatus(db);
}

export function isUnlocked(db: Database): boolean {
    return keys.has(db);
}

export function requireKey(db: Database): Buffer {
    const key = keys.get(db);
    if (!key) {
        throw new VaultLockedError();
    }
    return key;
}

export function encryptSecret(db: Database, secret: EntrySecret): string {
    return encryptSecretWith(requireKey(db), secret);
}

export function decryptSecret(db: Database, sealed: string): EntrySecret {
    return decryptSecretWith(requireKey(db), sealed);
}

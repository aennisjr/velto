import type sqlite3 from 'sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from './testDatabase.js';
import {
    all,
    createEntry,
    duplicateEntry,
    getEntryById,
    listEntries,
    searchEntries,
    toggleFavorite,
    updateEntry,
} from '../src/database/entryRepository.js';
import { applyImport, buildLibraryFile, previewImport } from '../src/database/portability.js';
import { changeVaultPassword, lockVault, setupVault, unlockVault, vaultStatus } from '../src/database/vault.js';
import { LibraryFileSchema } from '../src/shared/portability.js';

const PASSWORD = 'correct horse battery';
const SECRET_TEXT = 'zebracorn-launch-code 4242';

const open: sqlite3.Database[] = [];

async function createDatabase(): Promise<sqlite3.Database> {
    const db = await openTestDatabase();
    open.push(db);
    return db;
}

afterEach(() => {
    for (const db of open.splice(0)) {
        lockVault(db);
        db.close();
    }
});

async function protectedLibrary() {
    const db = await createDatabase();
    await setupVault(db, PASSWORD);
    const entry = await createEntry(db, {
        title: 'Server login',
        description: 'Prod box',
        content: `Hello %name%, ${SECRET_TEXT}`,
        fields: [{ label: 'User', value: 'root-zebracorn' }],
        variables: [{ name: 'name', label: 'Name', required: true, field_type: 'text' }],
        tags: ['ops'],
        is_protected: true,
    });
    return { db, entry };
}

async function rawRow(db: sqlite3.Database, id: string) {
    return (await all(db, 'SELECT * FROM entries WHERE id = ?', [id]))[0];
}

describe('vault setup and unlock', () => {
    it('starts unconfigured, then unlocks only with the right password', async () => {
        const db = await createDatabase();
        expect(await vaultStatus(db)).toEqual({ configured: false, unlocked: false });

        expect(await setupVault(db, PASSWORD)).toEqual({ configured: true, unlocked: true });
        await expect(setupVault(db, 'another password')).rejects.toThrow(/already set/);

        lockVault(db);
        expect(await vaultStatus(db)).toEqual({ configured: true, unlocked: false });
        await expect(unlockVault(db, 'wrong password')).rejects.toThrow('Incorrect password.');
        expect((await vaultStatus(db)).unlocked).toBe(false);
        expect((await unlockVault(db, PASSWORD)).unlocked).toBe(true);
    });

    it('rejects short passwords', async () => {
        const db = await createDatabase();
        await expect(setupVault(db, 'short')).rejects.toThrow(/at least 8/);
    });

    it('changes the password without re-encrypting entries', async () => {
        const { db, entry } = await protectedLibrary();
        const before = (await rawRow(db, entry.id)).secret;

        await expect(changeVaultPassword(db, 'wrong password', 'new password 1')).rejects.toThrow('Incorrect password.');
        await changeVaultPassword(db, PASSWORD, 'new password 1');
        lockVault(db);

        await expect(unlockVault(db, PASSWORD)).rejects.toThrow('Incorrect password.');
        await unlockVault(db, 'new password 1');
        expect((await rawRow(db, entry.id)).secret).toBe(before);
        expect((await getEntryById(db, entry.id)).content).toContain(SECRET_TEXT);
    });
});

describe('protected entries', () => {
    it('stores nothing readable in plaintext columns, variables or the search index', async () => {
        const { db, entry } = await protectedLibrary();
        const row = await rawRow(db, entry.id);

        expect(row.content).toBe('');
        expect(row.fields).toBe('[]');
        expect(String(row.secret)).not.toContain('zebracorn');
        expect(await all(db, 'SELECT * FROM template_variables WHERE entry_id = ?', [entry.id])).toEqual([]);
        expect(JSON.stringify(await all(db, 'SELECT * FROM entries_fts'))).not.toContain('zebracorn');

        expect((await searchEntries(db, 'zebracorn')).rows).toHaveLength(0);
        expect((await searchEntries(db, 'server')).rows.map((hit) => hit.entry.id)).toEqual([entry.id]);
    });

    it('returns the full body while unlocked and withholds it while locked', async () => {
        const { db, entry } = await protectedLibrary();
        expect(entry).toMatchObject({ is_protected: true, is_redacted: false, content: `Hello %name%, ${SECRET_TEXT}` });
        expect(entry.fields).toEqual([{ label: 'User', value: 'root-zebracorn' }]);
        expect(entry.variables.map((variable) => variable.name)).toEqual(['name']);

        lockVault(db);
        const locked = (await listEntries(db)).rows[0];
        expect(locked).toMatchObject({ title: 'Server login', description: 'Prod box', tags: ['ops'], is_redacted: true, content: '', fields: [], variables: [] });

        await unlockVault(db, PASSWORD);
        expect((await getEntryById(db, entry.id)).content).toContain(SECRET_TEXT);
    });

    it('refuses to create or rewrite protected entries while locked, but allows metadata changes', async () => {
        const { db, entry } = await protectedLibrary();
        lockVault(db);

        await expect(createEntry(db, { title: 'x', content: 'y', is_protected: true })).rejects.toThrow(/locked/);
        await expect(updateEntry(db, { id: entry.id, title: 'Renamed', content: '', is_protected: false })).rejects.toThrow(/locked/);
        await expect(duplicateEntry(db, entry.id)).rejects.toThrow(/Unlock/);
        expect((await toggleFavorite(db, entry.id)).is_favorite).toBe(true);

        await unlockVault(db, PASSWORD);
        expect((await getEntryById(db, entry.id)).content).toContain(SECRET_TEXT);
    });

    it('keeps the body, fields and variable settings when protection is turned off and on', async () => {
        const { db, entry } = await protectedLibrary();

        const plain = await updateEntry(db, { id: entry.id, title: entry.title, content: entry.content, is_protected: false });
        expect(plain).toMatchObject({ is_protected: false, content: entry.content });
        expect(plain.fields).toEqual(entry.fields);
        expect(plain.variables).toEqual(entry.variables);
        expect((await rawRow(db, entry.id)).secret).toBeNull();
        expect((await searchEntries(db, 'zebracorn')).rows).toHaveLength(1);

        const again = await updateEntry(db, { id: entry.id, title: entry.title, content: entry.content, is_protected: true });
        expect(again.variables).toEqual(entry.variables);
        expect(again.fields).toEqual(entry.fields);
        expect((await searchEntries(db, 'zebracorn')).rows).toHaveLength(0);
        expect(await all(db, 'SELECT * FROM template_variables WHERE entry_id = ?', [entry.id])).toEqual([]);
    });

    it('duplicates as a protected entry', async () => {
        const { db, entry } = await protectedLibrary();
        const copy = await duplicateEntry(db, entry.id);
        expect(copy).toMatchObject({ is_protected: true, content: entry.content });
        expect((await rawRow(db, copy.id)).content).toBe('');
    });
});

describe('protected entries in library files', () => {
    it('exports ciphertext and the wrapped key, never the plaintext', async () => {
        const { db } = await protectedLibrary();
        const file = await buildLibraryFile(db);
        expect(JSON.stringify(file)).not.toContain('zebracorn');
        expect(file.vault).toBeDefined();
        expect(LibraryFileSchema.parse(JSON.parse(JSON.stringify(file))).entries[0].is_protected).toBe(true);
    });

    it('adopts the file password in a library without one', async () => {
        const { db: source, entry } = await protectedLibrary();
        const file = LibraryFileSchema.parse(JSON.parse(JSON.stringify(await buildLibraryFile(source))));

        const target = await createDatabase();
        expect((await previewImport(target, file, 'x.velto')).needsFilePassword).toBe(false);
        await applyImport(target, file, 'merge');

        expect(await vaultStatus(target)).toEqual({ configured: true, unlocked: false });
        expect((await getEntryById(target, entry.id)).is_redacted).toBe(true);
        await unlockVault(target, PASSWORD);
        expect((await getEntryById(target, entry.id)).content).toContain(SECRET_TEXT);
    });

    it('restores into the same library without asking for a password', async () => {
        const { db, entry } = await protectedLibrary();
        const file = LibraryFileSchema.parse(JSON.parse(JSON.stringify(await buildLibraryFile(db))));
        await applyImport(db, file, 'replace');

        await unlockVault(db, PASSWORD);
        expect((await getEntryById(db, entry.id)).content).toContain(SECRET_TEXT);
    });

    it('re-encrypts entries from a library with a different password', async () => {
        const { db: source, entry } = await protectedLibrary();
        const file = LibraryFileSchema.parse(JSON.parse(JSON.stringify(await buildLibraryFile(source))));

        const target = await createDatabase();
        await setupVault(target, 'target password');
        expect(await previewImport(target, file, 'x.velto')).toMatchObject({ protectedCount: 1, needsFilePassword: true });

        await expect(applyImport(target, file, 'merge')).rejects.toThrow(/Enter the password/);
        await expect(applyImport(target, file, 'merge', 'wrong password')).rejects.toThrow('Incorrect password.');
        lockVault(target);
        await expect(applyImport(target, file, 'merge', PASSWORD)).rejects.toThrow(/locked/);

        await unlockVault(target, 'target password');
        expect((await applyImport(target, file, 'merge', PASSWORD)).added).toBe(1);
        lockVault(target);
        await unlockVault(target, 'target password');
        const imported = await getEntryById(target, entry.id);
        expect(imported.content).toContain(SECRET_TEXT);
        expect(imported.variables.map((variable) => variable.name)).toEqual(['name']);
    });

    it('replacing a library takes on the file password and locks', async () => {
        const { db: source, entry } = await protectedLibrary();
        const file = LibraryFileSchema.parse(JSON.parse(JSON.stringify(await buildLibraryFile(source))));

        const target = await createDatabase();
        await setupVault(target, 'target password');
        await applyImport(target, file, 'replace');

        expect((await vaultStatus(target)).unlocked).toBe(false);
        await expect(unlockVault(target, 'target password')).rejects.toThrow('Incorrect password.');
        await unlockVault(target, PASSWORD);
        expect((await getEntryById(target, entry.id)).content).toContain(SECRET_TEXT);
    });
});

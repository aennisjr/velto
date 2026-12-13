import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';

const userData = mkdtempSync(join(tmpdir(), 'velto-protected-'));
const PASSWORD = 'correct horse battery';
const SECRET = 'zebracorn-launch-code';
let app;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
    app = await electron.launch({ args: ['.', `--user-data-dir=${userData}`] });
    await app.firstWindow();
    let page;
    for (let attempt = 0; attempt < 100 && !page; attempt++) {
        page = app.windows().find((window) => window.url().includes('index.html') && !/#\/(quick|capture)/.test(window.url()));
        if (!page) await sleep(100);
    }
    assert.ok(page, 'library window opens');
    await page.getByText('Create your first entry').waitFor();

    // Without a password the editor explains where to set one.
    await page.getByRole('button', { name: 'New entry' }).click();
    assert.equal(await page.getByLabel(/Password protect this entry/).isDisabled(), true, 'protection needs a password first');
    await page.getByRole('button', { name: /Cancel/ }).click();

    // Set the library password in Settings.
    await page.getByRole('button', { name: 'Settings' }).click();
    const security = page.getByRole('region', { name: 'Security' });
    await security.getByLabel('New password').fill(PASSWORD);
    await security.getByLabel('Confirm password').fill('mismatch');
    await security.getByText('The passwords do not match.').waitFor();
    assert.equal(await security.getByRole('button', { name: 'Set password' }).isDisabled(), true);
    await security.getByLabel('Confirm password').fill(PASSWORD);
    await security.getByRole('button', { name: 'Set password' }).click();
    await security.getByText('Protected entries are unlocked.').waitFor();
    // Locked with no protected entries yet (as after a restart), Settings can still unlock.
    await page.getByRole('button', { name: 'Close settings' }).click();
    await page.getByRole('button', { name: 'Lock protected entries' }).click();
    await page.getByRole('button', { name: 'Settings' }).click();
    await security.getByText('Protected entries are locked.').waitFor();
    await security.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await security.getByLabel('Password', { exact: true }).press('Enter');
    await security.getByText('Protected entries are unlocked.').waitFor();
    await page.getByRole('button', { name: 'Close settings' }).click();

    // ...and so can the editor, where Enter unlocks instead of saving the entry.
    await page.getByRole('button', { name: 'Lock protected entries' }).click();
    await page.getByRole('button', { name: 'New entry' }).click();
    const protectBox = page.getByLabel(/Password protect this entry/);
    assert.equal(await protectBox.isDisabled(), true, 'locked: cannot change protection');
    const editorPrompt = page.getByRole('form', { name: 'Unlock protected entries' });
    await editorPrompt.getByLabel('Password').fill(PASSWORD);
    await editorPrompt.getByLabel('Password').press('Enter');
    await editorPrompt.waitFor({ state: 'detached' });
    assert.equal(await protectBox.isDisabled(), false, 'unlocking in the editor enables protection');
    assert.equal((await page.evaluate(() => window.velto.listEntries({ view: 'all' }))).rows.length, 0, 'Enter did not save the entry');
    await page.getByRole('button', { name: /Cancel/ }).click();

    // Create a protected entry through the editor.
    await page.getByRole('button', { name: 'New entry' }).click();
    await page.getByPlaceholder(/^Title/).fill('Server login');
    await page.getByPlaceholder(/^Content/).fill(`The code is ${SECRET}`);
    await page.getByLabel(/Password protect this entry/).check();
    await sleep(600);
    const drafts = await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('velto.draft.')).map((key) => localStorage.getItem(key)).join(''));
    assert.ok(!drafts.includes(SECRET), 'protected text is not saved as a recovery draft');
    await page.getByRole('button', { name: /^Save/ }).click();
    await page.getByRole('heading', { name: /Server login/ }).waitFor();
    await page.locator('main').getByText(`The code is ${SECRET}`).waitFor();

    assert.equal((await page.evaluate((text) => window.velto.searchEntries(text), SECRET)).rows.length, 0, 'protected content is not indexed');
    assert.equal((await page.evaluate(() => window.velto.searchEntries('server'))).rows.length, 1, 'the title stays searchable');

    // Lock: the body disappears and an unlock prompt replaces the actions.
    await page.getByRole('button', { name: 'Lock protected entries' }).click();
    const prompt = page.getByRole('form', { name: 'Unlock protected entries' });
    await prompt.waitFor();
    assert.equal(await page.getByText(SECRET).count(), 0, 'locked content is hidden in the list and detail');
    assert.equal(await page.getByRole('button', { name: 'Copy', exact: true }).count(), 0, 'cannot copy while locked');
    const locked = (await page.evaluate(() => window.velto.listEntries({ view: 'all' }))).rows[0];
    assert.equal(locked.is_redacted, true);
    assert.equal(locked.content, '', 'the renderer never receives locked content');

    await prompt.getByLabel('Password').fill('wrong password');
    await prompt.getByRole('button', { name: 'Unlock' }).click();
    await prompt.getByText('Incorrect password.').waitFor();

    await prompt.getByLabel('Password').fill(PASSWORD);
    await prompt.getByRole('button', { name: 'Unlock' }).click();
    await page.locator('main').getByText(`The code is ${SECRET}`).waitFor();

    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await page.getByText('Copied', { exact: true }).waitFor();
    assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), `The code is ${SECRET}`);

    // Quick Search asks for the password inline, then copies.
    await page.getByRole('button', { name: 'Lock protected entries' }).click();
    await prompt.waitFor();
    await app.evaluate(({ clipboard }) => clipboard.writeText('before quick search'));
    const quick = app.windows().find((window) => window.url().includes('#/quick'));
    assert.ok(quick, 'quick search window exists');
    await app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows().find((item) => item.webContents.getURL().includes('#/quick'));
        window.show();
        window.webContents.send('quick:shown');
    });
    await quick.getByRole('combobox').fill('server');
    await quick.getByText('Locked — press Enter to unlock').waitFor();
    await quick.getByRole('combobox').press('Enter');
    const quickPrompt = quick.getByRole('form', { name: 'Unlock protected entries' });
    await quickPrompt.getByLabel('Password').fill(PASSWORD);
    await quickPrompt.getByLabel('Password').press('Enter');
    for (let attempt = 0; attempt < 50; attempt++) {
        if ((await app.evaluate(({ clipboard }) => clipboard.readText())) !== 'before quick search') break;
        await sleep(100);
    }
    assert.equal(await app.evaluate(({ clipboard }) => clipboard.readText()), `The code is ${SECRET}`, 'quick search copies after unlocking');
    await page.locator('main').getByText(`The code is ${SECRET}`).waitFor();

    console.log('PROTECTED ENTRIES E2E PASSED');
} finally {
    await app?.close().catch(() => undefined);
    rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

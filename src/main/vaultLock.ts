import { BrowserWindow, clipboard, powerMonitor } from 'electron';
import type { Database } from 'sqlite3';
import { loadSettings } from '../database/settingsRepository.js';
import { isUnlocked, lockVault } from '../database/vault.js';

const IDLE_CHECK_MS = 15 * 1000;
export const CLIPBOARD_CLEAR_MS = 30 * 1000;

let clipboardTimer: NodeJS.Timeout | undefined;

// Every window shows protected entries, so each one reloads when they lock or unlock.
export function notifyVaultChanged(): void {
    for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) {
            window.webContents.send('vault:changed');
        }
    }
}

export function lockNow(db: Database): void {
    if (isUnlocked(db)) {
        lockVault(db);
        notifyVaultChanged();
    }
}

// Locks after the computer has been idle for the chosen time, and whenever it is locked or goes to sleep.
export function startAutoLock(db: Database): () => void {
    const lock = () => lockNow(db);
    powerMonitor.on('lock-screen', lock);
    powerMonitor.on('suspend', lock);

    const timer = setInterval(() => {
        if (!isUnlocked(db)) {
            return;
        }
        void loadSettings(db)
            .then(({ autoLockMinutes }) => {
                if (powerMonitor.getSystemIdleTime() >= autoLockMinutes * 60) {
                    lock();
                }
            })
            .catch((error: unknown) => console.error('Auto-lock check failed:', error));
    }, IDLE_CHECK_MS);
    timer.unref();

    return () => {
        clearInterval(timer);
        powerMonitor.off('lock-screen', lock);
        powerMonitor.off('suspend', lock);
    };
}

// Clears text copied from a protected entry after a short while, unless something else was copied since.
export function clearClipboardLater(text: string): void {
    clearTimeout(clipboardTimer);
    clipboardTimer = setTimeout(() => {
        void Promise.resolve(clipboard.readText())
            .then((current) => {
                if (current === text) {
                    clipboard.clear();
                }
            })
            .catch(() => undefined);
    }, CLIPBOARD_CLEAR_MS);
    clipboardTimer.unref();
}

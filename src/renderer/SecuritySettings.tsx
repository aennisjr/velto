import { useCallback, useEffect, useState } from 'react';
import { Lock, LockOpen } from 'lucide-react';
import { AUTO_LOCK_CHOICES } from '../shared/settings.js';
import type { VaultStatus } from '../shared/vault.js';
import UnlockPrompt, { errorText } from './UnlockPrompt.js';

const MIN_LENGTH = 8;

function PasswordFields({ submitLabel, needsCurrent, onSubmit }: { submitLabel: string; needsCurrent: boolean; onSubmit: (current: string, next: string) => Promise<boolean> }) {
    const [current, setCurrent] = useState('');
    const [next, setNext] = useState('');
    const [confirm, setConfirm] = useState('');
    const [busy, setBusy] = useState(false);
    const mismatch = confirm.length > 0 && next !== confirm;
    const tooShort = next.length > 0 && next.length < MIN_LENGTH;
    const ready = (!needsCurrent || current.length > 0) && next.length >= MIN_LENGTH && next === confirm && !busy;

    return (
        <form
            className="password-form"
            onSubmit={(event) => {
                event.preventDefault();
                if (!ready) {
                    return;
                }
                setBusy(true);
                void onSubmit(current, next)
                    .then((succeeded) => {
                        if (!succeeded) {
                            return;
                        }
                        setCurrent('');
                        setNext('');
                        setConfirm('');
                    })
                    .finally(() => setBusy(false));
            }}
        >
            {needsCurrent && (
                <input className="field" type="password" autoComplete="current-password" aria-label="Current password" placeholder="Current password" value={current} maxLength={256} onChange={(event) => setCurrent(event.target.value)} />
            )}
            <input className="field" type="password" autoComplete="new-password" aria-label="New password" placeholder={`New password (at least ${MIN_LENGTH} characters)`} value={next} maxLength={256} onChange={(event) => setNext(event.target.value)} />
            <input className="field" type="password" autoComplete="new-password" aria-label="Confirm password" placeholder="Confirm password" value={confirm} maxLength={256} onChange={(event) => setConfirm(event.target.value)} />
            {tooShort && <p className="muted">Use at least {MIN_LENGTH} characters.</p>}
            {mismatch && <p className="warning-text">The passwords do not match.</p>}
            <div className="modal-actions">
                <button type="submit" className="btn" disabled={!ready}>
                    {busy ? 'Working…' : submitLabel}
                </button>
            </div>
        </form>
    );
}

export default function SecuritySettings() {
    const [vault, setVault] = useState<VaultStatus | null>(null);
    const [autoLock, setAutoLock] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [message, setMessage] = useState<string | null>(null);

    const load = useCallback(() => {
        void window.velto.vaultStatus().then(setVault).catch((caught) => setError(errorText(caught)));
    }, []);

    useEffect(() => {
        load();
        void window.velto.getSettings().then((state) => setAutoLock(state.settings.autoLockMinutes)).catch(() => undefined);
        return window.velto.onVaultChanged(load);
    }, [load]);

    // Resolves false on failure so the form keeps what was typed next to the error.
    async function attempt(work: () => Promise<VaultStatus>, success: string): Promise<boolean> {
        setError(null);
        setMessage(null);
        try {
            setVault(await work());
            setMessage(success);
            return true;
        } catch (caught) {
            setError(errorText(caught));
            return false;
        }
    }

    if (!vault) {
        return null;
    }

    return (
        <section className="modal-section" aria-labelledby="security-heading">
            <h3 id="security-heading">Security</h3>
            {!vault.configured ? (
                <>
                    <p className="muted">
                        Set a password to protect individual entries. Their content is encrypted in your library, backups and exports, and opens only with this password.
                    </p>
                    <p className="warning-text">If you forget this password, protected entries cannot be recovered.</p>
                    <PasswordFields
                        submitLabel="Set password"
                        needsCurrent={false}
                        onSubmit={(_current, next) => attempt(() => window.velto.setupVault(next), 'Password set. Choose “Password protect this entry” when editing an entry.')}
                    />
                </>
            ) : (
                <>
                    <div className="modal-actions">
                        <span className="vault-state">
                            {vault.unlocked ? <LockOpen size={14} /> : <Lock size={14} />} Protected entries are {vault.unlocked ? 'unlocked' : 'locked'}.
                        </span>
                        {vault.unlocked && (
                            <button type="button" className="btn" onClick={() => void window.velto.lockVault().then(setVault)}>
                                <Lock size={14} /> Lock now
                            </button>
                        )}
                    </div>
                    {!vault.unlocked && (
                        <UnlockPrompt autoFocus={false} message="Enter your password to unlock protected entries." onUnlocked={load} />
                    )}
                    {autoLock !== null && (
                        <label className="field-label">
                            Lock automatically after the computer is idle for
                            <select
                                className="field"
                                value={autoLock}
                                onChange={(event) => {
                                    const minutes = Number(event.target.value);
                                    setAutoLock(minutes);
                                    void window.velto.updateSettings({ autoLockMinutes: minutes }).catch((caught) => setError(errorText(caught)));
                                }}
                            >
                                {AUTO_LOCK_CHOICES.map((minutes) => (
                                    <option key={minutes} value={minutes}>
                                        {minutes} {minutes === 1 ? 'minute' : 'minutes'}
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                    <p className="muted">They also lock when you lock Windows or the computer sleeps. Text copied from a protected entry is cleared from the clipboard after 30 seconds.</p>
                    <details>
                        <summary>Change password</summary>
                        <PasswordFields
                            submitLabel="Change password"
                            needsCurrent
                            onSubmit={(current, next) => attempt(() => window.velto.changeVaultPassword(current, next), 'Password changed.')}
                        />
                    </details>
                </>
            )}
            {message && <p className="success-text" role="status">{message}</p>}
            {error && <p className="error-text" role="alert">{error}</p>}
        </section>
    );
}

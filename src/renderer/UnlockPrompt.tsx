import { useState } from 'react';
import { Lock } from 'lucide-react';

interface Props {
    onUnlocked: () => void;
    onCancel?: () => void;
    message?: string;
    autoFocus?: boolean;
}

export function errorText(caught: unknown): string {
    const message = caught instanceof Error ? caught.message : 'Something went wrong.';
    return message.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '');
}

// Not a <form>: it is also shown inside the entry editor's form, where Enter must unlock rather than save.
export default function UnlockPrompt({ onUnlocked, onCancel, message = 'This entry is password protected.', autoFocus = true }: Props) {
    const [password, setPassword] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    async function unlock(): Promise<void> {
        if (!password || busy) {
            return;
        }
        setBusy(true);
        setError(null);
        try {
            await window.velto.unlockVault(password);
            setPassword('');
            onUnlocked();
        } catch (caught) {
            setError(errorText(caught));
            setPassword('');
        } finally {
            setBusy(false);
        }
    }

    return (
        <div
            className="unlock-prompt"
            role="form"
            aria-label="Unlock protected entries"
            onKeyDown={(event) => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    event.stopPropagation();
                    void unlock();
                } else if (event.key === 'Escape' && onCancel) {
                    event.preventDefault();
                    event.stopPropagation();
                    onCancel();
                }
            }}
        >
            <p className="unlock-message">
                <Lock size={15} /> {message}
            </p>
            <div className="unlock-row">
                <input
                    className="field"
                    type="password"
                    autoFocus={autoFocus}
                    autoComplete="current-password"
                    aria-label="Password"
                    placeholder="Password"
                    value={password}
                    maxLength={256}
                    onChange={(event) => setPassword(event.target.value)}
                />
                <button type="button" className="btn primary" disabled={!password || busy} onClick={() => void unlock()}>
                    {busy ? 'Unlocking…' : 'Unlock'}
                </button>
                {onCancel && (
                    <button type="button" className="btn" onClick={onCancel}>
                        Back
                    </button>
                )}
            </div>
            {error && <p className="error" role="alert">{error}</p>}
        </div>
    );
}

import { z } from 'zod';

export const VaultHeaderSchema = z.object({
    version: z.literal(1),
    kdf: z.literal('scrypt'),
    N: z.number().int().min(2 ** 14).max(2 ** 20),
    r: z.number().int().min(1).max(32),
    p: z.number().int().min(1).max(16),
    salt: z.string().min(16).max(64),
    wrapped_key: z.string().min(16).max(256),
});

export type VaultHeader = z.infer<typeof VaultHeaderSchema>;

export interface VaultStatus {
    /** A password has been set for this library. */
    configured: boolean;
    /** Protected entries can be read and edited right now. */
    unlocked: boolean;
}

export const PasswordSchema = z.string().min(1).max(256);
export const ChangePasswordSchema = z.object({ current: PasswordSchema, next: PasswordSchema });

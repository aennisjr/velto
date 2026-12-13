import { contextBridge, ipcRenderer } from 'electron';
import type { VeltoApi } from '../shared/api.js';

function subscribe(channel: string, listener: () => void): () => void {
    const handler = () => listener();
    ipcRenderer.on(channel, handler);
    return () => {
        ipcRenderer.removeListener(channel, handler);
    };
}

const api: VeltoApi = {
    platform: process.platform,
    hideQuickSearch: () => ipcRenderer.invoke('quick:hide'),
    openLibrary: () => ipcRenderer.invoke('app:open-library'),
    hideQuickCapture: () => ipcRenderer.invoke('capture:hide'),
    onQuickSearchShown: (listener) => subscribe('quick:shown', listener),
    onQuickCaptureShown: (listener) => subscribe('capture:shown', listener),
    onLibraryShown: (listener) => subscribe('library:shown', listener),
    readClipboard: () => ipcRenderer.invoke('clipboard:read'),
    getSettings: () => ipcRenderer.invoke('settings:get'),
    updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
    backupInfo: () => ipcRenderer.invoke('backup:info'),
    backupNow: () => ipcRenderer.invoke('backup:now'),
    openBackupFolder: () => ipcRenderer.invoke('backup:open-folder'),
    exportLibrary: () => ipcRenderer.invoke('library:export'),
    chooseImportFile: () => ipcRenderer.invoke('library:choose-import'),
    applyImport: (mode, filePassword) => ipcRenderer.invoke('library:apply-import', { mode, filePassword }),
    cancelImport: () => ipcRenderer.invoke('library:cancel-import'),
    appVersion: () => ipcRenderer.invoke('app:get-version'),
    consumeFirstRun: () => ipcRenderer.invoke('app:consume-first-run'),
    databaseStatus: () => ipcRenderer.invoke('database:status'),
    vaultStatus: () => ipcRenderer.invoke('vault:status'),
    setupVault: (password) => ipcRenderer.invoke('vault:setup', password),
    unlockVault: (password) => ipcRenderer.invoke('vault:unlock', password),
    lockVault: () => ipcRenderer.invoke('vault:lock'),
    changeVaultPassword: (current, next) => ipcRenderer.invoke('vault:change-password', { current, next }),
    onVaultChanged: (listener) => subscribe('vault:changed', listener),
    getEntry: (id) => ipcRenderer.invoke('entries:get', id),
    listEntries: (filter) => ipcRenderer.invoke('entries:list', filter),
    searchEntries: (query, filter) => ipcRenderer.invoke('entries:search', query, filter),
    listTags: () => ipcRenderer.invoke('entries:tags'),
    listCategories: () => ipcRenderer.invoke('categories:list'),
    createCategory: (name) => ipcRenderer.invoke('categories:create', name),
    renameCategory: (id, name) => ipcRenderer.invoke('categories:rename', { id, name }),
    deleteCategory: (id) => ipcRenderer.invoke('categories:delete', id),
    listTagUsage: () => ipcRenderer.invoke('tags:usage'),
    renameTag: (name, newName) => ipcRenderer.invoke('tags:rename', { name, newName }),
    deleteTag: (name) => ipcRenderer.invoke('tags:delete', name),
    createEntry: (draft) => ipcRenderer.invoke('entries:create', draft),
    updateEntry: (draft) => ipcRenderer.invoke('entries:update', draft),
    deleteEntry: (id) => ipcRenderer.invoke('entries:delete', id),
    deleteEntries: (ids) => ipcRenderer.invoke('entries:delete-many', ids),
    duplicateEntry: (id) => ipcRenderer.invoke('entries:duplicate', id),
    toggleFavorite: (id) => ipcRenderer.invoke('entries:toggle-favorite', id),
    setArchived: (id, value) => ipcRenderer.invoke('entries:set-archived', { id, value }),
    setSyntaxLanguage: (id, language) => ipcRenderer.invoke('entries:set-syntax-language', { id, language }),
    copyText: (payload) => ipcRenderer.invoke('clipboard:copy', payload),
};

contextBridge.exposeInMainWorld('velto', api);

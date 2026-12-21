import { get, set, del } from 'idb-keyval';
import type { CustomProviderConfig } from './llm/types';

export type { CustomProviderConfig };

export interface TranscribedItem {
    id: string;
    timestamp: number;
    imageUrl?: string; // Stored as base64 (might be large, consider limits later or user-uploaded transient URL)
    // Actually, storing large images in localStorage is bad. 
    // For this app, maybe we just store the text result and metadata? 
    // And maybe a thumbnail? Or just rely on the user having the file.
    // The user requested: "it would be nice if there was locally stored history though"
    // I will try to store a small thumbnail if possible, or just the filename.
    filename: string;
    prompt1: string;
    result1: string;
    prompt2: string;
    result2: string;
    provider1: string; // "openai/gpt-4o"
    temp1: number;
    provider2: string;
    temp2: number;
    mode?: 'single' | 'batch';
    detectedCodes?: string[];
}

export interface AppSettings {
    openaiKey: string;
    geminiKey: string;
    anthropicKey: string;
    xaiKey: string;
    proxyUrl: string;
    enableBarcodeScanning: boolean;
    customProviders: CustomProviderConfig[];
}

const SETTINGS_KEY = 'slpat_settings';
const HISTORY_KEY = 'slpat_history';

export function getDefaultSettings(): AppSettings {
    return {
        openaiKey: '',
        geminiKey: '',
        anthropicKey: '',
        xaiKey: '',
        proxyUrl: import.meta.env.VITE_PROXY_URL || '',
        enableBarcodeScanning: true,
        customProviders: [],
    };
}

function normalizeCustomProviders(raw: unknown): CustomProviderConfig[] {
    if (!Array.isArray(raw)) return [];
    return raw
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => ({
            id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().replace(/\//g, '-') : `custom-${idx + 1}`,
            name: typeof item.name === 'string' ? item.name : `Custom Gateway ${idx + 1}`,
            baseUrl: typeof item.baseUrl === 'string' ? item.baseUrl : '',
            apiKey: typeof item.apiKey === 'string' ? item.apiKey : '',
            models: Array.isArray(item.models)
                ? item.models.filter((m): m is string => typeof m === 'string' && m.trim().length > 0).map(m => m.trim())
                : [],
            useProxy: Boolean(item.useProxy),
        }));
}

export const StorageService = {
    getSettings: (): AppSettings => {
        const defaults = getDefaultSettings();
        try {
            const data = localStorage.getItem(SETTINGS_KEY);
            if (!data) return defaults;

            const parsed = JSON.parse(data);
            // Merge defaults to ensure new fields are populated if missing in old data
            return {
                ...defaults,
                ...parsed,
                proxyUrl: typeof parsed.proxyUrl === 'string' ? parsed.proxyUrl : defaults.proxyUrl,
                customProviders: normalizeCustomProviders(parsed.customProviders),
            };
        } catch {
            return defaults;
        }
    },

    saveSettings: (settings: AppSettings) => {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    },

    getHistory: (): TranscribedItem[] => {
        try {
            const data = localStorage.getItem(HISTORY_KEY);
            return data ? JSON.parse(data) : [];
        } catch {
            return [];
        }
    },

    addToHistory: (item: TranscribedItem) => {
        const history = StorageService.getHistory();
        // Keep max 50 items to avoid quota limits if we store text
        const newHistory = [item, ...history].slice(0, 50);
        localStorage.setItem(HISTORY_KEY, JSON.stringify(newHistory));
    },

    clearHistory: () => {
        localStorage.removeItem(HISTORY_KEY);
    },

    getRecentState: () => {
        try {
            const data = localStorage.getItem('slpat_session');
            return data ? JSON.parse(data) : null;
        } catch { return null; }
    },

    saveRecentState: (state: any) => {
        localStorage.setItem('slpat_session', JSON.stringify(state));
    },

    // Migrating batch to IndexedDB to avoid 5MB quota
    getBatchSession: async (): Promise<any[] | null> => {
        try {
            const data = await get('slpat_batch_session');
            return data || null;
        } catch { return null; }
    },

    saveBatchSession: async (items: any[]) => {
        try {
            await set('slpat_batch_session', items);
        } catch (e) {
            console.error("Failed to save batch session to IndexedDB:", e);
        }
    },

    clearBatchSession: async () => {
        try {
            await del('slpat_batch_session');
        } catch (e) {
            console.error("Failed to clear batch session from IndexedDB:", e);
        }
    }
};

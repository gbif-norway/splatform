import { useState, useEffect, useCallback, useRef } from 'react';
import {
    BUILT_IN_PROVIDERS,
    LLMService,
    createOpenAICompatibleProvider,
    isLocalEndpoint,
    normalizeBaseUrl,
    type LLMModel,
} from '../services/llm';
import { useSettings } from './useSettings';

export interface ProviderOption {
    id: string;
    name: string;
    isCustom: boolean;
    isLocal?: boolean;
}

export function useModels() {
    const { settings } = useSettings();
    const [models, setModels] = useState<LLMModel[]>([]);
    const [providers, setProviders] = useState<ProviderOption[]>([]);
    const [loading, setLoading] = useState(false);
    const requestIdRef = useRef(0);

    const customProvidersKey = JSON.stringify(settings.customProviders || []);

    const fetchModels = useCallback(async () => {
        const requestId = ++requestIdRef.current;
        setLoading(true);
        try {
            const cleanProxy = settings.proxyUrl?.trim().replace(/\/+$/, '') || undefined;
            const allModels: LLMModel[] = [];
            const availableProviders: ProviderOption[] = [];

            const builtInResults = await Promise.all(
                BUILT_IN_PROVIDERS.map(async (bp) => {
                    try {
                        const key = settings[bp.keyField];
                        const provider = LLMService.getProvider(bp.id);
                        const pModels = await provider.listModels(key, cleanProxy);
                        return { bp, pModels };
                    } catch (err) {
                        console.warn(`Failed to list models for ${bp.id}`, err);
                        return { bp, pModels: [] as LLMModel[] };
                    }
                })
            );

            for (const { bp, pModels } of builtInResults) {
                if (pModels.length > 0) {
                    availableProviders.push({
                        id: bp.id,
                        name: bp.name,
                        isCustom: false,
                    });
                    allModels.push(...pModels);
                }
            }

            const configuredCustom = (settings.customProviders || []).filter(
                (cp) => Boolean(normalizeBaseUrl(cp.baseUrl))
            );

            const customResults = await Promise.all(
                configuredCustom.map(async (cp) => {
                    try {
                        const provider = createOpenAICompatibleProvider(cp);
                        const effectiveProxy = cp.useProxy ? cleanProxy : undefined;
                        const pModels = await provider.listModels(cp.apiKey || '', effectiveProxy, false);
                        return { cp, pModels };
                    } catch (err) {
                        console.warn(`Failed to list models for custom provider ${cp.name || cp.id}`, err);
                        return { cp, pModels: [] as LLMModel[] };
                    }
                })
            );

            for (const { cp, pModels } of customResults) {
                availableProviders.push({
                    id: cp.id,
                    name: cp.name.trim() || cp.id,
                    isCustom: true,
                    isLocal: isLocalEndpoint(cp.baseUrl),
                });
                allModels.push(...pModels);
            }

            if (requestId === requestIdRef.current) {
                setModels(allModels);
                setProviders(availableProviders);
            }
        } catch (e) {
            console.error('Failed to fetch models', e);
        } finally {
            if (requestId === requestIdRef.current) {
                setLoading(false);
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        settings.openaiKey,
        settings.geminiKey,
        settings.anthropicKey,
        settings.xaiKey,
        settings.proxyUrl,
        customProvidersKey,
    ]);

    useEffect(() => {
        fetchModels();
    }, [fetchModels]);

    return { models, providers, refreshModels: fetchModels, loading };
}

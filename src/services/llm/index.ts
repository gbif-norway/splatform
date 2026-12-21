import type { BuiltInProviderId, CustomProviderConfig, LLMProvider } from './types';
import { OpenAIProvider } from './openai';
import { GeminiProvider } from './gemini';
import { AnthropicProvider } from './anthropic';
import { XAIProvider } from './xai';
import {
    createOpenAICompatibleProvider,
    normalizeBaseUrl,
    isLocalEndpoint,
    isLoopbackEndpoint,
    isMixedContentRisk,
    buildEndpointUrl,
} from './openaiCompatible';

export interface ProviderSettingsShape {
    openaiKey: string;
    geminiKey: string;
    anthropicKey: string;
    xaiKey: string;
    proxyUrl: string;
    customProviders?: CustomProviderConfig[];
}

export const BUILT_IN_PROVIDERS: ReadonlyArray<{
    id: BuiltInProviderId;
    name: string;
    keyField: 'openaiKey' | 'geminiKey' | 'anthropicKey' | 'xaiKey';
    defaultModel: string;
}> = [
    { id: 'openai', name: 'OpenAI', keyField: 'openaiKey', defaultModel: 'gpt-4o' },
    { id: 'gemini', name: 'Gemini', keyField: 'geminiKey', defaultModel: 'gemini-1.5-flash' },
    { id: 'anthropic', name: 'Anthropic', keyField: 'anthropicKey', defaultModel: 'claude-3-5-sonnet-20240620' },
    { id: 'xai', name: 'xAI', keyField: 'xaiKey', defaultModel: 'grok-vision-beta' },
];

export interface ResolvedProviderExecution {
    provider: LLMProvider;
    apiKey: string;
    proxyUrl?: string;
    displayName: string;
    isCustom: boolean;
    defaultModel: string;
}

export type ProviderResolutionResult =
    | { ok: true; value: ResolvedProviderExecution }
    | { ok: false; error: string; missingSettings?: boolean };

export function parseProviderModelRef(ref: string): { provider: string; model: string } {
    const slashIdx = ref.indexOf('/');
    if (slashIdx === -1) {
        return { provider: ref, model: '' };
    }
    return {
        provider: ref.slice(0, slashIdx),
        model: ref.slice(slashIdx + 1),
    };
}

export const LLMService = {
    getProvider: (providerId: string, customProviders?: CustomProviderConfig[]): LLMProvider => {
        switch (providerId) {
            case 'openai': return OpenAIProvider;
            case 'gemini': return GeminiProvider;
            case 'anthropic': return AnthropicProvider;
            case 'xai': return XAIProvider;
            default: {
                const custom = customProviders?.find((cp) => cp.id === providerId);
                if (custom) {
                    return createOpenAICompatibleProvider(custom);
                }
                throw new Error(`Provider ${providerId} not found`);
            }
        }
    },

    getProviderDisplayName: (providerId: string, customProviders?: CustomProviderConfig[]): string => {
        const builtIn = BUILT_IN_PROVIDERS.find((p) => p.id === providerId);
        if (builtIn) return builtIn.name;
        const custom = customProviders?.find((cp) => cp.id === providerId);
        if (custom) return custom.name.trim() || custom.id;
        return providerId;
    },

    getDefaultModel: (providerId: string, customProviders?: CustomProviderConfig[]): string => {
        const builtIn = BUILT_IN_PROVIDERS.find((p) => p.id === providerId);
        if (builtIn) return builtIn.defaultModel;
        const custom = customProviders?.find((cp) => cp.id === providerId);
        return custom?.models?.[0] || '';
    },

    resolveExecution: (providerId: string, settings: ProviderSettingsShape): ProviderResolutionResult => {
        const builtIn = BUILT_IN_PROVIDERS.find((p) => p.id === providerId);
        if (builtIn) {
            const apiKey = settings[builtIn.keyField] || '';
            if (!apiKey.trim()) {
                return {
                    ok: false,
                    error: `Missing API Key for ${builtIn.name}`,
                    missingSettings: true,
                };
            }
            const cleanProxy = settings.proxyUrl?.trim().replace(/\/+$/, '') || undefined;
            return {
                ok: true,
                value: {
                    provider: LLMService.getProvider(builtIn.id),
                    apiKey,
                    proxyUrl: cleanProxy,
                    displayName: builtIn.name,
                    isCustom: false,
                    defaultModel: builtIn.defaultModel,
                },
            };
        }

        const custom = settings.customProviders?.find((cp) => cp.id === providerId);
        if (!custom) {
            return {
                ok: false,
                error: `Custom provider "${providerId}" is not configured in Settings.`,
                missingSettings: true,
            };
        }

        const cleanBase = normalizeBaseUrl(custom.baseUrl);
        if (!cleanBase) {
            return {
                ok: false,
                error: `Missing Base URL for ${custom.name || custom.id}.`,
                missingSettings: true,
            };
        }

        const cleanProxy = custom.useProxy ? (settings.proxyUrl?.trim().replace(/\/+$/, '') || undefined) : undefined;
        return {
            ok: true,
            value: {
                provider: createOpenAICompatibleProvider(custom),
                apiKey: custom.apiKey || '',
                proxyUrl: cleanProxy,
                displayName: custom.name.trim() || custom.id,
                isCustom: true,
                defaultModel: custom.models?.[0] || '',
            },
        };
    },
};

export {
    OpenAIProvider,
    GeminiProvider,
    AnthropicProvider,
    XAIProvider,
    createOpenAICompatibleProvider,
    normalizeBaseUrl,
    isLocalEndpoint,
    isLoopbackEndpoint,
    isMixedContentRisk,
    buildEndpointUrl,
};
export * from './types';

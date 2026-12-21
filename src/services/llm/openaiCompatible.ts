import {
    type CustomProviderConfig,
    type LLMModel,
    type LLMOptions,
    type LLMProvider,
    type LLMResponse,
    LLMError,
} from './types';

const MODEL_LIST_TIMEOUT_MS = 8000;

/**
 * Normalizes a user-supplied OpenAI-compatible base URL:
 * - trims whitespace and trailing slashes
 * - strips accidentally pasted endpoint suffixes (/chat/completions, /completions, /models)
 */
export function normalizeBaseUrl(rawUrl: string): string {
    let url = rawUrl.trim().replace(/\/+$/, '');
    url = url.replace(/\/(chat\/completions|completions|models)$/i, '');
    return url.replace(/\/+$/, '');
}

/**
 * Returns true if the URL points to localhost, loopback, or a private LAN host.
 * Such endpoints cannot be reached by a remote CORS proxy.
 */
export function isLocalEndpoint(rawUrl: string): boolean {
    if (!rawUrl.trim()) return false;
    try {
        const parsed = new URL(rawUrl.trim());
        const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
        if (
            host === 'localhost' ||
            host === '127.0.0.1' ||
            host === '::1' ||
            host === '0.0.0.0' ||
            host.endsWith('.local') ||
            host.endsWith('.localhost')
        ) {
            return true;
        }
        // RFC1918 private IPv4 ranges and 127.0.0.0/8
        if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) {
            return true;
        }
        const match172 = host.match(/^172\.(\d+)\./);
        if (match172) {
            const second = Number(match172[1]);
            if (second >= 16 && second <= 31) return true;
        }
        return false;
    } catch {
        return false;
    }
}

/**
 * Returns true if the URL is a loopback address (exempt from browser mixed-content
 * blocking even when the web app is loaded over HTTPS in modern Chromium/Firefox).
 */
export function isLoopbackEndpoint(rawUrl: string): boolean {
    if (!rawUrl.trim()) return false;
    try {
        const parsed = new URL(rawUrl.trim());
        const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
        return host === 'localhost' || host === '::1' || /^127\./.test(host) || host.endsWith('.localhost');
    } catch {
        return false;
    }
}

/**
 * Returns true when an HTTPS page attempts to directly fetch a non-loopback HTTP URL,
 * which browsers block as mixed content.
 */
export function isMixedContentRisk(rawUrl: string): boolean {
    if (typeof window === 'undefined' || window.location.protocol !== 'https:') {
        return false;
    }
    try {
        const parsed = new URL(rawUrl.trim());
        return parsed.protocol === 'http:' && !isLoopbackEndpoint(rawUrl);
    } catch {
        return false;
    }
}

export function buildEndpointUrl(baseUrl: string, path: string, proxyUrl?: string): string {
    const cleanBase = normalizeBaseUrl(baseUrl);
    const cleanPath = path.replace(/^\/+/, '');
    const target = `${cleanBase}/${cleanPath}`;
    const cleanProxy = proxyUrl?.trim().replace(/\/+$/, '');
    return cleanProxy ? `${cleanProxy}/${target}` : target;
}

function buildHeaders(apiKey: string, includeContentType: boolean): Record<string, string> {
    const headers: Record<string, string> = {};
    if (includeContentType) {
        headers['Content-Type'] = 'application/json';
    }
    const trimmedKey = apiKey.trim();
    if (trimmedKey) {
        headers['Authorization'] = `Bearer ${trimmedKey}`;
    }
    return headers;
}

async function fetchWithOptionalTimeout(
    input: string,
    init: RequestInit,
    timeoutMs?: number
): Promise<Response> {
    if (!timeoutMs) {
        return fetch(input, init);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        return await fetch(input, { ...init, signal: controller.signal });
    } finally {
        clearTimeout(timer);
    }
}

async function extractErrorMessage(response: Response): Promise<string> {
    const text = await response.text().catch(() => '');
    if (text) {
        try {
            const parsed = JSON.parse(text);
            if (typeof parsed?.error?.message === 'string' && parsed.error.message) {
                return parsed.error.message;
            }
            if (typeof parsed?.error === 'string' && parsed.error) {
                return parsed.error;
            }
            if (typeof parsed?.detail === 'string' && parsed.detail) {
                return parsed.detail;
            }
            if (typeof parsed?.message === 'string' && parsed.message) {
                return parsed.message;
            }
        } catch {
            return text.slice(0, 300);
        }
    }
    return `${response.status} ${response.statusText}`.trim();
}

function formatNetworkError(err: unknown, baseUrl: string, usingProxy: boolean): string {
    if (err instanceof DOMException && err.name === 'AbortError') {
        return `Request timed out connecting to ${baseUrl}. Check that the server is running and reachable.`;
    }
    const baseMsg = err instanceof Error ? err.message : String(err);
    const hints: string[] = [];

    if (isMixedContentRisk(baseUrl) && !usingProxy) {
        hints.push('Browser blocked insecure HTTP from an HTTPS page (use HTTPS, localhost, or run SpLATform locally).');
    } else if (isLocalEndpoint(baseUrl)) {
        if (usingProxy) {
            hints.push('A remote CORS proxy cannot reach localhost/LAN endpoints — turn off "Use CORS Proxy" for local servers.');
        } else {
            hints.push('Ensure the local server is running and allows CORS (e.g., OLLAMA_ORIGINS="*" for Ollama, or enable CORS in LM Studio).');
        }
    } else if (!usingProxy) {
        hints.push('If the gateway does not send CORS headers, enable "Use CORS Proxy" in Settings.');
    }

    return hints.length > 0 ? `${baseMsg}. ${hints.join(' ')}` : baseMsg;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractChoiceText(data: any): string {
    const choice = data?.choices?.[0];
    const content = choice?.message?.content;
    if (typeof content === 'string') {
        return content;
    }
    if (Array.isArray(content)) {
        return content
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            .map((part: any) => (typeof part === 'string' ? part : part?.text ?? ''))
            .join('');
    }
    if (typeof choice?.text === 'string') {
        return choice.text;
    }
    return '';
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractUsage(data: any): LLMResponse['usage'] {
    if (!data?.usage) return undefined;
    const inputTokens = Number(data.usage.prompt_tokens ?? data.usage.input_tokens ?? 0);
    const outputTokens = Number(data.usage.completion_tokens ?? data.usage.output_tokens ?? 0);
    const totalTokens = Number(data.usage.total_tokens ?? inputTokens + outputTokens);
    return { inputTokens, outputTokens, totalTokens };
}

function mergeManualModels(providerId: string, discovered: LLMModel[], manualIds: string[]): LLMModel[] {
    const seen = new Set<string>();
    const result: LLMModel[] = [];

    for (const rawId of manualIds) {
        const id = rawId.trim();
        if (id && !seen.has(id)) {
            seen.add(id);
            result.push({ id, name: id, provider: providerId });
        }
    }
    for (const model of discovered) {
        if (model.id && !seen.has(model.id)) {
            seen.add(model.id);
            result.push(model);
        }
    }
    return result;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parseModelsPayload(data: any, providerId: string): LLMModel[] {
    const rawList = Array.isArray(data)
        ? data
        : Array.isArray(data?.data)
            ? data.data
            : Array.isArray(data?.models)
                ? data.models
                : [];

    const models: LLMModel[] = [];
    for (const entry of rawList) {
        if (typeof entry === 'string' && entry.trim()) {
            models.push({ id: entry.trim(), name: entry.trim(), provider: providerId });
        } else if (entry && typeof entry === 'object') {
            const id = String(entry.id || entry.name || entry.model || '').trim();
            if (!id) continue;
            const label = String(entry.name || entry.display_name || id).trim();
            models.push({
                id,
                name: label && label !== id ? `${label} (${id})` : id,
                provider: providerId,
            });
        }
    }

    return models.sort((a, b) => a.id.localeCompare(b.id));
}

async function postChatCompletion(
    config: CustomProviderConfig,
    apiKey: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    body: Record<string, any>,
    proxyUrl?: string
): Promise<LLMResponse> {
    const cleanBase = normalizeBaseUrl(config.baseUrl);
    if (!cleanBase) {
        throw new LLMError(`Missing Base URL for ${config.name || config.id}`, config.id);
    }

    const effectiveProxy = config.useProxy ? proxyUrl : undefined;
    const endpoint = buildEndpointUrl(cleanBase, 'chat/completions', effectiveProxy);
    const headers = buildHeaders(apiKey, true);

    try {
        let response = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
        });

        if (!response.ok) {
            const errMsg = await extractErrorMessage(response);

            // Retry without temperature if a model routed via gateway rejects temperature (e.g. o1/o3/gpt-5)
            if (
                body.temperature !== undefined &&
                /temperature.*(not supported|unsupported|only the default)/i.test(errMsg)
            ) {
                const retryBody = { ...body };
                delete retryBody.temperature;
                response = await fetch(endpoint, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify(retryBody),
                });
                if (!response.ok) {
                    const retryErr = await extractErrorMessage(response);
                    throw new LLMError(retryErr, config.id, response.status);
                }
            } else {
                throw new LLMError(errMsg, config.id, response.status);
            }
        }

        const data = await response.json();
        return {
            text: extractChoiceText(data),
            usage: extractUsage(data),
        };
    } catch (e: unknown) {
        if (e instanceof LLMError) throw e;
        throw new LLMError(
            formatNetworkError(e, cleanBase, Boolean(effectiveProxy?.trim())),
            config.id
        );
    }
}

export function createOpenAICompatibleProvider(config: CustomProviderConfig): LLMProvider {
    const manualModels = config.models || [];

    return {
        id: config.id,
        name: config.name || config.id,

        listModels: async (apiKey: string, proxyUrl?: string, strict?: boolean): Promise<LLMModel[]> => {
            const cleanBase = normalizeBaseUrl(config.baseUrl);
            const fallback = mergeManualModels(config.id, [], manualModels);

            if (!cleanBase) {
                if (strict) {
                    throw new LLMError('Base URL is required.', config.id);
                }
                return fallback;
            }

            const effectiveProxy = config.useProxy ? proxyUrl : undefined;
            const endpoint = buildEndpointUrl(cleanBase, 'models', effectiveProxy);

            try {
                const response = await fetchWithOptionalTimeout(
                    endpoint,
                    { headers: buildHeaders(apiKey, false) },
                    MODEL_LIST_TIMEOUT_MS
                );

                if (!response.ok) {
                    const errMsg = await extractErrorMessage(response);
                    if (strict) {
                        throw new LLMError(`HTTP ${response.status}: ${errMsg}`, config.id, response.status);
                    }
                    return fallback;
                }

                const data = await response.json();
                const discovered = parseModelsPayload(data, config.id);
                return mergeManualModels(config.id, discovered, manualModels);
            } catch (e: unknown) {
                if (strict) {
                    if (e instanceof LLMError) throw e;
                    throw new LLMError(
                        formatNetworkError(e, cleanBase, Boolean(effectiveProxy?.trim())),
                        config.id
                    );
                }
                return fallback;
            }
        },

        generateTranscription: async (
            apiKey: string,
            modelId: string,
            imageBase64: string,
            prompt: string,
            proxyUrl?: string,
            options?: LLMOptions
        ): Promise<LLMResponse> => {
            if (!modelId.trim()) {
                throw new LLMError(`No model selected for ${config.name || config.id}.`, config.id);
            }
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const body: Record<string, any> = {
                model: modelId.trim(),
                messages: [
                    {
                        role: 'user',
                        content: [
                            { type: 'text', text: prompt },
                            {
                                type: 'image_url',
                                image_url: {
                                    url: imageBase64,
                                    detail: 'high',
                                },
                            },
                        ],
                    },
                ],
                stream: false,
            };

            if (options?.temperature !== undefined) {
                body.temperature = options.temperature;
            }
            if (options?.maxTokens !== undefined) {
                body.max_tokens = options.maxTokens;
            }

            return postChatCompletion(config, apiKey, body, proxyUrl);
        },

        standardizeText: async (
            apiKey: string,
            modelId: string,
            text: string,
            prompt: string,
            proxyUrl?: string,
            options?: LLMOptions
        ): Promise<LLMResponse> => {
            if (!modelId.trim()) {
                throw new LLMError(`No model selected for ${config.name || config.id}.`, config.id);
            }
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const body: Record<string, any> = {
                model: modelId.trim(),
                messages: [
                    { role: 'system', content: prompt },
                    { role: 'user', content: text },
                ],
                stream: false,
            };

            if (options?.temperature !== undefined) {
                body.temperature = options.temperature;
            }
            if (options?.maxTokens !== undefined) {
                body.max_tokens = options.maxTokens;
            }

            return postChatCompletion(config, apiKey, body, proxyUrl);
        },
    };
}

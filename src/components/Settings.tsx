import { useState, useEffect } from 'react';
import {
    LLMService,
    createOpenAICompatibleProvider,
    isLocalEndpoint,
    isMixedContentRisk,
    normalizeBaseUrl,
    type CustomProviderConfig,
} from '../services/llm';
import { getDefaultSettings, type AppSettings } from '../services/storage';
import { useSettings } from '../hooks/useSettings';
import { Input, Label, Button } from './ui-elements';
import { Card } from './ui-misc';
import {
    Eye,
    EyeOff,
    Save,
    X,
    RotateCcw,
    Plus,
    Trash2,
    Server,
    Globe,
    AlertTriangle,
    CheckCircle2,
    AlertCircle,
    Info,
} from 'lucide-react';

interface ValidationFeedback {
    status: 'success' | 'error';
    message: string;
}

function parseManualModels(raw: string): string[] {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const token of raw.split(/[\n,]+/)) {
        const trimmed = token.trim();
        if (trimmed && !seen.has(trimmed)) {
            seen.add(trimmed);
            list.push(trimmed);
        }
    }
    return list;
}

function makeCustomProviderId(baseName: string): string {
    const slug = baseName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 20) || 'gateway';
    const suffix = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().slice(0, 6)
        : Math.random().toString(36).slice(2, 8);
    return `custom-${slug}-${suffix}`;
}

export function Settings({ onClose }: { onClose?: () => void }) {
    const { settings, saveSettings } = useSettings();
    const [keys, setKeys] = useState<AppSettings>(settings);
    const [manualModelDrafts, setManualModelDrafts] = useState<Record<string, string>>(() => {
        const map: Record<string, string> = {};
        for (const cp of settings.customProviders || []) {
            map[cp.id] = (cp.models || []).join(', ');
        }
        return map;
    });
    const [showKeys, setShowKeys] = useState<Record<string, boolean>>({});
    const [validating, setValidating] = useState<Record<string, boolean>>({});
    const [validationStatus, setValidationStatus] = useState<Record<string, ValidationFeedback | null>>({});

    useEffect(() => {
        if (!onClose) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onClose]);

    const handleChange = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
        setKeys((prev) => ({ ...prev, [key]: value }));
    };

    const toggleShow = (key: string) => {
        setShowKeys((prev) => ({ ...prev, [key]: !prev[key] }));
    };

    const handleAddCustomProvider = () => {
        const id = makeCustomProviderId('gateway');
        const newProvider: CustomProviderConfig = {
            id,
            name: '',
            baseUrl: '',
            apiKey: '',
            models: [],
            useProxy: false,
        };
        setKeys((prev) => ({
            ...prev,
            customProviders: [...(prev.customProviders || []), newProvider],
        }));
        setManualModelDrafts((prev) => ({ ...prev, [id]: '' }));
    };

    const handleUpdateCustomProvider = <K extends keyof CustomProviderConfig>(
        id: string,
        field: K,
        value: CustomProviderConfig[K]
    ) => {
        setKeys((prev) => ({
            ...prev,
            customProviders: (prev.customProviders || []).map((cp) => {
                if (cp.id !== id) return cp;
                const updated = { ...cp, [field]: value };
                // Auto-disable remote proxy if user switches the URL to a local endpoint
                if (field === 'baseUrl' && typeof value === 'string' && isLocalEndpoint(value) && !isLocalEndpoint(prev.proxyUrl)) {
                    updated.useProxy = false;
                }
                return updated;
            }),
        }));
        setValidationStatus((prev) => ({ ...prev, [id]: null }));
    };

    const handleRemoveCustomProvider = (id: string) => {
        setKeys((prev) => ({
            ...prev,
            customProviders: (prev.customProviders || []).filter((cp) => cp.id !== id),
        }));
        setManualModelDrafts((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
        });
        setValidationStatus((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
        });
    };

    const handleValidateBuiltIn = async (fieldId: 'openaiKey' | 'geminiKey' | 'anthropicKey' | 'xaiKey') => {
        const providerId = fieldId.replace('Key', '');
        const apiKey = keys[fieldId];

        if (!apiKey) return;

        setValidating((prev) => ({ ...prev, [fieldId]: true }));
        setValidationStatus((prev) => ({ ...prev, [fieldId]: null }));

        try {
            const provider = LLMService.getProvider(providerId);
            const cleanProxy = keys.proxyUrl?.trim().replace(/\/+$/, '') || undefined;
            const models = await provider.listModels(apiKey, cleanProxy, true);
            setValidationStatus((prev) => ({
                ...prev,
                [fieldId]: {
                    status: 'success',
                    message: models.length > 0
                        ? `Connection successful (${models.length} model${models.length === 1 ? '' : 's'} available).`
                        : 'Connection successful!',
                },
            }));
        } catch (e) {
            console.error(e);
            setValidationStatus((prev) => ({
                ...prev,
                [fieldId]: {
                    status: 'error',
                    message: e instanceof Error ? e.message : 'Connection failed. Check key or proxy settings.',
                },
            }));
        } finally {
            setValidating((prev) => ({ ...prev, [fieldId]: false }));
        }
    };

    const handleValidateCustom = async (cp: CustomProviderConfig) => {
        const cleanBase = normalizeBaseUrl(cp.baseUrl);
        if (!cleanBase) {
            setValidationStatus((prev) => ({
                ...prev,
                [cp.id]: { status: 'error', message: 'Enter a Base URL before testing.' },
            }));
            return;
        }

        setValidating((prev) => ({ ...prev, [cp.id]: true }));
        setValidationStatus((prev) => ({ ...prev, [cp.id]: null }));

        try {
            const draftConfig: CustomProviderConfig = {
                ...cp,
                baseUrl: cleanBase,
                models: parseManualModels(manualModelDrafts[cp.id] ?? cp.models.join(', ')),
            };
            const provider = createOpenAICompatibleProvider(draftConfig);
            const cleanProxy = keys.proxyUrl?.trim().replace(/\/+$/, '') || undefined;
            const discovered = await provider.listModels(
                draftConfig.apiKey,
                draftConfig.useProxy ? cleanProxy : undefined,
                true
            );
            const preview = discovered.slice(0, 3).map((m) => m.id).join(', ');
            const suffix = discovered.length > 3 ? `, +${discovered.length - 3} more` : '';
            setValidationStatus((prev) => ({
                ...prev,
                [cp.id]: {
                    status: 'success',
                    message: discovered.length > 0
                        ? `Connected! Found ${discovered.length} model${discovered.length === 1 ? '' : 's'} (${preview}${suffix}).`
                        : 'Connected, but /models returned 0 models. Add manual model IDs above or type one in the pipeline.',
                },
            }));
        } catch (e) {
            console.error(e);
            setValidationStatus((prev) => ({
                ...prev,
                [cp.id]: {
                    status: 'error',
                    message: e instanceof Error ? e.message : 'Connection failed.',
                },
            }));
        } finally {
            setValidating((prev) => ({ ...prev, [cp.id]: false }));
        }
    };

    const handleSave = (e: React.FormEvent) => {
        e.preventDefault();
        const cleanedCustomProviders: CustomProviderConfig[] = (keys.customProviders || []).map((cp, idx) => ({
            ...cp,
            name: cp.name.trim() || `Custom Gateway ${idx + 1}`,
            baseUrl: normalizeBaseUrl(cp.baseUrl),
            apiKey: cp.apiKey.trim(),
            models: parseManualModels(manualModelDrafts[cp.id] ?? (cp.models || []).join(', ')),
        }));

        saveSettings({
            ...keys,
            proxyUrl: keys.proxyUrl.trim().replace(/\/+$/, ''),
            customProviders: cleanedCustomProviders,
        });
        if (onClose) onClose();
    };

    const handleResetDefaults = () => {
        if (confirm('Are you sure you want to reset all settings to defaults? This will clear your API keys and custom gateways.')) {
            const defaults = {
                ...getDefaultSettings(),
                proxyUrl: '',
            };
            setKeys(defaults);
            setManualModelDrafts({});
            setValidationStatus({});
        }
    };

    const builtInFields: ReadonlyArray<{
        id: 'openaiKey' | 'geminiKey' | 'anthropicKey' | 'xaiKey';
        label: string;
        placeholder: string;
    }> = [
        { id: 'openaiKey', label: 'OpenAI API Key', placeholder: 'sk-...' },
        { id: 'geminiKey', label: 'Google Gemini API Key', placeholder: 'AIza...' },
        { id: 'anthropicKey', label: 'Anthropic API Key', placeholder: 'sk-ant-...' },
        { id: 'xaiKey', label: 'xAI API Key', placeholder: 'xai-...' },
    ];

    const customProviders = keys.customProviders || [];
    const hasProxyUrl = Boolean(keys.proxyUrl?.trim());
    const proxyIsRemote = hasProxyUrl && !isLocalEndpoint(keys.proxyUrl);

    return (
        <Card className="max-w-2xl mx-auto max-h-[90vh] flex flex-col overflow-hidden">
            <form onSubmit={handleSave} aria-labelledby="settings-modal-title" className="flex flex-col max-h-[90vh] min-h-0">
                {/* Header */}
                <div className="flex items-center justify-between border-b border-border px-6 py-4 shrink-0">
                    <h2
                        id="settings-modal-title"
                        className="text-xl font-bold bg-gradient-to-r from-primary to-accent bg-clip-text text-transparent"
                    >
                        LLM Settings
                    </h2>
                    {onClose && (
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Close settings"
                            className="text-foreground-muted hover:text-foreground transition-colors rounded p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                        >
                            <X size={20} />
                        </button>
                    )}
                </div>

                {/* Scrollable Body */}
                <div className="overflow-y-auto px-6 py-5 space-y-6 flex-1 min-h-0">
                    {/* Built-in Providers */}
                    <fieldset className="space-y-4">
                        <legend className="text-sm font-semibold text-foreground uppercase tracking-wider mb-2">
                            Built-in Providers
                        </legend>
                        <div className="grid gap-4">
                            {builtInFields.map((field) => {
                                const feedback = validationStatus[field.id];
                                return (
                                    <div key={field.id} className="space-y-1">
                                        <Label htmlFor={field.id}>{field.label}</Label>
                                        <div className="relative flex gap-2">
                                            <div className="relative flex-grow">
                                                <Input
                                                    id={field.id}
                                                    name={field.id}
                                                    type={showKeys[field.id] ? 'text' : 'password'}
                                                    value={keys[field.id]}
                                                    onChange={(e) => handleChange(field.id, e.target.value)}
                                                    placeholder={field.placeholder}
                                                    autoComplete="off"
                                                    autoCorrect="off"
                                                    autoCapitalize="none"
                                                    spellCheck={false}
                                                    className="pr-10"
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => toggleShow(field.id)}
                                                    aria-pressed={Boolean(showKeys[field.id])}
                                                    aria-label={showKeys[field.id] ? `Hide ${field.label}` : `Show ${field.label}`}
                                                    className="absolute right-3 top-2.5 text-foreground-muted hover:text-foreground"
                                                >
                                                    {showKeys[field.id] ? <EyeOff size={16} /> : <Eye size={16} />}
                                                </button>
                                            </div>
                                            <Button
                                                type="button"
                                                variant="secondary"
                                                className="px-3 shrink-0"
                                                onClick={() => handleValidateBuiltIn(field.id)}
                                                disabled={validating[field.id] || !keys[field.id]}
                                                title="Test connection"
                                            >
                                                {validating[field.id] ? (
                                                    <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin"></div>
                                                ) : (
                                                    <span className={
                                                        feedback?.status === 'success'
                                                            ? 'text-success'
                                                            : feedback?.status === 'error'
                                                                ? 'text-error'
                                                                : 'text-foreground-muted'
                                                    }>
                                                        Test
                                                    </span>
                                                )}
                                            </Button>
                                        </div>
                                        {feedback && (
                                            <p
                                                role="status"
                                                aria-live="polite"
                                                className={`text-xs flex items-start gap-1.5 ${feedback.status === 'success' ? 'text-success' : 'text-error'}`}
                                            >
                                                {feedback.status === 'success'
                                                    ? <CheckCircle2 size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                                                    : <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />}
                                                <span>{feedback.message}</span>
                                            </p>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </fieldset>

                    {/* Custom OpenAI-Compatible Gateways & Local Models */}
                    <fieldset className="space-y-4 pt-5 border-t border-border">
                        <legend className="sr-only">Custom Gateways &amp; Local Models (OpenAI-Compatible)</legend>
                        <div className="flex items-start justify-between gap-3">
                            <div className="space-y-1">
                                <h3 className="text-sm font-semibold text-foreground uppercase tracking-wider">
                                    Custom Gateways &amp; Local Models
                                </h3>
                                <p className="text-xs text-foreground-muted">
                                    Add any OpenAI-compatible remote gateway or local endpoint.
                                </p>
                            </div>
                            <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={handleAddCustomProvider}
                                className="shrink-0 text-xs"
                            >
                                <Plus size={14} className="mr-1" aria-hidden="true" />
                                Add Gateway
                            </Button>
                        </div>

                        {customProviders.length === 0 ? (
                            <div className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-foreground-muted">
                                No custom gateways configured. Click &ldquo;Add Gateway&rdquo; to connect an OpenAI-compatible endpoint or local model server.
                            </div>
                        ) : (
                            <div className="space-y-4">
                                {customProviders.map((cp) => {
                                    const local = isLocalEndpoint(cp.baseUrl);
                                    const mixedRisk = isMixedContentRisk(cp.baseUrl);
                                    const feedback = validationStatus[cp.id];
                                    const showKeyId = `custom-key-${cp.id}`;

                                    return (
                                        <div
                                            key={cp.id}
                                            className="rounded-lg border border-border bg-background/50 p-4 space-y-3"
                                        >
                                            <div className="flex items-center justify-between gap-2">
                                                <div className="flex items-center gap-2 min-w-0">
                                                    {local ? (
                                                        <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-success/15 text-success border border-success/30 shrink-0">
                                                            <Server size={12} aria-hidden="true" /> Local
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-primary/15 text-primary border border-primary/30 shrink-0">
                                                            <Globe size={12} aria-hidden="true" /> Gateway
                                                        </span>
                                                    )}
                                                    <span className="text-sm font-medium text-foreground truncate">
                                                        {cp.name.trim() || 'Unnamed Gateway'}
                                                    </span>
                                                </div>
                                                <div className="flex items-center gap-1.5 shrink-0">
                                                    <Button
                                                        type="button"
                                                        variant="secondary"
                                                        size="sm"
                                                        onClick={() => handleValidateCustom(cp)}
                                                        disabled={validating[cp.id] || !cp.baseUrl.trim()}
                                                        title="Test /models endpoint"
                                                    >
                                                        {validating[cp.id] ? (
                                                            <div className="w-3.5 h-3.5 border-2 border-primary border-t-transparent rounded-full animate-spin"></div>
                                                        ) : (
                                                            <span className={
                                                                feedback?.status === 'success'
                                                                    ? 'text-success'
                                                                    : feedback?.status === 'error'
                                                                        ? 'text-error'
                                                                        : 'text-foreground-muted'
                                                            }>
                                                                Test
                                                            </span>
                                                        )}
                                                    </Button>
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="sm"
                                                        onClick={() => handleRemoveCustomProvider(cp.id)}
                                                        aria-label={`Remove ${cp.name || 'custom gateway'}`}
                                                        className="text-error hover:text-error hover:bg-error/10 px-2"
                                                        title="Remove gateway"
                                                    >
                                                        <Trash2 size={14} aria-hidden="true" />
                                                    </Button>
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                <div className="space-y-1">
                                                    <Label htmlFor={`cp-name-${cp.id}`} className="mb-1 text-xs">
                                                        Name <span aria-hidden="true" className="text-error">*</span>
                                                    </Label>
                                                    <Input
                                                        id={`cp-name-${cp.id}`}
                                                        name={`cp-name-${cp.id}`}
                                                        type="text"
                                                        required
                                                        value={cp.name}
                                                        onChange={(e) => handleUpdateCustomProvider(cp.id, 'name', e.target.value)}
                                                        placeholder="e.g. Local LLM or My Gateway"
                                                    />
                                                </div>

                                                <div className="space-y-1">
                                                    <Label htmlFor={`cp-url-${cp.id}`} className="mb-1 text-xs">
                                                        Endpoint URL <span aria-hidden="true" className="text-error">*</span>
                                                    </Label>
                                                    <Input
                                                        id={`cp-url-${cp.id}`}
                                                        name={`cp-url-${cp.id}`}
                                                        type="url"
                                                        required
                                                        value={cp.baseUrl}
                                                        onChange={(e) => handleUpdateCustomProvider(cp.id, 'baseUrl', e.target.value)}
                                                        placeholder="https://api.example.com/v1 or http://localhost:11434/v1"
                                                        autoComplete="off"
                                                        autoCorrect="off"
                                                        autoCapitalize="none"
                                                        spellCheck={false}
                                                        aria-describedby={`cp-url-hint-${cp.id}`}
                                                    />
                                                    <p id={`cp-url-hint-${cp.id}`} className="text-[11px] text-foreground-muted">
                                                        OpenAI-compatible base URL (usually ending in <code className="font-mono">/v1</code>).
                                                    </p>
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                <div className="space-y-1">
                                                    <Label htmlFor={`cp-key-${cp.id}`} className="mb-1 text-xs">
                                                        API Key (Optional)
                                                    </Label>
                                                    <div className="relative">
                                                        <Input
                                                            id={`cp-key-${cp.id}`}
                                                            name={`cp-key-${cp.id}`}
                                                            type={showKeys[showKeyId] ? 'text' : 'password'}
                                                            value={cp.apiKey}
                                                            onChange={(e) => handleUpdateCustomProvider(cp.id, 'apiKey', e.target.value)}
                                                            placeholder="Optional"
                                                            autoComplete="off"
                                                            autoCorrect="off"
                                                            autoCapitalize="none"
                                                            spellCheck={false}
                                                            className="pr-10"
                                                        />
                                                        <button
                                                            type="button"
                                                            onClick={() => toggleShow(showKeyId)}
                                                            aria-pressed={Boolean(showKeys[showKeyId])}
                                                            aria-label={showKeys[showKeyId] ? 'Hide API key' : 'Show API key'}
                                                            className="absolute right-3 top-2.5 text-foreground-muted hover:text-foreground"
                                                        >
                                                            {showKeys[showKeyId] ? <EyeOff size={16} /> : <Eye size={16} />}
                                                        </button>
                                                    </div>
                                                </div>

                                                <div className="space-y-1">
                                                    <Label htmlFor={`cp-models-${cp.id}`} className="mb-1 text-xs">
                                                        Model Names (Optional)
                                                    </Label>
                                                    <Input
                                                        id={`cp-models-${cp.id}`}
                                                        name={`cp-models-${cp.id}`}
                                                        type="text"
                                                        value={manualModelDrafts[cp.id] ?? cp.models.join(', ')}
                                                        onChange={(e) => setManualModelDrafts((prev) => ({ ...prev, [cp.id]: e.target.value }))}
                                                        placeholder="model-a, model-b"
                                                        autoComplete="off"
                                                        autoCorrect="off"
                                                        autoCapitalize="none"
                                                        spellCheck={false}
                                                        aria-describedby={`cp-models-hint-${cp.id}`}
                                                    />
                                                    <p id={`cp-models-hint-${cp.id}`} className="text-[11px] text-foreground-muted">
                                                        Comma-separated. Used alongside auto-discovered <code className="font-mono">/models</code>.
                                                    </p>
                                                </div>
                                            </div>

                                            {/* Proxy option for this gateway */}
                                            <div className="flex items-start gap-2 pt-1">
                                                <input
                                                    id={`cp-proxy-${cp.id}`}
                                                    name={`cp-proxy-${cp.id}`}
                                                    type="checkbox"
                                                    checked={cp.useProxy}
                                                    disabled={!hasProxyUrl}
                                                    onChange={(e) => handleUpdateCustomProvider(cp.id, 'useProxy', e.target.checked)}
                                                    className="mt-0.5 h-4 w-4 accent-primary cursor-pointer disabled:cursor-not-allowed"
                                                />
                                                <label
                                                    htmlFor={`cp-proxy-${cp.id}`}
                                                    className={`text-xs cursor-pointer ${hasProxyUrl ? 'text-foreground-muted' : 'text-foreground-muted/60'}`}
                                                >
                                                    Route through CORS Proxy {!hasProxyUrl && '(configure a CORS Proxy URL below to enable)'}
                                                </label>
                                            </div>

                                            {/* Contextual hints & warnings */}
                                            {local && cp.useProxy && proxyIsRemote && (
                                                <p className="text-xs text-amber-500 flex items-start gap-1.5 bg-amber-500/10 border border-amber-500/20 rounded-md p-2">
                                                    <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                                                    <span>
                                                        Your CORS Proxy is remote and cannot reach local addresses. Uncheck &ldquo;Route through CORS Proxy&rdquo; for local models.
                                                    </span>
                                                </p>
                                            )}

                                            {mixedRisk && !cp.useProxy && (
                                                <p className="text-xs text-amber-500 flex items-start gap-1.5 bg-amber-500/10 border border-amber-500/20 rounded-md p-2">
                                                    <AlertTriangle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                                                    <span>
                                                        This page is served over HTTPS, so browsers block plain HTTP requests to non-localhost LAN IPs. Use HTTPS, <code className="font-mono">localhost</code>/<code className="font-mono">127.0.0.1</code>, or run SpLATform locally.
                                                    </span>
                                                </p>
                                            )}

                                            {local && !cp.useProxy && !mixedRisk && (
                                                <p className="text-[11px] text-foreground-muted flex items-start gap-1.5">
                                                    <Info size={13} className="shrink-0 mt-0.5 text-primary" aria-hidden="true" />
                                                    <span>
                                                        Connects directly from your browser. If blocked by CORS, enable CORS on your local server (e.g. <code className="font-mono">OLLAMA_ORIGINS=&quot;*&quot;</code> for Ollama, or enable CORS in LM Studio).
                                                    </span>
                                                </p>
                                            )}

                                            {feedback && (
                                                <p
                                                    role="status"
                                                    aria-live="polite"
                                                    className={`text-xs flex items-start gap-1.5 ${feedback.status === 'success' ? 'text-success' : 'text-error'}`}
                                                >
                                                    {feedback.status === 'success'
                                                        ? <CheckCircle2 size={14} className="shrink-0 mt-0.5" aria-hidden="true" />
                                                        : <AlertCircle size={14} className="shrink-0 mt-0.5" aria-hidden="true" />}
                                                    <span>{feedback.message}</span>
                                                </p>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </fieldset>

                    {/* Proxy URL Configuration */}
                    <fieldset className="space-y-1 pt-5 border-t border-border">
                        <legend className="sr-only">CORS Proxy Configuration</legend>
                        <Label htmlFor="proxyUrl">CORS Proxy URL (Optional)</Label>
                        <p id="proxyUrl-hint" className="text-xs text-foreground-muted mb-2">
                            Used for Anthropic/xAI on standard web hosting, and optionally for remote custom gateways. Local endpoints connect directly by default.
                        </p>
                        <Input
                            id="proxyUrl"
                            name="proxyUrl"
                            type="url"
                            value={keys.proxyUrl || ''}
                            onChange={(e) => handleChange('proxyUrl', e.target.value)}
                            placeholder="https://your-proxy.com"
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            aria-describedby="proxyUrl-hint"
                        />
                    </fieldset>

                    {/* General Settings */}
                    <fieldset className="space-y-4 pt-5 border-t border-border">
                        <legend className="sr-only">General Settings</legend>
                        <div className="flex items-center justify-between gap-4">
                            <div>
                                <Label htmlFor="barcodeScan" className="mb-0 text-foreground">Enable Barcode Scanning</Label>
                                <p className="text-xs text-foreground-muted">Automatically detect barcodes and QR codes in images.</p>
                            </div>
                            <input
                                type="checkbox"
                                name="barcodeScan"
                                id="barcodeScan"
                                className="h-5 w-5 accent-primary cursor-pointer shrink-0"
                                checked={keys.enableBarcodeScanning}
                                onChange={(e) => handleChange('enableBarcodeScanning', e.target.checked)}
                            />
                        </div>
                    </fieldset>
                </div>

                {/* Footer */}
                <div className="px-6 py-4 flex flex-wrap justify-between items-center gap-3 border-t border-border bg-surface/60 shrink-0">
                    <Button
                        type="button"
                        variant="ghost"
                        onClick={handleResetDefaults}
                        className="text-error hover:text-error hover:bg-error/10"
                    >
                        <RotateCcw size={16} className="mr-2" aria-hidden="true" />
                        Reset Defaults
                    </Button>
                    <div className="flex gap-2 w-full sm:w-auto justify-end">
                        {onClose && (
                            <Button type="button" variant="ghost" onClick={onClose} className="hidden sm:flex">
                                Cancel
                            </Button>
                        )}
                        <Button type="submit" className="w-full sm:w-auto">
                            <Save size={16} className="mr-2" aria-hidden="true" />
                            Save Settings
                        </Button>
                    </div>
                </div>
            </form>
        </Card>
    );
}

import { useId, useRef } from 'react';
import { Input, Textarea, Label, Button } from './ui-elements';
import { Select, Card } from './ui-misc';
import { useModels } from '../hooks/useModels';
import { cn } from '../utils/cn';
import { RotateCcw, RefreshCw, X } from 'lucide-react';

interface PromptConfigProps {
    step: 1 | 2;
    prompt: string;
    setPrompt: (val: string) => void;
    selectedModel: string;
    setSelectedModel: (val: string) => void;
    selectedProvider: string;
    setSelectedProvider: (val: string) => void;
    temperature: number;
    setTemperature: (val: number) => void;
    onReset?: () => void;
    compact?: boolean;
}

export function PromptConfig({
    step,
    prompt,
    setPrompt,
    selectedModel,
    setSelectedModel,
    selectedProvider,
    setSelectedProvider,
    temperature,
    setTemperature,
    onReset,
    compact = false
}: PromptConfigProps) {
    const { models, providers, refreshModels, loading } = useModels();
    const modelListId = useId();
    const modelInputRef = useRef<HTMLInputElement>(null);

    const activeProvider = providers.find((p) => p.id === selectedProvider);
    const isCustomProvider = Boolean(activeProvider?.isCustom);

    // Filter models for selected provider
    const filteredModels = models.filter((m) => m.provider === selectedProvider);

    // Set default model when provider changes
    const handleProviderChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
        const newProvider = e.target.value;
        setSelectedProvider(newProvider);
        const firstModel = models.find((m) => m.provider === newProvider);
        setSelectedModel(firstModel ? firstModel.id : '');
    };

    const handleClearCustomModel = () => {
        setSelectedModel('');
        modelInputRef.current?.focus();
    };

    const hasMissingSelectedProvider = Boolean(
        selectedProvider && !providers.some((p) => p.id === selectedProvider)
    );
    const hasMissingSelectedModel = Boolean(
        !isCustomProvider &&
        selectedModel &&
        !filteredModels.some((m) => m.id === selectedModel)
    );

    return (
        <Card className={cn(
            "space-y-4 border-l-4 bg-surface/60",
            step === 1 ? "border-l-primary" : "border-l-accent",
            compact ? "p-3 space-y-2" : "p-4"
        )}>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className={cn("font-semibold text-foreground", compact ? "text-sm" : "text-lg")}>
                    Step {step}: {step === 1 ? 'Transcription' : 'Standardization'}
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                    <Select
                        aria-label={`Step ${step} provider`}
                        value={selectedProvider}
                        onChange={handleProviderChange}
                        className={cn(compact ? "w-32 text-xs pr-7" : "w-40 pr-8")}
                    >
                        {providers.length === 0 && <option value="" disabled>No configured providers</option>}
                        {hasMissingSelectedProvider && (
                            <option value={selectedProvider}>{selectedProvider}</option>
                        )}
                        {providers.map((p) => (
                            <option key={p.id} value={p.id}>
                                {p.name}
                            </option>
                        ))}
                    </Select>

                    {isCustomProvider ? (
                        <div className="flex items-center gap-1">
                            <div className="relative">
                                <Input
                                    ref={modelInputRef}
                                    aria-label={`Step ${step} model`}
                                    list={modelListId}
                                    value={selectedModel}
                                    onChange={(e) => setSelectedModel(e.target.value)}
                                    placeholder={
                                        filteredModels.length > 0
                                            ? 'Select or type model ID...'
                                            : 'Enter model ID...'
                                    }
                                    autoComplete="off"
                                    autoCorrect="off"
                                    autoCapitalize="none"
                                    spellCheck={false}
                                    className={cn(
                                        compact ? "w-44 h-10 text-xs" : "w-56",
                                        selectedModel ? "pr-7" : ""
                                    )}
                                />
                                {selectedModel && (
                                    <button
                                        type="button"
                                        onClick={handleClearCustomModel}
                                        aria-label="Clear model to browse list"
                                        title="Clear to browse available models"
                                        className="absolute right-2 top-1/2 -translate-y-1/2 text-foreground-muted hover:text-foreground"
                                    >
                                        <X size={14} aria-hidden="true" />
                                    </button>
                                )}
                                <datalist id={modelListId}>
                                    {filteredModels.map((m) => (
                                        <option key={m.id} value={m.id}>
                                            {m.name !== m.id ? m.name : undefined}
                                        </option>
                                    ))}
                                </datalist>
                            </div>
                            <Button
                                type="button"
                                variant="secondary"
                                size="icon"
                                onClick={refreshModels}
                                disabled={loading}
                                title="Refresh models from gateway"
                                aria-label="Refresh models from gateway"
                                className="h-10 w-9 shrink-0"
                            >
                                <RefreshCw size={14} className={cn(loading && "animate-spin")} aria-hidden="true" />
                            </Button>
                        </div>
                    ) : (
                        <Select
                            aria-label={`Step ${step} model`}
                            value={selectedModel}
                            onChange={(e) => setSelectedModel(e.target.value)}
                            className={cn(compact ? "w-36 text-xs pr-7" : "w-48 pr-8")}
                        >
                            {hasMissingSelectedModel && (
                                <option value={selectedModel}>{selectedModel}</option>
                            )}
                            {filteredModels.length === 0 ? (
                                <option value="">No models</option>
                            ) : (
                                filteredModels.map((m) => (
                                    <option key={m.id} value={m.id}>{m.name}</option>
                                ))
                            )}
                        </Select>
                    )}
                </div>
            </div>

            <div className="space-y-1">
                <div className="flex items-center justify-between">
                    {!compact && <Label className="mb-0">System Prompt</Label>}
                    {compact && <Label className="mb-0">Prompt</Label>}
                    {onReset && (
                        <button
                            type="button"
                            onClick={onReset}
                            className="text-foreground-muted hover:text-primary transition-colors flex items-center gap-1 text-xs"
                            title="Reset to default prompt"
                        >
                            <RotateCcw size={12} />
                            <span>Reset</span>
                        </button>
                    )}
                </div>
                <Textarea
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder={step === 1 ? "Example: Transcribe all text..." : "Example: Standardize to DWC JSON..."}
                    className={cn("font-mono text-sm", compact ? "min-h-[60px]" : "min-h-[100px]")}
                    autoResize={true}
                />
            </div>

            <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between">
                    <Label className="mb-0">Model Temperature</Label>
                    <span className="text-xs font-mono bg-surface px-2 py-0.5 rounded border border-border text-primary">{temperature.toFixed(2)}</span>
                </div>
                <div className="flex gap-4 items-center">
                    <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        value={temperature}
                        onChange={(e) => setTemperature(parseFloat(e.target.value))}
                        className="flex-1 accent-primary bg-surface h-1.5 rounded-lg appearance-none cursor-pointer border border-border"
                    />
                </div>
            </div>
        </Card>
    );
}

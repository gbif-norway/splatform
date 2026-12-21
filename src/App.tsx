/* eslint-disable @typescript-eslint/no-explicit-any */
import { useState, useEffect } from 'react';
import { Settings } from './components/Settings';
import { ImageUploader } from './components/ImageUploader';
import { PromptConfig } from './components/PromptConfig';
import { BatchProcessor } from './components/BatchProcessor';
import { ResultTable } from './components/ResultTable';
import { History } from './components/History';
import { ErrorDisplay, type ErrorContext } from './components/ErrorDisplay';
import { Button } from './components/ui-elements';
import { Settings as SettingsIcon, History as HistoryIcon, Play, Github, Sun, Moon, X, Layers, Image as ImageIcon } from 'lucide-react';
import { cn } from './utils/cn';
import { useSettings } from './hooks/useSettings';
import { useTheme } from './hooks/useTheme';
import { LLMService, parseProviderModelRef } from './services/llm';
import { BarcodeService } from './services/barcode';
import { StorageService, type TranscribedItem } from './services/storage';
import type { GBIFOccurrence } from './services/gbif';

function App() {
  const { settings } = useSettings();
  const { theme, toggleTheme } = useTheme();
  const [showSettings, setShowSettings] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [mode, setMode] = useState<'single' | 'batch'>('single');

  // Error State
  const [errorState, setErrorState] = useState<{
    error: Error | null;
    context: ErrorContext | null;
  }>({ error: null, context: null });

  // Workflow State
  // Workflow State
  // Workflow State
  const [image, setImage] = useState<string>('');
  const [imageFile, setImageFile] = useState<File | null>(null);

  // NOTE: Initial state must come from localStorage immediately if possible, or use useEffect to hydrate
  // But useState initializer is better.
  const stored = StorageService.getRecentState();

  const DEFAULT_PROMPT1 = "You are an expert botanist and archivist. Your task is to meticulously transcribe all text from the labels on the provided herbarium specimen image. Perform a verbatim transcription of both handwritten and printed text exactly as it appears. Rules: Do not guess, summarize, or make up information. Retain the structure and grouping of the text as much as possible. If a word or phrase is completely illegible, write '[illegible]'. If you are unsure about a specific word, denote it with a question mark like this: '[word?]'. Explicitly include any stamps, barcodes, accession numbers, or annotations you see. Do not provide extraneous descriptions or higher taxonomy; focus entirely on extracting every piece of text accurately.";
  const DEFAULT_PROMPT2 = "You are a biodiversity data steward. Your task is to structure the provided verbatim transcription of a herbarium specimen label into a valid JSON object using exclusively valid Darwin Core (DwC) terms.\n\nUse the following Darwin Core definitions to accurately map the transcribed text:\n- `dwc:scientificName`: The full scientific name on the label, including authorship if present.\n- `dwc:recordedBy`: A list of names of people who collected the specimen (the collectors).\n- `dwc:recordNumber`: The identifier given to the collection event by the collector (often the collector number appearing near their name).\n- `dwc:eventDate`: The date the specimen was collected (format as YYYY-MM-DD if unambiguous, otherwise preserve verbatim).\n- `dwc:identifiedBy`: The name(s) of the person(s) who identified the species (often marked with 'Det.').\n- `dwc:country`: The country where the specimen was collected.\n- `dwc:stateProvince`: The state, province, or major administrative region.\n- `dwc:county`: The county or secondary administrative region.\n- `dwc:locality`: The specific text describing the exact place of collection.\n- `dwc:habitat`: The environment or habitat description (e.g., 'growing in sandy soil', 'oak forest').\n- `dwc:verbatimElevation`: The original description of the elevation or altitude.\n- `dwc:catalogNumber`: The herbarium's barcode, accession number, or physical stamp identifier.\n\nStrict constraints:\n1. Output ONLY valid JSON. Do not include markdown block formatting (e.g., ```json) or any conversational text.\n2. Use ONLY the 'dwc:' prefixed terms above as keys.\n3. If a term has multiple values (e.g., multiple collectors for `dwc:recordedBy`), separate the values with a pipe character `|` (e.g., \"John Doe | Jane Smith\").\n4. If the transcription lacks data for a specific DwC term, do NOT include that key in the JSON. Do not use placeholders like \"Unknown\" or null.\n5. Do not hallucinate or add outside geographic knowledge not supported by the transcription.\n\nExpected structure:\n{\n  \"dwc:scientificName\": \"...\",\n  \"dwc:recordedBy\": \"... | ...\",\n  \"dwc:locality\": \"...\"\n}";

  const [prompt1, setPrompt1] = useState(stored?.prompt1 || DEFAULT_PROMPT1);
  const [provider1, setProvider1] = useState(stored?.provider1 || 'openai');
  const [model1, setModel1] = useState(stored?.model1 || 'gpt-4o');

  const [prompt2, setPrompt2] = useState(stored?.prompt2 || DEFAULT_PROMPT2);
  const [provider2, setProvider2] = useState(stored?.provider2 || 'openai');
  const [model2, setModel2] = useState(stored?.model2 || 'gpt-4o');

  const [temp1, setTemp1] = useState(stored?.temp1 ?? 0);
  const [temp2, setTemp2] = useState(stored?.temp2 ?? 0);

  const [result1, setResult1] = useState('');
  const [result2, setResult2] = useState('');

  const [isLoading, setIsLoading] = useState(false);
  const [step, setStep] = useState(0); // 1 = transcribing, 2 = standardizing
  const [historyTrigger, setHistoryTrigger] = useState(0);
  const [gbifData, setGbifData] = useState<GBIFOccurrence | null>(null);
  const [detectedBarcodes, setDetectedBarcodes] = useState<string[]>([]);

  // Auto-save session
  useEffect(() => {
    StorageService.saveRecentState({
      prompt1, provider1, model1, temp1,
      prompt2, provider2, model2, temp2
    });
  }, [prompt1, provider1, model1, temp1, prompt2, provider2, model2, temp2]);

  const handleRun = async () => {
    if (!image) {
      alert("Please upload an image first.");
      return;
    }

    const resolved1 = LLMService.resolveExecution(provider1, settings);
    if (!resolved1.ok) {
      if (resolved1.missingSettings) setShowSettings(true);
      alert(resolved1.error);
      return;
    }

    const resolved2 = LLMService.resolveExecution(provider2, settings);
    if (!resolved2.ok) {
      if (resolved2.missingSettings) setShowSettings(true);
      alert(resolved2.error);
      return;
    }

    const m1 = model1.trim() || resolved1.value.defaultModel;
    if (!m1) {
      alert(`Please select or enter a model ID for Step 1 (${resolved1.value.displayName}).`);
      return;
    }

    const m2 = model2.trim() || resolved2.value.defaultModel;
    if (!m2) {
      alert(`Please select or enter a model ID for Step 2 (${resolved2.value.displayName}).`);
      return;
    }

    setIsLoading(true);
    setResult1('');
    setResult2('');
    setDetectedBarcodes([]);

    let currentPhase: 'transcription' | 'standardization' = 'transcription';
    let scannedCodes: string[] = [];

    try {
      // Step 0: Scan Barcodes (Parallel with Step 1 start)
      if (settings.enableBarcodeScanning) {
        try {
          // Use raw file if available for better quality, otherwise use the processed image string
          // Pass 'image' (processed base64) as fallback.
          const input = imageFile || image;
          const fallback = imageFile ? image : undefined; // If input is raw file, fallback is processed image

          scannedCodes = await BarcodeService.scanImage(input, fallback);
          setDetectedBarcodes(scannedCodes);
        } catch (err) {
          console.warn('Barcode scan failed:', err);
        }
      }

      // Step 1
      setStep(1);
      currentPhase = 'transcription';
      const r1 = await resolved1.value.provider.generateTranscription(
        resolved1.value.apiKey,
        m1,
        image,
        prompt1,
        resolved1.value.proxyUrl,
        { temperature: temp1 }
      );
      setResult1(r1.text);

      // Step 2
      setStep(2);
      currentPhase = 'standardization';
      const r2 = await resolved2.value.provider.standardizeText(
        resolved2.value.apiKey,
        m2,
        r1.text,
        prompt2,
        resolved2.value.proxyUrl,
        { temperature: temp2 }
      );
      setResult2(r2.text);

      // Save History
      const item: TranscribedItem = {
        id: crypto.randomUUID(),
        timestamp: Date.now(),
        filename: "Image Upload",
        prompt1,
        result1: r1.text,
        prompt2,
        result2: r2.text,
        provider1: `${provider1}/${m1}`,
        temp1,
        provider2: `${provider2}/${m2}`,
        temp2,
        mode: 'single',
        detectedCodes: scannedCodes
      };
      StorageService.addToHistory(item);
      setHistoryTrigger(prev => prev + 1);

    } catch (e: any) {
      console.error(e);
      // Determine context based on local variable phase
      const isStep1 = currentPhase === 'transcription';
      const provider = isStep1 ? resolved1.value.displayName : resolved2.value.displayName;
      const model = isStep1 ? m1 : m2;
      const stage = currentPhase;

      setErrorState({
        error: e instanceof Error ? e : new Error(String(e)),
        context: {
          provider,
          model,
          stage,
          prompt: isStep1 ? prompt1 : prompt2,
          rawError: e,
          gbifData: gbifData || undefined,
        }
      });
    } finally {
      setIsLoading(false);
      setStep(0);
    }
  };

  const loadHistoryItem = (item: TranscribedItem) => {
    setPrompt1(item.prompt1);
    setPrompt2(item.prompt2);
    setResult1(item.result1);
    setResult2(item.result2);
    if (item.temp1 !== undefined) setTemp1(item.temp1);
    if (item.temp2 !== undefined) setTemp2(item.temp2);

    // Restore Model Selection (split on first '/' to preserve model IDs containing '/')
    if (item.provider1) {
      const { provider, model } = parseProviderModelRef(item.provider1);
      setProvider1(provider);
      setModel1(model);
    }
    if (item.provider2) {
      const { provider, model } = parseProviderModelRef(item.provider2);
      setProvider2(provider);
      setModel2(model);
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground font-sans selection:bg-primary/30 transition-colors duration-300">

      {/* Header */}
      <header className="fixed top-0 w-full border-b border-border bg-background/80 backdrop-blur-xl z-50">
        <div className="container mx-auto px-4 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary to-accent flex items-center justify-center text-white font-bold shadow-lg shadow-primary/20">
              S
            </div>
            <h1 className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-foreground to-foreground-muted">
              SpLATform <span className="text-xs font-normal text-foreground-muted ml-2 tracking-widest uppercase">Web Edition</span>
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <div className="bg-surface border border-border rounded-lg p-1 flex gap-1 mr-2">
              <Button
                variant={mode === 'single' ? 'primary' : 'ghost'}
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => setMode('single')}
              >
                <ImageIcon size={14} className="mr-1" /> Single
              </Button>
              <Button
                variant={mode === 'batch' ? 'primary' : 'ghost'}
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => setMode('batch')}
              >
                <Layers size={14} className="mr-1" /> Batch
              </Button>
            </div>
            <Button variant="ghost" size="sm" onClick={toggleTheme} className="h-9 w-9 p-0" title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}>
              {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </Button>
            <div className="w-px h-6 bg-border mx-1 hidden sm:block"></div>
            <Button variant="ghost" className="hidden sm:flex" onClick={() => window.open('https://github.com/gbif-norway/splatform', '_blank')}>
              <Github size={18} className="mr-2" /> GitHub
            </Button>
            <Button variant="ghost" onClick={() => setShowHistory(!showHistory)}>
              <HistoryIcon size={18} className="mr-2" /> History
            </Button>
            <Button variant="secondary" onClick={() => setShowSettings(!showSettings)}>
              <SettingsIcon size={18} className="mr-2" /> Settings
            </Button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className={cn(
        "min-h-[calc(100vh-64px)]",
        mode === 'single' ? "flex flex-col lg:flex-row pt-16" : "container mx-auto px-4 pb-8 pt-24"
      )}>
        {mode === 'single' ? (
          <>
            {/* Left Column: Fixed Specimen Image */}
            <aside className="lg:w-1/2 lg:sticky lg:top-16 lg:h-[calc(100vh-64px)] p-6 bg-surface/20 border-r border-border overflow-hidden flex flex-col gap-4 min-w-0">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-foreground-muted uppercase tracking-wider pl-1 flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-primary/20 text-primary flex items-center justify-center text-xs font-bold">1</span>
                  Specimen Image
                </h2>
              </div>
              <ImageUploader
                onImageReady={setImage}
                onGBIFData={setGbifData}
                onFileSelect={setImageFile}
                className="flex-1 shadow-inner"
              />
            </aside>

            {/* Right Column: Scrollable Config & Results */}
            <section className="lg:w-1/2 flex flex-col min-w-0">

              {/* Sub Navigation Bar */}
              <nav className="sticky top-16 z-40 bg-background/95 backdrop-blur-md border-b border-border px-6 py-2 flex items-center gap-4 justify-center sm:justify-start">
                <a href="#config" className="text-xs font-bold uppercase tracking-widest text-foreground-muted hover:text-primary transition-colors px-2 py-1 rounded">Pipeline</a>
                <div className="w-px h-3 bg-border"></div>
                <a href="#results" className="text-xs font-bold uppercase tracking-widest text-foreground-muted hover:text-primary transition-colors px-2 py-1 rounded">Results</a>
                <div className="flex-1"></div>
                <div className="hidden sm:flex items-center gap-2">
                  {isLoading && (
                    <div className="flex items-center gap-2 animate-pulse text-[10px] font-bold uppercase tracking-tighter text-info">
                      <div className="w-1.5 h-1.5 rounded-full bg-info"></div>
                      {step === 1 ? 'Transcribing...' : 'Standardizing...'}
                    </div>
                  )}
                </div>
              </nav>

              {/* Scrollable Content Container */}
              <div className="p-6 space-y-12">

                {/* Step 2: Pipeline Configuration */}
                <div id="config" className="scroll-mt-32 space-y-6">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-foreground-muted uppercase tracking-wider pl-1 flex items-center gap-2">
                      <span className="w-6 h-6 rounded-full bg-accent/20 text-accent flex items-center justify-center text-xs font-bold">2</span>
                      Pipeline Configuration
                    </h2>
                  </div>

                  <div className="flex flex-col gap-6">
                    <PromptConfig
                      step={1}
                      prompt={prompt1}
                      setPrompt={setPrompt1}
                      selectedModel={model1}
                      setSelectedModel={setModel1}
                      selectedProvider={provider1}
                      setSelectedProvider={setProvider1}
                      temperature={temp1}
                      setTemperature={setTemp1}
                      onReset={() => setPrompt1(DEFAULT_PROMPT1)}
                    />
                    <PromptConfig
                      step={2}
                      prompt={prompt2}
                      setPrompt={setPrompt2}
                      selectedModel={model2}
                      setSelectedModel={setModel2}
                      selectedProvider={provider2}
                      setSelectedProvider={setProvider2}
                      temperature={temp2}
                      setTemperature={setTemp2}
                      onReset={() => setPrompt2(DEFAULT_PROMPT2)}
                    />
                  </div>

                  <div className="relative group">
                    <div className="absolute -inset-1 bg-gradient-to-r from-blue-600 to-indigo-600 rounded-lg blur opacity-25 group-hover:opacity-75 transition duration-1000 group-hover:duration-200"></div>
                    <Button
                      className="relative w-full text-lg py-6 bg-surface border border-border hover:bg-surface-hover transition-all font-semibold tracking-wide"
                      onClick={handleRun}
                      disabled={isLoading || !image}
                      isLoading={isLoading}
                    >
                      {!isLoading && <Play size={20} className="mr-3 fill-primary text-primary" />}
                      <span className="bg-gradient-to-r from-primary to-accent bg-clip-text text-transparent">
                        {isLoading ? (step === 1 ? "Transcribing Image..." : "Standardizing Text...") : "Execute Pipeline"}
                      </span>
                    </Button>
                  </div>
                </div>

                {/* Step 3: Results */}
                <div id="results" className="scroll-mt-32 space-y-6">
                  <div className="flex justify-between items-center">
                    <h2 className="text-sm font-semibold text-foreground-muted uppercase tracking-wider pl-1 flex items-center gap-2">
                      <span className="w-6 h-6 rounded-full bg-primary/20 text-primary flex items-center justify-center text-xs font-bold">3</span>
                      Extraction Results
                    </h2>
                  </div>
                  <ResultTable
                    step1Result={result1}
                    step2Result={result2}
                    isLoading={isLoading}
                    currentStep={step}
                    gbifData={gbifData || undefined}
                    detectedBarcodes={detectedBarcodes}
                  />
                </div>
              </div>
            </section>
          </>
        ) : (
          <div className="w-full h-full flex flex-col gap-6">
            {/* Batch Mode Configuration (Reusing Prompts) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <PromptConfig
                step={1}
                prompt={prompt1}
                setPrompt={setPrompt1}
                selectedModel={model1}
                setSelectedModel={setModel1}
                selectedProvider={provider1}
                setSelectedProvider={setProvider1}
                temperature={temp1}
                setTemperature={setTemp1}
                onReset={() => setPrompt1(DEFAULT_PROMPT1)}
                compact
              />
              <PromptConfig
                step={2}
                prompt={prompt2}
                setPrompt={setPrompt2}
                selectedModel={model2}
                setSelectedModel={setModel2}
                selectedProvider={provider2}
                setSelectedProvider={setProvider2}
                temperature={temp2}
                setTemperature={setTemp2}
                onReset={() => setPrompt2(DEFAULT_PROMPT2)}
                compact
              />
            </div>

            <div className="flex-1 min-h-0">
              <BatchProcessor
                settings={settings}
                prompt1={prompt1}
                provider1={provider1}
                model1={model1}
                temp1={temp1}
                prompt2={prompt2}
                provider2={provider2}
                model2={model2}
                temp2={temp2}
                onShowErrorDetail={({ error, context }) => setErrorState({ error, context })}
              />
            </div>
          </div>
        )}
      </main>

      {/* Modals/Sidebars */}
      <ErrorDisplay
        error={errorState.error}
        context={errorState.context}
        onClose={() => setErrorState({ error: null, context: null })}
      />

      {showSettings && (
        <div className="fixed inset-0 bg-black/40 dark:bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={() => setShowSettings(false)}>
          <div onClick={e => e.stopPropagation()} className="w-full max-w-2xl">
            <Settings onClose={() => setShowSettings(false)} />
          </div>
        </div>
      )}

      {showHistory && (
        <div className="fixed inset-y-0 right-0 w-80 bg-background border-l border-border z-50 shadow-2xl transform transition-transform duration-300">
          <div className="h-full overflow-y-auto">
            <div className="p-4 flex justify-between items-center border-b border-border">
              <h2 className="font-bold">Run History</h2>
              <button onClick={() => setShowHistory(false)} className="text-foreground-muted hover:text-foreground"><X size={20} /></button>
            </div>
            <History onLoadItem={(item) => { loadHistoryItem(item); setShowHistory(false); }} refreshTrigger={historyTrigger} />
          </div>
        </div>
      )}

      {/* Hidden div for html5-qrcode */}
      <div id="reader-hidden" className="hidden"></div>

    </div>
  )
}

export default App

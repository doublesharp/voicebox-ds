import { useEffect } from 'react';
import type { UseFormReturn } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { FormControl } from '@/components/ui/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { VoiceProfileResponse } from '@/lib/api/types';
import { getLanguageOptionsForEngine } from '@/lib/constants/languages';
import { getModelAcceleration, TTS_MODEL_OPTIONS } from '@/lib/constants/ttsModels';
import { useAvailableTtsModels } from '@/lib/hooks/useAvailableTtsModels';
import type { GenerationFormValues } from '@/lib/hooks/useGenerationForm';

/** Engines that support cloned (reference audio) profiles. */
const CLONING_ENGINES = new Set([
  'qwen',
  'luxtts',
  'chatterbox',
  'chatterbox_turbo',
  'tada',
  'omnivoice',
  'moss_tts',
]);

/** Engines that synthesise a voice from a written description. */
export const DESIGN_ENGINES = new Set(['qwen_voice_design']);

function getSelectValue(engine: string, modelSize?: string): string {
  if (engine === 'qwen') return `qwen:${modelSize || '1.7B'}`;
  if (engine === 'qwen_custom_voice') return `qwen_custom_voice:${modelSize || '1.7B'}`;
  if (engine === 'tada') return `tada:${modelSize || '1B'}`;
  return engine;
}

export function applyEngineSelection(form: UseFormReturn<GenerationFormValues>, value: string) {
  const option = TTS_MODEL_OPTIONS.find((model) => model.value === value);
  if (!option) return;
  form.setValue('engine', option.engine);
  form.setValue('modelSize', option.modelSize);
  const currentLang = form.getValues('language');
  const available = getLanguageOptionsForEngine(option.engine, option.modelSize);
  if (!available.some((language) => language.value === currentLang)) {
    form.setValue('language', available[0]?.value ?? 'en');
  }
}

interface EngineModelSelectorProps {
  form: UseFormReturn<GenerationFormValues>;
  compact?: boolean;
  selectedProfile?: VoiceProfileResponse | null;
}

export function EngineModelSelector({ form, compact, selectedProfile }: EngineModelSelectorProps) {
  const engine = form.watch('engine') || 'qwen';
  const modelSize = form.watch('modelSize');
  const language = form.watch('language');
  const selectValue = getSelectValue(engine, modelSize);
  const discovered = useAvailableTtsModels();
  const availableOptions = TTS_MODEL_OPTIONS.filter(
    (option) =>
      (!option.optional || discovered.models.has(option.modelName)) &&
      (!selectedProfile || isProfileCompatibleWithEngine(selectedProfile, option.engine)),
  );
  const selectedOption = availableOptions.find((option) => option.value === selectValue);
  const selectedModel = selectedOption && discovered.models.get(selectedOption.modelName);

  const currentEngineAvailable = !!selectedOption;

  useEffect(() => {
    if (
      discovered.loading &&
      TTS_MODEL_OPTIONS.some((option) => option.value === selectValue && option.optional) &&
      (!selectedProfile || isProfileCompatibleWithEngine(selectedProfile, engine))
    )
      return;
    if (!currentEngineAvailable && availableOptions.length > 0) {
      const fallback =
        availableOptions.find((option) => option.engine === engine) ?? availableOptions[0];
      applyEngineSelection(form, fallback.value);
      return;
    }
    const languages = getLanguageOptionsForEngine(engine, modelSize);
    if (!languages.some((option) => option.value === language)) {
      form.setValue('language', languages[0]?.value ?? 'en');
    }
  }, [
    availableOptions,
    currentEngineAvailable,
    discovered.loading,
    engine,
    form,
    language,
    modelSize,
    selectValue,
    selectedProfile,
  ]);

  const itemClass = compact ? 'text-xs text-muted-foreground' : undefined;
  const triggerClass = compact
    ? 'h-8 text-xs bg-card border-border rounded-full hover:bg-background/50 transition-all'
    : 'h-auto min-h-10 text-left [&>span]:line-clamp-none [&>span]:whitespace-normal';

  return (
    <>
      <Select value={selectValue} onValueChange={(v) => applyEngineSelection(form, v)}>
        <FormControl>
          <SelectTrigger className={triggerClass} title={selectedOption?.label}>
            <SelectValue>{selectedOption?.shortLabel ?? selectedOption?.label}</SelectValue>
          </SelectTrigger>
        </FormControl>
        <SelectContent side={compact ? 'top' : undefined} className="max-w-[calc(100vw-2rem)]">
          {availableOptions.map((option) => {
            const model = discovered.models.get(option.modelName);
            const status =
              model &&
              (model.downloading
                ? 'Downloading'
                : model.downloaded
                  ? 'Downloaded'
                  : 'Available to download');
            return (
              <SelectItem
                key={option.value}
                value={option.value}
                textValue={option.label}
                className={itemClass}
              >
                <span className="block">{option.label}</span>
                <span className="block text-xs font-normal text-muted-foreground">
                  {getModelAcceleration(option)}
                  {status && ` · ${status}`}
                </span>
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
      {selectedModel &&
        !selectedModel.downloaded &&
        (selectedModel.downloading ? (
          <output className="block text-xs text-muted-foreground">Downloading model…</output>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={discovered.startingDownload}
            onClick={() => discovered.download(selectedModel)}
          >
            Download model
          </Button>
        ))}
    </>
  );
}

/**
 * Check if a profile is compatible with the currently selected engine.
 * Useful for UI hints.
 */
export function isProfileCompatibleWithEngine(
  profile: VoiceProfileResponse,
  engine: string,
): boolean {
  const voiceType = profile.voice_type || 'cloned';
  if (voiceType === 'preset') return profile.preset_engine === engine;
  if (voiceType === 'designed') return DESIGN_ENGINES.has(engine);
  return CLONING_ENGINES.has(engine);
}

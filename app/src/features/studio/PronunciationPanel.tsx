import { AudioLines, Trash2 } from 'lucide-react';
import { type ComponentProps, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { hasMissingRegenerationReferences } from './ArchiveScopeControls';
import { useStudio } from './context';
import { engineForPassage } from './domain';
import { PronunciationRecording } from './PronunciationRecording';
import { withPersonaWords } from './personas';
import {
  coveredTerms,
  EMBEDDED_FIRMWARE_PACK,
  exportPronunciationAliases,
  mergePronunciationAliases,
  type PronunciationRule,
  parsePronunciationImport,
  previewPronunciation,
  pronunciationError,
  scanScriptJargon,
} from './pronunciation';
import { guideSamples } from './pronunciation-guide';
import { errorMessage, operationId } from './session';
import { useDurableSubmission } from './submissions';
import type { StudioPassage } from './types';
import { Field, StudioButton } from './ui';
import { VoiceSampleGuide } from './VoiceSampleGuide';

interface DictionaryDraft {
  base: string;
  rules: PronunciationRule[];
}

export function PronunciationPanel({
  passage,
  currentText,
  dialog,
}: {
  passage: StudioPassage;
  currentText: string;
  dialog?: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onCloseAutoFocus?: ComponentProps<typeof DialogContent>['onCloseAutoFocus'];
  };
}) {
  const studio = useStudio();
  const { project, session, client, profiles, engines, save } = studio;
  const ruleControlId = useId();
  const [previewPassageId, setPreviewPassageId] = useState<string | null>(null);
  const [queuedPassage, setQueuedPassage] = useState<string | null>(null);
  const [recordingRuleId, setRecordingRuleId] = useState<string | null>(null);
  const [learning, setLearning] = useState(false);
  const guideOpener = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const activeRecorder = useRef<string | null>(null);
  const saved = project.document.pronunciation_rules ?? [];
  const serialized = JSON.stringify(saved);
  const key = `voicebox-studio:pronunciation:${encodeURIComponent(client.baseUrl)}:${project.id}`;
  const [recovered] = useState(() => {
    try {
      const raw = session.storage.getItem(key);
      if (!raw) return { draft: null, error: '' };
      const recovered = JSON.parse(raw) as DictionaryDraft;
      if (
        !recovered ||
        typeof recovered.base !== 'string' ||
        !Array.isArray(recovered.rules) ||
        recovered.rules.some(
          (rule) =>
            !rule ||
            typeof rule.id !== 'string' ||
            typeof rule.source !== 'string' ||
            typeof rule.replacement !== 'string' ||
            (rule.profile_id !== null && typeof rule.profile_id !== 'string') ||
            typeof rule.case_sensitive !== 'boolean' ||
            typeof rule.whole_word !== 'boolean',
        )
      )
        throw new Error('Unreadable dictionary draft');
      return { draft: recovered, error: '' };
    } catch (error) {
      return { draft: null, error: `Cannot recover the dictionary draft: ${errorMessage(error)}` };
    }
  });
  const [storageError, setStorageError] = useState(recovered.error);
  const [unreadable, setUnreadable] = useState(!!recovered.error);
  const [draft, setDraft] = useState<DictionaryDraft | null>(recovered.draft);
  const [notice, setNotice] = useState('');
  const [importError, setImportError] = useState('');
  const importInputRef = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const rules = draft?.rules ?? saved;
  const rulesRef = useRef(rules);
  rulesRef.current = rules;
  const changed = JSON.stringify(rules) !== serialized;
  const conflict = !!draft && draft.base !== serialized && changed;
  const invalid = pronunciationError(rules);
  // Preview requests have their own journal and cannot replace the selected take.
  const {
    request,
    rejected,
    discardRejected,
    error: submissionError,
    submit,
  } = useDurableSubmission(
    session.storage,
    client.baseUrl,
    `${project.id}:pronunciation`,
    'generation',
  );
  const passages = project.document.passages;
  const scopes = useMemo(() => {
    const names = new Map(profiles.map((profile) => [profile.id, profile.name]));
    for (const item of passages) {
      if (item.profile_id && item.voice_snapshot?.persona && !names.has(item.profile_id)) {
        names.set(item.profile_id, `${item.voice_snapshot.name} (persona)`);
      }
    }
    return names;
  }, [passages, profiles]);
  const target =
    passages.find((item) => item.id === (request?.passage_ids[0] ?? previewPassageId)) ?? passage;
  const previewText =
    target.id === passage.id ? currentText : (save.drafts[target.id]?.text ?? target.text);
  const canUseRecordings =
    target.voice_snapshot?.engine === 'qwen' && target.voice_snapshot?.voice_type === 'cloned';
  const samples = guideSamples(target);
  const guideOpen = learning && samples.length > 0 && !!target.profile_id;
  const preview = previewPronunciation(
    previewText,
    withPersonaWords(rules, target.voice_snapshot?.persona),
    target.profile_id,
    canUseRecordings,
    target.text === previewText ? target.pronunciation_tags : [],
  );
  const jargonSuggestions = useMemo(
    () => scanScriptJargon(project.document.passages, rules),
    [project.document.passages, rules],
  );
  const disabled = !studio.canMutate || studio.actionBusy || unreadable;
  useEffect(() => {
    if (restoreFocus.current && !guideOpen && !disabled) {
      restoreFocus.current = false;
      guideOpener.current?.focus();
    }
  }, [guideOpen, disabled]);
  const engine = engineForPassage(target, profiles, engines);
  const previewBlocked = changed
    ? 'Save the dictionary to generate an audio preview.'
    : target.locked
      ? 'Unlock this passage to generate a preview.'
      : !target.voice_snapshot
        ? 'Assign a voice to this passage first.'
        : !engine?.ready
          ? 'The assigned voice model must be ready first.'
          : hasMissingRegenerationReferences(target.voice_snapshot)
            ? 'Restore the voice reference audio to generate a preview.'
            : !previewText.trim()
              ? 'Add text to this passage first.'
              : disabled || save.status === 'recovery'
                ? 'Finish the current project action first.'
                : null;

  const edit = (next: PronunciationRule[]) => {
    rulesRef.current = next;
    const nextDraft = { base: draft?.base ?? serialized, rules: next };
    setDraft(nextDraft);
    setNotice('');
    try {
      const raw = JSON.stringify(nextDraft);
      session.storage.setItem(key, raw);
      if (session.storage.getItem(key) !== raw) throw new Error('Draft was not retained');
      setStorageError('');
    } catch (error) {
      setStorageError(`Dictionary draft is only in this panel: ${errorMessage(error)}`);
    }
  };
  const discard = () => {
    try {
      session.storage.removeItem(key);
      setDraft(null);
      setUnreadable(false);
      setStorageError('');
      setNotice('');
    } catch (error) {
      setStorageError(errorMessage(error));
    }
  };
  const update = (id: string, change: Partial<PronunciationRule>) =>
    edit(rulesRef.current.map((rule) => (rule.id === id ? { ...rule, ...change } : rule)));

  async function uploadGuide(file: File, attach: (assetId: string) => void) {
    let failure: unknown;
    let attached = false;
    await studio.runAction(
      async () => {
        try {
          const asset = await client.uploadAsset(project.id, file);
          if (alive.current && JSON.stringify(rulesRef.current) === JSON.stringify(rules)) {
            attach(asset.id);
            attached = true;
          }
        } catch (error) {
          failure = error;
          throw error;
        }
      },
      { reportError: false },
    );
    if (failure) throw failure;
    if (!attached) throw new Error('Could not attach the recording. Try again.');
  }

  const closeGuide = () => {
    restoreFocus.current = true;
    setLearning(false);
  };
  const useSample = async (file: File, word: string, existing?: PronunciationRule) => {
    const profileId = target.profile_id;
    if (!profileId || disabled || conflict) return;
    await uploadGuide(file, (assetId) => {
      const guide = {
        id: existing?.id ?? operationId(),
        source: word,
        replacement: '',
        recording_asset_id: assetId,
        profile_id: profileId,
        case_sensitive: existing?.case_sensitive ?? false,
        whole_word: existing?.whole_word ?? true,
      };
      edit(
        existing
          ? rules.map((rule) => (rule.id === existing.id ? guide : rule))
          : [guide, ...rules],
      );
      setNotice(`Voice guide added for “${word}”. Save dictionary to apply it.`);
      closeGuide();
    });
  };

  const clearRecording = () => {
    activeRecorder.current = null;
    setRecordingRuleId(null);
  };

  const mergeFirmwarePack = () => {
    setImportError('');
    const covered = coveredTerms(rules);
    const additions: PronunciationRule[] = [];
    for (const entry of EMBEDDED_FIRMWARE_PACK) {
      if (rules.length + additions.length >= 200) break;
      if (covered(entry.source)) continue;
      additions.push({
        id: operationId(),
        source: entry.source,
        replacement: entry.replacement,
        profile_id: null,
        case_sensitive: entry.case_sensitive,
        whole_word: entry.whole_word,
      });
    }
    if (!additions.length) {
      setNotice('All Embedded & Firmware glossary terms are already in this dictionary.');
      return;
    }
    edit([...rules, ...additions]);
    setNotice(
      `Added ${additions.length} Embedded & Firmware terms to your draft. Save dictionary to apply.`,
    );
  };

  const exportRulesJson = () => {
    const payload = exportPronunciationAliases(rules);
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${project.name.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 80) || 'studio'}-pronunciation.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (file: File) => {
    setImportError('');
    try {
      const imported = parsePronunciationImport(await file.text(), operationId);
      if (!alive.current || JSON.stringify(rulesRef.current) !== JSON.stringify(rules)) {
        if (alive.current) setImportError('The dictionary changed. Import the file again.');
        return;
      }
      const merged = mergePronunciationAliases(rules, imported, operationId);
      const added = merged.length - rules.length;
      if (added) edit(merged);
      setNotice(
        added
          ? `Imported ${added} of ${imported.length} rules. Save dictionary to apply.`
          : 'No new rules to import.',
      );
    } catch (error) {
      setImportError(errorMessage(error));
    }
  };

  const saveRules = async () => {
    if (invalid || conflict) return;
    const ok = await session.command('set_pronunciation_rules', { rules });
    if (alive.current && ok && rulesRef.current === rules) {
      discard();
      setNotice('Dictionary saved. Generate a new take to hear the updated pronunciation.');
    }
  };
  const audition = async () => {
    if (!request) {
      await session.flush();
      if (session.getSnapshot().status !== 'saved') return;
    }
    await studio.runAction(
      async () => {
        setQueuedPassage(null);
        await submit(
          () => ({
            idempotency_key: operationId(),
            passage_ids: [target.id],
            count: 1,
            adopt: false,
          }),
          (input) => client.generate(project.id, input),
        );
        if (alive.current) {
          setPreviewPassageId(target.id);
          setQueuedPassage(target.id);
        }
      },
      { reportError: false },
    );
  };

  const editor =
    guideOpen && target.profile_id ? (
      <VoiceSampleGuide
        key={target.id}
        passage={target}
        profileId={target.profile_id}
        samples={samples}
        rules={rules}
        disabled={disabled || conflict}
        onUse={useSample}
        onCancel={closeGuide}
      />
    ) : (
      <div className="studio-pronunciation-rules">
        {samples.length > 0 ? (
          <div className="studio-guide-entry">
            <button
              ref={guideOpener}
              type="button"
              className="studio-quiet"
              disabled={disabled || conflict || !!recordingRuleId}
              onClick={() => setLearning(true)}
            >
              <AudioLines size={16} /> Learn from voice
            </button>
            <span className="studio-note">
              Pick a word from {String(target.voice_snapshot?.name || 'the assigned voice')}’s
              sample.
            </span>
          </div>
        ) : (
          <p className="studio-note">
            {canUseRecordings
              ? 'Reassign this voice with a reference sample to learn from it.'
              : 'Typed aliases work with any voice. To use a recorded guide, assign a cloned Qwen voice.'}
          </p>
        )}
        <div className="studio-action-row studio-dictionary-actions">
          <StudioButton
            disabled={disabled || conflict || rules.length >= 200}
            onClick={() =>
              edit([
                ...rules,
                {
                  id: operationId(),
                  source: '',
                  replacement: '',
                  profile_id: null,
                  case_sensitive: false,
                  whole_word: true,
                },
              ])
            }
          >
            Add pronunciation rule
          </StudioButton>

          <StudioButton
            primary={changed}
            disabled={disabled || !changed || !!invalid || conflict || !!recordingRuleId}
            onClick={saveRules}
          >
            Save dictionary
          </StudioButton>
          {(draft || unreadable) && (
            <StudioButton disabled={studio.actionBusy || !!recordingRuleId} onClick={discard}>
              Discard dictionary draft
            </StudioButton>
          )}
        </div>
        {notice && <output className="studio-note">{notice}</output>}
        {conflict && (
          <p role="alert" className="studio-error">
            Saved rules changed while this draft was open. Your draft is retained locally; discard
            it to load the saved dictionary before editing.
          </p>
        )}
        {changed && invalid && <output className="studio-note">{invalid}</output>}
        {storageError && (
          <p role="alert" className="studio-error">
            {storageError}
          </p>
        )}
        {importError && (
          <p role="alert" className="studio-error">
            {importError}
          </p>
        )}
        {jargonSuggestions.length > 0 && (
          <details className="studio-advanced">
            <summary>Suggested terms ({jargonSuggestions.length})</summary>
            <ul>
              {jargonSuggestions.slice(0, 25).map((item) => (
                <li key={item.source}>
                  <strong>{item.source}</strong> ({item.count}×) → {item.suggested_replacement}{' '}
                  <StudioButton
                    disabled={disabled || conflict || rules.length >= 200}
                    onClick={() =>
                      edit([
                        ...rules,
                        {
                          id: operationId(),
                          source: item.source,
                          replacement: item.suggested_replacement,
                          profile_id: null,
                          case_sensitive: item.case_sensitive,
                          whole_word: item.whole_word,
                        },
                      ])
                    }
                  >
                    + Add
                  </StudioButton>
                </li>
              ))}
            </ul>
          </details>
        )}
        {rules.map((rule, index) => (
          <fieldset key={rule.id} className="studio-pronunciation-rule">
            <legend className="sr-only">Rule {index + 1}</legend>
            <div className="studio-pronunciation-rule-heading">
              <h3>Rule {index + 1}</h3>
              <button
                type="button"
                className="studio-icon-button"
                aria-label={`Remove rule ${index + 1}`}
                title={`Remove rule ${index + 1}`}
                disabled={disabled || conflict || recordingRuleId === rule.id}
                onClick={() => edit(rules.filter((item) => item.id !== rule.id))}
              >
                <Trash2 size={15} />
              </button>
            </div>
            <div className="studio-field-grid">
              <Field label="Written text">
                <Input
                  aria-label={`Rule ${index + 1} written text`}
                  value={rule.source}
                  maxLength={200}
                  disabled={disabled || conflict || recordingRuleId === rule.id}
                  onChange={(event) => update(rule.id, { source: event.target.value })}
                />
              </Field>
              <Field label="Spoken alias">
                <Input
                  aria-label={`Rule ${index + 1} spoken alias`}
                  value={rule.replacement}
                  maxLength={500}
                  disabled={disabled || conflict}
                  onChange={(event) => update(rule.id, { replacement: event.target.value })}
                />
              </Field>
            </div>
            <Field
              label="Context tag (optional)"
              hint="Only applies where you tag this word in the script. Leave blank for a default."
            >
              <Input
                value={rule.context ?? ''}
                aria-label={`Rule ${index + 1} context`}
                placeholder="Guest, town, news agency…"
                maxLength={80}
                disabled={disabled || conflict}
                onChange={(e) => update(rule.id, { context: e.target.value || undefined })}
              />
            </Field>
            <PronunciationRecording
              source={rule.source}
              audioUrl={
                rule.recording_asset_id ? client.assetAudio(rule.recording_asset_id) : undefined
              }
              disabled={
                disabled || conflict || (recordingRuleId !== null && recordingRuleId !== rule.id)
              }
              onStart={() => {
                if (activeRecorder.current && activeRecorder.current !== rule.id) return false;
                activeRecorder.current = rule.id;
                setRecordingRuleId(rule.id);
                return true;
              }}
              onFinish={clearRecording}
              onAttach={(file) =>
                uploadGuide(file, (assetId) => update(rule.id, { recording_asset_id: assetId }))
              }
              onRemove={() => update(rule.id, { recording_asset_id: undefined })}
            />
            <Field label="Applies to">
              <select
                aria-label={`Rule ${index + 1} scope`}
                value={rule.profile_id ?? ''}
                disabled={disabled || conflict}
                onChange={(event) => update(rule.id, { profile_id: event.target.value || null })}
              >
                <option value="">Whole project</option>
                {rule.profile_id && !scopes.has(rule.profile_id) && (
                  <option value={rule.profile_id}>
                    {String(
                      passages.find((item) => item.profile_id === rule.profile_id)?.voice_snapshot
                        ?.name || 'Saved voice',
                    )}
                  </option>
                )}
                {Array.from(scopes, ([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>
            <div className="studio-pronunciation-rule-options">
              <label className="studio-check" htmlFor={`${ruleControlId}-case-${index}`}>
                <Checkbox
                  id={`${ruleControlId}-case-${index}`}
                  aria-label={`Rule ${index + 1} case sensitive`}
                  checked={rule.case_sensitive}
                  disabled={disabled || conflict}
                  onCheckedChange={(checked) => update(rule.id, { case_sensitive: checked })}
                />
                Match case
              </label>
              <label className="studio-check" htmlFor={`${ruleControlId}-words-${index}`}>
                <Checkbox
                  id={`${ruleControlId}-words-${index}`}
                  aria-label={`Rule ${index + 1} whole words`}
                  checked={rule.whole_word}
                  disabled={disabled || conflict}
                  onCheckedChange={(checked) => update(rule.id, { whole_word: checked })}
                />
                Whole words only
              </label>
            </div>
          </fieldset>
        ))}
        <details className="studio-advanced">
          <summary>Dictionary tools</summary>
          <p className="studio-note">
            JSON includes typed aliases and voice assignments. Use a project archive to keep
            recordings.
          </p>
          <div className="studio-action-row">
            <StudioButton
              disabled={disabled || conflict || rules.length >= 200}
              onClick={mergeFirmwarePack}
            >
              Load Embedded &amp; Firmware pack
            </StudioButton>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              hidden
              aria-label="Import pronunciation JSON"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void handleImportFile(file);
              }}
            />
            <StudioButton
              disabled={disabled || conflict || rules.length >= 200}
              onClick={() => importInputRef.current?.click()}
            >
              Import JSON
            </StudioButton>
            <StudioButton
              disabled={!rules.some((rule) => rule.replacement.trim()) || !!invalid}
              onClick={exportRulesJson}
            >
              Export JSON
            </StudioButton>
          </div>
        </details>
      </div>
    );

  const content = (
    <div className="studio-pronunciation">
      <section className="studio-pronunciation-preview" aria-label="Pronunciation preview">
        <h3>Spoken text preview</h3>
        {!!target.voice_snapshot?.persona?.words.length && (
          <p className="studio-note">
            Includes {String(target.voice_snapshot.name)}’s pronunciations. Project rules take
            priority for the same word.
          </p>
        )}
        {passages.length > 1 && (
          <Field label="Preview passage">
            <select
              aria-label="Preview passage"
              value={target.id}
              disabled={studio.actionBusy || !!request || guideOpen || !!recordingRuleId}
              onChange={(event) => setPreviewPassageId(event.target.value)}
            >
              {passages.map((item, index) => (
                <option key={item.id} value={item.id}>
                  {index + 1}. {(item.chapter || item.text).slice(0, 65)}
                </option>
              ))}
            </select>
          </Field>
        )}
        <output className="studio-take-script" aria-label="Spoken text preview">
          {preview.text}
        </output>
        {preview.substitutions.length ? (
          <ul aria-label="Pronunciation substitutions">
            {preview.substitutions.map((match) => (
              <li key={`${match.start}:${match.rule_id}`}>
                {match.source} → {match.replacement}
              </li>
            ))}
          </ul>
        ) : !preview.recordings.size ? (
          <p className="studio-note">No substitutions in this passage.</p>
        ) : null}
        {preview.recordings.size > 0 && (
          <p className="studio-note">
            Recorded guide:{' '}
            {rules
              .filter((rule) => preview.recordings.has(rule.id))
              .map((rule) => rule.source)
              .join(', ')}
          </p>
        )}
        {!request && previewBlocked && <p className="studio-note">{previewBlocked}</p>}
        <StudioButton
          disabled={
            studio.actionBusy || guideOpen || !!recordingRuleId || (!request && !!previewBlocked)
          }
          onClick={audition}
        >
          {request ? 'Retry audio preview' : 'Generate preview take'}
        </StudioButton>
        {queuedPassage === target.id && (
          <output className="studio-note">
            Preview queued in Takes. Select Audition when it’s ready.
          </output>
        )}
        {rejected && (
          <StudioButton onClick={discardRejected} disabled={studio.actionBusy}>
            Dismiss rejected audition
          </StudioButton>
        )}
        {submissionError && (
          <p role="alert" className="studio-error">
            {submissionError}
          </p>
        )}
      </section>
      {editor}
    </div>
  );
  if (!dialog) return content;
  return (
    <Dialog
      open={dialog.open}
      onOpenChange={(open) => {
        if (!open) {
          if (guideOpen && studio.actionBusy) return;
          restoreFocus.current = false;
          setPreviewPassageId(null);
          setLearning(false);
          clearRecording();
        }
        dialog.onOpenChange(open);
      }}
    >
      <DialogContent
        className="studio studio-modal studio-dictionary-modal"
        onEscapeKeyDown={(event) => {
          if (!guideOpen) return;
          event.preventDefault();
          if (!studio.actionBusy) closeGuide();
        }}
        onCloseAutoFocus={dialog.onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>Pronunciation dictionary</DialogTitle>
          <DialogDescription>
            Keep the original spelling in your script and captions. Set how words sound in new
            takes.
          </DialogDescription>
        </DialogHeader>
        <div className="studio-dictionary-scroll">{content}</div>
      </DialogContent>
    </Dialog>
  );
}

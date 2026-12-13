export function mentions(text: string, source: string) {
  if (!source) return [];
  const letters = [...text],
    size = [...source].length;
  const result = [];
  const word = (v?: string) => !!v && /[\p{L}\p{N}_]/u.test(v);
  for (let start = 0; start <= letters.length - size; start++) {
    if (word(letters[start - 1]) || word(letters[start + size])) continue;
    const term = letters.slice(start, start + size).join('');
    if (term.toLowerCase() !== source.toLowerCase()) continue;
    const end = start + size;
    result.push({
      start,
      end,
      text: term,
      before: letters.slice(Math.max(0, start - 38), start).join(''),
      after: letters.slice(end, end + 38).join(''),
    });
  }
  return result;
}

export interface PronunciationTag {
  start: number;
  rule_id: string;
}
export interface PronunciationRule {
  context?: string;
  id: string;
  source: string;
  replacement: string;
  profile_id: string | null;
  case_sensitive: boolean;
  whole_word: boolean;
  recording_asset_id?: string;
}

export function pronunciationError(rules: PronunciationRule[]) {
  if (rules.length > 200) return 'Keep the dictionary to 200 rules or fewer.';
  const ids = new Set<string>();
  for (const rule of rules) {
    if (
      (rule.context !== undefined &&
        (!rule.context.trim() || [...rule.context].length > 80 || /[\p{C}]/u.test(rule.context))) ||
      !rule.id ||
      ids.has(rule.id) ||
      !rule.source.trim() ||
      (!rule.replacement.trim() && !rule.recording_asset_id) ||
      [...rule.source].length > 200 ||
      [...rule.replacement].length > 500 ||
      /[\r\n\0]/.test(rule.source + rule.replacement)
    )
      return 'Enter a word or phrase and add a spoken alias or recording.';
    ids.add(rule.id);
  }
  return null;
}

/** Matches the backend's single-pass, leftmost-longest literal alias semantics. */
export function previewPronunciation(
  text: string,
  rules: PronunciationRule[],
  profileId: string | null,
  useRecordings = false,
  tags: PronunciationTag[] = [],
) {
  const applicable = rules
    .filter(
      (rule) =>
        rule.source &&
        (rule.replacement.trim() || (useRecordings && rule.recording_asset_id)) &&
        (!rule.profile_id || rule.profile_id === profileId),
    )
    .slice()
    .sort(
      (a, b) =>
        [...b.source].length - [...a.source].length ||
        Number(a.profile_id === null) - Number(b.profile_id === null),
    );
  const contexts = new Map(applicable.filter((r) => r.context).map((r) => [r.id, r]));
  const byInitial = new Map<string, PronunciationRule[]>();
  for (const rule of applicable) {
    if (rule.context) continue;
    const initial = [...rule.source][0].toLowerCase();
    const matches = byInitial.get(initial) ?? [];
    matches.push(rule);
    byInitial.set(initial, matches);
  }
  const tagged = new Map(
    tags.filter((t) => contexts.has(t.rule_id)).map((t) => [t.start, contexts.get(t.rule_id)]),
  );
  const starts = [...tagged.keys()].sort((a, b) => a - b);
  let next = 0;
  const input = [...text];
  const output: string[] = [];
  const recordings = new Set<string>();
  const covered: Array<{ start: number; end: number }> = [];
  const substitutions: Array<{
    rule_id: string;
    source: string;
    replacement: string;
    start: number;
    end: number;
  }> = [];
  const word = (character: string) => /[\p{L}\p{N}_]/u.test(character);
  let index = 0;
  while (index < input.length) {
    const selected = tagged.get(index);
    while (next < starts.length && starts[next] <= index) next++;
    const boundary = starts[next] ?? input.length;
    const defaults = byInitial.get(input[index].toLowerCase()) ?? [];
    const match = (selected ? [selected, ...defaults] : defaults).find((rule) => {
      const end = index + [...rule.source].length;
      if (end > boundary) return false;
      const actual = input.slice(index, end).join('');
      return (
        (rule.case_sensitive
          ? actual === rule.source
          : actual.toLowerCase() === rule.source.toLowerCase()) &&
        (!rule.whole_word ||
          ((index === 0 || !word(input[index - 1])) && (end === input.length || !word(input[end]))))
      );
    });
    if (match) {
      const end = index + [...match.source].length;
      const source = input.slice(index, end).join('');
      covered.push({ start: index, end });
      output.push(match.replacement.trim() ? match.replacement : source);
      if (useRecordings && match.recording_asset_id) recordings.add(match.id);
      if (match.replacement.trim()) {
        substitutions.push({
          rule_id: match.id,
          source,
          replacement: match.replacement,
          start: index,
          end,
        });
      }
      index = end;
    } else {
      output.push(input[index]);
      index++;
    }
  }
  return { text: output.join(''), substitutions, recordings, covered };
}

export interface PronunciationPackEntry {
  source: string;
  replacement: string;
  case_sensitive: boolean;
  whole_word: boolean;
}

export const EMBEDDED_FIRMWARE_PACK: PronunciationPackEntry[] = [
  { source: 'I2S', replacement: 'eye two ess', case_sensitive: true, whole_word: true },
  { source: 'I2C', replacement: 'eye squared see', case_sensitive: true, whole_word: true },
  { source: 'SPI', replacement: 'S P I', case_sensitive: true, whole_word: true },
  { source: 'DMA', replacement: 'D M A', case_sensitive: true, whole_word: true },
  { source: 'UART', replacement: 'you art', case_sensitive: true, whole_word: true },
  { source: 'GPIO', replacement: 'G P I O', case_sensitive: true, whole_word: true },
  { source: 'ADC', replacement: 'A D C', case_sensitive: true, whole_word: true },
  { source: 'DAC', replacement: 'dack', case_sensitive: true, whole_word: true },
  { source: 'PWM', replacement: 'P W M', case_sensitive: true, whole_word: true },
  { source: 'RTOS', replacement: 'R toss', case_sensitive: true, whole_word: true },
  { source: 'FreeRTOS', replacement: 'free R toss', case_sensitive: false, whole_word: true },
  { source: 'ISR', replacement: 'I S R', case_sensitive: true, whole_word: true },
  { source: 'MCU', replacement: 'M C U', case_sensitive: true, whole_word: true },
  { source: 'STM32', replacement: 'S T M thirty two', case_sensitive: true, whole_word: true },
  { source: 'ESP32', replacement: 'E S P thirty two', case_sensitive: true, whole_word: true },
  { source: 'RP2040', replacement: 'R P twenty forty', case_sensitive: true, whole_word: true },
  { source: 'FAT32', replacement: 'fat thirty two', case_sensitive: false, whole_word: true },
  { source: 'PCM', replacement: 'P C M', case_sensitive: true, whole_word: true },
  { source: 'FLAC', replacement: 'flack', case_sensitive: true, whole_word: true },
  { source: 'MP3', replacement: 'M P three', case_sensitive: false, whole_word: true },
  { source: 'WAV', replacement: 'wave', case_sensitive: true, whole_word: true },
  { source: 'OLED', replacement: 'oh led', case_sensitive: true, whole_word: true },
  { source: 'PCB', replacement: 'P C B', case_sensitive: true, whole_word: true },
  { source: 'EEPROM', replacement: 'E E prom', case_sensitive: true, whole_word: true },
  { source: 'SRAM', replacement: 'S ram', case_sensitive: true, whole_word: true },
  { source: 'FIFO', replacement: 'figh foe', case_sensitive: true, whole_word: true },
  { source: 'CRC32', replacement: 'C R C thirty two', case_sensitive: true, whole_word: true },
  { source: 'USB-C', replacement: 'U S B C', case_sensitive: false, whole_word: true },
  { source: 'JTAG', replacement: 'J tag', case_sensitive: true, whole_word: true },
  { source: 'SWD', replacement: 'S W D', case_sensitive: true, whole_word: true },
  { source: 'kHz', replacement: 'kilohertz', case_sensitive: true, whole_word: false },
  { source: 'MHz', replacement: 'megahertz', case_sensitive: true, whole_word: false },
  { source: 'GHz', replacement: 'gigahertz', case_sensitive: true, whole_word: false },
  { source: 'kbps', replacement: 'kilobits per second', case_sensitive: false, whole_word: false },
  { source: 'mW', replacement: 'milliwatts', case_sensitive: true, whole_word: false },
  { source: 'mA', replacement: 'milliamps', case_sensitive: true, whole_word: false },
  { source: 'LUFS', replacement: 'luffs', case_sensitive: true, whole_word: true },
  { source: 'dBTP', replacement: 'D B true peak', case_sensitive: true, whole_word: true },
  { source: 'API', replacement: 'A P I', case_sensitive: true, whole_word: true },
  { source: 'CLI', replacement: 'C L I', case_sensitive: true, whole_word: true },
  { source: 'SDK', replacement: 'S D K', case_sensitive: true, whole_word: true },
];

export interface JargonSuggestion {
  source: string;
  category: 'hex' | 'unit' | 'acronym' | 'identifier';
  count: number;
  suggested_replacement: string;
  case_sensitive: boolean;
  whole_word: boolean;
}

const COMMON_SHORT_CAPS = new Set([
  'A',
  'I',
  'OK',
  'TV',
  'US',
  'UK',
  'AM',
  'PM',
  'NO',
  'SO',
  'OR',
  'TO',
  'IN',
  'ON',
  'IT',
  'IS',
]);

const PACK_LOOKUP = new Map(
  EMBEDDED_FIRMWARE_PACK.map((entry) => [entry.source.toLowerCase(), entry.replacement]),
);

function suggestSpoken(token: string, category: JargonSuggestion['category']) {
  const known = PACK_LOOKUP.get(token.toLowerCase());
  if (known) return known;
  if (category === 'hex') return `zero ex ${token.slice(2).toUpperCase().split('').join(' ')}`;
  if (category === 'identifier') return token.replace(/_/g, ' ');
  if (category === 'acronym')
    return token.replace(/-/g, ' ').split('').join(' ').replace(/\s+/g, ' ');
  return token;
}

export function coveredTerms(rules: PronunciationRule[], profileId?: string | null) {
  const exact = new Set<string>();
  const folded = new Set<string>();
  for (const rule of rules) {
    if (rule.context || (rule.profile_id && rule.profile_id !== profileId)) continue;
    if (rule.case_sensitive) exact.add(rule.source);
    else folded.add(rule.source.toLowerCase());
  }
  return (term: string) => exact.has(term) || folded.has(term.toLowerCase());
}

export function scanScriptJargon(
  passages: Array<{ text: string; profile_id?: string | null }>,
  existingRules: PronunciationRule[],
): JargonSuggestion[] {
  const byVoice = new Map<string | null, ReturnType<typeof coveredTerms>>();
  const patterns: Array<[JargonSuggestion['category'], RegExp]> = [
    ['hex', /\b0x[0-9A-Fa-f]{2,}\b/g],
    ['unit', /\b\d+(?:\.\d+)?\s?(?:kHz|MHz|GHz|kbps|ms|us|μs|mW|mA|kB|MB|GB)\b/g],
    ['acronym', /\b[A-Z][A-Z0-9]{1,7}(?:-[A-Z0-9]+)?\b/g],
    ['identifier', /\b[a-z]+_[a-z0-9_]+\b/g],
  ];
  const counts = new Map<string, JargonSuggestion>();
  for (const passage of passages) {
    const profile = passage.profile_id ?? null;
    const covered = byVoice.get(profile) ?? coveredTerms(existingRules, profile);
    byVoice.set(profile, covered);
    const cleaned = (passage.text || '').replace(/\[[^\]]*\]/g, ' ');
    for (const [category, regex] of patterns) {
      regex.lastIndex = 0;
      for (const match of cleaned.matchAll(regex)) {
        const token = match[0];
        if (category === 'acronym' && COMMON_SHORT_CAPS.has(token)) continue;
        if (covered(token)) continue;
        const current = counts.get(token);
        if (current) {
          current.count += 1;
        } else {
          counts.set(token, {
            source: token,
            category,
            count: 1,
            suggested_replacement: suggestSpoken(token, category),
            case_sensitive: category === 'acronym' || category === 'unit',
            whole_word: category !== 'unit',
          });
        }
      }
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.source.localeCompare(b.source));
}

export function parsePronunciationImport(raw: string, makeId: () => string): PronunciationRule[] {
  const parsed = JSON.parse(raw) as unknown;
  const items = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { rules?: unknown }).rules)
      ? (parsed as { rules: unknown[] }).rules
      : null;
  if (!items) throw new Error('Expected a JSON array of pronunciation rules.');
  return items.map((item) => {
    if (!item || typeof item !== 'object') throw new Error('Invalid pronunciation rule entry.');
    const rec = item as Record<string, unknown>;
    if (typeof rec.source !== 'string' || typeof rec.replacement !== 'string')
      throw new Error('Each imported rule must include string source and replacement fields.');
    if (
      (rec.context !== undefined && typeof rec.context !== 'string') ||
      (rec.profile_id != null &&
        (typeof rec.profile_id !== 'string' ||
          !rec.profile_id.trim() ||
          [...rec.profile_id].length > 200)) ||
      (rec.case_sensitive !== undefined && typeof rec.case_sensitive !== 'boolean') ||
      (rec.whole_word !== undefined && typeof rec.whole_word !== 'boolean')
    )
      throw new Error('Check the voice and matching options in the imported rules.');
    const rule = {
      id:
        typeof rec.id === 'string' && rec.id.trim() && [...rec.id].length <= 120
          ? rec.id
          : makeId(),
      ...(typeof rec.context === 'string' ? { context: rec.context } : {}),
      source: rec.source,
      replacement: rec.replacement,
      profile_id: rec.profile_id ?? null,
      case_sensitive: typeof rec.case_sensitive === 'boolean' ? rec.case_sensitive : false,
      whole_word: typeof rec.whole_word === 'boolean' ? rec.whole_word : true,
    };
    const invalid = pronunciationError([rule]);
    if (invalid) throw new Error('Each imported rule needs written text and a valid spoken alias.');
    return rule;
  });
}

export function exportPronunciationAliases(rules: PronunciationRule[]) {
  return JSON.stringify(
    {
      version: 1,
      rules: rules
        .filter((rule) => rule.replacement.trim())
        .map(({ source, replacement, profile_id, case_sensitive, whole_word, context }) => ({
          context,
          source,
          replacement,
          profile_id,
          case_sensitive,
          whole_word,
        })),
    },
    null,
    2,
  );
}

export function mergePronunciationAliases(
  rules: PronunciationRule[],
  imported: PronunciationRule[],
  makeId: () => string,
) {
  const merged = [...rules];
  for (const item of imported) {
    if (merged.length >= 200) break;
    if (
      merged.some(
        (rule) =>
          rule.context === item.context &&
          rule.profile_id === item.profile_id &&
          rule.whole_word === item.whole_word &&
          rule.case_sensitive === item.case_sensitive &&
          (rule.case_sensitive
            ? rule.source === item.source
            : rule.source.toLowerCase() === item.source.toLowerCase()),
      )
    )
      continue;
    const id = merged.some((rule) => rule.id === item.id) ? makeId() : item.id;
    merged.push({ ...item, id });
  }
  return merged;
}

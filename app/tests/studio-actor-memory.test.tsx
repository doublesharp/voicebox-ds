import { expect, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import {
  type ActorMemory,
  memoryKey,
  parseMemory,
  preferredDelivery,
  recurringCorrections,
  selectedDeliveries,
  useMemory,
  validPreference,
} from '../src/features/studio/actor-memory';
import type { Persona } from '../src/features/studio/personas';
import type { StudioProject } from '../src/features/studio/types';

const actor = {
  id: 'mara',
  readings: [
    { id: 'a', label: 'Warm' },
    { id: 'b', label: 'Slow' },
  ],
} as Persona;
const choice = { reading: 'a', speed: 1.1 };
const projectChoice = { reading: 'b', speed: 0.8 };
test('an invalid preference cannot change casting, and production overrides stay local', () => {
  expect(parseMemory('{', validPreference)).toEqual({});
  expect(
    parseMemory(JSON.stringify({ current: { reading: 'a', speed: 15 } }), validPreference),
  ).toEqual({});
  const memory = {
    persona: { current: choice },
    production: { current: projectChoice },
  } as ActorMemory;
  expect(preferredDelivery(actor, memory, 'p')).toEqual(projectChoice);
  expect(preferredDelivery(actor, memory)).toEqual(choice);
  expect(preferredDelivery({ ...actor, readings: [actor.readings[0]] }, memory, 'p')).toEqual(
    choice,
  );
  expect(memoryKey('first', 'actor', 'a')).not.toBe(memoryKey('second', 'actor', 'a'));
});
test('only distinct current selected passages count as examples', () => {
  const passages = ['a', 'b', 'c', 'd', 'e'].map((id) => ({
    id,
    text: id,
    selected_take_id: id,
    profile_id: 'mara',
    input_revision: 2,
  }));
  const takes = passages.map((p) => ({
    id: p.id,
    text: p.text,
    passage_id: p.id,
    request: {
      passage: {
        ...p,
        voice_snapshot: { persona: { reading_id: 'b' } },
        direction: { speed: 0.8 },
      },
    },
  }));
  takes[2].request.passage.input_revision = 1;
  takes[3].text = 'different';
  takes[4].request.passage.profile_id = 'other';
  const [item, ...rest] = selectedDeliveries(
    { id: 'p', document: { passages }, takes: [...takes, takes[1]] } as unknown as StudioProject,
    actor,
  );
  expect(item.count).toBe(2);
  expect(item.pref).toEqual({ ...projectChoice, example: { take: 'a', project: 'p' } });
  expect(rest).toEqual([]);
});
test('memory is explicit, restorable, removable and isolated by server', () => {
  const storage = new Map<string, string>();
  const originalWindow = globalThis.window,
    originalStorage = globalThis.localStorage;
  Object.assign(globalThis, {
    window: new EventTarget(),
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
      removeItem: (k: string) => storage.delete(k),
    },
  });
  let renderer!: ReactTestRenderer;
  let entry!: ReturnType<typeof useMemory<typeof choice>>;
  function Probe({ server }: { server: string }) {
    entry = useMemory(memoryKey(server, 'persona', 'mara'), validPreference);
    return null;
  }
  try {
    act(() => {
      renderer = create(<Probe server="local" />);
    });
    expect(storage.size).toBe(0);
    act(() => {
      entry.save(choice);
    });
    act(() => {
      entry.save(projectChoice);
    });
    expect(entry.current).toEqual(projectChoice);
    act(() => renderer.update(<Probe server="other" />));
    expect(entry.current).toBeUndefined();
    act(() => renderer.update(<Probe server="local" />));
    act(() => {
      entry.revert();
    });
    expect(entry.current).toEqual(choice);
    act(() => {
      entry.forget();
    });
    expect(storage.size).toBe(0);
    expect(entry.previous).toBeUndefined();
  } finally {
    act(() => renderer?.unmount());
    Object.assign(globalThis, { window: originalWindow, localStorage: originalStorage });
  }
});

test('only repeated whole-word corrections for this actor can be promoted', () => {
  const rule = {
    source: 'Mira',
    replacement: 'Myra',
    profile_id: actor.id,
    whole_word: true,
    case_sensitive: false,
  };
  const project = {
    document: {
      passages: ['Mira.', 'MIRANDA', 'Mira?'].map((text) => ({ profile_id: actor.id, text })),
      pronunciation_rules: [rule, { ...rule, profile_id: 'other' }],
    },
  } as unknown as StudioProject;
  expect(recurringCorrections(project, { ...actor, words: [] })).toEqual([rule]);
  expect(
    recurringCorrections(project, { ...actor, words: [{ source: 'MIRA', replacement: 'Myra' }] }),
  ).toEqual([]);
  project.document.passages.pop();
  expect(recurringCorrections(project, { ...actor, words: [] })).toEqual([]);
});

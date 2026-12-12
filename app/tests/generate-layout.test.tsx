import { afterAll, expect, mock, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import { act, create } from 'react-test-renderer';

let profiles: { id: string }[] = [];
let opens = 0;
let fileClicks = 0;
const pass = ({ children }: { children: ReactNode }) => <>{children}</>;
mock.module('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
mock.module('../src/components/Branding', () => ({ DoubleSharpMark: () => <span /> }));
mock.module('../src/components/Generation/FloatingGenerateBox', () => ({
  FloatingGenerateBox: (props: unknown) => createElement('composer', props as object),
}));
mock.module('../src/components/History/HistoryTable', () => ({
  HistoryTable: (props: unknown) => createElement('history', props as object),
}));
mock.module('../src/components/VoiceProfiles/ProfileForm', () => ({
  ProfileForm: () => <profile-form />,
}));
mock.module('../src/components/ui/button', () => ({
  Button: (props: Record<string, unknown>) => createElement('button', props),
}));
mock.module('../src/components/ui/dialog', () => ({
  Dialog: pass,
  DialogContent: pass,
  DialogDescription: pass,
  DialogFooter: pass,
  DialogHeader: pass,
  DialogTitle: pass,
}));
mock.module('../src/components/ui/use-toast', () => ({ useToast: () => ({ toast() {} }) }));
mock.module('../src/lib/hooks/useProfiles', () => ({
  useProfiles: () => ({ data: profiles, isLoading: false }),
  useCreateProfile: () => ({ isPending: false }),
  useImportProfile: () => ({ isPending: false, mutate() {} }),
}));
mock.module('../src/stores/uiStore', () => ({
  useUIStore: (select: (state: unknown) => unknown) =>
    select({
      setProfileDialogOpen: () => {
        opens++;
      },
    }),
}));
const { MainEditor } = await import('../src/components/MainEditor/MainEditor');
afterAll(() => mock.restore());

test('create and import remain reachable with zero and many voices', () => {
  for (profiles of [[], [{ id: 'one' }, { id: 'two' }]]) {
    opens = 0;
    fileClicks = 0;
    let renderer!: ReturnType<typeof create>;
    act(() => {
      renderer = create(
        <QueryClientProvider client={new QueryClient()}>
          <MainEditor />
        </QueryClientProvider>,
        {
          createNodeMock: (node) =>
            node.type === 'input'
              ? {
                  click() {
                    fileClicks++;
                  },
                }
              : null,
        },
      );
    });
    const composers = renderer.root.findAllByType('composer' as never);
    expect(composers).toHaveLength(profiles.length ? 1 : 0);
    if (profiles.length) expect(composers[0].props.layout).toBe('docked');
    const history = renderer.root.findAllByType('history' as never);
    expect(history).toHaveLength(profiles.length ? 1 : 0);
    if (profiles.length) {
      expect(history[0].props.embedded).toBe(true);
      expect(history[0].props.onReuseScript).toBeFunction();
    }
    const buttons = renderer.root.findAllByType('button');
    const action = (key: string) =>
      buttons.find((button) => button.findAll((node) => node.children.includes(key)).length > 0);
    const createVoice = action('main.createVoice');
    const importVoice = action('main.importVoice');
    expect(createVoice).toBeDefined();
    expect(importVoice).toBeDefined();
    act(() => {
      createVoice!.props.onClick();
      importVoice!.props.onClick();
    });
    expect(opens).toBe(1);
    expect(fileClicks).toBe(1);
    expect(renderer.root.findAllByType('profile-form' as never)).toHaveLength(1);
    act(() => renderer.unmount());
  }
});

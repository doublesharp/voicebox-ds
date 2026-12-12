import {
  AudioLines,
  ChevronRight,
  FileCheck2,
  FilePenLine,
  type LucideIcon,
  Search,
} from 'lucide-react';
import { useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

export const workspaces = [
  {
    mode: 'edit',
    icon: FilePenLine,
    label: 'Edit',
    detail: 'Script & voices',
    hint: 'Write passages, assign voices and generate takes.',
  },
  {
    mode: 'mix',
    icon: AudioLines,
    label: 'Mix',
    detail: 'Timeline & effects',
    hint: 'Import audio, arrange clips and adjust effects on the timeline.',
  },
  {
    mode: 'review',
    icon: FileCheck2,
    label: 'Review',
    detail: 'Notes & approval',
    hint: 'Read saved versions, add notes and approve a checkpoint.',
  },
] as const;

export type ProjectTool = {
  label: string;
  icon: LucideIcon;
  hint: string;
  disabled?: boolean;
  run: () => void;
};

export function ProjectTools({
  open,
  onOpenChange,
  restoreFocus,
  groups,
  resetLayout,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  restoreFocus: () => void;
  groups: { title: string; items: ProjectTool[] }[];
  resetLayout: () => void;
}) {
  const [search, setSearch] = useState('');
  const nextAction = useRef<(() => void) | null>(null);
  const query = search.trim().toLowerCase();
  const matches = groups
    .map(({ title, items }) => ({
      title,
      items: items.filter(({ label, hint }) => `${label} ${hint}`.toLowerCase().includes(query)),
    }))
    .filter((group) => group.items.length);
  const choose = (item: ProjectTool) => {
    nextAction.current = item.run;
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="studio studio-modal studio-tools"
        onCloseAutoFocus={(event) => {
          // Let the focus trap close before opening another dialog or navigating.
          event.preventDefault();
          const action = nextAction.current;
          nextAction.current = null;
          setSearch('');
          restoreFocus();
          action?.();
        }}
      >
        <DialogHeader>
          <DialogTitle>Project tools</DialogTitle>
          <DialogDescription className="sr-only">
            Search tools and workspaces. Open with Command K or Control K.
          </DialogDescription>
        </DialogHeader>
        <div className="studio-search">
          <Search size={16} aria-hidden="true" />
          <Input
            aria-label="Search project tools"
            placeholder="Find a tool or workspace"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                const first = matches[0]?.items[0];
                if (first && !first.disabled) choose(first);
              }
            }}
          />
        </div>
        <div className="studio-tool-results">
          {!matches.length && <output>No matching tools. Try another search.</output>}
          {matches.map(({ title, items }) => (
            <section key={title} aria-label={title}>
              <h3>{title}</h3>
              {items.map((item) => {
                const { label, icon: Icon, hint, disabled } = item;
                return (
                  <button
                    key={label}
                    type="button"
                    disabled={disabled}
                    onClick={() => choose(item)}
                  >
                    <Icon size={18} aria-hidden="true" />
                    <span>
                      <strong>{label}</strong>
                      <small>{hint}</small>
                    </span>
                    <ChevronRight size={15} aria-hidden="true" />
                  </button>
                );
              })}
            </section>
          ))}
        </div>
        <div className="studio-tool-footer">
          <span>⌘ K / Ctrl K</span>
          <button
            type="button"
            onClick={() => {
              resetLayout();
              onOpenChange(false);
            }}
          >
            Reset layout
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

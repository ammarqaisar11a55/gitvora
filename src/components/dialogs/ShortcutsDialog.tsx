import { useApp } from "@/store/app";
import { useUi } from "@/store/ui";
import { Dialog } from "@/components/common/Dialog";
import { SHORTCUTS, displayAccelerator, resolveShortcut } from "@/utils/shortcuts";

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const overrides = useApp((s) => s.preferences?.shortcuts ?? {});
  const groups = [...new Set(SHORTCUTS.map((s) => s.group))];
  return (
    <Dialog
      title="Keyboard shortcuts"
      onClose={onClose}
      width={560}
      footer={
        <>
          <button type="button" className="btn mr-auto" onClick={() => (onClose(), useUi.getState().openSettings("shortcuts"))}>
            Customize…
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-x-6">
        {groups.map((g) => (
          <div key={g} className="mb-4">
            <div className="mb-1 font-semibold">{g}</div>
            {SHORTCUTS.filter((s) => s.group === g).map((s) => (
              <div key={s.id} className="flex items-center justify-between py-0.5">
                <span className="text-fg-muted">{s.label}</span>
                <span className="kbd">{displayAccelerator(resolveShortcut(s.id, overrides))}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </Dialog>
  );
}

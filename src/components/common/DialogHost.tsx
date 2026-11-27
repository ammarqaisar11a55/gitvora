import { useUi } from "@/store/ui";

/** Renders the stack of open dialogs. Each dialog receives an `onClose` prop. */
export function DialogHost() {
  const dialogs = useUi((s) => s.dialogs);
  const close = useUi((s) => s.closeDialog);
  return (
    <>
      {dialogs.map(({ id, component: C, props }) => (
        <C key={id} {...props} onClose={() => close(id)} />
      ))}
    </>
  );
}

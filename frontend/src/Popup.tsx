import { useRef, type ComponentProps, type MouseEvent } from 'react';

function isBackdrop(event: MouseEvent<HTMLDialogElement>) {
  const dialog = event.currentTarget;
  if (event.target !== dialog) return false;
  const { left, right, top, bottom } = dialog.getBoundingClientRect();
  return event.clientX < left || event.clientX >= right ||
    event.clientY < top || event.clientY >= bottom;
}

export function Popup(props: ComponentProps<'dialog'>) {
  const startedOnBackdrop = useRef(false);
  return <dialog {...props}
    onPointerDown={event => { startedOnBackdrop.current = event.button === 0 && isBackdrop(event); }}
    onPointerCancel={() => { startedOnBackdrop.current = false; }}
    onClick={event => {
      const dismiss = startedOnBackdrop.current && isBackdrop(event);
      startedOnBackdrop.current = false;
      if (!dismiss) return;
      const dialog = event.currentTarget;
      // Use the Escape cancellation path so each popup can keep its close guards.
      if (dialog.dispatchEvent(new Event('cancel', {cancelable: true}))) dialog.close();
    }}
  />;
}

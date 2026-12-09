import { useEffect, useRef, type RefObject } from 'react';

let cancelPendingRestore: (() => void) | undefined;

function isDisabled(target: HTMLElement) {
  return 'disabled' in target && Boolean((target as HTMLButtonElement).disabled);
}

function isFocusStranded() {
  const active = document.activeElement;
  return !active || active === document.body || active === document.documentElement;
}

export function restoreElementFocus(target: Element | null | undefined) {
  cancelPendingRestore?.();
  cancelPendingRestore = undefined;
  if (!(target instanceof HTMLElement) || !target.isConnected) return;
  if (!isDisabled(target)) {
    target.focus();
    return;
  }
  // If the trigger is transiently disabled (e.g. during a brief background repository refresh),
  // restore focus as soon as it re-enables unless the user moves focus or opens another dialog.
  const stop = () => {
    observer.disconnect();
    document.removeEventListener('focusin', onFocusIn, true);
    clearTimeout(timer);
    if (cancelPendingRestore === stop) cancelPendingRestore = undefined;
  };
  const onFocusIn = () => stop();
  const observer = new MutationObserver(() => {
    if (!target.isConnected || !isFocusStranded() || document.querySelector('dialog[open]')) {
      stop();
      return;
    }
    if (!isDisabled(target)) {
      stop();
      target.focus();
    }
  });
  const timer = setTimeout(stop, 2000);
  cancelPendingRestore = stop;
  document.addEventListener('focusin', onFocusIn, true);
  observer.observe(target, { attributes: true, attributeFilter: ['disabled'] });
}

/**
 * Opens a modal <dialog> and restores keyboard focus to the invoking trigger
 * element on unmount/close when still connected and no other control took focus.
 */
export function useDialogFocusRestore(
  dialog: RefObject<HTMLDialogElement | null>,
  options: {
    open?: boolean;
    returnFocusTo?: HTMLElement | null;
    shouldRestore?: () => boolean;
    initialFocus?: RefObject<HTMLElement | null>;
  } = {},
) {
  const { open = true, returnFocusTo, shouldRestore, initialFocus } = options;
  const previousFocus = useRef<Element | null>(null);
  const returnTargetRef = useRef<HTMLElement | null | undefined>(returnFocusTo);
  returnTargetRef.current = returnFocusTo;
  const shouldRestoreRef = useRef(shouldRestore);
  shouldRestoreRef.current = shouldRestore;

  useEffect(() => {
    if (!open) return;
    const element = dialog.current;
    if (!element) return;
    previousFocus.current =
      returnTargetRef.current ??
      (document.activeElement instanceof HTMLElement && !element.contains(document.activeElement)
        ? document.activeElement
        : null);
    if (!element.open) element.showModal();
    initialFocus?.current?.focus();
    return () => {
      if (element.open) element.close();
      if (shouldRestoreRef.current && !shouldRestoreRef.current()) return;
      const target = returnTargetRef.current ?? previousFocus.current;
      const active = document.activeElement;
      if (!active || active === document.body || active === document.documentElement) {
        restoreElementFocus(target);
      }
    };
  }, [dialog, open, initialFocus]);
}

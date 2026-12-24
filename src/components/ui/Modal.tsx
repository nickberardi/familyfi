"use client";

import { useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * The web's one dialog frame: scrim, card, focus kept inside, Escape and a click on the scrim
 * close it, and focus returns to what opened it. `confirm` (400px) is a decision about something
 * that already exists; `form` (520px) creates or edits one. The phone draws the same content in
 * its own sheet.
 */
export type ModalSize = "confirm" | "form";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Open dialogs, innermost last: Escape closes only the top one (a confirm over an Edit sheet). */
const open: object[] = [];

const noSubscribe = () => () => {};

/** False on the server and while hydrating, true once the page runs on its own. */
function useClient(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
}

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((item) => item.getAttribute("aria-hidden") !== "true");
}

export function Modal({
  label,
  labelledBy,
  describedBy,
  size,
  onClose,
  children,
  raised = false,
  testID,
}: {
  /** Its accessible name, when no heading inside names it. */
  label?: string;
  /** The id of the heading inside that names it. */
  labelledBy?: string;
  /** The id of the line that says what the dialog's action does. */
  describedBy?: string;
  size: ModalSize;
  onClose: () => void;
  children: ReactNode;
  /** Above another dialog: a confirm asked from inside a sheet. */
  raised?: boolean;
  testID?: string;
}) {
  const client = useClient();
  const card = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  // Read while rendering: React applies a child's autoFocus before any effect runs, so by then
  // the focused element is already inside the dialog.
  const [opener] = useState(() => (typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null));
  // Both are layout effects, so they have run by the time the dialog, or its next step, can be
  // seen: Escape pressed at once closes what is on the screen, not the step before it.
  useLayoutEffect(() => {
    close.current = onClose;
  });

  // Runs again when the dialog moves onto the body after hydration, so the new frame takes focus;
  // focus goes back to the opener only once no frame of this dialog is left.
  useLayoutEffect(() => {
    const self = {};
    open.push(self);
    const root = card.current;
    // Read again when focus would go back: after hydration this dialog's new frame is here.
    const current = card;
    // A field the content focused itself keeps focus; otherwise the dialog takes it, so Tab starts inside.
    if (root && !root.contains(document.activeElement)) root.focus();
    function onKey(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || open[open.length - 1] !== self) return;
      event.preventDefault();
      close.current();
    }
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      open.splice(open.indexOf(self), 1);
      // Strict Mode runs this cleanup and the effect again at once, with the dialog still on the
      // page: only a dialog that is really gone hands focus back.
      window.setTimeout(() => {
        if (opener?.isConnected && !root?.isConnected && !current.current?.isConnected) opener.focus();
      }, 0);
    };
  }, [opener, client]);

  /** Tab and Shift+Tab cycle within the dialog, so the page behind the scrim can't be reached from the keyboard. */
  function keepFocusInside(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab") return;
    const items = focusables(event.currentTarget);
    if (!items.length) {
      event.preventDefault();
      return;
    }
    const first = items[0]!;
    const last = items[items.length - 1]!;
    if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  // Drawn on the page's body: inside a card, react-native-web's stacking (every View is
  // `z-index: 0`) would let a later card paint over the dialog. A dialog open when the page is
  // served stays in place until hydration ends, so the server's HTML and the first render agree.
  const frame = (
    <div className={`fixed inset-0 ${raised ? "z-[90]" : "z-[81]"} flex items-center justify-center overflow-y-auto bg-[var(--ff-scrim)] p-4`} onClick={onClose}>
      <div
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-label={labelledBy ? undefined : label}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        tabIndex={-1}
        data-testid={testID}
        className={`my-auto w-full ${size === "form" ? "max-w-[var(--ff-dialog-form)]" : "max-w-[var(--ff-dialog-confirm)]"} overflow-hidden rounded-[14px] bg-[var(--ff-card)] shadow-[var(--ff-shadow-sheet)] outline-none`}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={keepFocusInside}
      >
        {children}
      </div>
    </div>
  );
  return client ? createPortal(frame, document.body) : frame;
}

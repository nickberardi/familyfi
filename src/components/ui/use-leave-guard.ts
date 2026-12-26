"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { useWords } from "@/i18n/WordsProvider";
import { askConfirm } from "@/components/ui/ConfirmHost";
import { leaveUnsavedCopy, leavingHref } from "@/lib/leave-guard";

/**
 * While `dirty`, a click on a link that leaves the page asks first with the styled confirm, and
 * closing or reloading the tab asks with the browser's own prompt, the only one a page may show
 * there. Saving pushes the next page itself, so it never asks.
 */
export function useLeaveGuard(dirty: boolean) {
  const router = useRouter();
  const words = useWords();
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Older Safari shows the prompt only once returnValue is set.
      event.returnValue = "";
    };
    // Capture on the document runs before React's own handlers, so a Next link never navigates first.
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented) return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement)) return;
      const href = leavingHref(
        { href: link.href, target: link.target, download: link.hasAttribute("download") },
        { button: event.button, modified: event.metaKey || event.ctrlKey || event.shiftKey || event.altKey },
        window.location,
      );
      if (!href) return;
      event.preventDefault();
      event.stopPropagation();
      void askConfirm({ ...leaveUnsavedCopy(words), destructive: true }).then((leave) => {
        if (leave) router.push(href);
      });
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [dirty, router, words]);
}

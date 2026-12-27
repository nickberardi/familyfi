/** The native app draws the text as it is; the web keeps its pairs together (`Unbroken.web.tsx`). */
export function Unbroken({ children }: { children: string; whole?: boolean }) {
  return children;
}

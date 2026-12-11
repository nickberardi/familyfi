// next/link outside Next: a plain anchor, so a design can render the product's components.
import type { AnchorHTMLAttributes, ReactNode } from "react";
export default function Link({ href, children, prefetch: _p, replace: _r, scroll: _s, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string | { pathname?: string }; children?: ReactNode; prefetch?: boolean; replace?: boolean; scroll?: boolean }) {
  return <a href={typeof href === "string" ? href : (href.pathname ?? "#")} {...rest}>{children}</a>;
}

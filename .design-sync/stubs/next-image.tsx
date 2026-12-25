// next/image outside Next: a plain img from the picture the build inlined.
import type { ImgHTMLAttributes } from "react";
type Picture = { src: string; width: number; height: number };
export default function Image({ src, alt, priority: _p, unoptimized: _u, placeholder: _b, ...rest }: Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & { src: string | Picture; alt: string; priority?: boolean; unoptimized?: boolean; placeholder?: string }) {
  const picture = typeof src === "string" ? { src } : src;
  return <img src={picture.src} alt={alt} {...rest} />;
}

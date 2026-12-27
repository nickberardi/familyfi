import { withRequestWords } from "@/server/language";

/** Runs a `src/server` function as a guard does for a request in this language, for a case that calls it without its route. */
export function inLanguage<T>(language: string, work: () => Promise<T>): Promise<T> {
  return withRequestWords(new Request("http://localhost/api/v1", { headers: { "accept-language": language } }), work);
}

/**
 * Lookalike-character handling.
 *
 * skeleton() maps visually confusable characters to one canonical form, so
 * "dіscоrd" (Cyrillic і, о), "d1sc0rd" and "discord" compare equal.
 */

const CONFUSABLES: Record<string, string> = {
  // Cyrillic
  а: "a", в: "b", е: "e", ё: "e", һ: "h", і: "i", ї: "i", ј: "j", к: "k", м: "m",
  н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", ѕ: "s", ԁ: "d", ԛ: "q", ԝ: "w", ь: "b",
  // Greek
  α: "a", β: "b", γ: "y", ε: "e", η: "n", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p",
  τ: "t", υ: "u", χ: "x", ω: "w",
  // Latin lookalikes
  ı: "i", ɩ: "i", ł: "l", ℓ: "l", ɡ: "g", ꞵ: "b", ß: "b", ø: "o", đ: "d", ħ: "h",
};

// Easy to swap at a glance. Applied to both sides of every comparison,
// so collapsing "i" and "l" never changes what a name means, only how it compares.
const ASCII_SWAPS: Record<string, string> = {
  "0": "o", "1": "l", "3": "e", "4": "a", "5": "s", "7": "t", "|": "l", i: "l",
};

export function skeleton(input: string): string {
  const folded = input
    .normalize("NFKC") // full-width and compatibility forms → plain letters
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, ""); // strip accents: é → e

  let result = "";
  for (const char of folded) {
    const latin = CONFUSABLES[char] ?? char;
    result += ASCII_SWAPS[latin] ?? latin;
  }
  return result
    .replace(/[-_]/g, "")
    .replace(/rn/g, "m")
    .replace(/vv/g, "w");
}

export type Script = "latin" | "cyrillic" | "greek" | "other";

function scriptOf(char: string): Script | null {
  if (/[a-z]/i.test(char)) return "latin";
  if (/\p{Script=Cyrillic}/u.test(char)) return "cyrillic";
  if (/\p{Script=Greek}/u.test(char)) return "greek";
  if (/\p{Script=Latin}/u.test(char)) return "latin";
  if (/[0-9\-_]/.test(char)) return null; // digits and separators belong to no script
  return "other";
}

/** True when a label mixes Latin with an alphabet that has Latin lookalikes (Cyrillic, Greek). */
export function hasMixedScripts(label: string): boolean {
  const seen = new Set<Script>();
  for (const char of label) {
    const script = scriptOf(char);
    if (script) seen.add(script);
  }
  return seen.has("latin") && (seen.has("cyrillic") || seen.has("greek"));
}

export function hasNonAscii(text: string): boolean {
  return /[^\x00-\x7f]/.test(text);
}

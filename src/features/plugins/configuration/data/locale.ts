// RFC 5646 syntax, bounded to 64 ASCII bytes. Validation is independent of subtag registration.
const grandfathered = new Set([
  "en-gb-oed",
  "i-ami",
  "i-bnn",
  "i-default",
  "i-enochian",
  "i-hak",
  "i-klingon",
  "i-lux",
  "i-mingo",
  "i-navajo",
  "i-pwn",
  "i-tao",
  "i-tay",
  "i-tsu",
  "sgn-be-fr",
  "sgn-be-nl",
  "sgn-ch-de",
]);
const languageTag =
  /^(?:[a-z]{2,3}(?:-[a-z]{3}){0,3}|[a-z]{4}|[a-z]{5,8})(?:-[a-z]{4})?(?:-(?:[a-z]{2}|[0-9]{3}))?(?:-(?:[a-z0-9]{5,8}|[0-9][a-z0-9]{3}))*(?:-[0-9a-wy-z](?:-[a-z0-9]{2,8})+)*(?:-x(?:-[a-z0-9]{1,8})+)?$/;

export function isPluginLocalizationLocale(value: string): boolean {
  if (value.length > 64 || /[^a-zA-Z0-9-]/.test(value)) return false;
  const normalized = value.toLowerCase();
  if (grandfathered.has(normalized)) return true;
  if (/^x(?:-[a-z0-9]{1,8})+$/.test(normalized)) return true;
  if (!languageTag.test(normalized)) return false;
  const variants = new Set<string>();
  const extensions = new Set<string>();
  for (const part of normalized.split("-").slice(1)) {
    if (part === "x") break;
    if (part.length === 1) {
      if (extensions.has(part)) return false;
      extensions.add(part);
    } else if (!extensions.size && (part.length >= 5 || /^\d...$/.test(part))) {
      if (variants.has(part)) return false;
      variants.add(part);
    }
  }
  return true;
}

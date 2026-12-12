const pluralSuffix = /_(zero|one|two|few|many|other)$/;

export function flattenCatalogue(value, prefix = "", out = new Map()) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    out.set(prefix, value);
    return out;
  }
  for (const [key, entry] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (entry && typeof entry === "object" && !Array.isArray(entry) && Object.keys(entry).length) {
      flattenCatalogue(entry, path, out);
    } else {
      out.set(path, entry);
    }
  }
  return out;
}

function interpolation(value) {
  return [...value.matchAll(/\{\{([\s\S]*?)\}\}/g)].map((match) => match[1].trim()).sort();
}

/** Preserve every source key, with additional locale-specific cardinal forms. */
export function catalogueProblems(reference, catalogue, locale, { native = false } = {}) {
  const source = native ? new Map(Object.entries(reference)) : flattenCatalogue(reference);
  const target = native ? new Map(Object.entries(catalogue)) : flattenCatalogue(catalogue);
  const problems = [];
  const plurals = new Set();
  if (!native) {
    for (const key of source.keys()) {
      if (pluralSuffix.test(key)) plurals.add(key.replace(pluralSuffix, ""));
    }
  }
  const expected = new Map(source);
  for (const base of plurals) {
    for (const category of new Intl.PluralRules(locale).resolvedOptions().pluralCategories) {
      expected.set(`${base}_${category}`, source.get(`${base}_other`));
    }
  }
  for (const [key, original] of expected) {
    const value = target.get(key);
    if (!target.has(key)) {
      problems.push(`${key} is missing`);
    } else if (typeof value !== "string" || !value.trim()) {
      problems.push(`${key} must be a nonempty string`);
    } else if (typeof original !== "string" || !original.trim()) {
      problems.push(`${key} has an invalid English source`);
    } else if (JSON.stringify(interpolation(original)) !== JSON.stringify(interpolation(value))) {
      problems.push(`${key} has mismatched interpolation`);
    } else if (value.replace(/\{\{[\s\S]*?\}\}/g, "").match(/\{\{|\}\}/)) {
      problems.push(`${key} has malformed interpolation`);
    }
  }
  for (const key of target.keys()) {
    if (!expected.has(key)) problems.push(`${key} is unexpected`);
  }
  const prose = [...source].filter(
    ([, value]) => typeof value === "string" && (value.match(/[A-Za-z]{2,}/g)?.length ?? 0) >= 4,
  );
  const copiedProse = prose.filter(([key, value]) => target.get(key) === value).length;
  if (
    locale !== "en-US" &&
    ([...source].every(([key, value]) => target.get(key) === value) ||
      (prose.length >= 20 && copiedProse > prose.length / 2))
  ) {
    problems.push("catalogue is an untranslated English copy");
  }
  return problems;
}

export type ComboboxOption = {
  value: string;
  label: string;
  keywords?: string;
};

function isSubsequence(needle: string, haystack: string): boolean {
  let cursor = 0;
  for (const character of haystack) {
    if (character === needle[cursor]) {
      cursor += 1;
      if (cursor === needle.length) {
        return true;
      }
    }
  }
  return cursor === needle.length;
}

export function matchesQuery(option: ComboboxOption, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return true;
  }
  const haystack = `${option.label} ${option.keywords ?? ""}`.toLowerCase();
  return haystack.includes(needle) || isSubsequence(needle, haystack);
}

export function filterOptions(
  options: readonly ComboboxOption[],
  query: string,
): ComboboxOption[] {
  return query.trim()
    ? options.filter((option) => matchesQuery(option, query))
    : [...options];
}

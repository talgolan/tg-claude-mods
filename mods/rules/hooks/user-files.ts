// Pure helpers for the user's card. No `$` in here, so tests need no engine.

export function stripTags(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.replace(/ \[[^[\]]*\]\s*$/, ''))
    .join('\n')
    .trimEnd()
}

// A card with only a header has no rules to inject.
export function hasRules(text: string): boolean {
  return /^\d+\. /m.test(text)
}

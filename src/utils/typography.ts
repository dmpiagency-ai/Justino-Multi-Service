const SHORT_TAIL_CONNECTORS = new Set([
  'a',
  'ao',
  'aos',
  'as',
  'com',
  'da',
  'das',
  'de',
  'do',
  'dos',
  'e',
  'em',
  'na',
  'nas',
  'no',
  'nos',
  'nossa',
  'nosso',
  'o',
  'os',
  'ou',
  'para',
  'pela',
  'pelo',
  'por',
  'que',
  'seu',
  'sua',
  'um',
  'uma',
]);

/**
 * Prevents lonely single-word orphans ("viúvas/órfãs") at the end of Portuguese sentences
 * by joining the final 2–3 short tail words with non-breaking spaces (\u00A0).
 * Keeps every character and word identical while eliminating awkward line breaks.
 */
export function preventTextOrphan(text: string): string {
  const trimmed = text.trim();
  const words = trimmed.split(/\s+/);
  if (words.length < 3) return text;

  const last = words[words.length - 1];
  const prev = words[words.length - 2];

  if (last.length > 16) return text;

  const prevNormalized = prev.toLowerCase().replace(/[^a-zà-ÿ0-9-]/gi, '');
  const canBindThree =
    words.length >= 4 &&
    (SHORT_TAIL_CONNECTORS.has(prevNormalized) || prev.length <= 3) &&
    prev.length + last.length + words[words.length - 3].length <= 24;

  const leading = text.match(/^\s*/)?.[0] ?? '';
  const trailing = text.match(/\s*$/)?.[0] ?? '';

  if (canBindThree) {
    const head = words.slice(0, -3).join(' ');
    const tail = `${words[words.length - 3]}\u00A0${prev}\u00A0${last}`;
    return `${leading}${head} ${tail}${trailing}`;
  }

  const head = words.slice(0, -2).join(' ');
  const tail = `${prev}\u00A0${last}`;
  return `${leading}${head} ${tail}${trailing}`;
}

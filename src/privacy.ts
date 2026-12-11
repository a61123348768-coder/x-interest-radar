import type { AppState } from './storage';

// Older snapshots retain the most recent archive owner in metadata.
export function knownAccountIds(state: Pick<AppState, 'accountIds' | 'metadata'>, incoming?: string | null): string[] {
  const candidates = [...(state.accountIds ?? []), state.metadata?.accountId, incoming];
  return [...new Set(candidates.filter((id): id is string => typeof id === 'string' && /^\d+$/.test(id)))];
}

const percentEncodedCharacter = /%(?:[0-7][\da-f]|[cd][\da-f]%[89ab][\da-f]|e[\da-f](?:%[89ab][\da-f]){2}|f[0-4](?:%[89ab][\da-f]){3})/gi;
export type RedactAccountId = (value: string) => string;

interface DecodedText {
  text: string;
  // Maps each position in the decoded text back to an offset in the original.
  sourceOffsets?: number[];
}

function transformText(
  { text, sourceOffsets }: DecodedText,
  pattern: RegExp,
  transform: (token: string) => string,
): DecodedText | null {
  const offsets: number[] = [];
  let previous = 0;
  const transformed = text.replace(pattern, (token, offset: number) => {
    const replacement = transform(token);
    if (token === replacement) return token;
    for (let index = previous; index <= offset; index++) offsets.push(sourceOffsets?.[index] ?? index);
    for (let index = 1; index < replacement.length; index++) offsets.push(sourceOffsets?.[offset] ?? offset);
    previous = offset + token.length;
    return replacement;
  });
  if (previous === 0) return null;
  for (let index = previous; index <= text.length; index++) offsets.push(sourceOffsets?.[index] ?? index);
  return { text: transformed, sourceOffsets: offsets };
}

function decodePercentCharacter(token: string): string {
  try {
    return decodeURIComponent(token);
  } catch {
    return token;
  }
}

function decimalText(value: string): DecodedText {
  let view: DecodedText = { text: value };
  // Every successful decoding pass removes at least two code units. Invalid
  // escapes stay literal, and valid escapes get their ordinary UTF-8 meaning.
  for (let decoded = transformText(view, percentEncodedCharacter, decodePercentCharacter);
    decoded;
    decoded = transformText(view, percentEncodedCharacter, decodePercentCharacter)) {
    view = decoded;
  }
  return transformText(view, /\p{Number}/gu, (character) => {
    const normalized = character.normalize('NFKC');
    return /^\p{Decimal_Number}+$/u.test(normalized) ? normalized : character;
  }) ?? view;
}

export function accountRedactor(state: Pick<AppState, 'accountIds' | 'metadata'>): RedactAccountId {
  const accountIds = new Set(knownAccountIds(state));
  if (!accountIds.size) return (value) => value;
  return (value) => {
    const { text, sourceOffsets } = decimalText(value);
    // Compare the complete decoded numeric token, but replace only its original
    // spelling so unrelated URL escapes and nested parameters stay intact.
    const parts: string[] = [];
    let offset = 0;
    for (const match of text.matchAll(/\p{Number}+/gu)) {
      if (!accountIds.has(match[0])) continue;
      const start = sourceOffsets?.[match.index] ?? match.index;
      const end = match.index + match[0].length;
      parts.push(value.slice(offset, start), 'redacted');
      offset = sourceOffsets?.[end] ?? end;
    }
    return parts.length ? parts.join('') + value.slice(offset) : value;
  };
}

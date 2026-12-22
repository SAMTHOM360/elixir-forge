export type LineEnding = 'lf' | 'crlf'

/**
 * Detects the dominant line ending in text content.
 * Defaults to 'lf' when no line breaks are present.
 */
export function detectEol(text: string): LineEnding {
  const crlfMatches = text.match(/\r\n/g)?.length ?? 0
  if (crlfMatches === 0) {
    return 'lf'
  }
  const withoutCrlf = text.replace(/\r\n/g, '')
  const lfMatches = withoutCrlf.match(/\n/g)?.length ?? 0
  return crlfMatches >= lfMatches ? 'crlf' : 'lf'
}

/** Normalizes all CRLF and lone CR line breaks to LF. */
export function normalizeToLf(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

/** Converts normalized text to the target line ending. */
export function applyEol(text: string, eol: LineEnding): string {
  const normalized = normalizeToLf(text)
  return eol === 'crlf' ? normalized.replace(/\n/g, '\r\n') : normalized
}

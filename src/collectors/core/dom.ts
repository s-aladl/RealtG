/**
 * DOM helpers for extractors. They only use standard DOM APIs, so extractors
 * run unchanged on a live `document` (content script) or on a document parsed
 * with `DOMParser` (the extension's app page, tests).
 */

const HIDDEN_TAGS = new Set(['SCRIPT', 'STYLE', 'SVG', 'NOSCRIPT', 'TEMPLATE']);

/**
 * Visible text with whitespace collapsed. Adjacent elements are separated by
 * a space ("<b>2</b>bds" → "2 bds"), and script/style content is ignored.
 */
export function visibleText(node: Node | null | undefined): string {
  if (!node) return '';
  const parts: string[] = [];
  const walk = (current: Node) => {
    if (current.nodeType === 3) { parts.push(current.nodeValue ?? ''); return; }
    if (current.nodeType === 1 && HIDDEN_TAGS.has((current as Element).tagName.toUpperCase())) return;
    current.childNodes.forEach(walk);
  };
  walk(node);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/** The element itself (when it is one) followed by all its descendants, in document order. */
export function selfAndDescendants(root: ParentNode): Element[] {
  const all = [...root.querySelectorAll('*')];
  return root.nodeType === 1 ? [root as Element, ...all] : all;
}

/** Every object inside a parsed JSON value, depth first. */
export function* jsonObjects(value: unknown): Generator<Record<string, unknown>> {
  if (Array.isArray(value)) {
    for (const item of value) yield* jsonObjects(item);
  } else if (value && typeof value === 'object') {
    yield value as Record<string, unknown>;
    for (const item of Object.values(value)) if (item && typeof item === 'object') yield* jsonObjects(item);
  }
}

/** Parsed `<script type="…">` blocks; undecodable ones are counted. */
export function jsonScripts(root: ParentNode, type: string): { values: unknown[]; failures: number } {
  const values: unknown[] = [];
  let failures = 0;
  for (const script of root.querySelectorAll('script')) {
    if ((script.getAttribute('type') ?? '').toLowerCase() !== type) continue;
    try { values.push(JSON.parse(script.textContent ?? '')); } catch { failures++; }
  }
  return { values, failures };
}

/** First value that is neither null/undefined nor an empty string. */
export function first<T>(...values: T[]): Exclude<T, null | undefined> | null {
  for (const value of values) if (value != null && value !== '') return value as Exclude<T, null | undefined>;
  return null;
}

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A coordinate within ±limit, or null. */
export function coordinate(value: unknown, limit: number): number | null {
  if (value == null || value === '' || typeof value === 'boolean') return null;
  const number = Number(value);
  return Number.isFinite(number) && Math.abs(number) <= limit ? number : null;
}

const VERIFICATION_SELECTORS = '#px-captcha, [id^="px-captcha"], .g-recaptcha, iframe[src*="captcha"], iframe[src*="challenge"], #challenge-form, #cf-challenge-running';
const VERIFICATION_TEXT = /press\s*(?:&|and)\s*hold|verify\s+(?:that\s+)?you(?:'|’)?\s*(?:are|re)\s+(?:a\s+)?(?:human|not a robot)|are you a (?:robot|human)|access to this page has been denied|unusual (?:traffic|activity) from your|complete the (?:captcha|security check)/i;

/** A bot check, captcha, or access-denied page that a person can complete in the browser. */
export function isVerificationPage(root: ParentNode): boolean {
  return Boolean(root.querySelector(VERIFICATION_SELECTORS)) || VERIFICATION_TEXT.test(visibleText(root as unknown as Node));
}

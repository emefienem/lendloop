// Redacts values that must never be stored from error reports: they come
// from n8n and may echo request bodies, headers or provider responses.

const MAX_LENGTH = 300;

const REDACTIONS: [RegExp, string][] = [
  // Bearer / Basic credentials and our signature header values.
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [redacted]"],
  [/\bv1=[0-9a-f]{16,}/gi, "v1=[redacted]"],
  // JSON Web Tokens.
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, "[redacted-jwt]"],
  // Clerk-style keys.
  [/\b(sk|pk)_(live|test)_[A-Za-z0-9]+/g, "[redacted-key]"],
  // Long hex strings (secrets, signatures, tokens).
  [/\b[0-9a-f]{32,}\b/gi, "[redacted-hex]"],
  // Email addresses.
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[redacted-email]"],
];

// C0/C1 control characters except tab and newline.
const CONTROL_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

/** Safe-to-store version of an untrusted error message. */
export function sanitizeErrorMessage(raw: string): string {
  let text = raw.replace(CONTROL_CHARS, "").replace(/\s+/g, " ").trim();
  for (const [pattern, replacement] of REDACTIONS) {
    text = text.replace(pattern, replacement);
  }
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH - 1)}…` : text;
}

/** Short identifier-like values (workflow names, node names, modes). */
export function sanitizeLabel(raw: string, max = 100): string {
  return raw
    .replace(CONTROL_CHARS, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

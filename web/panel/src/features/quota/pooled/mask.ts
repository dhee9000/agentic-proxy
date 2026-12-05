/**
 * Privacy masking for the "Show emails" toggle: keeps enough of an email or
 * credential filename to tell rows apart while hiding the identity on stream.
 */

const DOT = '•••';

export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at <= 0) return maskToken(email);
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const tld = domain.lastIndexOf('.');
  const domainHead = tld > 0 ? domain.slice(0, tld) : domain;
  const domainTail = tld > 0 ? domain.slice(tld) : '';
  return `${local.slice(0, 1)}${DOT}@${domainHead.slice(0, 1)}${DOT}${domainTail}`;
}

function maskToken(value: string): string {
  if (value.length <= 2) return DOT;
  return `${value.slice(0, 2)}${DOT}`;
}

/** Masks a credential filename such as "codex-theo@gmail.com.json". */
export function maskFileName(name: string): string {
  const ext = name.lastIndexOf('.');
  const base = ext > 0 ? name.slice(0, ext) : name;
  const suffix = ext > 0 ? name.slice(ext) : '';
  if (base.includes('@')) {
    const dash = base.indexOf('-');
    const prefix = dash > 0 && dash < base.indexOf('@') ? base.slice(0, dash + 1) : '';
    return `${prefix}${maskEmail(base.slice(prefix.length))}${suffix}`;
  }
  return `${maskToken(base)}${suffix}`;
}

export function maskIdentity(value: string): string {
  if (!value) return value;
  if (value.includes('@')) return maskEmail(value);
  return maskFileName(value);
}

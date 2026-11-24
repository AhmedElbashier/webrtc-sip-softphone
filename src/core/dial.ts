/**
 * Turns what the user typed into a SIP target.
 *  "9196"            -> sip:9196@<domain>
 *  "+1 (555) 010-99" -> sip:+155501099@<domain>
 *  "1002@lab.local"  -> sip:1002@lab.local
 *  "sip:bob@x.org"   -> unchanged
 */
export function normalizeTarget(input: string, domain: string): string {
  const s = input.trim();
  if (!s) throw new Error("Enter a number or SIP address");

  if (/^sips?:/i.test(s) || s.includes("@")) {
    const uri = /^sips?:/i.test(s) ? s : `sip:${s}`;
    if (!/^sips?:[^@\s]+@[A-Za-z0-9.-]+(:\d{1,5})?$/i.test(uri)) throw new Error(`"${s}" is not a valid SIP address`);
    return uri;
  }

  const digits = s.replace(/[\s().-]/g, "");
  if (!/^\+?[0-9*#]+$/.test(digits)) throw new Error(`"${s}" contains characters that cannot be dialled`);
  return `sip:${digits}@${domain}`;
}

const DTMF = /^[0-9A-D*#,]+$/i;

/** RFC 4733 events plus "," (pause) as accepted by JsSIP's sendDTMF. */
export function isValidDtmf(tones: string): boolean {
  return DTMF.test(tones);
}

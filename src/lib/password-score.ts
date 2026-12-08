/** 0 = below 12 characters (not allowed), 1..4 = weak..strong. Cheap heuristic for the strength meter. */
export function passwordScore(pw: string): 0 | 1 | 2 | 3 | 4 {
  if (pw.length < 12) return 0;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  const repeats = /(.)\1{3,}/.test(pw) || /^(?:password|123456|qwerty)/i.test(pw);
  let s = 1 + (pw.length >= 16 ? 1 : 0) + (pw.length >= 20 ? 1 : 0) + (classes >= 3 ? 1 : 0);
  if (repeats) s -= 1;
  return Math.max(1, Math.min(4, s)) as 1 | 2 | 3 | 4;
}

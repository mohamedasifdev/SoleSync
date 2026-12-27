/**
 * Lets the update prompt and the connection message know, without opening a
 * database, that this browser has counters. Never used to decide anything
 * about money, stock or access.
 */
const HINT = "solesync.offline";
export type Hint = Record<string, { ready: boolean; pending: number }>;
export function readHint(): Hint {
  try {
    return JSON.parse(localStorage.getItem(HINT) ?? "{}") as Hint;
  } catch {
    return {};
  }
}
export function writeHint(key: string, value: Hint[string] | null) {
  try {
    const all = readHint();
    if (value) all[key] = value;
    else delete all[key];
    localStorage.setItem(HINT, JSON.stringify(all));
  } catch {}
}

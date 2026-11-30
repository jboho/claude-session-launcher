/** Longest launch-failure text shown in the toast; a terminal's stderr can run to many lines. */
export const LAUNCH_ERROR_MAX = 240;

/**
 * Toast text for a rejected `launch` call. Tauri rejects an `invoke` with the Rust
 * `Err(String)` as a plain string, so that string is the reason. Anything else (an Error, an
 * empty or missing value) falls back to the bare prefix rather than printing "undefined".
 * `prefix` is the toast's lead-in; the auto-mode critique button passes its own.
 */
export function launchFailureMessage(err: unknown, prefix = "Launch failed"): string {
  const raw = typeof err === "string" ? err : err instanceof Error ? err.message : "";
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return prefix;
  // Cut by whole characters, not UTF-16 units, so an emoji is never split in half.
  const chars = Array.from(text);
  const clipped = chars.length > LAUNCH_ERROR_MAX ? `${chars.slice(0, LAUNCH_ERROR_MAX - 1).join("")}…` : text;
  return `${prefix}: ${clipped}`;
}

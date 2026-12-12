// A private drag type: text fields accept only text types, so a dragged preset id can never
// land in the command or name field. WebKit starts a drag only when some data is set.
export const PRESET_DRAG_TYPE = "application/x-claude-launcher-preset";

/**
 * Whether the panel should cancel a drag so the webview does not act on it. Tauri's own drag
 * handler is off (tauri.conf.json), so WebKit would otherwise load a dropped file or link and
 * replace the panel UI. WebKit also loads a plain-text drag that parses as an http(s) URL, so any
 * drag that is not a preset drag is blocked, except text over a text field (which should still
 * accept the text, but never a file or link).
 */
export function shouldBlockDrop(types: readonly string[], overTextField: boolean): boolean {
  if (types.includes(PRESET_DRAG_TYPE)) return false;
  const isFileOrLink = types.includes("Files") || types.includes("text/uri-list");
  const isPlainText = types.includes("text/plain");
  return isFileOrLink || !(overTextField && isPlainText);
}

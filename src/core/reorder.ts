/** Move `fromId` into the slot `toId` occupies; the items in between shift by one. Returns a new array. */
export function moveId(ids: string[], fromId: string, toId: string): string[] {
  const out = [...ids];
  const from = out.indexOf(fromId);
  const to = out.indexOf(toId);
  if (from < 0 || to < 0 || from === to) return out;
  out.splice(from, 1);
  out.splice(to, 0, fromId);
  return out;
}

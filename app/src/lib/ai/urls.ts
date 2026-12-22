// Which addresses a network provider may use. Both return the exact base address, or null when the text is not acceptable.
/** A plain address on the learner's own network. Names other than localhost and *.local are refused: they could point anywhere. */
export function lanUrl(raw: string): string | null {
  const m = /^http:\/\/([a-z0-9.-]+)(?::(\d{1,5}))?(\/v1)?\/?$/i.exec(raw.trim());
  if (!m || (m[2] && Number(m[2]) > 65535)) return null;
  const h = m[1].toLowerCase(), ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)?.slice(1).map(Number);
  const ok = ip ? ip.every((n) => n <= 255) && (ip[0] === 10 || ip[0] === 127 || (ip[0] === 192 && ip[1] === 168) || (ip[0] === 172 && ip[1] >= 16 && ip[1] <= 31)) : h === "localhost" || /^[a-z0-9-]+\.local$/.test(h);
  return ok ? `http://${h}${m[2] ? `:${m[2]}` : ""}/v1` : null;
}
export function cloudUrl(raw: string): string | null {
  const m = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d{1,5})?(?:\/[a-z0-9._/-]*)?)$/i.exec(raw.trim());
  return m ? `https://${m[1].replace(/\/+$/, "")}` : null;
}

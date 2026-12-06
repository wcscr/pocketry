// XML 1.0 forbids most C0 controls and the noncharacters U+FFFE and U+FFFF.
// Also strip the discouraged C1 controls for export compatibility.
// eslint-disable-next-line no-control-regex
const XML_FORBIDDEN_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u0084\u0086-\u009F\uFFFE\uFFFF]/g;

export function sanitizeXmlText(value: string): string {
  const clean = value.replace(XML_FORBIDDEN_CHARS, "");
  // Keep complete UTF-16 surrogate pairs and discard unpaired surrogates.
  let result = "";
  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = clean.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        result += clean[i] + clean[i + 1];
        i++;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    result += clean[i];
  }
  return result;
}

export function escapeXml(value: string): string {
  return sanitizeXmlText(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, commas/semicolons, CRLF). */
export function parseCsv(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  // Spreadsheets in German/European locales export with semicolons.
  const delim = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim()));
}

export interface CalendarRow {
  topic: string;
  keyword: string | null;
  contentType: string | null;
  notes: string | null;
}

const HEADER_ALIASES: Record<keyof CalendarRow, string[]> = {
  topic: ["topic", "title", "thema", "titel"],
  keyword: ["keyword", "primary keyword", "focus keyword", "keyphrase"],
  contentType: ["content type", "content_type", "type", "format", "typ"],
  notes: ["notes", "brief", "notizen", "hinweise", "description"],
};

/**
 * Rows are imported in file order; that order is the writing order.
 * Columns other than these (e.g. a planned date) are ignored.
 */
export function parseCalendarCsv(text: string): CalendarRow[] {
  const rows = parseCsv(text.trim());
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (key: keyof CalendarRow) => header.findIndex((h) => HEADER_ALIASES[key].includes(h));
  const idx = { topic: col("topic"), keyword: col("keyword"), contentType: col("contentType"), notes: col("notes") };
  if (idx.topic < 0) return [];
  const get = (r: string[], i: number) => (i >= 0 && r[i]?.trim() ? r[i].trim() : null);
  return rows
    .slice(1)
    .map((r) => ({
      topic: get(r, idx.topic) ?? "",
      keyword: get(r, idx.keyword),
      contentType: get(r, idx.contentType),
      notes: get(r, idx.notes),
    }))
    .filter((r) => r.topic);
}

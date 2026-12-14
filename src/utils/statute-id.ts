/**
 * Statute ID resolution for Hungarian Law MCP.
 *
 * Resolves fuzzy document references (titles, IDs) to database document IDs.
 * Hungarian legislation identifier resolution.
 * Supports:
 * - Database IDs: "hu-law-2012-1-00-00", "act-cxii-2011-info-self-determination"
 * - Hungarian formal: "2012. évi I. törvény"
 * - English titles: "Privacy Act 1988"
 * - Fuzzy title substring match
 */

import type Database from '@ansvar/mcp-sqlite';

/**
 * Convert a Roman numeral string to an Arabic number.
 */
function romanToArabic(roman: string): number {
  const values: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let result = 0;
  const upper = roman.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    const current = values[upper[i]] ?? 0;
    const next = values[upper[i + 1]] ?? 0;
    result += current < next ? -current : current;
  }
  return result;
}

/**
 * Try to parse a Hungarian formal reference like "2012. évi I. törvény"
 * and convert it to the database ID format "hu-law-2012-1-00-00".
 */
function parseHungarianReference(input: string): string | null {
  const match = input.match(/(\d{4})\.\s*évi\s+([IVXLCDM]+)\.\s*törvény/i);
  if (!match) return null;
  const year = match[1];
  const lawNumber = romanToArabic(match[2]);
  return `hu-law-${year}-${lawNumber}-00-00`;
}

export interface DecreeCitationParts {
  number: string;
  year: string;
  issuer: string;
  section?: string;
}

const DECREE_MONTH = 'XII|XI|X|IX|VIII|VII|VI|V|IV|III|II|I';

/**
 * Parse a decree citation such as "23/2014. (VI. 30.) NGM rendelet 10. §"
 * or "465/2017. (XII. 28.) Korm. rendelet".
 * The date in parentheses is optional. A trailing paragraph pinpoint is ignored.
 */
export function parseDecreeCitation(input: string): DecreeCitationParts | null {
  const match = input.trim().match(new RegExp(
    `^(\\d{1,4})\\s*/\\s*(\\d{4})\\.` +
    `(?:\\s*\\(\\s*(?:${DECREE_MONTH})\\.\\s*\\d{1,2}\\.\\s*\\))?` +
    `\\s+([A-ZÁÉÍÓÖŐÚÜŰ][A-ZÁÉÍÓÖŐÚÜŰa-záéíóöőúüű0-9.]*` +
    `(?:\\s*[–-]\\s*[A-ZÁÉÍÓÖŐÚÜŰ][A-ZÁÉÍÓÖŐÚÜŰa-záéíóöőúüű0-9.]*)*)\\.?` +
    `\\s+(?:együttes\\s+)?rendelet(?:e)?` +
    `(?:\\s+(\\d+(?:/[A-Za-z]+)?)\\.\\s*§(?:\\s*\\([^)]*\\))?)?` +
    `\\s*$`,
    'i',
  ));
  if (!match) return null;

  const issuer = match[3].replace(/\.+$/g, '').trim();
  if (issuer.length < 2) return null;

  return {
    number: match[1],
    year: match[2],
    issuer,
    section: match[4],
  };
}

function resolveDecreeCitation(
  db: InstanceType<typeof Database>,
  input: string,
): string | null {
  const parsed = parseDecreeCitation(input);
  if (!parsed) return null;

  const numberYear = `%${parsed.number}/${parsed.year}.%`;
  const issuer = `%${parsed.issuer}%rendelet%`;
  const row = db.prepare(
    `SELECT id FROM legal_documents
     WHERE type = 'decree'
       AND (LOWER(short_name) LIKE LOWER(?) OR LOWER(title) LIKE LOWER(?))
       AND (LOWER(short_name) LIKE LOWER(?) OR LOWER(title) LIKE LOWER(?))
     LIMIT 1`,
  ).get(numberYear, numberYear, issuer, issuer) as { id: string } | undefined;

  return row?.id ?? null;
}

/**
 * Resolve a document identifier to a database document ID.
 * Supports:
 * - Direct ID match (e.g., "hu-law-2012-1-00-00")
 * - Hungarian formal format (e.g., "2012. évi I. törvény")
 * - Title match (e.g., "Privacy Act 1988", "Privacy Act")
 * - Short name/abbreviation match (e.g., "SOCI Act")
 * - Fuzzy title substring match
 */
export function resolveDocumentId(
  db: InstanceType<typeof Database>,
  input: string,
): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Direct ID match (exact)
  const directMatch = db.prepare(
    'SELECT id FROM legal_documents WHERE id = ?'
  ).get(trimmed) as { id: string } | undefined;
  if (directMatch) return directMatch.id;

  // Decree citation: "23/2014. (VI. 30.) NGM rendelet" or with "10. §"
  const decreeId = resolveDecreeCitation(db, trimmed);
  if (decreeId) return decreeId;

  // Hungarian formal format: "2012. évi I. törvény" → "hu-law-2012-1-00-00"
  const hungarianId = parseHungarianReference(trimmed);
  if (hungarianId) {
    const hunMatch = db.prepare(
      'SELECT id FROM legal_documents WHERE id = ?'
    ).get(hungarianId) as { id: string } | undefined;
    if (hunMatch) return hunMatch.id;
  }

  // hu-decree prefix match (issuer code is alphanumeric, e.g. hu-decree-2014-23-20-2x)
  if (trimmed.toLowerCase().startsWith('hu-decree-')) {
    const idMatch = trimmed.toLowerCase().match(/^(hu-decree-\d{4}-\d+-[0-9a-z]{2}-[0-9a-z]{2})/);
    if (idMatch) {
      const match = db.prepare(
        'SELECT id FROM legal_documents WHERE id = ?'
      ).get(idMatch[1]) as { id: string } | undefined;
      if (match) return match.id;
    }
  }

  // hu-law prefix match (strip trailing spaces/extra chars)
  if (trimmed.startsWith('hu-law-')) {
    const idMatch = trimmed.match(/^(hu-law-\d{4}-\d+-\d{2}-\d{2})/);
    if (idMatch) {
      const match = db.prepare(
        'SELECT id FROM legal_documents WHERE id = ?'
      ).get(idMatch[1]) as { id: string } | undefined;
      if (match) return match.id;
    }
  }

  // Title/short_name substring match
  const titleResult = db.prepare(
    "SELECT id FROM legal_documents WHERE title LIKE ? OR short_name LIKE ? OR title_en LIKE ? LIMIT 1"
  ).get(`%${trimmed}%`, `%${trimmed}%`, `%${trimmed}%`) as { id: string } | undefined;
  if (titleResult) return titleResult.id;

  // Case-insensitive fallback
  const lowerResult = db.prepare(
    "SELECT id FROM legal_documents WHERE LOWER(title) LIKE LOWER(?) OR LOWER(short_name) LIKE LOWER(?) OR LOWER(title_en) LIKE LOWER(?) LIMIT 1"
  ).get(`%${trimmed}%`, `%${trimmed}%`, `%${trimmed}%`) as { id: string } | undefined;
  if (lowerResult) return lowerResult.id;

  return null;
}

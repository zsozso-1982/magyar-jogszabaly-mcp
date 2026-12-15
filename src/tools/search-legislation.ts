/**
 * search_legislation — Full-text search across Hungarian statute provisions.
 */

import type Database from '@ansvar/mcp-sqlite';
import { buildFtsQueryVariants, buildLikePattern, sanitizeFtsInput } from '../utils/fts-query.js';
import { normalizeAsOfDate } from '../utils/as-of-date.js';
import { resolveDocumentId } from '../utils/statute-id.js';
import { generateResponseMetadata, type ToolResponse } from '../utils/metadata.js';

export interface SearchLegislationInput {
  query: string;
  document_id?: string;
  status?: string;
  as_of_date?: string;
  limit?: number;
}

export interface SearchLegislationResult {
  document_id: string;
  document_title: string;
  provision_ref: string;
  chapter: string | null;
  section: string;
  title: string | null;
  snippet: string;
  relevance: number;
}

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

export async function searchLegislation(
  db: InstanceType<typeof Database>,
  input: SearchLegislationInput,
): Promise<ToolResponse<SearchLegislationResult[]>> {
  if (!input.query || input.query.trim().length === 0) {
    return { results: [], _metadata: generateResponseMetadata(db) };
  }

  const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  // Fetch extra rows to account for deduplication
  const fetchLimit = limit * 2;
  const sanitized = sanitizeFtsInput(input.query);
  const queryVariants = buildFtsQueryVariants(sanitized);
  const likePattern = buildLikePattern(sanitized);

  // Resolve document_id from title if provided (same resolution as get_provision)
  let resolvedDocId: string | undefined;
  if (input.document_id) {
    const resolved = resolveDocumentId(db, input.document_id);
    resolvedDocId = resolved ?? undefined;
    if (!resolved) {
      return {
        results: [],
        _metadata: {
          ...generateResponseMetadata(db),
          note: `No document found matching "${input.document_id}"`,
        },
      };
    }
  }

  // Title/short_name hits first: decree and act titles are not in provisions_fts,
  // so a query that matches only the document title would otherwise miss the act itself.
  const titleHits = searchByDocumentTitle(db, {
    likePattern,
    resolvedDocId,
    status: input.status,
    fetchLimit,
  });

  let queryStrategy = 'none';
  for (const ftsQuery of queryVariants) {
    let sql = `
      SELECT
        lp.document_id,
        ld.title as document_title,
        lp.provision_ref,
        lp.chapter,
        lp.section,
        lp.title,
        snippet(provisions_fts, 0, '>>>', '<<<', '...', 32) as snippet,
        bm25(provisions_fts) as relevance
      FROM provisions_fts
      JOIN legal_provisions lp ON lp.id = provisions_fts.rowid
      JOIN legal_documents ld ON ld.id = lp.document_id
      WHERE provisions_fts MATCH ?
    `;
    const params: (string | number)[] = [ftsQuery];

    if (resolvedDocId) {
      sql += ' AND lp.document_id = ?';
      params.push(resolvedDocId);
    }

    if (input.status) {
      sql += ' AND ld.status = ?';
      params.push(input.status);
    }

    sql += ' ORDER BY relevance LIMIT ?';
    params.push(fetchLimit);

    try {
      const rows = db.prepare(sql).all(...params) as SearchLegislationResult[];
      // Only stop when FTS itself hit — title matches must not short-circuit
      // remaining AND/OR/prefix variants that may fill the result set.
      if (rows.length > 0) {
        queryStrategy = ftsQuery === queryVariants[0] ? 'exact' : 'fallback';
        const merged = deduplicateResults([...titleHits, ...rows], limit);
        return {
          results: merged,
          _metadata: {
            ...generateResponseMetadata(db),
            ...(titleHits.length > 0
              ? { query_strategy: 'title_match' }
              : queryStrategy === 'fallback'
                ? { query_strategy: 'broadened' }
                : {}),
          },
        };
      }
    } catch {
      // FTS query syntax error — try next variant
      continue;
    }
  }

  if (titleHits.length > 0) {
    return {
      results: deduplicateResults(titleHits, limit),
      _metadata: {
        ...generateResponseMetadata(db),
        query_strategy: 'title_match',
      },
    };
  }

  // LIKE fallback — final tier when FTS5 returns no results
  {
    let likeSql = `
      SELECT
        lp.document_id,
        ld.title as document_title,
        lp.provision_ref,
        lp.chapter,
        lp.section,
        lp.title,
        substr(lp.content, 1, 200) as snippet,
        0 as relevance
      FROM legal_provisions lp
      JOIN legal_documents ld ON ld.id = lp.document_id
      WHERE lp.content LIKE ?
    `;
    const likeParams: (string | number)[] = [likePattern];

    if (resolvedDocId) {
      likeSql += ' AND lp.document_id = ?';
      likeParams.push(resolvedDocId);
    }

    if (input.status) {
      likeSql += ' AND ld.status = ?';
      likeParams.push(input.status);
    }

    likeSql += ' LIMIT ?';
    likeParams.push(fetchLimit);

    try {
      const rows = db.prepare(likeSql).all(...likeParams) as SearchLegislationResult[];
      if (rows.length > 0) {
        return {
          results: deduplicateResults(rows, limit),
          _metadata: {
            ...generateResponseMetadata(db),
            query_strategy: 'like_fallback',
          },
        };
      }
    } catch {
      // LIKE query failed
    }
  }

  return { results: [], _metadata: generateResponseMetadata(db) };
}

/**
 * Match legal_documents.title / short_name / description, then return a few
 * provisions from each hit so title-only queries still surface the act.
 */
function searchByDocumentTitle(
  db: InstanceType<typeof Database>,
  opts: {
    likePattern: string;
    resolvedDocId?: string;
    status?: string;
    fetchLimit: number;
  },
): SearchLegislationResult[] {
  try {
    let docSql = `
      SELECT id, title, description
      FROM legal_documents
      WHERE (title LIKE ? OR IFNULL(short_name, '') LIKE ? OR IFNULL(description, '') LIKE ?)
    `;
    const docParams: (string | number)[] = [
      opts.likePattern,
      opts.likePattern,
      opts.likePattern,
    ];

    if (opts.resolvedDocId) {
      docSql += ' AND id = ?';
      docParams.push(opts.resolvedDocId);
    }
    if (opts.status) {
      docSql += ' AND status = ?';
      docParams.push(opts.status);
    }

    docSql += ' LIMIT ?';
    docParams.push(Math.min(opts.fetchLimit, 20));

    const docs = db.prepare(docSql).all(...docParams) as Array<{
      id: string;
      title: string;
      description: string | null;
    }>;
    if (docs.length === 0) return [];

    const provisionSql = db.prepare(`
      SELECT
        document_id,
        provision_ref,
        chapter,
        section,
        title,
        substr(content, 1, 240) as snippet
      FROM legal_provisions
      WHERE document_id = ?
      ORDER BY
        CASE
          WHEN section GLOB '[0-9]*' THEN CAST(section AS INTEGER)
          ELSE 9999
        END,
        provision_ref
      LIMIT 3
    `);

    const rows: SearchLegislationResult[] = [];
    for (const doc of docs) {
      const provisions = provisionSql.all(doc.id) as Array<{
        document_id: string;
        provision_ref: string;
        chapter: string | null;
        section: string;
        title: string | null;
        snippet: string;
      }>;
      for (const prov of provisions) {
        rows.push({
          document_id: prov.document_id,
          document_title: doc.title,
          provision_ref: prov.provision_ref,
          chapter: prov.chapter,
          section: prov.section,
          title: prov.title,
          snippet: prov.snippet || doc.description || doc.title,
          // Stronger than typical bm25 magnitudes so title hits lead the list.
          relevance: -1000,
        });
      }
    }
    return rows;
  } catch {
    return [];
  }
}

/**
 * Deduplicate search results by document_title + provision_ref.
 * Duplicate document IDs (numeric vs slug) cause the same provision to appear twice.
 * Keeps the first (highest-ranked) occurrence.
 */
function deduplicateResults(
  rows: SearchLegislationResult[],
  limit: number,
): SearchLegislationResult[] {
  const seen = new Set<string>();
  const deduped: SearchLegislationResult[] = [];
  for (const row of rows) {
    const key = `${row.document_title}::${row.provision_ref}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(row);
    if (deduped.length >= limit) break;
  }
  return deduped;
}

import { afterEach, describe, expect, it } from 'vitest';
import Database from '@ansvar/mcp-sqlite';

import {
  DB_ENV_VAR,
  PACKAGE_NAME,
  REPOSITORY_URL,
  SERVER_LABEL,
  SERVER_NAME,
  SERVER_VERSION,
} from '../../src/constants.js';
import { normalizeAsOfDate } from '../../src/utils/as-of-date.js';
import { sanitizeFtsInput, buildFtsQueryVariants } from '../../src/utils/fts-query.js';
import { generateResponseMetadata } from '../../src/utils/metadata.js';
import { resolveDocumentId } from '../../src/utils/statute-id.js';
import { detectCapabilities, readDbMetadata, upgradeMessage } from '../../src/capabilities.js';
import { createTestDb } from '../helpers/test-db.js';

const opened: InstanceType<typeof Database>[] = [];

function trackDb(db: InstanceType<typeof Database>): InstanceType<typeof Database> {
  opened.push(db);
  return db;
}

afterEach(() => {
  while (opened.length > 0) {
    const db = opened.pop();
    db?.close();
  }
});

describe('constants', () => {
  it('exports expected server/package identifiers', () => {
    expect(SERVER_NAME).toBe('hungarian-law-mcp');
    expect(SERVER_VERSION).toBe('1.0.0');
    expect(SERVER_LABEL).toBe('Hungarian Law MCP');
    expect(PACKAGE_NAME).toBe('@ansvar/hungarian-law-mcp');
    expect(REPOSITORY_URL).toContain('Hungarian-law-mcp');
    expect(DB_ENV_VAR).toBe('HUNGARIAN_LAW_DB_PATH');
  });
});

describe('normalizeAsOfDate', () => {
  it('normalizes and validates date input', () => {
    expect(normalizeAsOfDate()).toBeNull();
    expect(normalizeAsOfDate('')).toBeNull();
    expect(normalizeAsOfDate('   ')).toBeNull();
    expect(normalizeAsOfDate('2026-02-21')).toBe('2026-02-21');
    expect(normalizeAsOfDate('2026-02-21T12:34:56Z')).toBe('2026-02-21');
    expect(normalizeAsOfDate('not a date')).toBeNull();
  });
});

describe('fts-query helpers', () => {
  it('sanitizes FTS input', () => {
    expect(sanitizeFtsInput(` "GDPR" (Article) 6* `)).toBe('GDPR Article 6*');
  });

  it('preserves trailing wildcard for prefix search', () => {
    expect(sanitizeFtsInput('control*')).toBe('control*');
    expect(sanitizeFtsInput('a*b')).toBe('a b');
  });

  it('builds query variants', () => {
    expect(buildFtsQueryVariants('')).toEqual([]);
    expect(buildFtsQueryVariants('x')).toEqual(['x']);
    expect(buildFtsQueryVariants('adat')).toEqual(['adat', 'adat*']);
    expect(buildFtsQueryVariants('személyes adat')).toEqual([
      '"személyes adat"',
      'személyes AND adat',
      'személyes AND adat*',
      'személy* AND adat',
      'személyes OR adat',
    ]);
  });
});

describe('generateResponseMetadata', () => {
  it('includes freshness when db_metadata is available', () => {
    const db = trackDb(createTestDb({ withMetadataTable: true }));
    const metadata = generateResponseMetadata(db);
    expect(metadata.jurisdiction).toBe('HU');
    expect(metadata.data_source).toContain('njt.hu');
    expect(metadata.freshness).toBe('2026-02-21T00:00:00Z');
  });

  it('handles missing metadata table gracefully', () => {
    const db = trackDb(createTestDb({ withMetadataTable: false }));
    const metadata = generateResponseMetadata(db);
    expect(metadata.freshness).toBeUndefined();
  });
});

describe('resolveDocumentId', () => {
  it('resolves by direct id, title/short_name, lower fallback, and null cases', () => {
    const db = trackDb(createTestDb());

    expect(resolveDocumentId(db, '   ')).toBeNull();
    expect(resolveDocumentId(db, 'doc-inforce')).toBe('doc-inforce');
    expect(resolveDocumentId(db, 'In Force Act EN')).toBe('doc-inforce');
    expect(resolveDocumentId(db, 'IFA')).toBe('doc-inforce');

    db.pragma('case_sensitive_like = ON');
    db.prepare("UPDATE legal_documents SET title = 'MIXEDCASE ACT' WHERE id = 'doc-inforce'").run();
    expect(resolveDocumentId(db, 'mixedcase act')).toBe('doc-inforce');

    expect(resolveDocumentId(db, 'non-existent statute')).toBeNull();
  });

  it('resolves a decree citation and its database id without matching a statute', () => {
    const db = trackDb(createTestDb());
    db.prepare(`
      INSERT INTO legal_documents (
        id, type, title, title_en, short_name, status, issued_date, in_force_date, url, description
      ) VALUES (
        'hu-decree-2014-23-20-2x', 'decree',
        '23/2014. (VI. 30.) NGM rendelet a számla és a nyugta adóigazgatási azonosításáról',
        NULL, '23/2014. (VI. 30.) NGM rendelet', 'in_force',
        '2014-06-30', '2014-07-01', 'https://njt.hu/jogszabaly/2014-23-20-2X', 'számla'
      )
    `).run();

    expect(resolveDocumentId(db, '23/2014. (VI. 30.) NGM rendelet')).toBe('hu-decree-2014-23-20-2x');
    expect(resolveDocumentId(db, '23/2014. (VI. 30.) NGM rendelet 10. §')).toBe('hu-decree-2014-23-20-2x');
    expect(resolveDocumentId(db, 'hu-decree-2014-23-20-2x')).toBe('hu-decree-2014-23-20-2x');
    expect(resolveDocumentId(db, '2012. évi I. törvény')).toBeNull();
  });

  it('does not resolve 8/2025 to 38/2025', () => {
    const db = trackDb(createTestDb());
    const insert = db.prepare(`
      INSERT INTO legal_documents (
        id, type, title, title_en, short_name, status, issued_date, in_force_date, url, description
      ) VALUES (?, 'decree', ?, NULL, ?, 'in_force', '2025-01-01', '2025-01-01', ?, 'adó')
    `);
    insert.run(
      'hu-decree-2025-38-20-2x',
      '38/2025. (XII. 19.) NGM rendelet a globális minimum-adószintet biztosító kiegészítő adók megállapításával kapcsolatos adómentességek részletes szabályairól',
      '38/2025. (XII. 19.) NGM rendelet',
      'https://njt.hu/jogszabaly/2025-38-20-2X',
    );
    insert.run(
      'hu-decree-2025-8-20-2x',
      '8/2025. (III. 31.) NGM rendelet az e-pénztárgépek forgalmazásáról, üzemeltetéséről, valamint az e-pénztárgépek és az e-nyugta kiállításának követelményeiről',
      '8/2025. (III. 31.) NGM rendelet',
      'https://njt.hu/jogszabaly/2025-8-20-2X',
    );

    expect(resolveDocumentId(db, '8/2025. (III. 31.) NGM rendelet')).toBe('hu-decree-2025-8-20-2x');
    expect(resolveDocumentId(db, '8/2025. (III. 31.) NGM rendelet 10. §')).toBe('hu-decree-2025-8-20-2x');
    expect(resolveDocumentId(db, '38/2025. (XII. 19.) NGM rendelet')).toBe('hu-decree-2025-38-20-2x');
  });
});

describe('capabilities', () => {
  it('detects available capabilities by table presence', () => {
    const db = trackDb(createTestDb({ withEuTables: true }));
    const caps = detectCapabilities(db);
    expect(caps.has('core_legislation')).toBe(true);
    expect(caps.has('eu_references')).toBe(true);
    expect(caps.has('case_law')).toBe(false);
    expect(caps.has('preparatory_works')).toBe(false);
  });

  it('reads db metadata and falls back when metadata table is missing', () => {
    const withMeta = trackDb(createTestDb({ withMetadataTable: true }));
    const withMetaInfo = readDbMetadata(withMeta);
    expect(withMetaInfo.tier).toBe('free');
    expect(withMetaInfo.schema_version).toBe('1.0');
    expect(withMetaInfo.built_at).toBe('2026-02-21T00:00:00Z');
    expect(withMetaInfo.builder).toBe('test-suite');

    const withoutMeta = trackDb(createTestDb({ withMetadataTable: false }));
    const withoutMetaInfo = readDbMetadata(withoutMeta);
    expect(withoutMetaInfo.tier).toBe('free');
    expect(withoutMetaInfo.schema_version).toBe('1.0');
    expect(withoutMetaInfo.built_at).toBeUndefined();
    expect(withoutMetaInfo.builder).toBeUndefined();
  });

  it('formats upgrade messages', () => {
    expect(upgradeMessage('eu_references')).toContain('"eu_references"');
    expect(upgradeMessage('eu_references')).toContain('professional-tier');
  });
});

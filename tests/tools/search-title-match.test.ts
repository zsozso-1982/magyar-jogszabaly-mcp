import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import Database from '@ansvar/mcp-sqlite';
import { searchLegislation } from '../../src/tools/search-legislation.js';
import { getProvision } from '../../src/tools/get-provision.js';

describe('searchLegislation title match for minimum-wage decree', () => {
  let db: InstanceType<typeof Database>;

  beforeAll(() => {
    db = new Database(':memory:');
    db.exec(`
      CREATE TABLE legal_documents (
        id TEXT PRIMARY KEY,
        type TEXT,
        title TEXT NOT NULL,
        title_en TEXT,
        short_name TEXT,
        status TEXT NOT NULL,
        issued_date TEXT,
        in_force_date TEXT,
        url TEXT,
        description TEXT
      );
      CREATE TABLE legal_provisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_id TEXT NOT NULL,
        provision_ref TEXT NOT NULL,
        chapter TEXT,
        section TEXT NOT NULL,
        title TEXT,
        content TEXT NOT NULL,
        metadata TEXT
      );
      CREATE VIRTUAL TABLE provisions_fts USING fts5(
        content, title,
        content='legal_provisions',
        content_rowid='id',
        tokenize='unicode61'
      );
      CREATE TRIGGER provisions_ai AFTER INSERT ON legal_provisions BEGIN
        INSERT INTO provisions_fts(rowid, content, title)
        VALUES (new.id, new.content, new.title);
      END;
      CREATE TABLE db_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO db_metadata (key, value) VALUES ('schema_version', '1.0');
    `);

    db.prepare(`
      INSERT INTO legal_documents
        (id, type, title, short_name, status, issued_date, in_force_date, url, description)
      VALUES (?, 'decree', ?, ?, 'in_force', '2025-12-23', '2026-01-01', ?, ?)
    `).run(
      'hu-decree-2025-426-20-22',
      '426/2025. (XII. 23.) Korm. rendelet a kötelező legkisebb munkabér (minimálbér) és a garantált bérminimum megállapításáról',
      '426/2025. (XII. 23.) Korm. rendelet',
      'https://njt.hu/jogszabaly/2025-426-20-22',
      'A 2026. évre hatályos minimálbér és garantált bérminimum.',
    );

    // Referring statute mentions the decree title, but is not the decree itself.
    db.prepare(`
      INSERT INTO legal_documents
        (id, type, title, short_name, status, issued_date, in_force_date, url, description)
      VALUES (?, 'statute', ?, ?, 'in_force', '2012-01-01', '2012-07-01', ?, ?)
    `).run(
      'hu-law-2012-1-00-00',
      '2012. évi I. törvény a munka törvénykönyvéről',
      'Mt.',
      'https://njt.hu/jogszabaly/2012-1-00-00',
      null,
    );

    db.prepare(`
      INSERT INTO legal_provisions (document_id, provision_ref, chapter, section, title, content)
      VALUES (?, 's2', NULL, '2', '2. §', ?)
    `).run(
      'hu-decree-2025-426-20-22',
      '2. § (1) A teljes munkaidőben foglalkoztatott munkavállaló részére megállapított alapbér kötelező legkisebb összege (minimálbér) 2026. január 1-jétől havibér alkalmazása esetén 322 800 forint. (2) A garantált bérminimum 373 200 forint.',
    );

    db.prepare(`
      INSERT INTO legal_provisions (document_id, provision_ref, chapter, section, title, content)
      VALUES (?, 's153', NULL, '153', '153. §', ?)
    `).run(
      'hu-law-2012-1-00-00',
      '153. § A kötelező legkisebb munkabér (minimálbér) és a garantált bérminimum megállapításáról külön jogszabály rendelkezik.',
    );
  });

  afterAll(() => {
    db.close();
  });

  it('returns the decree itself when searching by its official title', async () => {
    const result = await searchLegislation(db, {
      query: 'kötelező legkisebb munkabér (minimálbér) és a garantált bérminimum megállapításáról',
    });

    expect(result.results.length).toBeGreaterThanOrEqual(1);
    expect(result.results.some((r) => r.document_id === 'hu-decree-2025-426-20-22')).toBe(true);
    expect(result.results[0]?.document_id).toBe('hu-decree-2025-426-20-22');
  });

  it('retrieves the HUF amounts via get_provision', async () => {
    const result = await getProvision(db, {
      document_id: '426/2025. (XII. 23.) Korm. rendelet',
      section: '2',
    });

    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.content).toContain('322 800');
    expect(result.results[0]?.content).toContain('373 200');
  });

  it('keeps trying FTS variants when only the title matches the exact phrase', async () => {
    // Title contains both words as a phrase; provision content has them non-adjacent
    // so exact-phrase FTS misses while AND still hits the referring statute.
    db.prepare(`
      INSERT INTO legal_documents
        (id, type, title, short_name, status, issued_date, in_force_date, url, description)
      VALUES (?, 'statute', ?, ?, 'in_force', '2011-01-01', '2011-01-01', ?, null)
    `).run(
      'hu-law-title-only',
      'Törvény a személyes védelméről',
      'TitleOnly',
      'https://example.test/title-only',
    );
    db.prepare(`
      INSERT INTO legal_provisions (document_id, provision_ref, chapter, section, title, content)
      VALUES (?, 's1', NULL, '1', '1. §', ?)
    `).run('hu-law-title-only', '1. § Bevezető rendelkezések a törvény hatályáról.');

    db.prepare(`
      INSERT INTO legal_provisions (document_id, provision_ref, chapter, section, title, content)
      VALUES (?, 's10', NULL, '10', '10. §', ?)
    `).run(
      'hu-law-2012-1-00-00',
      '10. § A személyes adatok védelméről szóló szabályok a munkaviszonyban is irányadók.',
    );

    const result = await searchLegislation(db, {
      query: 'személyes védelméről',
      limit: 10,
    });

    expect(result.results.some((r) => r.document_id === 'hu-law-title-only')).toBe(true);
    expect(result.results.some((r) => r.document_id === 'hu-law-2012-1-00-00' && r.provision_ref === 's10')).toBe(true);
  });
});

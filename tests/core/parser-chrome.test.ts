import { describe, expect, it } from 'vitest';
import { parseHungarianHtml } from '../../scripts/lib/parser.js';

const html = `
<span class="jhId" id="SZ1"></span><div class="szakasz"></div>
<span class="jhId" id="SZ1@BE0"></span><div class="bekezdesNyito"><p><span class="szakasz-jel">1. §</span> A munkába járás költségét meg kell téríteni.</p></div>
<div class="clbo"></div>
<div id="navigation_panel">Változott rendelkezések Süti beállítások</div>
<script>var njtConfig = { google: "Google Analytics" }; var njtTranslate = {};</script>
`;

describe('parseHungarianHtml', () => {
  it('does not append the NJT footer to the last section', () => {
    const parsed = parseHungarianHtml(html, {
      id: 'hu-decree-test',
      title: 'Teszt rendelet',
      status: 'in_force',
      url: 'https://njt.hu/jogszabaly/test',
      documentType: 'decree',
    });

    expect(parsed.provisions).toHaveLength(1);
    expect(parsed.provisions[0].content).toContain('munkába járás');
    expect(parsed.provisions[0].content).not.toContain('Süti');
    expect(parsed.provisions[0].content).not.toContain('njtConfig');
    expect(parsed.provisions[0].content).not.toContain('Google Analytics');
  });
});

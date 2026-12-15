# Magyar Jogszabály MCP Szerver

**A Magyar Közlöny alternatívája az AI korszakban.**

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)

Kérdezd le **4 326 magyar jogszabályt** — a Ptk.-tól és Mt.-től a GDPR végrehajtási törvényig és a Btk.-ig — közvetlenül Claude-ból, Cursor-ból vagy bármely MCP-kompatibilis kliensből.

Ha jogi technológiát építesz, megfelelőségi eszközöket fejlesztesz, vagy magyar jogi kutatást végzel, ez a hitelesített referencia-adatbázisod.

Az [Ansvar Systems](https://ansvar.eu) Hungarian Law MCP szerverére épül — kiegészítve magyar citation parserrel, EU mapping-ekkel és KKV jogi skill rendszerrel.

---

## Gyors Indulás

### Távoli használat (telepítés nélkül)

**Élő endpoint (Alpoknet):** `https://jog.alpoknet.hu/mcp`  
**Referencia / nip.io:** `https://law.49-13-169-95.nip.io/mcp`

| Kliens | Csatlakozás |
|--------|-------------|
| **ChatGPT (web)** | Plugins → **+** → Add custom MCP server → URL `https://jog.alpoknet.hu/mcp` → **No authentication** / Nincs hitelesítés |
| **Claude.ai** | Settings > Connectors > Add Integration → URL + Bearer (`MCP_API_KEY`) |
| **Claude Code** | `claude mcp add magyar-jogszabaly --transport http https://jog.alpoknet.hu/mcp` |
| **Claude Desktop** | Lásd a konfigurációt lent |

**Claude Desktop** — add hozzá a `claude_desktop_config.json`-hoz (Bearer: Coolify `MCP_API_KEY`):

```json
{
  "mcpServers": {
    "magyar-jogszabaly": {
      "type": "url",
      "url": "https://jog.alpoknet.hu/mcp"
    }
  }
}
```

**Cursor / VS Code:**

```json
{
  "mcp.servers": {
    "magyar-jogszabaly": {
      "type": "http",
      "url": "https://jog.alpoknet.hu/mcp"
    }
  }
}
```

### ChatGPT custom MCP (auth nélkül)

A ChatGPT web csak **OAuth** vagy **No authentication** módot támogat (statikus Bearer headert nem). A szerver opt-in nyilvános módban fogad kulcs nélküli kéréseket, IP-alapú rate limittel:

1. Coolify-ban állítsd be: `MCP_PUBLIC_ACCESS=true` (és tartsd meg a meglévő `MCP_API_KEY`-t a Claude / Grok Bot kliensekhez).
2. Redeploy.
3. ChatGPT → Plugins → **+** → Add custom MCP server  
   - **URL:** `https://jog.alpoknet.hu/mcp`  
   - **Authentication:** No authentication / Nincs hitelesítés

A `initialize` és `tools/list` hívások is működnek kulcs nélkül. Hibás Bearer → 401; túl sok nyilvános kérés ugyanarról az IP-ről → 429 + `Retry-After`.

### Coolify környezeti változók

| Változó | Alapérték | Jelentés |
|---------|-----------|----------|
| `MCP_API_KEY` | *(nincs)* | `Authorization: Bearer <kulcs>` — Claude / Grok Bot / mcp-remote |
| `MCP_PUBLIC_ACCESS` | `false` | `true` = kulcs nélküli hozzáférés (ChatGPT) |
| `MCP_RATE_LIMIT_PER_MINUTE` | `60` | Nyilvános kérések / IP / perc |
| `MCP_RATE_LIMIT_PER_DAY` | `1000` | Nyilvános kérések / IP / nap |
| `BASE_URL` | — | pl. `https://jog.alpoknet.hu` |

Érvényes Bearer kulccsal érkező kérések **nem** számítanak bele a nyilvános rate limitbe.

---

## Példa kérdések

Csatlakozás után egyszerűen kérdezz természetes nyelven:

- *"Keresés 'adatvédelem' — milyen kötelezettségeket állapít meg a GDPR végrehajtási törvény?"*
- *"Hatályban van-e a Büntető Törvénykönyv 370. §-a?"*
- *"Hány nap szabadság jár egy 42 éves munkavállalónak?"*
- *"Melyik uniós irányelvet ültette át a Ptk. fogyasztóvédelmi fejezete?"*
- *"Ellenőrizd a hivatkozást: 2012. évi I. törvény 116. §"*
- *"Milyen engedély kell kávézó nyitásához?"*
- *"A partnerem 3 hónapja nem fizet, mit tegyek?"*

---

## Mit tartalmaz

| Kategória | Szám | Részletek |
|-----------|------|-----------|
| **Jogszabályok** | 4 326 | Teljes magyar joganyag az njt.hu-ról |
| **Rendelkezések** | 130 220 | Teljes szöveges keresés FTS5-tel |
| **EU kereszthivatkozások** | 109 | Irányelvek és rendeletek kapcsolva a magyar transzpozíciókhoz |
| **Adatbázis méret** | 282 MB | Optimalizált SQLite |
| **Frissítés** | Napi | Automatikus ellenőrzés az njt.hu-ról |

**Kizárólag hitelesített adat** — minden hivatkozás az njt.hu és Magyar Közlöny hivatalos forrásaiból. Nulla LLM-generált tartalom.

---

## Elérhető eszközök (13)

### Alap jogi kutatási eszközök (8)

| Eszköz | Leírás |
|--------|--------|
| `search_legislation` | FTS5 teljes szöveges keresés 130 220 rendelkezésben BM25 rangsorolással |
| `get_provision` | Konkrét rendelkezés lekérése jogszabály azonosító + szakaszszám alapján |
| `validate_citation` | Hivatkozás validálása az adatbázisban — magyar formátum támogatás (`"2012. évi I. törvény 116. §"`) |
| `build_legal_stance` | Hivatkozások aggregálása több jogszabályból egy jogi témához |
| `format_citation` | Hivatkozások formázása magyar konvenciók szerint (teljes/rövid/pinpoint) |
| `check_currency` | Jogszabály hatályosságának ellenőrzése (hatályos/módosított/hatályon kívül) |
| `list_sources` | Elérhető jogszabályok listája metaadatokkal |
| `about` | Szerver információk, adatbázis statisztikák |

### EU jog integrációs eszközök (5)

| Eszköz | Leírás |
|--------|--------|
| `get_eu_basis` | EU irányelvek/rendeletek lekérése, amelyek egy magyar jogszabály alapját képezik |
| `get_hungarian_implementations` | Magyar jogszabályok keresése, amelyek egy adott EU aktust implementálnak |
| `search_eu_implementations` | EU dokumentumok keresése magyar implementációs számokkal |
| `get_provision_eu_basis` | EU jogi hivatkozások egy konkrét rendelkezéshez |
| `validate_eu_compliance` | Magyar jogszabályok EU irányelveknek való megfelelőségének ellenőrzése |

---

## KKV Jogi Skill Könyvtár

Ez az MCP szerver a **[KKV Jogi Csapat](https://github.com/gergototh1/kkv-jogi-csapat)** skill rendszerrel együtt használható — 11 Claude Code skill, amely a magyar KKV-k leggyakoribb jogi kérdéseire ad választ.

### Hogyan működik

```
Felhasználó kérdése
  → kkv-jogi-router (routing 10 szakterületre)
    → Specializált skill (pl. kkv-munkajog)
      → MCP tool hívások (get_provision, check_currency, validate_citation)
        → Pontos jogszabályszöveg az adatbázisból
          → Strukturált válasz (kockázatszint + teendők + disclaimer)
```

### Elérhető skillek

| Skill | Terület |
|-------|---------|
| **kkv-jogi-router** | Orchestrátor — automatikus routing a megfelelő skill-hez |
| **kkv-munkajog** | Munkaszerződés, felmondás, szabadság, túlóra, home office (Mt.) |
| **kkv-ado** | ÁFA, TAO, KIVA, KATA, számlázás, adóellenőrzés (Art. + ÁFA tv.) |
| **kkv-gdpr** | Adatkezelési tájékoztató, DPIA, incidens, cookie (Infotv. + GDPR) |
| **kkv-szerzodes** | ÁSZF audit, szavatosság, NDA, freelancer szerződés (Ptk.) |
| **kkv-cegjog** | Kft./Bt. alapítás, taggyűlés, törzstőke, EV→Kft. átmenet (Ctv.) |
| **kkv-fogyasztovedelmi** | Webshop, elállási jog, jótállás, marketplace (Fgytv.) |
| **kkv-koveteleskezeles** | Fizetési meghagyás, végrehajtás, késedelmi kamat (Fmhtv. + Vht.) |
| **kkv-szellemi-tulajdon** | Védjegy, szerzői jog, szoftver IP, domain viták (Szjt. + Vt.) |
| **kkv-ingatlan** | Székhelyszolgáltatás, bérleti szerződés, telephely (Ptk. + Ctv.) |
| **kkv-engedelyek** | Működési engedély, vendéglátás, NTAK, HACCP (Kertv.) |

**Telepítés:** [github.com/gergototh1/kkv-jogi-csapat](https://github.com/gergototh1/kkv-jogi-csapat)

---

## Könyvelői és adózási rendeletek

A törvénykorpusz mellett a seed tartalmaz egy válogatott, hatályos **rendelet** készletet könyvelőknek és adógyakorlatnak. A lista a `data/decrees-accounting.json` fájlban van: `njt_id`, hivatkozás, cím és indoklás. Az njt.hu (élő felület: njt.jog.gov.hu) 2026-12-14-i hatályos állapota a forrás.

A készlet a számviteli és adózási rendeletek mellett a bérszámfejtés napi anyagát is tartalmazza: a 2026. évi minimálbér és garantált bérminimum (426/2025. Korm. rendelet), a munkába járás (39/2010. Korm. rendelet), a belföldi kiküldetés (437/2015. Korm. rendelet, nem a hatályon kívül helyezett 437/2024.), a külföldi kiküldetés elismert költségei, az egyszerűsített foglalkoztatás, a szakképzési munkaszerződés, a SZÉP-kártya, az apasági szabadság, a munkavédelem és a foglalkozás-egészségügy alapjai, az Ebtv. és a nyugdíjtörvény végrehajtása (táppénz, CSED, GYED), a családtámogatás, az üzemanyag-norma (60/1992. Korm. rendelet), a cégeljárás, a kötelező statisztika, valamint a könyvelőkre vonatkozó pénzmosási szabályok.

A `skipped` tömb a `data/decrees-accounting.json` fájlban sorolja, mit néztünk meg és miért nem került be. Röviden:

- Hatályon kívül a 195/1997. Korm. rendelet (régi Tbj. végrehajtás), a 451/2016. Korm. rendelet (elektronikus ügyintézés részletszabályai), a 487/2020. Korm. rendelet (veszélyhelyzeti távmunka), a 278/2005. Korm. rendelet és a 437/2024. Korm. rendelet. A belföldi kiküldetés hatályos száma 437/2015.
- Nincs külön hatályos végrehajtási rendelet a KATA-ra, a KIVA-ra, a cégautóadóra, a munkaidő-nyilvántartásra, a rehabilitációs hozzájárulás mértékére, valamint a 08-as és az 58-as bevallás formájára. Ezek szabálya törvényben van, vagy egy már bent lévő rendeletben (217/1997., 327/2012., 60/1992.).
- Az ÁFA, az SZJA, a TAO és a helyi adó általános szabályai továbbra is törvények. Az IFRS egyedi alkalmazása kormányhatározat (1387/2015. és 1639/2014.), nem rendelet.

Új rendelet felvétele: egy objektum a `decrees` tömbbe, majd

```bash
npm run ingest:decrees
npm run build:db
```

A `npm run ingest:decrees` csak ezt a listát tölti le, a törvények seedjét nem írja felül. A dokumentum típusa `decree`, az azonosító `hu-decree-...`. Hivatkozás, amit a citation parser felismer: `23/2014. (VI. 30.) NGM rendelet 10. §`.

## Adatforrások és Frissesség

Minden tartalom hiteles magyar jogi adatbázisokból származik:

- **[njt.hu](https://njt.hu/)** — Nemzeti Jogszabálytár, a hivatalos konszolidált magyar jogi adatbázis
- **[Magyar Közlöny](https://magyarkozlony.hu/)** — Hivatalos Közlöny (elsődleges jogalkotási kiadvány)
- **[EUR-Lex](https://eur-lex.europa.eu/)** — Az EU hivatalos jogi adatbázisa (csak metaadatok)

---

## Fontos Jogi Nyilatkozatok

### Jogi tanácsadás

> **EZ AZ ESZKÖZ NEM MINŐSÜL JOGI TANÁCSADÁSNAK**
>
> A jogszabályszövegek az njt.hu / Magyar Közlöny hivatalos kiadványaiból származnak. Mindazonáltal:
> - Ez egy **kutatási eszköz**, nem helyettesíti a szakszerű jogi tanácsadást
> - **Kritikus hivatkozásokat ellenőrizd** az elsődleges forrásokon bírósági beadványokhoz
> - **EU kereszthivatkozások** a magyar jogszabályszövegből vannak kinyerve, nem az EUR-Lex teljes szövegéből
> - **Mindig erősítsd meg** a hatályos állapotot az njt.hu-n, mielőtt szakmai célra hivatkoznál

### Titoktartás

A lekérdezések az MCP protokollon keresztül mennek. Bizalmas vagy ügyvédi titoktartás alá eső ügyeknél használj helyi telepítést.

---

## Fejlesztés

### Telepítés

```bash
git clone https://github.com/gergototh1/magyar-jogszabaly-mcp
cd magyar-jogszabaly-mcp
npm install
npm run build
```

### Adatbázis kezelés

```bash
npm run build:db            # SQLite adatbázis újraépítése a seedből
npm run ingest:decrees      # csak a data/decrees-accounting.json rendeletei
```

---

## Saját javítások az alap Ansvar szerveren

Ez a fork az [Ansvar Systems Hungarian Law MCP](https://github.com/Ansvar-Systems/Hungarian-law-mcp) szerverre épül, a következő kiegészítésekkel:

- **Magyar citation parser** — `validate_citation("2012. évi I. törvény 116. §")` felismerés
- **Ptk. kettőspontos section** — `6:272. §` formátum kezelése
- **Magyar normalized output** — `"doc.title NNN. §"` formátum
- **EU mapping seed** — 14 irányelv/rendelet (GDPR, Consumer Rights, ePrivacy, VAT, stb.)
- **format_citation DB lookup** — teljes cím feloldás az adatbázisból
- **KKV jogi skill könyvtár** — 11 skill magyar KKV-knak

---

## Licensz

Apache License 2.0. Lásd [LICENSE](./LICENSE).

### Adat licenszek

- **Jogszabályok:** Magyar Kormány / njt.hu (közkincs)
- **EU metaadatok:** EUR-Lex (EU közkincs)

---

## Eredeti projekt

Ez a projekt az [Ansvar Systems](https://ansvar.eu) (Stockholm, Svédország) Hungarian Law MCP szerverének fork-ja.

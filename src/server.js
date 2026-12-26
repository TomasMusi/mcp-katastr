import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { apiKn } from './apikn.js';
import { ToolError } from './http.js';
import * as ruian from './ruian.js';

// Modely občas pošlou id jako číslo a kód jako text, proto převod.
const id = (popis) => z.coerce.string().regex(/^[1-9]\d{0,27}$/, 'Id je číslo zapsané jako text').describe(popis);
const naCislo = (v) => (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : v);
const cislo = (schema) => z.preprocess(naCislo, schema);
const cele = (min, max) => cislo(z.number().int().min(min).max(max));
// Nepovinné parametry modely posílají i jako null nebo "", to znamená totéž jako nevyplněno.
const prazdne = (v) => (v === null || v === '' ? undefined : v);
const nepovinne = (schema) => z.preprocess(prazdne, schema.optional()).optional();
const vychozi = (schema, hodnota) => z.preprocess((v) => naCislo(prazdne(v)), schema.default(hodnota)).default(hodnota);
const okraj = (popis) => vychozi(z.number().min(5).max(500), 40).describe(popis);
const kod = (max, popis) => cele(1, max).describe(popis);
const PARCELA_ID = 'Id parcely z najdi_parcelu, parcela_v_bode nebo najdi_adresu → budova_na_adrese';
const ZDROJ_RUIAN = '© ČÚZK, RÚIAN';
const ZDROJ_KN = 'ČÚZK, REST API KN – informativní údaje, užití jen k účelům § 1 odst. 2 katastrálního zákona';

export function createServer() {
  const server = new McpServer({ name: 'cuzk', version: '0.1.0' }, {
    instructions: 'Český katastr nemovitostí. Na obecný dotaz k adrese nebo parcele použij prehled, '
      + 'vrátí vše jedním voláním. Parcelu podle čísla najdeš přes najdi_katastralni_uzemi a najdi_parcelu. '
      + 'Nástroje kn_* potřebují klíč a každé volání ubírá z denního limitu, proto nejdřív použij ty ostatní. '
      + 'Číslo LV platí jen uvnitř katastrálního území, uváděj je vždy s ním. '
      + 'Vlastníci, zástavy a břemena zde nejsou; dej uživateli odkaz_nahlizeni, sám ho neotvírej.',
  });

  const tool = (name, title, description, shape, run) => server.registerTool(name, {
    title, description, inputSchema: z.object(shape),
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async (args) => {
    try {
      const out = await run(args);
      return out.content ? out : { content: [{ type: 'text', text: JSON.stringify(out) }] };
    } catch (e) {
      if (!(e instanceof ToolError)) console.error(name, e);
      return { isError: true, content: [{ type: 'text', text: e instanceof ToolError ? e.message : `Neočekávaná chyba: ${e.message}` }] };
    }
  });
  const verejne = async (p) => ({ ...(await p), zdroj: ZDROJ_RUIAN });
  const kn = async (path, params, opts) => ({ ...(await apiKn(path, params, opts)), zdroj: ZDROJ_KN });

  const obrazek = (m) => [
    { type: 'image', data: m.png, mimeType: 'image/png' },
    { type: 'text', text: `Parcela ${m.cislo}${m.upozorneni ? '' : ' je uprostřed'}. Výřez S-JTSK ${m.bbox.join(', ')}. ${m.upozorneni ? `${m.upozorneni} ` : ''}© ČÚZK` },
  ];

  // --- Bez klíče ---
  tool('prehled', 'Přehled o adrese nebo parcele',
    'Vše najednou: parcela, stavby, sousední parcely, BPEJ a chráněná území, katastrální mapa. Zadej adresu, nebo parcela_id. '
    + 'Rychlejší než volat nástroje jednotlivě. Bez klíče.',
    {
      adresa: nepovinne(z.string().min(2).max(100)).describe('Např. „Václavské náměstí 55, Praha“'),
      parcela_id: nepovinne(id(PARCELA_ID)).describe(PARCELA_ID),
      okraj_m: okraj('Okolí parcely na mapě v metrech'),
    },
    async (args) => {
      const { data, mapa } = await ruian.prehled(args);
      return { content: [{ type: 'text', text: JSON.stringify({ ...data, zdroj: ZDROJ_RUIAN }) }, ...(mapa ? obrazek(mapa) : [])] };
    });

  tool('najdi_adresu', 'Najít adresu',
    'Volné hledání adresy, obce nebo ulice (nevadí chybějící diakritika). Vrací kód adresního místa a souřadnice WGS84. jine_cislo: true znamená, že hledaný dům se nenašel a tohle je jiný. Bez klíče.',
    { dotaz: z.string().min(2).max(100).describe('Např. „Václavské náměstí 55, Praha“'), limit: vychozi(z.number().int().min(1).max(20), 5) },
    ({ dotaz, limit }) => verejne(ruian.hledejAdresu(dotaz, limit).then(({ vysledky, celkem }) => {
      if (!celkem) return { vysledky, upozorneni: 'Adresa se nenašla. Zkus jen ulici, číslo a obec bez PSČ a městské části, nebo vynechat číslo.' };
      if (celkem > vysledky.length) return { vysledky, upozorneni: `Shod je nejméně ${celkem}, uvedeno je jen prvních ${vysledky.length}. Upřesni obec nebo PSČ.` };
      return { vysledky };
    })));

  tool('najdi_katastralni_uzemi', 'Najít katastrální území',
    'Kód katastrálního území podle začátku názvu, nebo název podle kódu (nevadí chybějící diakritika ani velikost písmen). Pole celkem říká, kolik jich vyhovuje. Bez klíče.',
    { nazev: z.string().min(2).max(60), limit: vychozi(z.number().int().min(1).max(50), 10) },
    ({ nazev, limit }) => verejne(ruian.najdiKu(nazev, limit)));

  tool('najdi_parcelu', 'Najít parcelu podle čísla',
    'Parcela podle kódu k.ú. a čísla: 123, 123/4, stavební st. 123/4. „st. 5“ a „5“ jsou různé parcely. Když neexistuje, nabídne podobna_cisla. Bez klíče.',
    { ku_kod: kod(999999, 'Šestimístný kód k.ú. z najdi_katastralni_uzemi'), cislo: z.coerce.string().max(40).describe('Např. „123/4“ nebo „st. 5“') },
    ({ ku_kod, cislo }) => verejne(ruian.najdiParcelu(ku_kod, cislo)));

  tool('parcela_v_bode', 'Parcela na souřadnicích', 'Na které parcele leží bod WGS84. Bez klíče.',
    {
      lon: cislo(z.number().min(12).max(19)).describe('Zeměpisná délka, v ČR 12–19'),
      lat: cislo(z.number().min(48.5).max(51.1)).describe('Zeměpisná šířka, v ČR 48,5–51,1'),
    },
    ({ lon, lat }) => verejne(ruian.parcelaVBode(lon, lat).then((parcely) => ({
      parcely,
      ...(parcely.length ? {} : { upozorneni: 'Bod leží mimo ČR, nebo tu parcela nemá hranice v digitální mapě. Zkus najdi_parcelu podle čísla.' }),
    }))));

  tool('detail_parcely', 'Detail parcely', 'Výměra, druh pozemku a stavby na parcele, volitelně hranice. Bez čísla LV. Bez klíče.',
    { parcela_id: id(PARCELA_ID), hranice: z.preprocess((v) => ({ true: true, false: false })[v] ?? prazdne(v), z.boolean().default(false)).default(false).describe('Přidat lomové body [lon, lat]') },
    ({ parcela_id, hranice }) => verejne(ruian.detailParcely(parcela_id, hranice)));

  tool('sousedni_parcely', 'Sousední parcely', 'Parcely, které se dané parcely dotýkají (i jen rohem). ku_kod je jen u těch z jiného k.ú. Bez klíče.',
    { parcela_id: id(PARCELA_ID) },
    ({ parcela_id }) => verejne(ruian.sousedi(parcela_id).then((vsichni) => ruian.zkratSousedy(vsichni, 'parcely'))));

  tool('budova_na_adrese', 'Budova na adrese', 'Technické údaje budovy a id její parcely podle kódu adresního místa. Bez klíče.',
    { adresni_misto_kod: kod(999999999, 'Kód z najdi_adresu') },
    ({ adresni_misto_kod }) => verejne(ruian.budovaNaAdrese(adresni_misto_kod)));

  tool('ochrana_uzemi', 'BPEJ a chráněná území',
    'Kódy BPEJ a chráněná území přírody, která se parcely dotýkají (i jen hranicí, takže část patří sousedům; BPEJ přímo k parcele dá kn_parcela). Nezahrnuje věcná břemena ani památkovou ochranu. Bez klíče.',
    { parcela_id: id(PARCELA_ID) },
    ({ parcela_id }) => verejne(ruian.uzemniOchrana(parcela_id)));

  tool('mapa_parcely', 'Katastrální mapa', 'Výřez katastrální mapy (PNG) se středem na parcele. Bez klíče.',
    { parcela_id: id(PARCELA_ID), okraj_m: okraj('Okolí parcely v metrech') },
    async ({ parcela_id, okraj_m }) => ({ content: obrazek(await ruian.mapaParcely(parcela_id, okraj_m)) }));

  // --- S klíčem API KN ---
  tool('kn_parcela', 'KN: parcela a číslo LV', 'Číslo LV, způsob ochrany, BPEJ a plomby parcely. Klíč, 1 volání z limitu.',
    { parcela_id: id(PARCELA_ID) }, ({ parcela_id }) => kn(`/Parcely/${parcela_id}`));

  tool('kn_stavba', 'KN: stavba a číslo LV', 'Číslo LV, jednotky, parcely a plomby stavby. Klíč, 1 volání z limitu.',
    { adresni_misto_kod: kod(999999999, 'Kód z najdi_adresu') },
    ({ adresni_misto_kod }) => kn(`/Stavby/AdresniMisto/${adresni_misto_kod}`));

  tool('kn_jednotka', 'KN: byt nebo nebytový prostor', 'Číslo LV, podíl na společných částech a plomby. Klíč, 1 volání z limitu.',
    { jednotka_id: id('Id z pole jednotky v kn_stavba') }, ({ jednotka_id }) => kn(`/Jednotky/${jednotka_id}`));

  tool('kn_rizeni', 'KN: stav řízení', 'Stav řízení, např. V-1234/2026-101. Klíč, 1 volání z limitu.',
    {
      typ: z.preprocess((v) => (typeof v === 'string' ? v.trim().toUpperCase() : v), z.enum(['V', 'Z', 'PGP', 'PD', 'ZPV'])).describe('V = vklad, Z = záznam, PGP = potvrzení geometrického plánu'),
      cislo: kod(99999999, 'Pořadové číslo'), rok: cele(2003, 2099),
      pracoviste: kod(999, 'Kód pracoviště, číslo za pomlčkou na konci spisové značky'),
    },
    ({ typ, cislo, rok, pracoviste }) => kn('/Rizeni/Vyhledani', { TypRizeni: typ, Cislo: cislo, Rok: rok, KodPracoviste: pracoviste }));

  tool('kn_limit', 'KN: zbývající limit', 'Počet použitých volání, limit a platnost klíče.', {},
    () => kn('/AplikacniSluzby/StavUctu', {}, { cached: false }));

  return server;
}

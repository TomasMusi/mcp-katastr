// Klient veřejné služby RÚIAN (ArcGIS REST) – bez registrace a bez klíče.
import { Cache } from './cache.js';
import { fetchRetry, readJson, ToolError } from './http.js';

const BASE = 'https://ags.cuzk.gov.cz/arcgis/rest/services/RUIAN';
const MAPSERVER = `${BASE}/Prohlizeci_sluzba_nad_daty_RUIAN/MapServer`;
const GEOCODER = `${BASE}/MapServer/exts/GeocodeSOE/findAddressCandidates`;
// parcelaBod obsahuje i parcely bez hranic (území bez úplné digitální mapy), vrstva parcela jen ty s hranicemi.
const L = { parcelaBod: 0, adresa: 1, stavba: 3, parcela: 5, ku: 7, obec: 12 };

// Jen potřebná pole, odpověď je menší než s '*'.
const POLE_PARCELA = 'id,cisloparcely,druhcislovanikod,katastralniuzemi,vymeraparcely,druhpozemkukod,zpusobyvyuzitipozemku';
const POLE_STAVBA = 'kod,isknbudovaid,cisladomovni,identifikacniparcela,zastavenaplocha,podlahovaplocha,obestavenyprostor,pocetpodlazi,pocetbytu,dokonceni';

// RÚIAN se mění nejvýš denně; nad jednou parcelou se obvykle volá víc nástrojů za sebou.
const PLATNOST = 10 * 60 * 1000;
const cache = new Cache(1000, PLATNOST);
const mapy = new Cache(30, PLATNOST); // obrázky mají až 100 kB
export const clearCache = () => { cache.clear(); mapy.clear(); };

const DRUH_POZEMKU = {
  2: 'orná půda', 3: 'chmelnice', 4: 'vinice', 5: 'zahrada', 6: 'ovocný sad', 7: 'trvalý travní porost', 8: 'trvalý travní porost',
  10: 'lesní pozemek', 11: 'vodní plocha', 13: 'zastavěná plocha a nádvoří', 14: 'ostatní plocha',
};

export const UZEMNI_VRSTVY = {
  bpej: 28, narodni_park: 30, chko: 40, narodni_prirodni_rezervace: 44, narodni_prirodni_pamatka: 48,
  prirodni_rezervace: 52, prirodni_pamatka: 56, evropsky_vyznamna_lokalita: 60, ptaci_oblast: 62,
};

export const sqlText = (s) => `'${String(s).replaceAll("'", "''")}'`;
const bezDiakritiky = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function call(url, params) {
  const body = new URLSearchParams({ f: 'json', ...params }).toString();
  return cache.load(`${url}?${body}`, () => posli(url, body));
}

async function posli(url, body) {
  // POST: polygon jako parametr by se do URL nemusel vejít.
  const res = await fetchRetry(url, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  const data = await readJson(res, 'RÚIAN');
  // ArcGIS hlásí chyby v těle odpovědi se stavem 200.
  if (data.error) throw new ToolError(`RÚIAN odmítl dotaz: ${data.error.message || 'bez popisu'} (${data.error.code ?? 'bez kódu'})`);
  return data;
}

async function query(layer, params) {
  const data = await call(`${MAPSERVER}/${layer}/query`, { returnGeometry: 'false', ...params });
  return data.features ?? [];
}

/** "st. 12/3", "parc. č. 12/3", "12" -> { stavebni, kmen, poddeleni } */
export function parseCislo(text) {
  const t = text.normalize('NFC').replace(/[„“”"']/g, '').trim().replace(/\.$/, '');
  const m = /^(?:pozemkov[áa]\s+)?(stavebn[íi]\s*|st\.?\s*)?(?:(?:p|parc|parcela|pozemek)\.?\s*)?(?:č(?:íslo)?\.?\s*)?(st\.?\s*)?(\d{1,5})(?:\s*\/\s*(\d{1,3}))?$/i.exec(t);
  if (!m || Number(m[3]) === 0 || (m[4] && Number(m[4]) === 0)) throw new ToolError(`Číslu parcely „${text}“ nerozumím. Použij tvar 123, 123/4 nebo st. 123/4.`);
  return { stavebni: Boolean(m[1] || m[2]), kmen: Number(m[3]), poddeleni: m[4] ? Number(m[4]) : null };
}

export function formatParcela(a) {
  return {
    id: String(a.id),
    cislo: (a.druhcislovanikod === 1 ? 'st. ' : '') + a.cisloparcely,
    ku_kod: a.katastralniuzemi,
    vymera_m2: a.vymeraparcely,
    druh_pozemku: DRUH_POZEMKU[a.druhpozemkukod] ?? (a.druhpozemkukod == null ? null : `kód ${a.druhpozemkukod}`),
    zpusob_vyuziti_kod: a.zpusobyvyuzitipozemku ?? null,
    // Vlastníka uvidí člověk po přihlášení; Nahlížení se nesmí číst strojově.
    odkaz_nahlizeni: `https://nahlizenidokn.cuzk.gov.cz/ZobrazObjekt.aspx?typ=parcela&id=${a.id}`,
  };
}

function formatStavba(a) {
  return {
    ruian_kod: a.kod,
    iskn_id: a.isknbudovaid ? String(a.isknbudovaid) : null,
    cisla_domovni: a.cisladomovni,
    parcela_id: a.identifikacniparcela ? String(a.identifikacniparcela) : null,
    zastavena_plocha_m2: a.zastavenaplocha,
    podlahova_plocha_m2: a.podlahovaplocha,
    obestaveny_prostor_m3: a.obestavenyprostor,
    pocet_podlazi: a.pocetpodlazi,
    pocet_bytu: a.pocetbytu,
    dokonceni: a.dokonceni == null ? null : new Date(a.dokonceni).toISOString().slice(0, 10),
  };
}

// Za těmito městy se píše číslo pošty („Brno 14“), v RÚIAN není. Praha 1–22 jsou naopak skutečné obvody.
const MESTA_S_POSTOU = 'Brno|Plzeň|Ostrava|Olomouc|Liberec|Pardubice|Hradec Králové|České Budějovice|Ústí nad Labem|Karlovy Vary|Zlín|Jihlava|Opava|Havířov|Karviná|Most|Děčín|Teplice';
const CISLO_POSTY = new RegExp(`^(?=[^,]*\\d)(.*, ?(?:${MESTA_S_POSTOU})) \\d{1,2}$`, 'iu');

/** Běžné zápisy převede na tvar, kterému geokodér rozumí. */
export function upravAdresu(dotaz) {
  // NFC: macOS posílá háčky a čárky jako samostatné znaky, ty by se jinak smazaly.
  return dotaz.normalize('NFC')
    // Na apostrofu a dalších zvláštních znacích geokodér spadne, adresy je nepotřebují.
    .replace(/[^\p{L}\p{N}.,/-]+/gu, ' ')
    .replace(/(\p{L}{2,}\.)(?=\p{L})/gu, '$1 ') // „Dr.Milady“
    .replace(/(\p{L}{4,})(?=\d)/gu, '$1 ') // „Dlouhá8“
    .replace(/,? ?(?<!\p{L})byt(?: ?č\.?)? ?\d+(?!\d)|,? ?(?<!\d)\d{1,2}\. ?(?:patro|podlaží|NP)(?!\p{L})/giu, '')
    .replace(/(?<!\p{L})(?:PSČ|CZ)[ .-]*(?=[1-7]\d\d ?\d\d(?!\d))/giu, '') // „PSČ 61400“, „CZ-61400“
    .replace(/(?<![\p{L}\p{N}/])([1-7]\d\d) (\d\d)(?![\p{L}\p{N}/])/gu, '$1$2') // PSČ „614 00“
    .replace(/(?<!\p{L})[čc]\.? ?p\.? ?(?=\d)/giu, '') // „č. p. 5“
    .replace(/(?<!\p{L})(?:[čc]\.? ?ev?\.?|ev\.? ?[čc]\.?) ?(?=\d)/giu, 'č.ev. ') // „č. ev. 5“, „ev. č. 5“
    .replace(/(?<!\p{L})č(?:íslo|\. ?o\.|\.) ?(?=\d)/giu, '') // „č. 8“, „č.o. 8“
    .replace(/(\d) ([a-z])(?=,| *$)/giu, '$1$2') // „15 a“
    .replace(/, *okres [^,]+/giu, '')
    .replace(/(^|, ?)(?:ul\.|ulice(?= )) ?/giu, '$1')
    .replace(/[ ,]+(?:Česká republika|Česko|Czech Republic|Czechia|ČR|CZ)[ .]*$/iu, '')
    .trim()
    .replace(CISLO_POSTY, '$1');
}

/** Čísla domu z dotazu; bez PSČ, čísla pražského obvodu a dat v názvech ulic („28. října“). */
export function hledanaCisla(text) {
  const bez = text.toLowerCase().replace(/(?<!\d)\d{5}(?!\d)/g, ' ').replace(/praha \d{1,2}(?![\d/])/g, ' ').replace(/\d+\./g, ' ');
  return (bez.match(/\d+[a-z]?(?: ?\/ ?\d+[a-z]?)?(?!\p{L})/gu) ?? []).map((c) => c.split('/').map((x) => x.trim()));
}

/** "Dlouhá 1306/55a, Praha" -> { ulice: 'Dlouhá', cisla: ['1306', '55a'] } */
function rozloz(adresa) {
  const m = /^(.*?) ?(\d+[a-z]?(?:\/\d+[a-z]?)?)$/iu.exec(adresa.split(',')[0]);
  return m ? { ulice: m[1], cisla: m[2].toLowerCase().split('/') } : { ulice: adresa.split(',')[0], cisla: [] };
}

/**
 * Geokodér plete číslo domu s číslem obvodu („Dlouhá 1, Praha 1“) a vrací nejvýš 15 výsledků, takže správný dům
 * může chybět. Pak ho dohledáme přímo mezi adresami téže ulice; dotaz je omezený polohou, proto je rychlý.
 */
async function vyberCislo(kandidati, cisla, evidencni) {
  const jeAdresa = (c) => c.attributes?.Type === 'AdresniMisto';
  const sedi = (nazev) => {
    const dum = rozloz(nazev).cisla;
    // Číslo evidenční (chaty) a popisné jsou různé řady.
    if (evidencni && !nazev.includes('č.ev.')) return false;
    return cisla.some((casti) => (casti.length > 1 ? casti.join('/') === dum.join('/') : dum.includes(casti[0])));
  };
  const adresy = kandidati.filter(jeAdresa);
  if (!cisla.length || !adresy.length) return kandidati;
  if (adresy.some((c) => sedi(c.address))) return kandidati.filter((c) => !jeAdresa(c) || sedi(c.address));
  const { ulice } = rozloz(adresy[0].address);
  const obec = (nazev) => nazev.split(',').at(-1).replace(/\d+/g, '').trim();
  const stejne = adresy.filter((c) => rozloz(c.address).ulice === ulice && obec(c.address) === obec(adresy[0].address));
  const [x0, y0, x1, y1] = [Math.min(...stejne.map((c) => c.location.x)), Math.min(...stejne.map((c) => c.location.y)),
    Math.max(...stejne.map((c) => c.location.x)), Math.max(...stejne.map((c) => c.location.y))];
  const e = 0.01; // asi kilometr
  const rows = await query(L.adresa, {
    where: `adresa LIKE ${sqlText(`${ulice} %`)}`, geometry: [x0 - e, y0 - e, x1 + e, y1 + e].join(','), geometryType: 'esriGeometryEnvelope',
    inSR: '4326', spatialRel: 'esriSpatialRelIntersects', outFields: 'kod,adresa,stavebniobjekt', returnGeometry: 'true', outSR: '4326',
  }).catch((err) => { if (err instanceof ToolError) return []; throw err; }); // výsledky geokodéru máme i tak
  const nalezene = rows.filter((r) => r.geometry && rozloz(r.attributes.adresa).ulice === ulice && sedi(r.attributes.adresa));
  if (nalezene.length) return nalezene.map((r) => ({ address: r.attributes.adresa, location: r.geometry, attributes: { Type: 'AdresniMisto' } }));
  return kandidati.map((c) => (jeAdresa(c) ? { ...c, jineCislo: true } : c));
}

export const najdiAdresu = async (dotaz, limit) => (await hledejAdresu(dotaz, limit)).vysledky;

export async function hledejAdresu(dotaz, limit) {
  const text = upravAdresu(dotaz);
  if (!/[\p{L}\p{N}]/u.test(text)) throw new ToolError('Zadej adresu, ulici nebo obec.');
  const data = await call(GEOCODER, { SingleLine: text, outSR: '4326', maxLocations: '15', outFields: '*' });
  const sPolohou = (data.candidates ?? []).filter((c) => Number.isFinite(c.location?.x) && Number.isFinite(c.location?.y));
  const shody = await vyberCislo(sPolohou, hledanaCisla(text), text.includes('č.ev.'));
  const kandidati = shody.slice(0, limit);
  // Tabulka adres nemá index na text ani kód (O(n) přes celou ČR), na polohu ano. Proto hledáme v místě kandidáta.
  const kody = await Promise.all(kandidati.map(async (c) => {
    if (c.attributes?.Type !== 'AdresniMisto') return null;
    const { x, y } = c.location;
    const e = 1e-6; // asi 10 cm
    const rows = await query(L.adresa, {
      geometry: [x - e, y - e, x + e, y + e].join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects', outFields: 'kod,adresa,stavebniobjekt',
    });
    const a = rows.find((r) => r.attributes.adresa === c.address)?.attributes ?? null;
    if (a) cache.set(`adresa:${a.kod}`, Promise.resolve(a));
    return a;
  }));
  const vysledky = kandidati.map((c, i) => ({
    nazev: c.address,
    typ: c.attributes?.Type ?? null,
    adresni_misto_kod: kody[i]?.kod ?? null,
    stavba_ruian_kod: kody[i]?.stavebniobjekt ?? null,
    lon: c.location.x,
    lat: c.location.y,
    ...(c.jineCislo ? { jine_cislo: true } : {}),
  }));
  return { vysledky, celkem: shody.length };
}

export async function najdiKu(nazev, limit) {
  const zadano = nazev.normalize('NFC').trim();
  const [kod] = /(?<!\d)\d{6}(?!\d)/.exec(zadano) ?? [];
  const zacatek = zadano
    .replace(/^(?:k\. ?[úu]\.|k[úu] |katastr[áa]ln[íi] [úu]zem[íi] )/iu, '')
    .replace(/[([]?(?<!\d)\d{6}(?!\d)[)\]]?/, '')
    // % a _ jsou v LIKE zástupné znaky, v názvech nedávají smysl.
    .replace(/[%_]/g, '').trim();
  if (!zacatek && !kod) throw new ToolError('Zadej začátek názvu katastrálního území.');
  const dotaz = (where) => query(L.ku, {
    where, outFields: 'kod,nazev,obec,existujedigitalnimapa', orderByFields: 'nazev',
  });
  const hledej = (vzor) => dotaz(`UPPER(nazev) LIKE UPPER(${sqlText(`${vzor}%`)})`);
  const cil = bezDiakritiky(zacatek);
  // Názvy všech obcí se stáhnou jednou a souběžně, další hledání už na ně nečeká.
  const obce = query(L.obec, { where: '1=1', outFields: 'kod,nazev' });
  obce.catch(() => {}); // případnou chybu řešíme až níže
  // S diakritikou hledáme přesně. Bez ní („hrabi“) musíme najít Hrabice i Hrabí: písmena, která diakritiku
  // mohou mít, nahradíme zástupným znakem a výsledek dofiltrujeme.
  let nalezene = kod ? await dotaz(`kod=${kod}`) : [];
  if (!nalezene.length && cil !== zacatek.toLowerCase()) nalezene = await hledej(zacatek);
  if (!nalezene.length && zacatek) {
    nalezene = (await hledej(cil.replace(/[acdeinorstuyz]/g, '_'))).filter((r) => bezDiakritiky(r.attributes.nazev).startsWith(cil));
  }
  // Území, která se jmenují přesně takto, patří na začátek.
  const presne = (r) => bezDiakritiky(r.attributes.nazev) === cil;
  const rows = [...nalezene.filter(presne), ...nalezene.filter((r) => !presne(r))].slice(0, limit);
  if (!rows.length) return { celkem: 0, vysledky: [], upozorneni: 'Nic takového není. Hledá se podle začátku názvu, zkus ho zkrátit. Katastrální území se může jmenovat jinak než obec.' };
  // Bez názvů obcí je výsledek pořád užitečný, jen to řekneme.
  const seznam = await obce.catch((e) => { if (e instanceof ToolError) return null; throw e; });
  const jmena = new Map((seznam ?? []).map((o) => [o.attributes.kod, o.attributes.nazev]));
  const vysledky = rows.map(({ attributes: a }) => ({
    ku_kod: a.kod, nazev: a.nazev, obec: jmena.get(a.obec) ?? null, digitalni_mapa: a.existujedigitalnimapa === '1',
  }));
  return { celkem: nalezene.length, vysledky, ...(seznam ? {} : { upozorneni: 'Názvy obcí se teď nepodařilo načíst.' }) };
}

export async function parcelaVBode(lon, lat) {
  const rows = await query(L.parcela, {
    geometry: `${lon},${lat}`, geometryType: 'esriGeometryPoint', inSR: '4326', spatialRel: 'esriSpatialRelIntersects',
    outFields: POLE_PARCELA,
  });
  return rows.map((r) => formatParcela(r.attributes));
}

export async function najdiParcelu(ku, cislo) {
  const { stavebni, kmen, poddeleni } = parseCislo(cislo);
  const spolecne = `katastralniuzemi=${ku} AND kmenovecislo=${kmen} AND `
    + (poddeleni ? `poddelenicisla=${poddeleni}` : 'poddelenicisla IS NULL');
  // Obě číselné řady jedním dotazem; „st. 1“ a „1“ jsou různé parcely.
  const jine = await query(L.parcelaBod, { where: spolecne, outFields: POLE_PARCELA });
  const presne = jine.filter((r) => r.attributes.druhcislovanikod === (stavebni ? 1 : 2));
  if (presne.length) return { parcely: presne.map((r) => formatParcela(r.attributes)) };
  if (!jine.length) {
    const podobne = await query(L.parcelaBod, {
      where: `katastralniuzemi=${ku} AND kmenovecislo=${kmen}`, outFields: POLE_PARCELA,
      orderByFields: 'poddelenicisla', resultRecordCount: '20',
    });
    return {
      parcely: [],
      upozorneni: `Parcela „${cislo}“ v k. ú. ${ku} neexistuje. Zkontroluj číslo i kód katastrálního území.`,
      podobna_cisla: podobne.map((r) => formatParcela(r.attributes).cislo),
    };
  }
  return {
    parcely: jine.map((r) => formatParcela(r.attributes)),
    upozorneni: `Parcela „${cislo}“ neexistuje, ale stejné číslo je ${stavebni ? 'v pozemkové' : 've stavební (st.)'} řadě. Jde o jinou parcelu, ověř si to.`,
  };
}

/** Parcela s hranicemi v S-JTSK (EPSG:5514); bez digitální mapy geometrie chybí. */
export async function parcelaSGeometrii(id) {
  const [f] = await query(L.parcela, { where: `id=${id}`, returnGeometry: 'true', outSR: '5514', outFields: POLE_PARCELA });
  if (f) return f;
  const [bod] = await query(L.parcelaBod, { where: `id=${id}`, outFields: POLE_PARCELA });
  if (!bod) throw new ToolError(`Parcela s id ${id} v RÚIAN není. Id získáš z najdi_parcelu nebo parcela_v_bode.`);
  return bod;
}

const nazevKu = async (kod) => {
  const [ku] = await query(L.ku, { where: `kod=${kod}`, outFields: 'nazev' });
  return ku?.attributes.nazev ?? null;
};

// Šest desetinných míst je asi 10 cm; delší čísla by jen zabírala místo v odpovědi.
const MAX_BODU = 2000;
const MAX_SOUSEDU = 200;

/** Dlouhá odpověď by se modelu nevešla; vynechá body rovnoměrně, první a poslední v každém prstenci zůstanou. */
function zkratHranice(rings) {
  const bodu = rings.reduce((n, ring) => n + ring.length, 0);
  if (bodu <= MAX_BODU) return { hranice_wgs84: zaokrouhli(rings) };
  const krok = Math.ceil(bodu / MAX_BODU);
  const mene = rings.map((ring) => (ring.length <= 4 * krok ? ring : ring.filter((_, i) => i % krok === 0 || i === ring.length - 1)));
  return { hranice_wgs84: zaokrouhli(mene), upozorneni: `Hranice má ${bodu} bodů, uvedený je jen každý ${krok}. bod. Tvar je proto přibližný.` };
}

export function zkratSousedy(vsichni, pole) {
  return vsichni.length <= MAX_SOUSEDU ? { [pole]: vsichni }
    : { [pole]: vsichni.slice(0, MAX_SOUSEDU), upozorneni: `Sousedů je ${vsichni.length}, uvedeno je jen prvních ${MAX_SOUSEDU}.` };
}

const zaokrouhli = (rings) => rings.map((ring) => ring.map((bod) => bod.map((v) => Math.round(v * 1e6) / 1e6)));

/** zkus(pole, dotaz) smí výpadek vedlejšího údaje spolknout, jinak chyba projde ven. */
export async function detailParcely(id, geojson, zkus = (_, dotaz) => dotaz) {
  const parcela = parcelaSGeometrii(id);
  const [f, ku, stavby, wgs] = await Promise.all([
    parcela,
    zkus('ku_nazev', parcela.then((p) => nazevKu(p.attributes.katastralniuzemi))),
    zkus('stavby', query(L.stavba, { where: `identifikacniparcela=${id}`, outFields: POLE_STAVBA })),
    geojson ? query(L.parcela, { where: `id=${id}`, returnGeometry: 'true', outSR: '4326', outFields: 'id' }) : null,
  ]);
  return {
    ...formatParcela(f.attributes),
    ku_nazev: ku,
    stavby: stavby && stavby.map((s) => formatStavba(s.attributes)),
    ...(wgs ? (wgs[0]?.geometry?.rings ? zkratHranice(wgs[0].geometry.rings) : { hranice_wgs84: null }) : {}),
  };
}

const polygon = (f, spatialRel) => ({
  geometry: JSON.stringify({ rings: f.geometry.rings, spatialReference: { wkid: 5514 } }),
  geometryType: 'esriGeometryPolygon', inSR: '5514', spatialRel,
});

function vyzadujGeometrii(f) {
  if (!f.geometry?.rings?.length) throw new ToolError('Parcela nemá v RÚIAN hranice (území bez úplné digitální mapy).');
}

export async function sousedi(id) {
  const f = await parcelaSGeometrii(id);
  vyzadujGeometrii(f);
  const rows = await query(L.parcela, { ...polygon(f, 'esriSpatialRelIntersects'), outFields: POLE_PARCELA });
  const ku = f.attributes.katastralniuzemi;
  // Sousedů bývají desítky, proto jen to podstatné. Kód k. ú. jen u sousedů odjinud.
  return rows.map((r) => formatParcela(r.attributes)).filter((p) => p.id !== String(id)).map((p) => ({
    id: p.id, cislo: p.cislo, vymera_m2: p.vymera_m2, druh_pozemku: p.druh_pozemku, ...(p.ku_kod === ku ? {} : { ku_kod: p.ku_kod }),
  }));
}

export async function uzemniOchrana(id) {
  const f = await parcelaSGeometrii(id);
  vyzadujGeometrii(f);
  const tvar = { ...polygon(f, 'esriSpatialRelIntersects'), outFields: 'nazev' };
  const entries = await Promise.all(Object.entries(UZEMNI_VRSTVY).map(async ([jmeno, vrstva]) => {
    const rows = await query(vrstva, tvar);
    // U BPEJ je „nazev“ vlastní pětimístný kód bonity a „kod“ jen interní id prvku.
    const nazvy = rows.map((r) => (jmeno === 'bpej' ? formatBpej(r.attributes.nazev) : r.attributes.nazev));
    return [jmeno, [...new Set(nazvy)]];
  }));
  return Object.fromEntries(entries);
}

export async function budovaNaAdrese(kod) {
  // Po najdi_adresu už adresu známe; jinak je to pomalé hledání bez indexu.
  const adr = await cache.load(`adresa:${kod}`, async () => {
    const [f] = await query(L.adresa, { where: `kod=${kod}`, outFields: 'kod,adresa,stavebniobjekt' });
    if (!f) throw new ToolError(`Adresní místo ${kod} neexistuje. Kód získáš z najdi_adresu.`);
    return f.attributes;
  });
  const [stavba] = adr.stavebniobjekt ? await query(L.stavba, { where: `kod=${adr.stavebniobjekt}`, outFields: POLE_STAVBA }) : [];
  return { adresa: adr.adresa, stavba: stavba ? formatStavba(stavba.attributes) : null };
}

/** "54700" -> "5.47.00" */
export const formatBpej = (k) => String(k).replace(/^(\d)(\d\d)(\d\d)$/, '$1.$2.$3');

/** Čtvercový výřez (S-JTSK) kolem parcely s okrajem v metrech. */
export function vyrez(rings, okraj) {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of rings) {
    for (const [x, y] of ring) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  const pul = Math.max(x1 - x0, y1 - y0) / 2 + okraj;
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  return [cx - pul, cy - pul, cx + pul, cy + pul].map((v) => Math.round(v * 100) / 100);
}

// Od měřítka zhruba 1,4 m na bod ČÚZK hranice parcel nekreslí a vrátí prázdný obrázek.
const MAPA_PX = 800;
const MAPA_MAX_M = 1100;

export async function mapaParcely(id, okraj) {
  const f = await parcelaSGeometrii(id);
  vyzadujGeometrii(f);
  let bbox = vyrez(f.geometry.rings, okraj);
  let upozorneni = null;
  if (bbox[2] - bbox[0] > MAPA_MAX_M) {
    const [x0, , x1] = vyrez(f.geometry.rings, 0);
    const vejdeSe = x1 - x0 <= MAPA_MAX_M;
    let stred = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
    if (!vejdeSe) {
      // Uvnitř obří parcely nemusí být vidět žádná čára, proto vycentrujeme na nejbližší bod její hranice.
      const vzdalenost = ([x, y]) => (x - stred[0]) ** 2 + (y - stred[1]) ** 2;
      stred = f.geometry.rings.flat().reduce((a, b) => (vzdalenost(b) < vzdalenost(a) ? b : a));
    }
    bbox = vyrez([[stred]], MAPA_MAX_M / 2);
    upozorneni = `Mapa je omezená na ${MAPA_MAX_M} × ${MAPA_MAX_M} m, větší plochu ČÚZK nevykreslí.`
      + (vejdeSe ? '' : ' Parcela je větší, je vidět jen její část a uprostřed je její hranice.');
  }
  const url = 'https://services.cuzk.gov.cz/wms/local-km-wms.asp?' + new URLSearchParams({
    SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: 'KN', STYLES: '', CRS: 'EPSG:5514',
    BBOX: bbox.join(','), WIDTH: String(MAPA_PX), HEIGHT: String(MAPA_PX), FORMAT: 'image/png',
  });
  const png = await mapy.load(url, async () => {
    const res = await fetchRetry(url);
    if (!res.headers.get('content-type')?.startsWith('image/')) throw new ToolError('WMS nevrátila obrázek, zkus to později.');
    const data = await res.arrayBuffer().catch(() => { throw new ToolError('Mapu se nepodařilo stáhnout celou, zkus to znovu.'); });
    if (!data.byteLength) throw new ToolError('ČÚZK poslal prázdnou mapu, zkus to znovu.');
    return Buffer.from(data).toString('base64');
  });
  return { png, bbox, upozorneni, cislo: formatParcela(f.attributes).cislo };
}

/** Všechno o jedné parcele najednou; dotazy běží souběžně. Co u parcely nejde zjistit, je v poli nedostupne. */
export async function prehled({ adresa, parcela_id: zadaneId, okraj_m: okraj }) {
  if (Boolean(adresa) === Boolean(zadaneId)) throw new ToolError('Zadej buď adresa, nebo parcela_id.');
  let id = zadaneId;
  let nalezena = null;
  if (adresa) {
    const nalezy = await najdiAdresu(adresa, 5);
    let adresy = [...new Map(nalezy.filter((a) => a.adresni_misto_kod && !a.jine_cislo).map((a) => [a.adresni_misto_kod, a])).values()];
    const presna = adresy.filter((a) => bezDiakritiky(a.nazev) === bezDiakritiky(adresa.trim()));
    if (presna.length === 1) adresy = presna;
    if (adresy.length !== 1) {
      return { data: {
        upozorneni: adresy.length ? 'Adres je víc. Vyber jednu a zavolej znovu s jejím celým názvem.' : (nalezy.some((a) => a.jine_cislo) ? 'Dům s tímto číslem se nenašel, tohle jsou jiné domy v okolí.' : 'Přesná adresa se nenašla, upřesni ji.'),
        moznosti: [...new Set((adresy.length ? adresy : nalezy).map((a) => a.nazev))],
      } };
    }
    const [a] = adresy;
    const { stavba } = await budovaNaAdrese(a.adresni_misto_kod);
    id = stavba?.parcela_id ?? (await parcelaVBode(a.lon, a.lat))[0]?.id;
    nalezena = { nazev: a.nazev, adresni_misto_kod: a.adresni_misto_kod, stavba_ruian_kod: a.stavba_ruian_kod };
    if (!id) throw new ToolError(`K adrese ${a.nazev} se parcela nenašla.`);
  }
  const nedostupne = {};
  const zkus = (nazev, dotaz) => dotaz.catch((e) => {
    if (!(e instanceof ToolError)) throw e;
    nedostupne[nazev] = e.message;
    return null;
  });
  const [parcela, sousedniParcely, ochrana, mapa] = await Promise.all([
    detailParcely(id, false, zkus),
    zkus('sousedi', sousedi(id)),
    zkus('ochrana_uzemi', uzemniOchrana(id)),
    zkus('mapa', mapaParcely(id, okraj)),
  ]);
  return {
    data: {
      ...(nalezena ? { adresa: nalezena } : {}), parcela, ...(sousedniParcely ? zkratSousedy(sousedniParcely, 'sousedi') : { sousedi: null }), ochrana_uzemi: ochrana,
      ...(Object.keys(nedostupne).length ? { nedostupne } : {}),
    },
    mapa,
  };
}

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
const cache = new Cache(500, 10 * 60 * 1000);
export const clearCache = () => cache.clear();

const DRUH_POZEMKU = {
  2: 'orná půda', 3: 'chmelnice', 4: 'vinice', 5: 'zahrada', 6: 'ovocný sad', 7: 'trvalý travní porost',
  10: 'lesní pozemek', 11: 'vodní plocha', 13: 'zastavěná plocha a nádvoří', 14: 'ostatní plocha',
};

export const UZEMNI_VRSTVY = {
  bpej: 28, narodni_park: 30, chko: 40, narodni_prirodni_rezervace: 44, narodni_prirodni_pamatka: 48,
  prirodni_rezervace: 52, prirodni_pamatka: 56, evropsky_vyznamna_lokalita: 60, ptaci_oblast: 62,
};

export const sqlText = (s) => `'${String(s).replaceAll("'", "''")}'`;
const bezDiakritiky = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

async function call(url, params) {
  // POST: polygon jako parametr by se do URL nemusel vejít.
  const res = await fetchRetry(url, { method: 'POST', body: new URLSearchParams({ f: 'json', ...params }) });
  const data = await readJson(res, 'RÚIAN');
  // ArcGIS hlásí chyby v těle odpovědi se stavem 200.
  if (data.error) throw new ToolError(`RÚIAN odmítl dotaz: ${data.error.message} (${data.error.code})`);
  return data;
}

async function query(layer, params) {
  const data = await call(`${MAPSERVER}/${layer}/query`, { returnGeometry: 'false', ...params });
  return data.features ?? [];
}

/** "st. 12/3", "parc. č. 12/3", "12" -> { stavebni, kmen, poddeleni } */
export function parseCislo(text) {
  const m = /^\s*(?:(?:p|parc|parcela)\.?\s*)?(?:č\.?\s*)?(st\.?\s*)?(\d{1,5})(?:\s*\/\s*(\d{1,3}))?\s*$/i.exec(text);
  if (!m || Number(m[2]) === 0 || (m[3] && Number(m[3]) === 0)) throw new ToolError(`Číslu parcely „${text}“ nerozumím. Použij tvar 123, 123/4 nebo st. 123/4.`);
  return { stavebni: Boolean(m[1]), kmen: Number(m[2]), poddeleni: m[3] ? Number(m[3]) : null };
}

export function formatParcela(a) {
  return {
    id: String(a.id),
    cislo: (a.druhcislovanikod === 1 ? 'st. ' : '') + a.cisloparcely,
    ku_kod: a.katastralniuzemi,
    vymera_m2: a.vymeraparcely,
    druh_pozemku: DRUH_POZEMKU[a.druhpozemkukod] ?? `kód ${a.druhpozemkukod}`,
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

export async function najdiAdresu(dotaz, limit) {
  // Geokodér na apostrofu a dalších zvláštních znacích spadne, adresy je nepotřebují.
  const text = dotaz.replace(/[^\p{L}\p{N}.,/-]+/gu, ' ').trim();
  if (!/[\p{L}\p{N}]/u.test(text)) throw new ToolError('Zadej adresu, ulici nebo obec.');
  const data = await call(GEOCODER, { SingleLine: text, outSR: '4326', maxLocations: String(limit), outFields: '*' });
  const kandidati = data.candidates ?? [];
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
  return kandidati.map((c, i) => ({
    nazev: c.address,
    typ: c.attributes?.Type ?? null,
    adresni_misto_kod: kody[i]?.kod ?? null,
    stavba_ruian_kod: kody[i]?.stavebniobjekt ?? null,
    lon: c.location.x,
    lat: c.location.y,
  }));
}

export async function najdiKu(nazev, limit) {
  // % a _ jsou v LIKE zástupné znaky, v názvech nedávají smysl.
  const zacatek = nazev.replace(/[%_]/g, '').trim();
  if (!zacatek) throw new ToolError('Zadej začátek názvu katastrálního území.');
  const hledej = (vzor) => query(L.ku, {
    where: `UPPER(nazev) LIKE UPPER(${sqlText(`${vzor}%`)})`, outFields: 'kod,nazev,obec,existujedigitalnimapa', orderByFields: 'nazev',
  });
  const cil = bezDiakritiky(zacatek);
  // S diakritikou hledáme přesně. Bez ní („hrabi“) musíme najít Hrabice i Hrabí: písmena, která diakritiku
  // mohou mít, nahradíme zástupným znakem a výsledek dofiltrujeme.
  let nalezene = cil === zacatek.toLowerCase() ? [] : await hledej(zacatek);
  if (!nalezene.length) {
    nalezene = (await hledej(cil.replace(/[acdeinorstuyz]/g, '_'))).filter((r) => bezDiakritiky(r.attributes.nazev).startsWith(cil));
  }
  // Území, která se jmenují přesně takto, patří na začátek.
  const presne = (r) => bezDiakritiky(r.attributes.nazev) === cil;
  const rows = [...nalezene.filter(presne), ...nalezene.filter((r) => !presne(r))].slice(0, limit);
  if (!rows.length) return { celkem: 0, vysledky: [] };
  const obce = await query(L.obec, { where: `kod IN (${[...new Set(rows.map((r) => r.attributes.obec))].join(',')})`, outFields: 'kod,nazev' });
  const jmena = new Map(obce.map((o) => [o.attributes.kod, o.attributes.nazev]));
  const vysledky = rows.map(({ attributes: a }) => ({
    ku_kod: a.kod, nazev: a.nazev, obec: jmena.get(a.obec) ?? null, digitalni_mapa: a.existujedigitalnimapa === '1',
  }));
  return { celkem: nalezene.length, vysledky };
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
export function parcelaSGeometrii(id) {
  return cache.load(`parcela:${id}`, async () => {
    const [f] = await query(L.parcela, { where: `id=${id}`, returnGeometry: 'true', outSR: '5514', outFields: POLE_PARCELA });
    if (f) return f;
    const [bod] = await query(L.parcelaBod, { where: `id=${id}`, outFields: POLE_PARCELA });
    if (!bod) throw new ToolError(`Parcela s id ${id} v RÚIAN není. Id získáš z najdi_parcelu nebo parcela_v_bode.`);
    return bod;
  });
}

const nazevKu = (kod) => cache.load(`ku:${kod}`, async () => {
  const [ku] = await query(L.ku, { where: `kod=${kod}`, outFields: 'nazev' });
  return ku?.attributes.nazev ?? null;
});

export async function detailParcely(id, geojson) {
  const parcela = parcelaSGeometrii(id);
  const [f, ku, stavby, wgs] = await Promise.all([
    parcela,
    parcela.then((p) => nazevKu(p.attributes.katastralniuzemi)),
    query(L.stavba, { where: `identifikacniparcela=${id}`, outFields: POLE_STAVBA }),
    geojson ? query(L.parcela, { where: `id=${id}`, returnGeometry: 'true', outSR: '4326', outFields: 'id' }) : null,
  ]);
  return {
    ...formatParcela(f.attributes),
    ku_nazev: ku,
    stavby: stavby.map((s) => formatStavba(s.attributes)),
    ...(wgs ? { hranice_wgs84: wgs[0]?.geometry?.rings ?? null } : {}),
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
  return rows.map((r) => formatParcela(r.attributes)).filter((p) => p.id !== String(id));
}

export async function uzemniOchrana(id) {
  const f = await parcelaSGeometrii(id);
  vyzadujGeometrii(f);
  const tvar = { ...polygon(f, 'esriSpatialRelIntersects'), outFields: 'nazev' };
  const entries = await Promise.all(Object.entries(UZEMNI_VRSTVY).map(async ([jmeno, vrstva]) => {
    const rows = await query(vrstva, tvar);
    // U BPEJ je „nazev“ vlastní pětimístný kód bonity a „kod“ jen interní id prvku.
    if (jmeno === 'bpej') return [jmeno, [...new Set(rows.map((r) => formatBpej(r.attributes.nazev)))]];
    return [jmeno, rows.map((r) => r.attributes.nazev)];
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

export async function mapaParcely(id, okraj) {
  const f = await parcelaSGeometrii(id);
  vyzadujGeometrii(f);
  const bbox = vyrez(f.geometry.rings, okraj);
  const url = 'https://services.cuzk.gov.cz/wms/local-km-wms.asp?' + new URLSearchParams({
    SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetMap', LAYERS: 'KN', STYLES: '', CRS: 'EPSG:5514',
    BBOX: bbox.join(','), WIDTH: '800', HEIGHT: '800', FORMAT: 'image/png',
  });
  const res = await fetchRetry(url);
  if (!res.headers.get('content-type')?.startsWith('image/')) throw new ToolError('WMS nevrátila obrázek, zkus to později.');
  return { png: Buffer.from(await res.arrayBuffer()).toString('base64'), bbox, cislo: formatParcela(f.attributes).cislo };
}

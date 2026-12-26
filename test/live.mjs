// Živá kontrola přes skutečný stdio proces: npm run test:live
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const client = new Client({ name: 'live-test', version: '1.0.0' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [new URL('../src/index.js', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')] }));
const { tools } = await client.listTools();
console.log('nástroje:', tools.map((t) => t.name).join(', '));
const call = async (name, args) => {
  const t = Date.now();
  const r = await client.callTool({ name, arguments: args });
  const text = r.content.find((c) => c.type === 'text').text;
  console.log(`\n${r.isError ? 'CHYBA' : 'ok'} ${name} ${JSON.stringify(args)} ${Date.now() - t} ms\n${text.slice(0, 700)}`);
  return { r, text, json: () => JSON.parse(text) };
};
const PARCELA = '2069576101';
const adr = (await call('najdi_adresu', { dotaz: 'vaclavske namesti 55 praha' })).json().vysledky[0];
assert.equal(adr.adresni_misto_kod, 21711101);
assert.equal((await call('budova_na_adrese', { adresni_misto_kod: 21711101 })).json().stavba.parcela_id, PARCELA);
assert.equal((await call('parcela_v_bode', { lon: adr.lon, lat: adr.lat })).json().parcely[0].id, PARCELA);
assert.equal((await call('najdi_katastralni_uzemi', { nazev: 'netolice' })).json().vysledky[0].ku_kod, 703940);
assert.equal((await call('najdi_parcelu', { ku_kod: 727181, cislo: '6' })).json().parcely[0].id, PARCELA);
assert.equal((await call('najdi_parcelu', { ku_kod: 784737, cislo: 'st. 1' })).json().parcely[0].cislo, 'st. 1');
assert.ok((await call('najdi_parcelu', { ku_kod: 784737, cislo: '1' })).json().upozorneni);
assert.equal((await call('detail_parcely', { parcela_id: PARCELA, hranice: true })).json().vymera_m2, 2144);
assert.equal((await call('sousedni_parcely', { parcela_id: PARCELA })).json().parcely.length, 11);
const mapa = await call('mapa_parcely', { parcela_id: PARCELA });
writeFileSync(process.argv[2] ?? 'mapa.png', Buffer.from(mapa.r.content[0].data, 'base64'));
const chko = (await call('parcela_v_bode', { lon: 13.89, lat: 48.91 })).json().parcely[0];
await call('ochrana_uzemi', { parcela_id: chko.id });
const pole = (await call('parcela_v_bode', { lon: 14.215, lat: 49.06 })).json().parcely[0];
await call('ochrana_uzemi', { parcela_id: pole.id });
assert.ok((await call('parcela_v_bode', { lon: 50.08, lat: 14.43 })).r.isError);
assert.ok((await call('detail_parcely', { parcela_id: '1' })).r.isError);
// Prameny: parcela bez hranic, protože území nemá úplnou digitální mapu.
const bezHranic = (await call('najdi_parcelu', { ku_kod: 732842, cislo: '31/30' })).json().parcely[0];
assert.equal((await call('detail_parcely', { parcela_id: bezHranic.id, hranice: true })).json().hranice_wgs84, null);
assert.match((await call('mapa_parcely', { parcela_id: bezHranic.id })).text, /nemá v RÚIAN hranice/);
if (!process.env.CUZK_API_KEY) assert.match((await call('kn_parcela', { parcela_id: PARCELA })).text, /CUZK_API_KEY/);
await client.close();
console.log('\nVŠE OK');

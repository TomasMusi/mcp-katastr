import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { apiKn, clearCache } from '../src/apikn.js';
import { Cache } from '../src/cache.js';
import { formatBpej, formatParcela, najdiParcelu, parseCislo, sqlText, vyrez } from '../src/ruian.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; delete process.env.CUZK_API_KEY; clearCache(); });
const mock = (status, body) => {
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify(body), { status }); };
  return calls;
};

test('číslo parcely', () => {
  assert.deepEqual(parseCislo('st. 12/3'), { stavebni: true, kmen: 12, poddeleni: 3 });
  assert.deepEqual(parseCislo(' 605 '), { stavebni: false, kmen: 605, poddeleni: null });
  assert.throws(() => parseCislo('1 OR 1=1'), /nerozumím/);
});
test('SQL uvozovky', () => assert.equal(sqlText("a' OR 'x"), "'a'' OR ''x'"));
test('stavební parcela má předponu st.', () => assert.equal(formatParcela({ id: 1, druhcislovanikod: 1, cisloparcely: '7' }).cislo, 'st. 7'));
test('formát BPEJ', () => assert.equal(formatBpej('54700'), '5.47.00'));
test('výřez je čtverec', () => assert.deepEqual(vyrez([[[0, 0], [10, 0], [10, 4]]], 5), [-5, -8, 15, 12]));

test('API KN bez klíče nic nevolá', async () => {
  const calls = mock(200, {});
  await assert.rejects(apiKn('/Parcely/1'), /CUZK_API_KEY/);
  assert.equal(calls.length, 0);
});
test('API KN posílá hlavičku ApiKey a šetří limit', async () => {
  process.env.CUZK_API_KEY = 'test';
  const calls = mock(200, { data: { id: 1 }, zpravy: [] });
  await apiKn('/Parcely/1'); await apiKn('/Parcely/1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers.ApiKey, 'test');
});
test('API KN: 429 se neopakuje', async () => {
  process.env.CUZK_API_KEY = 'test';
  const calls = mock(429, {});
  await assert.rejects(apiKn('/Parcely/1'), /limit/);
  assert.equal(calls.length, 1);
});

test('API KN: souběžné stejné dotazy stojí jedno volání', async () => {
  process.env.CUZK_API_KEY = 'test';
  const calls = mock(200, { data: { id: 1 }, zpravy: [] });
  await Promise.all([apiKn('/Parcely/1'), apiKn('/Parcely/1')]);
  assert.equal(calls.length, 1);
});
test('výřez zvládne obří polygon', () => {
  const ring = Array.from({ length: 300_000 }, (_, i) => [i % 100, i % 50]);
  assert.deepEqual(vyrez([ring], 0), [0, -25, 99, 74]);
});
test('najdi_parcelu: záměna st. na jeden dotaz', async () => {
  const calls = mock(200, { features: [{ attributes: { id: 9, druhcislovanikod: 1, cisloparcely: '1' } }] });
  const r = await najdiParcelu(784737, '1');
  assert.equal(calls.length, 1);
  assert.equal(r.parcely[0].cislo, 'st. 1');
  assert.match(r.upozorneni, /jinou parcelu/);
  assert.equal((await najdiParcelu(784737, 'st. 1')).upozorneni, undefined);
});
test('cache: velikost, platnost, chyby se neukládají', async () => {
  const c = new Cache(2, 1000);
  c.set('a', 1); c.set('b', 2); c.get('a'); c.set('c', 3);
  assert.deepEqual([c.get('a'), c.get('b'), c.get('c')], [1, undefined, 3]);
  const stara = new Cache(2, 0); stara.set('a', 1);
  assert.equal(stara.get('a'), undefined);
  await assert.rejects(c.load('x', async () => { throw new Error('výpadek'); }));
  assert.equal(await c.load('x', async () => 7), 7);
});

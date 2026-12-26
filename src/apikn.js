// Klient REST API KN – vyžaduje bezplatný klíč. Podle https://api-kn.cuzk.gov.cz/swagger (v1.0).
import { Cache } from './cache.js';
import { readJson, ToolError, USER_AGENT } from './http.js';

const BASE = 'https://api-kn.cuzk.gov.cz/api/v1';
const cache = new Cache(500, 60 * 60 * 1000);
export const clearCache = () => cache.clear();

export async function apiKn(path, params = {}, { cached = true } = {}) {
  const key = process.env.CUZK_API_KEY?.trim();
  if (!key) {
    throw new ToolError('Chybí CUZK_API_KEY. Klíč je zdarma na https://registrace.cuzk.gov.cz (přihlášení Identitou občana). '
      + 'Bez klíče fungují nástroje, které nezačínají kn_.');
  }
  if (!/^[\x21-\x7e]+$/.test(key)) throw new ToolError('CUZK_API_KEY obsahuje nepovolené znaky. Zkopíruj klíč znovu, celý a bez mezer.');
  const url = `${BASE}${path}${Object.keys(params).length ? `?${new URLSearchParams(params)}` : ''}`;
  return cached ? cache.load(url, () => volej(url, key)) : volej(url, key);
}

async function volej(url, key) {
  let res;
  try {
    // Záměrně bez opakování: i neúspěšné volání se počítá do denního limitu.
    res = await fetch(url, { headers: { ApiKey: key, Accept: 'application/json', 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new ToolError(`API KN neodpovídá (${e.name}).`);
  }
  if (!res.ok) {
    const detail = (await res.json().catch(() => null))?.detail;
    const text = {
      401: 'API KN odmítlo klíč. Je neplatný nebo vypršel; nový získáš na https://registrace.cuzk.gov.cz.',
      403: 'API KN odepřelo přístup.',
      404: 'V katastru nic takového není.',
      429: 'Denní limit API KN je vyčerpaný (500 volání fyzická osoba, 1000 právnická). Nástroje bez kn_ fungují dál.',
    }[res.status] ?? `API KN vrátilo HTTP ${res.status}.`;
    throw new ToolError(typeof detail === 'string' && detail ? `${text} ${detail}` : text);
  }
  const body = await readJson(res, 'API KN');
  const chyby = (body.zpravy ?? []).filter((z) => z.typZavaznosti === 'Chyba');
  if (chyby.length) throw new ToolError(`API KN: ${chyby.map((z) => z.text).join('; ')}`);
  return body;
}

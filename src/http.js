/** Chyba s textem určeným modelu/uživateli. */
export class ToolError extends Error {}

const TIMEOUT_MS = 30_000;
export const USER_AGENT = 'cuzk-mcp/0.1';

/** fetch s limitem času a jedním opakováním při výpadku sítě nebo chybě 5xx. Po vypršení času ne, klient MCP by se odpovědi nedočkal. */
export async function fetchRetry(url, init = {}) {
  const host = new URL(url).host;
  for (let pokus = 0; ; pokus++) {
    let res;
    try {
      res = await fetch(url, {
        ...init, headers: { 'User-Agent': USER_AGENT, ...init.headers }, signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      if (e.name === 'TimeoutError') throw new ToolError(`Server ${host} neodpovídá ani po ${TIMEOUT_MS / 1000} s, zkus to později.`);
      if (pokus < 1) continue;
      throw new ToolError(`Server ${host} neodpovídá (${e.name}).`);
    }
    if (res.ok) return res;
    if (res.status >= 500 && pokus < 1) continue;
    throw new ToolError(`Server ${host} vrátil HTTP ${res.status}.`);
  }
}

/** Tělo odpovědi jako JSON; při odstávce ČÚZK občas přijde HTML nebo spojení spadne v půlce. */
export async function readJson(res, sluzba) {
  const data = await res.json().catch(() => null);
  if (data === null || typeof data !== 'object') {
    throw new ToolError(`${sluzba} vrátilo nečitelnou odpověď, možná má odstávku. Zkus to později.`);
  }
  return data;
}

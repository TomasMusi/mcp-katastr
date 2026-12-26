/**
 * Paměť s omezenou velikostí a platností, čtení i zápis O(1).
 * Ukládá rozpracované dotazy (Promise), takže souběžné stejné dotazy se pošlou jen jednou.
 */
export class Cache {
  #m = new Map();
  constructor(max, ttlMs) { this.max = max; this.ttlMs = ttlMs; }

  get(key) {
    const hit = this.#m.get(key);
    if (!hit) return undefined;
    this.#m.delete(key);
    if (Date.now() - hit.t >= this.ttlMs) return undefined;
    this.#m.set(key, hit); // naposledy použité patří na konec
    return hit.v;
  }

  set(key, v) {
    this.#m.delete(key);
    this.#m.set(key, { t: Date.now(), v });
    if (this.#m.size > this.max) this.#m.delete(this.#m.keys().next().value);
  }

  load(key, fn) {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const p = fn();
    this.set(key, p);
    // Neúspěch si nepamatujeme.
    p.catch(() => { if (this.#m.get(key)?.v === p) this.#m.delete(key); });
    return p;
  }

  clear() { this.#m.clear(); }
}

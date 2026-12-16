const store = new Map();
export const __store = store;
export const WhereConditions = { beginsWith: (v) => ({ op: 'beginsWith', v }) };
class Q {
  constructor() { this.cond = null; this.n = 100; this.c = 0; }
  where(_p, cond) { this.cond = cond; return this; }
  limit(n) { this.n = n; return this; }
  cursor(c) { this.c = Number(c); return this; }
  async getMany() {
    const keys = [...store.keys()].filter((k) => !this.cond || k.startsWith(this.cond.v)).sort();
    const slice = keys.slice(this.c, this.c + this.n);
    const next = this.c + this.n < keys.length ? String(this.c + this.n) : undefined;
    return { results: slice.map((key) => ({ key, value: structuredClone(store.get(key)) })), nextCursor: next };
  }
}
export const kvs = {
  async get(k) { return store.has(k) ? structuredClone(store.get(k)) : undefined; },
  async set(k, v) { store.set(k, structuredClone(v)); },
  async delete(k) { store.delete(k); },
  query() { return new Q(); },
};
export default kvs;

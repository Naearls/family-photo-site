// "Server-Timing" on every API answer: how long the database took and how many questions it was asked, plus
// the whole time in the Worker. Browsers show it in the developer tools (Network > Timing), so a slow page
// can be pinned on the network, the Worker or the database without guessing. Nothing is stored.

const TIMED = new Set(['all', 'first', 'run', 'raw']);
/** The object under a timing wrapper (a statement, or the database: src/read-cache.js keys its memory on it). */
export const REAL = Symbol.for('family-photos.real');

/** A copy of `env` whose DB counts and times its queries into `t` ({ queries, ms }). */
export function withDbTiming(env, t) {
  const db = env?.DB;
  if (!db || typeof db.prepare !== 'function') return env;
  const time = async (work) => {
    const start = Date.now();
    try { return await work(); } finally { t.queries++; t.ms += Date.now() - start; }
  };
  const statement = (stmt) => new Proxy(stmt, {
    get(target, key) {
      if (key === REAL) return target;
      const value = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      if (key === 'bind') return (...args) => statement(value.apply(target, args));
      if (TIMED.has(key)) return (...args) => time(() => value.apply(target, args));
      return value.bind(target);
    },
  });
  const timedDb = new Proxy(db, {
    get(target, key) {
      if (key === REAL) return target;
      const value = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      if (key === 'prepare') return (sql) => statement(value.call(target, sql));
      // batch() gets the proxied statements back: hand it the real ones.
      if (key === 'batch') return (stmts) => time(() => value.call(target, stmts.map((s) => s?.[REAL] || s)));
      return value.bind(target);
    },
  });
  return new Proxy(env, { get: (target, key) => (key === 'DB' ? timedDb : Reflect.get(target, key, target)) });
}


/** The Server-Timing header value. */
export const timingHeader = (t, totalMs) => `db;desc="${t.queries} quer${t.queries === 1 ? "y" : "ies, times added up"}";dur=${t.ms}, worker;dur=${totalMs}`;

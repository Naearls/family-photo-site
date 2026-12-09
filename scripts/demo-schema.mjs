// Writes src/demo-schema.js: every migration in migrations/, as one SQL text the Worker runs
// to build the demo site's separate database from scratch (src/demo.js). Runs as part of the
// build (scripts/vendor.mjs), so the demo always matches the real database's tables; a test
// (test/demo.test.js) fails if the committed copy is out of date.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Splits SQL into statements without comments, each on one line (D1's exec() runs one per line), triggers whole. */
export function oneLinePerStatement(sql) {
  let out = '', cur = '', quote = null;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (quote) {
      cur += c;
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') { quote = c; cur += c; continue; }
    if (c === '-' && sql[i + 1] === '-') { while (i < sql.length && sql[i] !== '\n') i++; cur += ' '; continue; }
    if (c === ';') {
      const stmt = cur.replace(/\s+/g, ' ').trim();
      // A trigger's body has statements of its own: it ends only at "END;".
      if (/^CREATE\s+(TEMP\s+|TEMPORARY\s+)?TRIGGER\b/i.test(stmt) && !/\bEND$/i.test(stmt)) { cur += c; continue; }
      if (stmt) out += stmt + ';\n';
      cur = '';
      continue;
    }
    cur += c;
  }
  const rest = cur.replace(/\s+/g, ' ').trim();
  if (rest) out += rest + ';\n';
  return out;
}

export function buildSchema(dir = new URL('../migrations/', import.meta.url)) {
  return readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()
    .map((f) => oneLinePerStatement(readFileSync(new URL(f, dir), 'utf8'))).join('');
}

export function schemaModule() {
  return `// Made by scripts/demo-schema.mjs from migrations/: do not edit by hand.\n`
    + `// Every table the site uses, for building the demo site's own database (src/demo.js).\n`
    + `export const SCHEMA_SQL = ${JSON.stringify(buildSchema())};\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(new URL('../src/demo-schema.js', import.meta.url), schemaModule());
  console.log('Demo database schema written to src/demo-schema.js');
}

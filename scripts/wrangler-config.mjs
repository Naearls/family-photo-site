// Small text edits to wrangler.jsonc that keep its comments (used by deploy.mjs, make-template.mjs
// and get-updates.mjs).

const valueOf = (text, key) => text.match(new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`))?.[1] ?? null;

export const databaseName = (text) => valueOf(text, 'database_name');
export const databaseId = (text) => valueOf(text, 'database_id');
export const bucketName = (text) => valueOf(text, 'bucket_name');
/** The Worker's own name: the first "name" in the file, which is the top-level one. */
export const workerName = (text) => valueOf(text, 'name');
export const hasDatabaseId = (text) => /"database_id"\s*:\s*"[0-9a-f-]{36}"/.test(text);

const setValue = (text, key, value) => text.replace(new RegExp(`("${key}"\\s*:\\s*")[^"]*(")`), `$1${value}$2`);

/** Adds or replaces database_id, right after database_name. */
export function withDatabaseId(text, id) {
  if (databaseId(text) !== null) return setValue(text, 'database_id', id);
  return text.replace(/("database_name"\s*:\s*"[^"]*",?)(\s*\n)/, (m, line, nl) =>
    `${line.endsWith(',') ? line : `${line},`}${nl}      "database_id": "${id}",${nl}`);
}

/** Takes the database_id line (and the comment above it) out, for the public copy. */
export const withoutDatabaseId = (text) =>
  text.replace(/\n[ \t]*\/\/ Replace with the id[^\n]*/, '').replace(/\n[ \t]*"database_id"\s*:\s*"[^"]*",?/, '');

/**
 * A newer wrangler.jsonc (from the upstream copy) with this family's own names and ids kept:
 * the Worker's name, the database's name and id, and the photo storage's name.
 */
export function keepOwnResources(upstream, own) {
  let out = upstream;
  const name = workerName(own);
  if (name) out = setValue(out, 'name', name);
  const dbName = databaseName(own);
  if (dbName) out = setValue(out, 'database_name', dbName);
  const bucket = bucketName(own);
  if (bucket) out = setValue(out, 'bucket_name', bucket);
  const id = databaseId(own);
  if (id) out = withDatabaseId(out, id);
  return out;
}

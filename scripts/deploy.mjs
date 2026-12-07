// `npm run deploy`, also what Cloudflare runs after each push (Workers Builds).
// Brings the database up to date, then publishes the new version, so new code never meets old tables.
//
// A copy made with the "Deploy to Cloudflare" button may have no database_id in wrangler.jsonc. Then
// the id is looked up by the database's name; if there's no such database yet (the very first deploy),
// `wrangler deploy` creates it and the tables are set up straight after.
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { databaseName, hasDatabaseId, withDatabaseId } from './wrangler-config.mjs';

const CONFIG = new URL('../wrangler.jsonc', import.meta.url);
const run = (cmd) => execSync(cmd, { stdio: 'inherit' });
const migrate = () => run('npx wrangler d1 migrations apply DB --remote');

/** Fills in database_id from the account's databases, if one has the configured name. */
function findDatabaseId() {
  const text = readFileSync(CONFIG, 'utf8');
  if (hasDatabaseId(text)) return true;
  const name = databaseName(text);
  let list = [];
  try { list = JSON.parse(execSync('npx wrangler d1 list --json', { encoding: 'utf8' })); } catch { return false; }
  const db = list.find((d) => d.name === name);
  if (!db) return false;
  writeFileSync(CONFIG, withDatabaseId(text, db.uuid));
  console.log(`Using database ${name} (${db.uuid})`);
  return true;
}

if (findDatabaseId()) {
  migrate();
  run('npx wrangler deploy');
} else {
  run('npx wrangler deploy'); // creates the database and photo storage
  findDatabaseId();
  migrate();
}

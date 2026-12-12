// One-time migration: converts a Supabase CSV export of public.user_subscriptions into SQL for D1.
// Keeps each row's original UUID, because subscriber-derived NPC/Wanderer/Lord IDs depend on it.
//
//   node scripts/import-supabase-csv.mjs <export.csv> <output.sql>
//   npx wrangler d1 execute DB --remote --file <output.sql>
//
// The output contains subscriber emails: keep it out of the repository and delete it after use.
import { readFileSync, writeFileSync } from 'node:fs';

const COLUMNS = [
  'id', 'platform', 'subscriber_email', 'subscriber_id', 'is_active',
  'has_claimed_npc_editor', 'has_claimed_wanderer_editor', 'has_claimed_lord_editor',
  'npc_disable_pr_url', 'npc_disable_processed_at', 'npc_enable_pr_url', 'npc_enable_processed_at',
  'wanderer_disable_pr_url', 'wanderer_disable_processed_at', 'wanderer_enable_pr_url', 'wanderer_enable_processed_at',
  'lord_disable_pr_url', 'lord_disable_processed_at', 'lord_enable_pr_url', 'lord_enable_processed_at',
  'tier_id', 'tier_title', 'amount_sub', 'afdian_access_sent_at', 'created_at',
];
const BOOLEAN = new Set(['is_active', 'has_claimed_npc_editor', 'has_claimed_wanderer_editor', 'has_claimed_lord_editor']);
const TIMESTAMP = new Set(COLUMNS.filter((column) => column.endsWith('_at')));
const REQUIRED = new Set(['id', 'platform', 'subscriber_email', 'subscriber_id', 'created_at', ...BOOLEAN]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
    else field += char;
  }
  if (field || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row); }
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}

function sqlString(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

function convert(column, raw, line) {
  const fail = (reason) => { throw new Error(`Line ${line}, ${column}: ${reason}`); };
  if (raw === '') {
    if (REQUIRED.has(column)) fail('value is required');
    return 'NULL';
  }
  if (BOOLEAN.has(column)) {
    if (raw !== 'true' && raw !== 'false') fail(`expected true/false, got "${raw}"`);
    return raw === 'true' ? '1' : '0';
  }
  if (TIMESTAMP.has(column)) {
    // Postgres "2026-08-11 16:00:00.123456+00" -> ISO-8601 UTC (millisecond precision).
    const normalized = raw.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00');
    const date = new Date(normalized);
    if (Number.isNaN(date.getTime())) fail(`invalid timestamp "${raw}"`);
    return sqlString(date.toISOString());
  }
  if (column === 'amount_sub') {
    const amount = Number(raw);
    if (!Number.isFinite(amount) || amount < 0) fail(`invalid amount "${raw}"`);
    return String(amount);
  }
  if (column === 'id' && !UUID.test(raw)) fail('expected a UUID');
  if (column === 'platform' && !['patreon', 'afdian', 'boosty'].includes(raw)) fail(`unknown platform "${raw}"`);
  return sqlString(raw);
}

const [inputPath, outputPath] = process.argv.slice(2);
if (!inputPath || !outputPath) {
  console.error('Usage: node scripts/import-supabase-csv.mjs <export.csv> <output.sql>');
  process.exit(1);
}

const [header, ...rows] = parseCsv(readFileSync(inputPath, 'utf8'));
const missing = COLUMNS.filter((column) => !header.includes(column));
if (missing.length) throw new Error(`The export is missing columns: ${missing.join(', ')}`);
const ignored = header.filter((column) => !COLUMNS.includes(column));

const statements = rows.map((row, index) => {
  if (row.length !== header.length) throw new Error(`Line ${index + 2}: expected ${header.length} fields, got ${row.length}`);
  const values = COLUMNS.map((column) => convert(column, row[header.indexOf(column)], index + 2));
  return `INSERT INTO user_subscriptions (${COLUMNS.join(', ')}) VALUES (${values.join(', ')});`;
});

writeFileSync(outputPath, `${statements.join('\n')}\n`);
const count = (column) => rows.filter((row) => row[header.indexOf(column)] === 'true').length;
console.log(JSON.stringify({
  rows: rows.length,
  active: count('is_active'),
  npcClaims: count('has_claimed_npc_editor'),
  wandererClaims: count('has_claimed_wanderer_editor'),
  lordClaims: count('has_claimed_lord_editor'),
  ignoredColumns: ignored,
}));

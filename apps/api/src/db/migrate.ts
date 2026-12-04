import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

// Aplica as migrations SQL de apps/api/drizzle/*.sql, em ordem.
// Exige DATABASE_URL — nunca migra o JSON local.
// Uso: npm run db:migrate -w @interviewia/api
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL não definida. Exemplo: DATABASE_URL=postgres://copilot:copilot@localhost:5432/copilot npm run db:migrate -w @interviewia/api');
  process.exit(1);
}
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
const client = new Client({ connectionString: url });
await client.connect();
try {
  for (const file of files) {
    const sql = readFileSync(path.join(dir, file), 'utf8');
    await client.query(sql);
    console.log(`migration aplicada: ${file}`);
  }
  console.log('migrations ok');
} finally {
  await client.end();
}

// First install on a shared PostgreSQL (D-85): create the ax_app role, the ax_demo database and the
// ax schema with an administrator account, then forget the administrator password. Run by
// deploy/windows/install.ps1; the administrator password comes only through AX_SETUP_ADMIN_PASSWORD
// in this process's environment and is never written anywhere. Safe to run again.
import pg from 'pg';
import { config } from './config.ts';
import { quoteIdent } from './db/sql.ts';

const adminUser = process.env.AX_SETUP_ADMIN_USER ?? 'postgres';
const adminPassword = process.env.AX_SETUP_ADMIN_PASSWORD;
if (!adminPassword) {
  console.error('AX_SETUP_ADMIN_PASSWORD가 없습니다');
  process.exit(1);
}
const { user, password, database, schema } = config.pg;
const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

const admin = (db: string) =>
  new pg.Client({ host: config.pg.host, port: config.pg.port, user: adminUser, password: adminPassword, database: db });

const c1 = admin('postgres');
await c1.connect();
const role = await c1.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [user]);
if (role.rowCount) await c1.query(`ALTER ROLE ${quoteIdent(user)} WITH LOGIN PASSWORD ${lit(password)}`);
else await c1.query(`CREATE ROLE ${quoteIdent(user)} WITH LOGIN PASSWORD ${lit(password)}`);
const dbExists = await c1.query('SELECT 1 FROM pg_database WHERE datname = $1', [database]);
if (!dbExists.rowCount) await c1.query(`CREATE DATABASE ${quoteIdent(database)} OWNER ${quoteIdent(user)} ENCODING 'UTF8' TEMPLATE template0`);
await c1.end();

const c2 = admin(database);
await c2.connect();
await c2.query(`CREATE SCHEMA IF NOT EXISTS ${quoteIdent(schema)} AUTHORIZATION ${quoteIdent(user)}`);
await c2.end();

console.log(`setup-db 완료 — 계정 ${user}, 데이터베이스 ${database}, 스키마 ${schema} (다른 데이터베이스는 건드리지 않음)`);

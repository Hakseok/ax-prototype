// npm run db:reset-state — clear the screen processing records (app_state) and keep the seeded data.
// The save history (app_state_history) is kept, with a NULL row per cleared record set.
import { connect } from './db/sql.ts';
import { deleteState, readState } from './db/state.ts';

const pool = await connect();
const rows = await readState(pool);
for (const r of rows) await deleteState(pool, r.key, null);
await pool.close();
console.log(`db:reset-state — 처리 기록 ${rows.length}묶음 초기화${rows.length ? `: ${rows.map((r) => r.key).join(', ')}` : ''}`);

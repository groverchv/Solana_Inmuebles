import pg from 'pg';
import { config } from '../config.js';

const { Pool } = pg;

/**
 * Pool contra el session pooler de Supabase.
 * El pooler de sesión soporta conexiones persistentes — ideal para este servicio.
 */
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  // El pooler de Supabase requiere SSL
  ssl: { rejectUnauthorized: false },
});

pool.on('error', (err) => {
  console.error('[db] error inesperado en cliente idle:', err.message);
});

export async function query<T = any>(text: string, params?: any[]): Promise<T[]> {
  const res = await pool.query(text, params);
  return res.rows as T[];
}

export async function queryOne<T = any>(text: string, params?: any[]): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

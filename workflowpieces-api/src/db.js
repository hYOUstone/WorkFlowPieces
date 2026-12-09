import pg from 'pg';
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
export const query = (sql, params=[]) => pool.query(sql,params);

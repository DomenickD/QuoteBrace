const { pool } = require('../db');
const { randomUUID } = require('node:crypto');

async function save(q,prices=[]) {
  q.updatedAt = new Date().toISOString();
  const previous = q.version || 0;
  q.version = previous + 1;
  const result = previous
    ? await pool.query(
        `WITH saved AS (
          UPDATE quotes SET updated=$1, body=$2 WHERE id=$3 AND owner=$4 AND (body->>'version')::int=$5 RETURNING owner
        ), history AS (
          INSERT INTO material_prices(id,owner,recorded,body)
          SELECT item->>'id',saved.owner,(item->>'date')::timestamptz,item
          FROM saved CROSS JOIN jsonb_array_elements($6::jsonb) item
        ) SELECT owner FROM saved`,
        [q.updatedAt, JSON.stringify(q), q.id, q.ownerUserId, previous,JSON.stringify(prices)])
    : await pool.query('INSERT INTO quotes VALUES($1,$2,$3,$4)',
        [q.id, q.ownerUserId, q.updatedAt, JSON.stringify(q)]);
  if (!result.rowCount) throw Object.assign(new Error(), {status:409, publicMessage:'Quote changed elsewhere. Reopen it before editing.'});
  return q;
}

async function get(id) {
  const { rows } = await pool.query('SELECT body FROM quotes WHERE id=$1', [id]);
  return rows[0] ? rows[0].body : null;
}

async function listByOwner(owner) {
  const { rows } = await pool.query(
    `SELECT id, updated AS "updatedAt", body->'customer'->>'name' AS customer,
      body->>'jobType' AS "jobType", body->>'status' AS status
     FROM quotes WHERE owner=$1 ORDER BY updated DESC`, [owner]);
  return rows;
}

async function workers(owner) {
  const { rows } = await pool.query(
    'SELECT id,name,"dayRate","payType","hoursPerDay" FROM workers WHERE owner=$1 ORDER BY name', [owner]);
  return rows;
}

async function saveWorker(owner,name,dayRate,payType='daily',hoursPerDay=8) {
  const { rows } = await pool.query(
    `INSERT INTO workers(id,owner,name,"dayRate","payType","hoursPerDay") VALUES($1,$2,$3,$4,$5,$6)
     ON CONFLICT(owner,name)
     DO UPDATE SET "dayRate"=excluded."dayRate","payType"=excluded."payType","hoursPerDay"=excluded."hoursPerDay"
     RETURNING id,name,"dayRate","payType","hoursPerDay"`,
    [randomUUID(), owner, name, dayRate, payType, hoursPerDay]);
  return rows[0];
}

async function remove(q) {
  const result = await pool.query(
    `DELETE FROM quotes WHERE id=$1 AND owner=$2 AND (body->>'version')::int=$3`,
    [q.id,q.ownerUserId,q.version]);
  if (!result.rowCount) throw Object.assign(new Error(), {status:409, publicMessage:'This quote changed. Reload before deleting.'});
}

module.exports = { save, get, listByOwner, workers, saveWorker, remove };

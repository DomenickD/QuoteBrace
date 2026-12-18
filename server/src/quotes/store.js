const db = require('../db');
const { randomUUID } = require('node:crypto');

function save(q) {
  q.updatedAt = new Date().toISOString();
  const previous = q.version || 0;
  q.version = previous + 1;
  const result = previous
    ? db.prepare("UPDATE quotes SET updated=?, body=? WHERE id=? AND owner=? AND json_extract(body,'$.version')=?")
        .run(q.updatedAt, JSON.stringify(q), q.id, q.ownerUserId, previous)
    : db.prepare('INSERT INTO quotes VALUES(?,?,?,?)').run(q.id,q.ownerUserId,q.updatedAt,JSON.stringify(q));
  if (!result.changes) throw Object.assign(new Error(), {status:409, publicMessage:'Quote changed elsewhere. Reopen it before editing.'});
  return q;
}

function get(id) {
  const row = db.prepare('SELECT body FROM quotes WHERE id=?').get(id);
  return row ? JSON.parse(row.body) : null;
}

function listByOwner(owner) {
  return db.prepare(`SELECT id, updated AS updatedAt, json_extract(body,'$.customer.name') AS customer,
    json_extract(body,'$.jobType') AS jobType, json_extract(body,'$.status') AS status
    FROM quotes WHERE owner=? ORDER BY updated DESC`).all(owner);
}

function workers(owner) {
  return db.prepare('SELECT id,name,dayRate FROM workers WHERE owner=? ORDER BY name').all(owner);
}

function saveWorker(owner,name,dayRate) {
  return db.prepare(`INSERT INTO workers VALUES(?,?,?,?) ON CONFLICT(owner,name)
    DO UPDATE SET dayRate=excluded.dayRate RETURNING id,name,dayRate`).get(randomUUID(),owner,name,dayRate);
}

module.exports = { save, get, listByOwner, workers, saveWorker,
  remove: id => db.prepare('DELETE FROM quotes WHERE id=?').run(id) };

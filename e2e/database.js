// Reuse the production SQL and migration against disposable in-memory Postgres.
const {PGlite} = require('@electric-sql/pglite');
const {citext} = require('@electric-sql/pglite/contrib/citext');
const db = new PGlite({extensions:{citext}});
const {pool} = require('../server/src/db');
pool.query = async (sql,args)=>{
  if (!args && sql.includes('CREATE EXTENSION')) return db.exec(sql);
  const result=await db.query(sql,args);
  return {...result,rowCount:result.affectedRows || result.rows.length};
};
pool.end = ()=>db.close();

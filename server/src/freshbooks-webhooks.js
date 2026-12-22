const express = require('express');
const {createHmac,randomUUID,timingSafeEqual} = require('node:crypto');
const {pool} = require('./db');
const invoices = require('./quotes/invoices');
const {check} = require('./quotes/model');

const paymentEvents = new Set(['payment.create','payment.update','payment.delete']);
const idPattern = /^[1-9]\d{0,19}$/;
const one = async(sql,args)=>(await pool.query(sql,args)).rows[0];
const route = handler=>(req,res,next)=>handler(req,res).catch(next);

// FreshBooks signs form parameters in wire order, with string values and
// Python-style JSON separators. Reject duplicate parameters before verifying.
function signedPayload(raw) {
  const pairs = [...new URLSearchParams(raw)];
  check(pairs.length>0 && new Set(pairs.map(([key])=>key)).size===pairs.length,'Invalid callback.',400);
  const asciiJson = value=>JSON.stringify(value).replace(/[\u007f-\uffff]/g,
    char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
  return {
    body:Object.fromEntries(pairs),
    canonical:'{'+pairs.map(([key,value])=>asciiJson(key)+': '+asciiJson(value)).join(', ')+'}'
  };
}

module.exports = function createWebhooks({enabled,origin,connection,accessFor,call,seal,decrypt,refreshPayment}) {
  const settings = express.Router();
  const receiver = express.Router();
  const path = account=>'/events/account/'+encodeURIComponent(account)+'/events/callbacks';
  const uri = id=>origin+'/api/webhooks/freshbooks/'+id;
  const find = (owner,account)=>one('SELECT * FROM freshbooks_webhooks WHERE owner=$1 AND account=$2',[owner,account]);

  async function status(owner,account) {
    if (!enabled) return {enabled:false};
    const hook = account && await find(owner,account);
    return {enabled:true,state:!hook?'off':hook.verified?'active':hook.verifier?'ready':'waiting'};
  }

  async function selected(req) {
    check(enabled,'FreshBooks webhooks are disabled.',503);
    const c = await connection(req.user.id);
    check(c?.account && c.account===req.body.account,'Save your FreshBooks business first.',409);
    return c;
  }

  settings.post('/register',route(async(req,res)=>{
    const owner = req.user.id;
    const c = await selected(req);
    const access = await accessFor(owner,c);
    const id = randomUUID();
    const created = await one(`INSERT INTO freshbooks_webhooks(id,owner,account) VALUES($1,$2,$3)
      ON CONFLICT(owner,account) DO NOTHING RETURNING id`,[id,owner,c.account]);
    check(created,'A webhook already exists for this business. Check verification status.',409);
    try {
      const result = await call(path(c.account),access,{callback:{event:'payment',uri:uri(id)}});
      const callback = String(result?.response?.result?.callback?.callbackid ?? '');
      check(idPattern.test(callback),'FreshBooks registration was not confirmed. Check verification status.',502);
      await pool.query('UPDATE freshbooks_webhooks SET callback=$2 WHERE id=$1',[id,callback]);
    } catch(error) {
      if (error.rejected) await pool.query('DELETE FROM freshbooks_webhooks WHERE id=$1',[id]);
      throw error;
    }
    res.status(201).json(await status(owner,c.account));
  }));

  async function recoverCallback(hook,access) {
    if (hook.callback) return hook.callback;
    const result = await call(path(hook.account)+'?'+new URLSearchParams({'search[uri]':uri(hook.id)}),access);
    const list = result?.response?.result?.callbacks;
    check(Array.isArray(list),'Could not confirm the FreshBooks registration.',502);
    const matches = list.filter(item=>item.uri===uri(hook.id) && item.event==='payment');
    if (!matches.length) return null;
    check(matches.length===1 && idPattern.test(String(matches[0].callbackid)),
      'Could not uniquely confirm the FreshBooks subscription.',409);
    return String(matches[0].callbackid);
  }

  settings.post('/verify',route(async(req,res)=>{
    const owner = req.user.id;
    const c = await selected(req);
    const hook = await find(owner,c.account);
    check(hook,'Register payment updates first.',409);
    if (hook.verified) return res.json(await status(owner,c.account));
    check(hook.verifier,'FreshBooks has not delivered its verification callback yet. Check again shortly.',409);
    const access = await accessFor(owner,c);
    const callback = await recoverCallback(hook,access);
    check(callback && callback===hook.challenge_callback,'Verification did not match the FreshBooks registration.',409);
    const verifier = decrypt('webhook:'+hook.id,hook.verifier);
    const result = await call(path(c.account)+'/'+callback,access,{callback:{verifier}},'PUT');
    check(result?.response?.result?.callback?.verified===true,'FreshBooks has not confirmed verification.',502);
    await pool.query('UPDATE freshbooks_webhooks SET verified=true,callback=$2 WHERE id=$1',[hook.id,callback]);
    res.json(await status(owner,c.account));
  }));

  async function remove(owner,hook,c) {
    // Stop accepting events immediately, even if FreshBooks is unreachable.
    await pool.query('DELETE FROM freshbooks_webhooks WHERE owner=$1 AND id=$2',[owner,hook.id]);
    try {
      const access = await accessFor(owner,c);
      const callback = await recoverCallback(hook,access);
      if (callback) await call(path(hook.account)+'/'+callback,access,undefined,'DELETE');
      return true;
    } catch {
      return false;
    }
  }

  settings.post('/remove',route(async(req,res)=>{
    const owner = req.user.id;
    const c = await selected(req);
    const hook = await find(owner,c.account);
    const removed = !hook || await remove(owner,hook,c);
    res.json({removed});
  }));

  async function removeAll(owner) {
    const c = await connection(owner);
    const {rows} = await pool.query('SELECT * FROM freshbooks_webhooks WHERE owner=$1',[owner]);
    let removed = true;
    for (const hook of rows) removed = await remove(owner,hook,c) && removed;
    return removed;
  }

  receiver.post('/:id', (req,res,next)=>enabled?next():res.sendStatus(404),
    express.text({type:'application/x-www-form-urlencoded',limit:'16kb'}),
    route(async(req,res)=>{
      check(typeof req.body==='string','Expected a form callback.',415);
      check(/^[a-f0-9-]{36}$/.test(req.params.id),'Callback not found.',404);
      const hook = await one('SELECT * FROM freshbooks_webhooks WHERE id=$1',[req.params.id]);
      check(hook,'Callback not found.',404);
      const {body,canonical} = signedPayload(req.body);
      if (!hook.verified && body.verifier) {
        const callback = body.callback_id ?? body.callbackid ?? body.object_id;
        check(idPattern.test(callback) && /^[^\s\x00-\x1f]{10,256}$/.test(body.verifier) &&
          (!hook.callback || hook.callback===callback) && (!body.account_id || hook.account===body.account_id),
          'Invalid verification callback.',400);
        await pool.query(`UPDATE freshbooks_webhooks SET verifier=$2,challenge_callback=$3
          WHERE id=$1 AND verified=false AND (callback IS NULL OR callback=$3)`,
        [hook.id,seal('webhook:'+hook.id,body.verifier),callback]);
        return res.sendStatus(204);
      }
      check(hook.verified && hook.verifier,'Callback not verified.',403);
      const signature = req.get('X-FreshBooks-Hmac-SHA256') ?? '';
      const expected = createHmac('sha256',decrypt('webhook:'+hook.id,hook.verifier)).update(canonical).digest();
      const provided = Buffer.from(signature,'base64');
      check(/^[A-Za-z0-9+/]{43}=$/.test(signature) && provided.length===expected.length &&
        timingSafeEqual(provided,expected) && body.account_id===hook.account,'Invalid callback signature or account.',403);
      if (!paymentEvents.has(body.name)) return res.sendStatus(204);
      check(idPattern.test(body.object_id),'Invalid payment event.',400);

      // The event identifies a payment. A deleted payment may no longer be
      // readable, so refresh the connected business's exported invoices.
      // Queue one job per invoice and coalesce repeated notifications.
      await pool.query(`INSERT INTO freshbooks_webhook_jobs(hook,invoice)
        SELECT h.id,i.id FROM freshbooks_webhooks h
        JOIN freshbooks_connections c ON c.owner=h.owner AND c.account=h.account
        JOIN invoices i ON i.owner=h.owner AND i.export->>'account'=h.account
        WHERE h.id=$1 AND h.verified AND i.export->>'status'='exported'
        ON CONFLICT(hook,invoice) DO UPDATE SET generation=freshbooks_webhook_jobs.generation+1,
          attempts=0,run_after=LEAST(freshbooks_webhook_jobs.run_after,now())`,[hook.id]);
      res.sendStatus(204);
    }));

  function startWorker() {
    if (!enabled) return ()=>{};
    let running = false;
    async function tick() {
      if (running) return;
      running = true;
      try {
        const lease = randomUUID();
        const job = await one(`UPDATE freshbooks_webhook_jobs j SET lease=$1,lease_until=now()+interval '90 seconds'
          FROM (SELECT w.hook,w.invoice,h.owner,h.account FROM freshbooks_webhook_jobs w
            JOIN freshbooks_webhooks h ON h.id=w.hook
            WHERE w.run_after<=now() AND (w.lease_until IS NULL OR w.lease_until<now())
            ORDER BY w.run_after,w.hook,w.invoice LIMIT 1 FOR UPDATE OF w SKIP LOCKED) picked
          WHERE j.hook=picked.hook AND j.invoice=picked.invoice
          RETURNING j.*,picked.owner,picked.account`,[lease]);
        if (!job) return;
        let failed = false;
        try {
          const c = await connection(job.owner);
          const invoice = await invoices.get(job.owner,job.invoice);
          if (c?.account===job.account && invoice?.integration?.status==='exported') {
            const access = await accessFor(job.owner,c);
            await refreshPayment(job.owner,invoice,job.account,access);
          }
        } catch {
          failed = true;
        }
        const args = [job.hook,job.invoice,lease,job.generation];
        if (!failed || job.attempts>=5) {
          await pool.query(`DELETE FROM freshbooks_webhook_jobs
            WHERE hook=$1 AND invoice=$2 AND lease=$3 AND generation=$4`,args);
        }
        await pool.query(`UPDATE freshbooks_webhook_jobs SET lease=NULL,lease_until=NULL,
          attempts=CASE WHEN generation=$4 THEN attempts+1 ELSE attempts END,
          run_after=CASE WHEN generation=$4 THEN now()+($5::int * interval '1 second') ELSE now() END
          WHERE hook=$1 AND invoice=$2 AND lease=$3`,[...args,Math.min(300,5*2**job.attempts)]);
      } catch {
        console.error('FreshBooks webhook queue processing failed.');
      } finally {
        running = false;
      }
    }
    const timer = setInterval(tick,1000);
    timer.unref();
    return ()=>clearInterval(timer);
  }
  return {settings,receiver,status,startWorker,removeAll};
};

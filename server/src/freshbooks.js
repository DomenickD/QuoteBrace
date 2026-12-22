const router = require('express').Router();
const crypto = require('node:crypto');
const {pool} = require('./db');
const {check} = require('./quotes/model');
const invoices = require('./quotes/invoices');
const {FRESHBOOKS_ENABLED, FRESHBOOKS_CLIENT_ID:client_id, FRESHBOOKS_CLIENT_SECRET:client_secret,
  FRESHBOOKS_REDIRECT_URI:redirect_uri, FRESHBOOKS_TOKEN_ENCRYPTION_KEY:key} = process.env;
const enabled = FRESHBOOKS_ENABLED==='true' && !!client_id && !!client_secret &&
  /^https:\/\//.test(redirect_uri) && URL.canParse(redirect_uri) && /^[a-f0-9]{64}$/i.test(key);
const hash = value=>crypto.createHash('sha256').update(value).digest('hex');
const one = async(sql,args)=>(await pool.query(sql,args)).rows[0];
const connection = owner=>one('SELECT * FROM freshbooks_connections WHERE owner=$1',[owner]);
const route = fn=>(req,res,next)=>fn(req.user.id,req,res).catch(next);

function seal(owner,data) {
  const iv=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);
  cipher.setAAD(Buffer.from(owner));
  const bytes=cipher.update(JSON.stringify(data));
  return Buffer.concat([iv,bytes,cipher.final(),cipher.getAuthTag()]).toString('base64');
}
function encrypt(owner,token) {
  check(token?.access_token && token.refresh_token && token.expires_in>0,'Reconnect FreshBooks.',502);
  return seal(owner,{access:token.access_token,refresh:token.refresh_token,expires:Date.now()+token.expires_in*1000});
}
function decrypt(owner,encoded) {
  try {
    const buf=Buffer.from(encoded,'base64');
    const cipher=crypto.createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),buf.subarray(0,12));
    cipher.setAAD(Buffer.from(owner));
    cipher.setAuthTag(buf.subarray(-16));
    return JSON.parse(Buffer.concat([cipher.update(buf.subarray(12,-16)),cipher.final()]));
  } catch { check(false,'Reconnect FreshBooks in Settings.',409); }
}

async function call(path,access,data,method=data?'POST':'GET') {
  let response;
  try {
    response=await fetch('https://api.freshbooks.com'+path,{
      method,redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{'Content-Type':'application/json',...(access?{Authorization:'Bearer '+access}:{})},
      body:data?JSON.stringify(data):undefined
    });
    if(response.ok) return response.status===204?{}:await response.json();
  } catch { check(false,'FreshBooks did not confirm the request. Check the account before retrying.',502); }
  const messages={401:'Reconnect FreshBooks in Settings.',403:'Check FreshBooks business permissions.',
    409:'Invoice number conflict. Review FreshBooks.',429:'FreshBooks rate limit reached. Try again later.'};
  const err=new Error();
  err.rejected=[400,401,403,404,409,422,429].includes(response.status);
  err.status=response.status===429?429:502;
  err.publicMessage=messages[response.status] || 'FreshBooks request failed. Check the account and invoice details.';
  throw err;
}
const token = data=>call('/auth/oauth/token',null,{client_id,client_secret,redirect_uri,...data});

// A compare-and-swap lease works across replicas. Never replay a refresh
// token after an ambiguous provider response. Reauthorization replaces it.
async function accessFor(owner,c) {
  const t=decrypt(owner,c.tokens);
  if(t.expires>Date.now()+60000) return t.access;
  const lease=crypto.randomUUID();
  check(await one(`UPDATE freshbooks_connections SET refreshing=$3,started=now()
    WHERE owner=$1 AND tokens=$2 AND refreshing IS NULL RETURNING owner`,[owner,c.tokens,lease]),
    'FreshBooks is refreshing. Retry shortly or reconnect in Settings.',409);
  try {
    const fresh=await token({grant_type:'refresh_token',refresh_token:t.refresh});
    check(await one(`UPDATE freshbooks_connections SET tokens=$3,refreshing=NULL
      WHERE owner=$1 AND refreshing=$2 RETURNING owner`,[owner,lease,encrypt(owner,fresh)]),'Connection changed.',409);
    return fresh.access_token;
  } catch(e) {
    if(e.rejected) await pool.query('UPDATE freshbooks_connections SET refreshing=NULL WHERE owner=$1 AND refreshing=$2',[owner,lease]);
    check(false,'Could not renew FreshBooks access. Reconnect in Settings.',502);
  }
}

const webhooks=require('./freshbooks-webhooks')({
  enabled:enabled && process.env.FRESHBOOKS_WEBHOOKS_ENABLED==='true',
  origin:enabled ? new URL(redirect_uri).origin : '',
  connection,accessFor,call,seal,decrypt,refreshPayment
});
router.get('/status',route(async(owner,req,res)=>{
  const c=enabled && await connection(owner);
  res.json({enabled,connected:!!c?.tokens,businesses:c?.businesses||[],account:c?.account,preferred:!!c?.preferred,webhooks:await webhooks.status(owner,c?.account)});
}));
router.use((req,res,next)=>enabled?next():res.status(503).json({error:'FreshBooks is disabled or not configured.'}));
router.use('/webhooks',webhooks.settings);
router.get('/connect',route(async(owner,req,res)=>{
  const state=crypto.randomBytes(32).toString('hex');
  await pool.query(`INSERT INTO freshbooks_oauth VALUES($1,$2,$3,now()+interval '10 minutes')
    ON CONFLICT(session) DO UPDATE SET owner=$2,state=$3,expires=excluded.expires`,[hash(req.sessionID),owner,hash(state)]);
  res.redirect('https://auth.freshbooks.com/oauth/authorize/?'+new URLSearchParams({
    client_id,redirect_uri,response_type:'code',state}));
}));
router.get('/callback',route(async(owner,req,res)=>{
  res.set('Referrer-Policy','no-referrer');
  const {state,code}=req.query;
  check(typeof state==='string' && await one(`DELETE FROM freshbooks_oauth WHERE session=$1 AND owner=$2
    AND state=$3 AND expires>now() RETURNING owner`,[hash(req.sessionID),owner,hash(state)]),'Invalid or expired authorization.',403);
  if(typeof code!=='string') return res.redirect('/?freshbooks=cancelled');
  try {
    const t=await token({grant_type:'authorization_code',code});
    const me=await call('/auth/api/v1/users/me',t.access_token);
    const businesses=me.response.business_memberships.filter(m=>m.business?.account_id)
      .map(({business:b})=>({id:b.id,account:String(b.account_id),name:b.name}));
    check(businesses.length,'No accounting businesses found.');
    await pool.query(`INSERT INTO freshbooks_connections(owner,tokens,businesses) VALUES($1,$2,$3)
      ON CONFLICT(owner) DO UPDATE SET tokens=$2,businesses=$3,account=NULL,refreshing=NULL,preferred=false`,
      [owner,encrypt(owner,t),JSON.stringify(businesses)]);
    res.redirect('/?freshbooks=connected');
  } catch { res.redirect('/?freshbooks=failed'); }
}));
router.post('/business',route(async(owner,{body},res)=>{
  const c=await connection(owner);
  check(c?.businesses.some(b=>b.account===body.account),'Choose a connected FreshBooks business.');
  check(await one('UPDATE freshbooks_connections SET account=$2,preferred=$3 WHERE owner=$1 AND tokens=$4 RETURNING owner',
    [owner,body.account,body.preferred===true,c.tokens]),'Reconnect FreshBooks.',409);
  res.json({ok:true});
}));
router.post('/disconnect',route(async(owner,req,res)=>{
  await pool.query('DELETE FROM freshbooks_oauth WHERE owner=$1',[owner]);
  const hooksRemoved=await webhooks.removeAll(owner);
  const c=await one('DELETE FROM freshbooks_connections WHERE owner=$1 RETURNING tokens',[owner]);
  if(c) {
    try { await call('/auth/oauth/revoke',null,{client_id,client_secret,token:decrypt(owner,c.tokens).refresh}); }
    catch { return res.json({warning:'Disconnected locally. Verify revocation in FreshBooks.'}); }
  }
  res.json(hooksRemoved ? {ok:true} : {warning:'Disconnected locally. Remove the payment subscription in FreshBooks.'});
}));

const cents = n=>Math.round(Number(n)*100);
function payload(i,number,client,date) {
  check(!i.tax && !i.paid && !i.discount,'Dollar taxes, discounts and payments cannot be mapped safely. Keep this invoice in QuoteBrace.');
  const days=(Date.parse(i.dueDate)-Date.parse(date))/86400000;
  check(Number.isInteger(days)&&days>=0,'Choose a due date today or later.');
  const lines=i.scopeSummary?.length ? i.scopeSummary.map(row=>{
    const qty=row.quantityNeeded;
    // Preserve the approved selling amount even for fractional pack prices.
    const exact=Number.isInteger(qty)&&qty>0&&cents(row.amount)%qty===0;
    return {name:row.name,description:qty+' '+row.unit,qty:exact?qty:1,
      unit_cost:{amount:(row.amount/(exact?qty:1)).toFixed(2),code:'USD'}};
  }) : [{name:i.jobType,qty:1,unit_cost:{amount:i.total.toFixed(2),code:'USD'}}];
  check(lines.reduce((sum,l)=>sum+l.qty*cents(l.unit_cost.amount),0)===cents(i.totalAmount),
    'Line amounts do not match the approved total.');
  return {invoice_number:number,customerid:Number(client),currency_code:'USD',create_date:date,due_offset_days:days,
    notes:[i.jobType,i.dimensions,i.customer.address,'Quote '+i.quoteId].filter(Boolean).join('\n'),terms:i.terms,lines};
}

async function matching(owner,account,i,api) {
  const email=i.customer.email?.trim().toLowerCase();
  check(email,'Add a customer email to the quote before creating a draft for FreshBooks.');
  const key=email;
  const saved=await one('SELECT client FROM freshbooks_clients WHERE owner=$1 AND account=$2 AND customer=$3',[owner,account,key]);
  const result=await api('users/clients?search[email]='+encodeURIComponent(email)+'&per_page=100');
  check(Array.isArray(result?.clients) && !(result.pages>1),'Narrow the FreshBooks customer matches before continuing.',409);
  const clients=result.clients.filter(c=>c.email?.trim().toLowerCase()===email).map(c=>({
    id:String(c.id??c.userid),name:[c.organization,c.fname,c.lname].filter(Boolean).join(' '),email:c.email,
    saved:String(c.id??c.userid)===saved?.client
  }));
  check(!saved || clients.length,'A prior client link or creation is unresolved. Verify the email in FreshBooks.',409);
  return {key,clients};
}

async function finish(owner,i,state,remote) {
  const valid=remote?.invoice_number===state.number && String(remote.customerid)===state.client &&
    remote.amount?.code==='USD' && cents(remote.amount.amount)===cents(i.totalAmount) &&
    (remote.v3_status==='draft'||(!remote.v3_status && remote.status===1)) && !!(remote.invoiceid||remote.id);
  const next={...state,status:valid?'exported':'review',externalId:remote?.invoiceid||remote?.id,
    externalStatus:remote?.v3_status||remote?.status,remoteTotal:remote?.amount?.amount,
    updated:new Date().toISOString()};
  await pool.query('UPDATE invoices SET export=$3 WHERE owner=$1 AND id=$2 AND export=$4',[owner,i.id,next,state]);
  return next;
}

// Read-only. Never touches invoices.body, invoices.posted or invoice_payments -
// QuoteBrace's own payment ledger stays independent of this FreshBooks snapshot.
async function syncPayments(owner,i,state,remote) {
  check(remote?.amount?.code==='USD' && remote?.outstanding?.code==='USD' &&
    remote.amount.amount!=null && remote.outstanding.amount!=null &&
    cents(remote.amount.amount)===cents(i.totalAmount),
    'FreshBooks returned a different invoice total or currency. Check manually.',409);
  const totalCents=cents(remote.amount.amount);
  const outstandingCents=cents(remote?.outstanding?.amount);
  check(Number.isInteger(totalCents) && Number.isInteger(outstandingCents) &&
    outstandingCents>=0 && outstandingCents<=totalCents,
    'FreshBooks returned an amount QuoteBrace could not read. Check manually.',502);
  const next={...state,fbStatus:remote.v3_status||'unknown',
    fbPaidCents:totalCents-outstandingCents,fbOutstandingCents:outstandingCents,
    fbSyncedAt:new Date().toISOString()};
  const result=await pool.query('UPDATE invoices SET export=$3 WHERE owner=$1 AND id=$2 AND export=$4',
    [owner,i.id,next,state]);
  check(result.rowCount,'A newer payment check finished. Try again.',409);
  return next;
}

async function refreshPayment(owner,i,account,access) {
  const state=i?.integration;
  check(state?.status==='exported' && state.account===account,
    'Export and confirm the FreshBooks draft before syncing payments.',409);
  const path='/accounting/account/'+encodeURIComponent(account)+'/invoices/invoices/'+encodeURIComponent(state.externalId);
  const result=await call(path,access);
  const remote=result?.response?.result?.invoice;
  check(remote?.invoice_number===state.number && String(remote?.customerid)===state.client &&
    String(remote?.invoiceid ?? remote?.id)===String(state.externalId),
    'FreshBooks returned an unexpected invoice. Check manually.',409);
  return syncPayments(owner,i,state,remote);
}

router.post('/:id/:action',route(async(owner,{params,body},res)=>{
  const c=await connection(owner);
  check(c?.account && body.account===c.account,'Select the correct FreshBooks business in Settings.',409);
  const i=await invoices.get(owner,params.id);
  check(i?.status==='draft','Only reviewed drafts can be exported.',409);
  const account=c.account;
  const access=await accessFor(owner,c);
  const api=async(path,data)=>(await call('/accounting/account/'+encodeURIComponent(account)+'/'+path,access,data))?.response?.result;
  if(params.action==='reconcile') {
    const s=i.integration;
    check(s?.account===account,'Choose the original business.',409);
    const result=await api('invoices/invoices?search[invoice_number]='+encodeURIComponent(s.number));
    const matches=result?.invoices?.filter(x=>x.invoice_number===s.number);
    check(matches?.length===1,'No unique result yet. Check FreshBooks. No new invoice was created.',409);
    return res.json(await finish(owner,i,s,matches[0]));
  }
  if(params.action==='sync-payments') return res.json(await refreshPayment(owner,i,account,access));
  check(!i.integration,'Already submitted. Check export status.',409);
  const date=new Date().toISOString().slice(0,10);
  const number='QB-'+hash(i.id).slice(0,14).toUpperCase();
  const revision=hash(JSON.stringify(i));
  const {lines,notes,terms}=payload(i,number,1,date);
  const {key,clients}=await matching(owner,account,i,api);
  if(params.action==='matches') return res.json({clients,revision,number,date,lines,notes,terms,due:i.dueDate,total:i.totalAmount,customer:i.customer});
  check(params.action==='export' && body.revision===revision && body.date===date,'Draft changed. Review again.',409);
  let client=clients.find(x=>x.id===body.client)?.id;
  const create=!clients.length && body.create===true;
  check(client||create,'Confirm a matching client or approve creation.');
  const state={account,number,client:client||null,status:'pending',updated:new Date().toISOString()};
  // Lock this draft and the underlying quote revision before any provider write.
  check(await one(`UPDATE invoices SET export=$3 WHERE owner=$1 AND id=$2 AND status='draft'
    AND export IS NULL AND body=$4::jsonb RETURNING id`,[owner,i.id,state,
    invoices.invoiceBody(i)]),'Refresh the draft before exporting.',409);
  let reserved=false,submitted=false;
  try {
    if(create) {
      reserved=!!await one(`INSERT INTO freshbooks_clients VALUES($1,$2,$3,'pending')
        ON CONFLICT DO NOTHING RETURNING client`,[owner,account,key]);
      check(reserved,'Check the existing FreshBooks client before retrying.',409);
      const [fname,...rest]=i.customer.name.split(/\s+/);
      const result=await api('users/clients',{client:{fname,lname:rest.join(' '),email:i.customer.email,
        p_street:i.customer.billingAddress||i.customer.address,bus_phone:i.customer.phone}});
      client=String(result?.client?.id??result?.client?.userid);
    }
    check(/^[1-9]\d*$/.test(client),'Check the client in FreshBooks.',502);
    await pool.query(`INSERT INTO freshbooks_clients VALUES($1,$2,$3,$4)
      ON CONFLICT(owner,account,customer) DO UPDATE SET client=$4`,[owner,account,key,client]);
    state.client=client;
    await pool.query('UPDATE invoices SET export=$3 WHERE owner=$1 AND id=$2',[owner,i.id,state]);
    const invoice=payload(i,number,client,date);
    submitted=true;
    const result=await api('invoices/invoices',{invoice});
    check(result?.invoice,'Check FreshBooks for the draft.',502);
    res.json(await finish(owner,i,state,result.invoice));
  } catch(e) {
    if(!submitted && reserved && e.rejected) await pool.query("DELETE FROM freshbooks_clients WHERE owner=$1 AND account=$2 AND customer=$3 AND client='pending'",[owner,account,key]);
    if(!submitted || e.rejected) await pool.query('UPDATE invoices SET export=NULL WHERE owner=$1 AND id=$2 AND export=$3',[owner,i.id,state]);
    throw e;
  }
}));

router.webhooks=webhooks;
module.exports=router;

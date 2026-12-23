const router = require('express').Router();
const crypto = require('node:crypto');
const {pool} = require('./db');
const {check} = require('./quotes/model');
const {renderInvoicePdf} = require('./quotes/pdf');

const {
  GMAIL_ENABLED, GMAIL_CLIENT_ID:clientId, GMAIL_CLIENT_SECRET:clientSecret,
  GMAIL_REDIRECT_URI:redirectUri, GMAIL_TOKEN_ENCRYPTION_KEY:encryptionKey
} = process.env;
const enabled = GMAIL_ENABLED==='true' && Boolean(clientId && clientSecret) &&
  /^https:\/\//.test(redirectUri) && /^[a-f0-9]{64}$/i.test(encryptionKey);
const compose = 'https://www.googleapis.com/auth/gmail.compose';
const hash = value => crypto.createHash('sha256').update(value).digest('base64url');
const route = handler => (req,res,next) => handler(req,res).catch(next);
const connection = async owner => (await pool.query(
  'SELECT email,token FROM gmail_connections WHERE owner=$1',[owner])).rows[0];

function encrypt(owner, token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm',Buffer.from(encryptionKey,'hex'),iv);
  cipher.setAAD(Buffer.from('gmail:'+owner));
  return Buffer.concat([iv,cipher.update(token,'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64');
}

function decrypt(owner, encrypted) {
  try {
    const bytes = Buffer.from(encrypted,'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm',Buffer.from(encryptionKey,'hex'),bytes.subarray(0,12));
    decipher.setAAD(Buffer.from('gmail:'+owner));
    decipher.setAuthTag(bytes.subarray(-16));
    return Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]).toString('utf8');
  } catch {
    check(false,'Reconnect Gmail in Settings.',409);
  }
}

async function google(url, {headers,method='POST',body}={}, problem='Gmail is temporarily unavailable.') {
  let response;
  try {
    response = await fetch(url,{headers,method,body,redirect:'error',signal:AbortSignal.timeout(12000)});
  } catch {
    check(false,problem,502);
  }
  return response;
}

async function tokenRequest(params, error) {
  const response = await google('https://oauth2.googleapis.com/token',{
    body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,...params})
  });
  check(response.ok,error,response.status===400 || response.status===401 ? 409 : 502);
  return response.json();
}

router.get('/status',route(async(req,res)=>{
  const connected = enabled ? await connection(req.user.id) : null;
  res.json({
    enabled,
    email:connected?.email ?? null,
    testing:process.env.GMAIL_OAUTH_TESTING !== 'false'
  });
}));

router.use((req,res,next)=>{
  if (!enabled) return res.status(503).json({error:'Gmail is disabled or not configured.'});
  next();
});

router.post('/connect',route(async(req,res)=>{
  const state = crypto.randomBytes(32).toString('base64url');
  const verifier = crypto.randomBytes(32).toString('base64url');
  await pool.query('DELETE FROM gmail_oauth WHERE expires<=now()',[]);
  await pool.query(`INSERT INTO gmail_oauth(session,owner,state,verifier,expires)
    VALUES($1,$2,$3,$4,now()+interval '10 minutes')
    ON CONFLICT(session) DO UPDATE SET owner=$2,state=$3,verifier=$4,expires=excluded.expires`,
    [hash(req.sessionID),req.user.id,hash(state),verifier]);
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id:clientId,redirect_uri:redirectUri,response_type:'code',
    scope:'openid email '+compose,access_type:'offline',prompt:'consent select_account',
    state,code_challenge:hash(verifier),code_challenge_method:'S256'
  }).toString();
  res.json({url:url.href});
}));

router.get('/callback',route(async(req,res)=>{
  res.set('Referrer-Policy','no-referrer');
  const {state,code} = req.query;
  check(typeof state==='string' && /^[\w-]{43}$/.test(state),'Invalid Gmail connection. Start again in Settings.');
  const pending = (await pool.query(`DELETE FROM gmail_oauth
    WHERE session=$1 AND owner=$2 AND state=$3 AND expires>now() RETURNING verifier`,
    [hash(req.sessionID),req.user.id,hash(state)])).rows[0];
  check(pending,'Gmail connection expired or was already used. Start again in Settings.',400);
  if (typeof code!=='string' || !code) return res.redirect('/?gmail=cancelled');
  try {
    const token = await tokenRequest({grant_type:'authorization_code',code,redirect_uri:redirectUri,
      code_verifier:pending.verifier},'Gmail authorization failed.');
    check(token.access_token && token.refresh_token && token.scope?.split(' ').includes(compose),
      'Allow Gmail draft access when connecting.');
    const response = await google('https://openidconnect.googleapis.com/v1/userinfo',{
      method:'GET',headers:{Authorization:'Bearer '+token.access_token}
    });
    check(response.ok,'Could not identify the Gmail mailbox.',502);
    const identity = await response.json();
    check(identity.email_verified===true && validAddress(identity.email),'Could not verify the Gmail mailbox.',502);
    await pool.query(`INSERT INTO gmail_connections(owner,email,token) VALUES($1,$2,$3)
      ON CONFLICT(owner) DO UPDATE SET email=$2,token=$3`,
      [req.user.id,identity.email,encrypt(req.user.id,token.refresh_token)]);
    return res.redirect('/?gmail=connected');
  } catch {
    return res.redirect('/?gmail=failed');
  }
}));

router.post('/disconnect',route(async(req,res)=>{
  const owner = req.user.id;
  await pool.query('DELETE FROM gmail_oauth WHERE owner=$1',[owner]);
  const removed = (await pool.query('DELETE FROM gmail_connections WHERE owner=$1 RETURNING token',[owner])).rows[0];
  let revoked = !removed;
  if (removed) {
    try {
      const response = await google('https://oauth2.googleapis.com/revoke',{
        body:new URLSearchParams({token:decrypt(owner,removed.token)})
      });
      revoked = response.ok;
    } catch {
      // Local disconnection succeeds even when Google cannot confirm revocation.
    }
  }
  res.json({revoked});
}));

const validAddress = address => typeof address==='string' && address.length<=254 &&
  /^[a-z0-9.!#$%&'*+/=?^_~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(address) &&
  !address.split('@')[0].startsWith('.') && !address.split('@')[0].endsWith('.') && !address.includes('..');
const base64Lines = bytes => Buffer.from(bytes).toString('base64').match(/.{1,76}/g)?.join('\r\n') ?? '';

function invoiceMessage(to, subject, message, filename, pdf) {
  const boundary = 'quotebrace-'+crypto.randomUUID();
  // Ten code points fit within the MIME encoded-word limit even at four bytes each.
  const words = Array.from(subject);
  const encoded = [];
  for (let i=0;i<words.length;i+=10) {
    encoded.push('=?UTF-8?B?'+Buffer.from(words.slice(i,i+10).join('')).toString('base64')+'?=');
  }
  const mime = [
    'To: '+to,'Subject: '+encoded.join('\r\n '),'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="'+boundary+'"','',
    '--'+boundary,'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: base64','',
    base64Lines(message.replace(/\r\n|\r|\n/g,'\r\n')),'',
    '--'+boundary,'Content-Type: application/pdf','Content-Transfer-Encoding: base64',
    'Content-Disposition: attachment; filename="'+filename+'"','',base64Lines(pdf),'',
    '--'+boundary+'--',''
  ].join('\r\n');
  return Buffer.from(mime).toString('base64url');
}

async function createDraft(owner, invoice, {to,subject,body,mailbox}) {
  check(enabled,'Gmail is disabled or not configured.',503);
  check(invoice.status==='issued' && invoice.invoiceNumber,'Issue this invoice before creating a Gmail draft.',409);
  check(validAddress(to),'Enter one valid recipient email address.');
  check(typeof subject==='string' && subject.trim() && subject.length<=250 && !/[\r\n\0]/.test(subject),'Enter a single-line subject.');
  check(typeof body==='string' && body.trim() && body.length<=12000,'Enter an email message of up to 12,000 characters.');
  const saved = await connection(owner);
  check(saved && saved.email===mailbox,'The Gmail connection changed. Reopen the draft or reconnect in Settings.',409);
  const token = await tokenRequest({grant_type:'refresh_token',refresh_token:decrypt(owner,saved.token)},
    'Gmail could not refresh access. Reconnect Gmail in Settings if the problem persists.');
  check(typeof token.access_token==='string' && token.access_token,'Reconnect Gmail in Settings.',409);
  const chunks = [];
  for await (const chunk of renderInvoicePdf(invoice)) chunks.push(chunk);
  const filename = invoice.invoiceNumber.replace(/[^a-zA-Z0-9.-]/g,'_')+'.pdf';
  const raw = invoiceMessage(to,subject.trim(),body,filename,Buffer.concat(chunks));
  // Recheck the mailbox after PDF rendering so a concurrent reconnect cannot switch recipients' data to another mailbox.
  const current = await connection(owner);
  check(current?.token===saved.token,'The Gmail connection changed. Reopen the draft.',409);
  const unknown = 'Gmail did not confirm the draft. Check Gmail Drafts before trying again.';
  const response = await google('https://gmail.googleapis.com/gmail/v1/users/me/drafts',{
    headers:{Authorization:'Bearer '+token.access_token,'Content-Type':'application/json'},
    body:JSON.stringify({message:{raw}})
  },unknown);
  check(response.ok,response.status===401 || response.status===403 ?
    'Gmail declined access. Reconnect Gmail in Settings.' : unknown,502);
  const draft = await response.json().catch(()=>null);
  check(typeof draft?.id==='string' && draft.id,unknown,502);
  return {mailbox:saved.email};
}

module.exports = {router,createDraft};

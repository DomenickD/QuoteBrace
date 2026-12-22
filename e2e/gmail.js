const assert = require('node:assert/strict');
const crypto = require('node:crypto');

Object.assign(process.env,{
  GMAIL_ENABLED:'true',GMAIL_CLIENT_ID:'fake-gmail-client',GMAIL_CLIENT_SECRET:'fake-gmail-secret',
  GMAIL_REDIRECT_URI:'https://example.test/api/integrations/gmail/callback',
  GMAIL_TOKEN_ENCRYPTION_KEY:'cd'.repeat(32)
});

const originalFetch = global.fetch;
const mailbox = 'owner@example.test';
const drafts = [];
let revocations = 0;

global.fetch = async (url,options)=>{
  const {hostname,pathname} = new URL(url);
  if (hostname==='oauth2.googleapis.com' && pathname==='/token') {
    if (options.body.get('grant_type')==='authorization_code') {
      const verifier = options.body.get('code_verifier');
      assert.equal(crypto.createHash('sha256').update(verifier).digest('base64url'),options.body.get('code'));
      return Response.json({access_token:'fake-gmail-access',refresh_token:'fake-gmail-refresh',
        scope:'openid email https://www.googleapis.com/auth/gmail.compose'});
    }
    assert.equal(options.body.get('refresh_token'),'fake-gmail-refresh');
    return Response.json({access_token:'fake-gmail-access'});
  }
  if (hostname==='oauth2.googleapis.com' && pathname==='/revoke') {
    assert.equal(options.body.get('token'),'fake-gmail-refresh');
    revocations++;
    return new Response(null,{status:200});
  }
  if (hostname==='openidconnect.googleapis.com') {
    assert.equal(options.headers.Authorization,'Bearer fake-gmail-access');
    return Response.json({email:mailbox,email_verified:true});
  }
  if (hostname==='gmail.googleapis.com') {
    assert.equal(options.method,'POST');
    assert.equal(pathname,'/gmail/v1/users/me/drafts');
    assert.equal(options.headers.Authorization,'Bearer fake-gmail-access');
    const raw = JSON.parse(options.body).message.raw;
    const mime = Buffer.from(raw,'base64url').toString('utf8');
    const to = /^To: ([^\r\n]+)/m.exec(mime)[1];
    const subjectHeader = /^Subject: ([^\r\n]+(?:\r\n [^\r\n]+)*)/m.exec(mime)[1];
    const subject = [...subjectHeader.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)]
      .map(match=>Buffer.from(match[1],'base64').toString('utf8')).join('');
    const message = /charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]+?)\r\n\r\n/.exec(mime)[1];
    const attachment = /filename="([^"]+)"\r\n\r\n([\s\S]+?)\r\n\r\n/.exec(mime);
    const pdf = Buffer.from(attachment[2],'base64').toString('latin1');
    assert.ok(pdf.startsWith('%PDF'));
    drafts.push({to,subject,body:Buffer.from(message,'base64').toString('utf8'),
      filename:attachment[1],theme:/(\w+) invoice layout/.exec(pdf)?.[1]});
    return Response.json({id:'mock-gmail-draft-'+drafts.length});
  }
  if (hostname.endsWith('googleapis.com') || hostname==='accounts.google.com') {
    throw new Error('Unexpected Google API call during E2E');
  }
  return originalFetch(url,options);
};

module.exports = {drafts,get revocations(){return revocations;}};

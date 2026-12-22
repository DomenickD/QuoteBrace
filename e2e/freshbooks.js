// Local test provider. Never forward an API request to FreshBooks.
Object.assign(process.env,{
  FRESHBOOKS_ENABLED:'true',FRESHBOOKS_CLIENT_ID:'test-app',FRESHBOOKS_CLIENT_SECRET:'fake-secret',
  FRESHBOOKS_REDIRECT_URI:'https://example.test/api/integrations/freshbooks/callback',
  FRESHBOOKS_TOKEN_ENCRYPTION_KEY:'ab'.repeat(32)
});
const real=global.fetch;
const mock={clients:[],calls:[],mode:'',created:null,outstanding:undefined,callbacks:new Map(),invoiceReads:0};
global.fetch=async(url,options)=>{
  if(!String(url).startsWith('https://api.freshbooks.com/'))return real(url,options);
  const path=new URL(url).pathname;
  const data=options.body&&JSON.parse(options.body);
  mock.calls.push({path,data});
  const result=r=>Response.json({response:{result:r}});
  if(path.endsWith('/token')){
    if(mock.mode==='expired')return Response.json({},{status:401});
    return Response.json({access_token:'fake-access',refresh_token:'fake-refresh',
      expires_in:data.grant_type==='refresh_token'?3600:1});
  }
  if(path.endsWith('/revoke'))return new Response(null,{status:204});
  if(path.endsWith('/me'))return Response.json({response:{business_memberships:[
    {business:{name:'Example',account_id:'A1',id:1}},{business:{name:'Test Co',account_id:'B2',id:2}}
  ]}});
  if(path.includes('/events/callbacks')){
    if(options.method==='POST'){
      const id=String(2001+mock.callbacks.size);
      const callback={...data.callback,callbackid:id,verified:false};
      mock.callbacks.set(id,callback);
      return result({callback});
    }
    const id=path.split('/').at(-1);
    const callback=mock.callbacks.get(id);
    if(!callback)return Response.json({},{status:404});
    if(options.method==='DELETE'){
      mock.callbacks.delete(id);
      return new Response(null,{status:204});
    }
    if(options.method==='PUT' && data.callback.verifier==='fake-verifier-'+id) {
      callback.verified=true;
      return result({callback});
    }
    return Response.json({},{status:400});
  }
  if(path.endsWith('/clients')){
    if(mock.mode==='limit')return Response.json({},{status:429});
    if(data){
      const client={...data.client,id:42};
      mock.clients.push(client);
      return result({client});
    }
    return result({clients:mock.clients});
  }
  if(path.endsWith('/invoices')){
    if(!data)return result({invoices:[mock.created]});
    const i=data.invoice;
    const total=i.lines.reduce((s,l)=>s+l.unit_cost.amount*l.qty,0);
    mock.created={...i,invoiceid:55,v3_status:'draft',amount:{amount:(total+(mock.mode==='mismatch'?1:0)).toFixed(2),code:'USD'}};
    if(mock.mode==='timeout')throw new Error('simulated timeout');
    return result({invoice:mock.created});
  }
  const single=path.match(/\/invoices\/invoices\/(\d+)$/);
  if(single){
    if(mock.mode==='limit')return Response.json({},{status:429});
    mock.invoiceReads++;
    return result({invoice:{...mock.created,
      outstanding:{amount:mock.outstanding ?? mock.created.amount.amount,code:'USD'}}});
  }
  throw new Error('Unexpected provider request');
};
module.exports=mock;

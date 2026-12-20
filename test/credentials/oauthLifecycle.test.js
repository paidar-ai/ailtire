const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {CredentialManager,authentication,ReauthorizationState}=require('../../src/Credentials');
const test=global.test||require('node:test').test;
const profile={rotation:'non-rotating',tokenEndpoint:'https://example.invalid/token'};
const material={clientId:'id',clientSecret:'client-secret',refreshToken:'refresh-token'};
function state() { const values=new Set(); return {load:key=>values.has(key),save:key=>values.add(key),clear:key=>values.delete(key)}; }

test('OAuth cache is isolated by provider, alias, profile, and generation',async()=>{
    let calls=0; const handler=new authentication.OAuth2({fetchImpl:async()=>({ok:true,json:async()=>({access_token:`token-${++calls}`,expires_in:3600})})});
    const one=await handler.headers(material,profile,{provider:'vault-a',alias:'same',profile:'oauth',generation:1});
    const cached=await handler.headers(material,profile,{provider:'vault-a',alias:'same',profile:'oauth',generation:1});
    await handler.headers(material,profile,{provider:'vault-b',alias:'same',profile:'oauth',generation:1});
    await handler.headers(material,profile,{provider:'vault-a',alias:'same',profile:'other',generation:1});
    await handler.headers(material,profile,{provider:'vault-a',alias:'same',profile:'oauth',generation:2});
    assert.equal(one.Authorization,'Bearer token-1'); assert.equal(cached.Authorization,'Bearer token-1'); assert.equal(calls,4);
});

test('OAuth refreshes inside expiry skew and coalesces the refresh',async()=>{
    let now=1000,calls=0; const handler=new authentication.OAuth2({clock:()=>now,expirySkewMs:30000,fetchImpl:async()=>({ok:true,json:async()=>({access_token:`access-${++calls}`,expires_in:40})})});
    assert.equal((await handler.headers(material,profile,'exp')).Authorization,'Bearer access-1');
    now+=15000;
    const result=await Promise.all([handler.headers(material,profile,'exp'),handler.headers(material,profile,'exp')]);
    assert.equal(calls,2); assert.equal(result[0].Authorization,'Bearer access-2');
});

test('unexpected OAuth rotation durably blocks fresh handlers until explicit recovery',async()=>{
    const shared=state(); let calls=0;
    const fetchImpl=async(_url,options)=>({ok:true,json:async()=>({access_token:`access-${++calls}`,expires_in:3600,...(calls===1?{refresh_token:'rotated-refresh'}:{})})});
    const first=new authentication.OAuth2({fetchImpl,stateStore:shared});
    await assert.rejects(first.headers(material,profile,{provider:'vault',alias:'demo',profile:'oauth',generation:1}),/OAuth refresh failed/);
    const second=new authentication.OAuth2({fetchImpl,stateStore:shared});
    await assert.rejects(second.headers(material,profile,{provider:'vault',alias:'demo',profile:'oauth',generation:1}),/reauthorization/);
    assert.equal(calls,1);
    await second.clearReauthorization({provider:'vault',alias:'demo',profile:'oauth',generation:1});
    const recovered=await second.headers({...material,refreshToken:'new-refresh'},profile,{provider:'vault',alias:'demo',profile:'oauth',generation:1});
    assert.equal(recovered.Authorization,'Bearer access-2');
});

test('file-backed reauthorization state survives handler recreation without persisting tokens',async()=>{
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ailtire-oauth-')); const file=path.join(dir,'reauthorization.json');
    try {
        const durable=new ReauthorizationState(file); let calls=0;
        const fetchImpl=async()=>({ok:true,json:async()=>({access_token:'canary-access',expires_in:3600,refresh_token:'rotated'})});
        await assert.rejects(new authentication.OAuth2({fetchImpl,stateStore:durable}).headers(material,profile,'durable'),/OAuth refresh failed/);
        await assert.rejects(new authentication.OAuth2({fetchImpl:async()=>{calls++;return fetchImpl();},stateStore:new ReauthorizationState(file)}).headers(material,profile,'durable'),/reauthorization/);
        assert.equal(calls,0); assert.doesNotMatch(await fs.readFile(file,'utf8'),/canary-access/);
    } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('manager invalidates OAuth access token after 401 and on configuration generation change',async()=>{
    let tokenCalls=0, serviceCalls=0;
    const oauth=new authentication.OAuth2({fetchImpl:async()=>({ok:true,json:async()=>({access_token:`access-${++tokenCalls}`,expires_in:3600})})});
    const manager=new CredentialManager({providers:{vault:{get:async()=>material}},handlers:{oauth},credentials:{demo:{enabled:true,allowedActions:['read'],provider:'vault',profile:'p',reference:{}}},profiles:{p:{type:'oauth',rotation:'non-rotating',tokenEndpoint:'https://example.invalid/token',baseUrl:'https://example.invalid',operations:{read:{method:'GET',path:'/read',allowedActions:['read'],outputFields:[]}}}},fetchImpl:async()=>({ok:serviceCalls++>0,json:async()=>({}) ,status:serviceCalls===1?401:200})});
    const client=manager.client('demo','read');
    await assert.rejects(client.request({operation:'read'}),/Authenticated operation failed/);
    await client.request({operation:'read'}); assert.equal(tokenCalls,2);
    manager.invalidateConfiguration(); await client.request({operation:'read'}); assert.equal(tokenCalls,3);
});

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {CredentialManager, providers, authentication} = require('../../src/Credentials');
const test = global.test || require('node:test').test;
function setup(provider, fetchImpl) {
    return new CredentialManager({providers:{vault:provider},handlers:{bearer:new authentication.BearerToken()},credentials:{demo:{enabled:true,allowedActions:['contact/read'],provider:'vault',profile:'p',reference:{key:'demo'}}},profiles:{p:{type:'bearer',baseUrl:'https://example.invalid',operations:{read:{method:'GET',path:'/contacts/{id}',allowedActions:['contact/read'],outputFields:['id','name','echo']}}}},fetchImpl});
}
test('pluggable provider and authenticated operation; project result',async()=>{
    const manager=setup(new providers.MockProvider({demo:{token:'dummy-secret'}}),async(url,opts)=>{
        assert.equal(url.href,'https://example.invalid/contacts/123'); assert.equal(opts.headers.Authorization,'Bearer dummy-secret'); assert.equal(opts.redirect,'error');
        return {ok:true,json:async()=>({id:123,name:'Jane',echo:'dummy-secret',private:'hidden'})};
    });
    assert.deepEqual({...await manager.client('demo','contact/read').request({operation:'read',params:{id:123}})},{id:123,name:'Jane'});
});
test('deny unknown action, operation and traversal',async()=>{
    const manager=setup(new providers.MockProvider({}),async()=>{throw new Error('unexpected network');});
    assert.throws(()=>manager.client('demo','wrong'),/denied/);
    const client=manager.client('demo','contact/read');
    await assert.rejects(client.request({operation:'wrong'}),/denied/);
    await assert.rejects(client.request({operation:'read',params:{id:'../escape'}}),/Invalid path/);
});
test('sanitize provider errors',async()=>{
    const manager=setup({get:async()=>{throw new Error('dummy-secret');}},async()=>{});
    await assert.rejects(manager.client('demo','contact/read').request({operation:'read',params:{id:'123'}}),{message:'Authenticated operation failed'});
});
test('Connect fetches mapped fields only and reads bootstrap file',async()=>{
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ailtire-connect-'));
    try {const tokenFile=path.join(dir,'token'); await fs.writeFile(tokenFile,'mock-connect-token');
        const provider=new providers.OnePasswordConnect({url:'http://connect-api:8080',allowInsecurePrivateEndpoint:true,tokenFile,fetchImpl:async(url,opts)=>{
            assert.equal(url,'http://connect-api:8080/v1/vaults/vault/items/item'); assert.equal(opts.headers.Authorization,'Bearer mock-connect-token');
            return {ok:true,text:async()=>JSON.stringify({fields:[{id:'f1',value:'mock-value'},{id:'f2',value:'unused'}]})};
        }});
        assert.deepEqual({...await provider.get({vaultId:'vault',itemId:'item',fields:{token:'f1'}})},{token:'mock-value'});
        await assert.rejects(provider.get({vaultId:'../bad',itemId:'item',fields:{token:'f1'}}));
    } finally {await fs.rm(dir,{recursive:true,force:true});}
});
test('OAuth coalesces concurrent refreshes',async()=>{
    let calls=0; const handler=new authentication.OAuth2({fetchImpl:async()=>{calls++;return {ok:true,json:async()=>({access_token:'mock-access',expires_in:3600})};}});
    const material={clientId:'id',clientSecret:'mock-secret',refreshToken:'mock-refresh'};
    const profile={rotation:'non-rotating',tokenEndpoint:'https://example.invalid/token'};
    const result=await Promise.all([handler.headers(material,profile,'demo'),handler.headers(material,profile,'demo')]);
    assert.equal(calls,1);assert.equal(result[0].Authorization,'Bearer mock-access');
});
test('OAuth refuses unsupported rotation',async()=>{
    const handler=new authentication.OAuth2();await assert.rejects(handler.headers({}, {}, 'demo'),/non-rotating/);
});
test('rejects invalid or disabled trusted configuration before use',async()=>{
    assert.throws(() => setup({}), /Invalid provider/);
    assert.throws(() => new CredentialManager({
        providers:{vault:new providers.MockProvider({})}, handlers:{bearer:new authentication.BearerToken()},
        credentials:{demo:{enabled:true,provider:'vault',profile:'p',reference:{key:'demo'},allowedActions:[]}},
        profiles:{p:{type:'bearer',baseUrl:'https://example.invalid',operations:{}}}, fetchImpl:async()=>{}
    }), /Invalid credential/);
    assert.throws(() => new CredentialManager({
        providers:{vault:new providers.MockProvider({})}, handlers:{bearer:new authentication.BearerToken()},
        credentials:{demo:{enabled:true,provider:'vault',profile:'p',reference:{key:'demo'},allowedActions:['read']}},
        profiles:{p:{enabled:false,type:'bearer',baseUrl:'https://example.invalid',operations:{read:{method:'GET',path:'/read',allowedActions:['read'],outputFields:[]}}}}, fetchImpl:async()=>{}
    }), /authentication profile/);
});
test('requires verified context when one is supplied and bounds requests',async()=>{
    const manager=setup(new providers.MockProvider({demo:{token:'dummy-secret'}}),async()=>({ok:true,json:async()=>({})}));
    assert.throws(() => manager.client('demo','contact/read',{verified:false,action:'contact/read',generation:1}), /denied/);
    const client=manager.client('demo','contact/read');
    await assert.rejects(client.request({operation:'read',params:{id:'1'},body:{tooMuch:'x'.repeat(70*1024)}}),/body/);
});

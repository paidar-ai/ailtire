const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {authentication,providers,ReauthorizationState}=require('../../src/Credentials');
const {serializeProtectedRuntimeArtifact}=require('../../src/Process/ProtectedRunnerBoundary');
const test=global.test||require('node:test').test;

test('staging Connect retrieval maps only approved fields and diagnostics redact bootstrap canaries',async()=>{
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ailtire-connect-stage-')); const tokenFile=path.join(dir,'connect-token');
    const connectCanary='connect-bootstrap-canary'; const fieldCanary='oauth-client-canary';
    try {
        await fs.writeFile(tokenFile,connectCanary);
        const provider=new providers.OnePasswordConnect({url:'https://connect.internal',tokenFile,fetchImpl:async(url,options)=>{
            assert.equal(url,'https://connect.internal/v1/vaults/staging/items/oauth');
            assert.equal(options.headers.Authorization,`Bearer ${connectCanary}`);
            return {ok:true,text:async()=>JSON.stringify({fields:[{id:'client',value:fieldCanary},{id:'secret',value:'client-secret-canary'},{id:'unused',value:'do-not-map'}]})};
        }});
        const material=await provider.get({vaultId:'staging',itemId:'oauth',fields:{clientId:'client',clientSecret:'secret'}});
        assert.deepEqual({...material},{clientId:fieldCanary,clientSecret:'client-secret-canary'});
        const diagnostic=serializeProtectedRuntimeArtifact({material,headers:{Authorization:`Bearer ${fieldCanary}`},error:new Error(connectCanary)},{secretValues:[connectCanary,fieldCanary,'client-secret-canary']});
        assert.doesNotMatch(diagnostic,/connect-bootstrap-canary|oauth-client-canary|client-secret-canary/);
        assert.throws(()=>new providers.OnePasswordConnect({url:'http://connect.internal',tokenFile}),/TLS/);
    } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('staging Connect failures and oversized responses are generic and secret-free',async()=>{
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ailtire-connect-stage-')); const tokenFile=path.join(dir,'connect-token'); const canary='connect-response-canary';
    try {
        await fs.writeFile(tokenFile,'bootstrap-token');
        const provider=new providers.OnePasswordConnect({url:'https://connect.internal',tokenFile,fetchImpl:async()=>({ok:true,text:async()=>JSON.stringify({fields:[{id:'oversized',value:canary.repeat(300000)}]})})});
        await assert.rejects(provider.get({vaultId:'v',itemId:'i',fields:{value:'oversized'}}),{message:'Connect credential retrieval failed'});
        assert.doesNotMatch('Connect credential retrieval failed',new RegExp(canary));
        const invalid=new providers.OnePasswordConnect({url:'https://connect.internal',tokenFile,fetchImpl:async()=>({ok:true,text:async()=>'{not-json'})});
        await assert.rejects(invalid.get({vaultId:'v',itemId:'i',fields:{value:'x'}}),{message:'Connect credential retrieval failed'});
    } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('staging OAuth recovers after downstream revocation across handler restart',async()=>{
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ailtire-oauth-stage-')); const stateFile=path.join(dir,'reauthorization.json');
    const state=new ReauthorizationState(stateFile); const profile={rotation:'non-rotating',tokenEndpoint:'https://oauth.internal/token'};
    const material={clientId:'client',clientSecret:'secret',refreshToken:'refresh'}; let issued=0;
    const fetchImpl=async()=>({ok:true,json:async()=>({access_token:`stage-access-${++issued}`,expires_in:3600})});
    try {
        const first=new authentication.OAuth2({fetchImpl,stateStore:state});
        assert.equal((await first.headers(material,profile,{provider:'connect',alias:'crm',profile:'oauth',generation:1})).Authorization,'Bearer stage-access-1');
        first.invalidate({provider:'connect',alias:'crm',profile:'oauth',generation:1});
        const restarted=new authentication.OAuth2({fetchImpl,stateStore:new ReauthorizationState(stateFile)});
        assert.equal((await restarted.headers(material,profile,{provider:'connect',alias:'crm',profile:'oauth',generation:1})).Authorization,'Bearer stage-access-2');
        assert.equal(issued,2);
    } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('staging OAuth rotation blocks restart until explicit reauthorization',async()=>{
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ailtire-oauth-stage-')); const stateFile=path.join(dir,'reauthorization.json');
    const profile={rotation:'non-rotating',tokenEndpoint:'https://oauth.internal/token'}; const material={clientId:'client',clientSecret:'secret',refreshToken:'refresh'}; const state=new ReauthorizationState(stateFile); let calls=0;
    try {
        const rotating=async()=>({ok:true,json:async()=>({access_token:'stage-rotated-canary',expires_in:3600,refresh_token:'new-refresh'})});
        await assert.rejects(new authentication.OAuth2({fetchImpl:rotating,stateStore:state}).headers(material,profile,'crm'),/OAuth refresh failed/);
        const afterRestart=new authentication.OAuth2({fetchImpl:async()=>{calls++;return rotating();},stateStore:new ReauthorizationState(stateFile)});
        await assert.rejects(afterRestart.headers(material,profile,'crm'),/reauthorization/); assert.equal(calls,0);
        await afterRestart.clearReauthorization('crm');
        await assert.rejects(afterRestart.headers(material,profile,'crm'),/OAuth refresh failed/);
    } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

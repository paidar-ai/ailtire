const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {providers}=require('../../src/Credentials');
const {buildProtectedRunnerServiceSpec}=require('../../src/Process/RunnerServiceSpec');
const {validateTrustTopology,serializeProtectedRuntimeArtifact}=require('../../src/Process/ProtectedRunnerBoundary');
const test=global.test||require('node:test').test;

const digest='sha256:'+'a'.repeat(64);
const profile={id:'staging-read',protected:true,dockerSocket:false,generatedCode:false,publishPort:false,
    runnerImage:`registry.example/runner@${digest}`,bundleDigest:digest,networks:['credential-private','runner-control'],
    secrets:[{source:'op_business_token_v1',target:'op_connect_token',mode:'0400'}],allowedEnvironment:['AILTIRE_TEST_MODE'],
    allowedMounts:[{source:'C:/workspace',target:'/workspace',readOnly:true}]};

test('staging service metadata is digest-pinned, private, encrypted, and secret-wired',async()=>{
    const stack=await fs.readFile(path.join(__dirname,'../../docs/credentials/examples/connect-stack.example.yml'),'utf8');
    assert.match(stack,/connect-api@sha256:[0-9a-f]{64}/); assert.match(stack,/connect-sync@sha256:[0-9a-f]{64}/);
    assert.match(stack,/encrypted:\s*["']?true/); assert.match(stack,/internal:\s*true/);
    assert.match(stack,/op_connect_credentials_v1/); assert.doesNotMatch(stack,/ports:/);
    validateTrustTopology({mode:'protected-swarm',runnerNetwork:'credential-private',controlNetwork:'runner-control',encryptedNetwork:true,privateControl:true,immutableImage:true,namedSecrets:true,publishedPorts:false,dockerSocket:false,untrustedCodeIsolated:true});
    const spec=buildProtectedRunnerServiceSpec({profile,serviceName:'staging-run',executionId:'run-1',workflowEnvironment:{},callerEnvironment:{AILTIRE_TEST_MODE:'canary'},workspaceMount:{source:'C:/workspace',target:'/workspace',readOnly:true}});
    assert.equal(spec.socket,false); assert.equal(spec.publishedPort,null); assert.ok(spec.args.includes('--secret')); assert.ok(spec.args.includes(`registry.example/runner@${digest}`));
    assert.doesNotMatch(spec.args.join(' '),/docker\.sock|--publish|--privileged/);
});

test('staging Connect sync lag and outage recover without exposing material',async()=>{
    const tokenFile=path.join(require('node:os').tmpdir(),`ailtire-stage-${process.pid}-token`); await fs.writeFile(tokenFile,'connect-token');
    let available=false; let value='stale-value';
    const provider=new providers.OnePasswordConnect({url:'https://connect.internal',tokenFile,fetchImpl:async(url)=>{
        if (url.endsWith('/health')) return {ok:available};
        if (!available) return {ok:false,text:async()=>JSON.stringify({error:'sync lag with secret material'})};
        return {ok:true,text:async()=>JSON.stringify({fields:[{id:'value',value}]})};
    }});
    try {
        assert.equal(await provider.health(),false); await assert.rejects(provider.get({vaultId:'staging',itemId:'item',fields:{value:'value'}}),{message:'Connect credential retrieval failed'});
        value='fresh-value'; available=true; assert.equal(await provider.health(),true);
        assert.deepEqual({...await provider.get({vaultId:'staging',itemId:'item',fields:{value:'value'}})},{value:'fresh-value'});
        const evidence=serializeProtectedRuntimeArtifact({health:true,provider:'connect',error:new Error('sync lag with secret material'),material:{value:'fresh-value'}},{secretValues:['connect-token','stale-value','fresh-value']});
        assert.doesNotMatch(evidence,/connect-token|stale-value|fresh-value|secret material/);
    } finally { await fs.rm(tokenFile,{force:true}); }
});

test('staging restart and Docker/log artifacts remain secret-free',()=>{
    const canary='stage-docker-secret-canary';
    const artifact=serializeProtectedRuntimeArtifact({dockerInspect:{Config:{Env:[`OP_TOKEN=${canary}`]},Mounts:[{Source:'/run/secrets/op',Destination:'/run/secrets/op'}]},
        serviceLogs:`refresh failed Authorization: Bearer ${canary}`,task:{credentialRef:'staging-read',error:new Error(`provider ${canary} unavailable`)},restart:{attempt:2,status:'recovered'}},{secretValues:[canary]});
    assert.doesNotMatch(artifact,/stage-docker-secret-canary|Bearer/); assert.match(artifact,/recovered/); assert.match(artifact,/Protected runner operation failed/);
});

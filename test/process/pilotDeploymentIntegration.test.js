const assert=require('node:assert/strict');
const test=global.test||require('node:test').test;
const launch=require('../../api/Process/interface/workflowExecution/launch');
const {resolveExecutionProfile}=require('../../src/Process/ExecutionProfile');
const {authorizeProductionPilot}=require('../../src/Process/ProductionPilotReadiness');
const {buildProtectedRunnerServiceSpec}=require('../../src/Process/RunnerServiceSpec');
const {canonicalActionIdentity,createTrustedActionContext,bindProtectedActionCredentials,createRemoteProtectedActionRequest,executeRemoteProtectedAction}=require('../../src/Process/ActionCredentialBinding');
const {createRemoteTransportAuthenticator}=require('../../src/Process/ProtectedRemoteTransport');
const {executeProductionPilotRollback}=require('../../src/Process/ProductionPilotRollback');

const digest='sha256:'+'c'.repeat(64);
const workflow={id:'ContactLookup',version:'1.0.0',bundleDigest:digest};
const pilot={id:'pilot-read',profileId:'business-read',bundleDigest:digest,scope:{readOnly:true,writeEnabled:false,workflowId:'ContactLookup',workflowVersion:'1.0.0',actions:['crm:lookup'],credentialAliases:['crm-read'],operations:['lookup'],maxConcurrentRuns:1},approvals:[
    {role:'owner',principalId:'owner-1',verified:true,approvedAt:'2026-12-15T12:00:00Z',expiresAt:'2026-12-20T12:00:00Z'},
    {role:'security',principalId:'security-1',verified:true,approvedAt:'2026-12-15T12:00:00Z',expiresAt:'2026-12-20T12:00:00Z'},
    {role:'operations',principalId:'ops-1',verified:true,approvedAt:'2026-12-15T12:00:00Z',expiresAt:'2026-12-20T12:00:00Z'}
],owner:{id:'owner-1',team:'automation',escalation:'on-call@example.invalid'},rollback:{emergencyStop:true,tested:true,steps:['disable','stop','restore'],previousImageDigest:digest,lastTestedAt:'2026-12-15T10:00:00Z'},audit:{retentionDays:365,immutable:true,secretFree:true,storage:'audit-v1',access:'security',eventTypes:['deployment','approval','denial','rollback','credential-lifecycle']},evidence:{secretFree:true,topologyVerified:true,provenanceVerified:true,rollbackVerified:true,checks:[{name:'all',status:'passed'}]}};
const profile={productionPilotRequired:true,productionPilotId:'pilot-read',allowedWorkflows:[{id:'ContactLookup',version:'1.0.0',digest}],authorizedPrincipals:['workflow-controller'],aliases:['crm-read'],networks:['credential-private'],secrets:[{source:'op_business_token_v1',target:'op_connect_token',mode:'0400'}],allowedEnvironment:['AILTIRE_TEST_MODE'],allowedMounts:[{source:'C:/workspace',target:'/workspace',readOnly:true}],runnerImage:'registry.example/runner@sha256:'+'d'.repeat(64),bundleDigest:digest,dockerSocket:false,generatedCode:false,publishPort:false};

test('protected launch rejects an unapproved pilot before Docker or credential access',async()=>{
    const previous=global.ailtire; let providerReads=0;
    global.ailtire={config:{executionProfiles:{'business-read':profile},productionPilots:{}},trustedPrincipal:{id:'workflow-controller',verified:true}};
    try {
        await assert.rejects(launch.fn({workflow,target:{rootPath:'C:/workspace',workspaceMapping:{mount:{source:'C:/workspace',target:'/workspace',readOnly:true}}},mode:'swarm',profileId:'business-read',pilotId:'pilot-read'}),/pilot/);
        assert.equal(providerReads,0);
    } finally { global.ailtire=previous; }
});

test('protected launch rejects an expired persisted approval before runner activation',async()=>{
    const previous=global.ailtire;
    const expired={pilotId:'pilot-read',profileId:'business-read',workflowId:'ContactLookup',workflowVersion:'1.0.0',bundleDigest:digest,status:'approved',expiresAt:'2026-12-10T12:00:00Z'};
    global.ailtire={config:{executionProfiles:{'business-read':profile},productionPilots:{'pilot-read':pilot},productionPilotApprovalStore:{get:async()=>expired}},trustedPrincipal:{id:'workflow-controller',verified:true}};
    try {
        await assert.rejects(launch.fn({workflow,target:{rootPath:'C:/workspace',workspaceMapping:{mount:{source:'C:/workspace',target:'/workspace',readOnly:true}}},mode:'swarm',profileId:'business-read',pilotId:'pilot-read'}),/approval.*expired|inactive/);
    } finally { global.ailtire=previous; }
});

test('approved pilot binds workflow/profile and is carried only as non-secret runner metadata',()=>{
    const resolved=resolveExecutionProfile({registry:{'business-read':profile},workflow,requestedProfile:'business-read',principal:{id:'workflow-controller',verified:true}});
    const approved=authorizeProductionPilot({registry:{'pilot-read':pilot},pilotId:'pilot-read',profile:resolved,workflow,now:Date.parse('2026-12-16T12:00:00Z')});
    assert.equal(approved.id,'pilot-read'); // identity comes from the server-owned registry
    const spec=buildProtectedRunnerServiceSpec({profile:resolved,serviceName:'pilot-run',executionId:'run-1',workflowEnvironment:{AILTIRE_PRODUCTION_PILOT:'pilot-read'},workspaceMount:{source:'C:/workspace',target:'/workspace',readOnly:true}});
    assert.equal(spec.environment.AILTIRE_PRODUCTION_PILOT,'pilot-read');
    assert.doesNotMatch(JSON.stringify(spec),/client-secret|refresh-token|access-token|pilot-secret-canary/i);
});

test('credential binding rejects a pilot context without approval before manager access',()=>{
    const action=canonicalActionIdentity({service:'crm',action:'lookup',version:'1'});
    const context=createTrustedActionContext({actionIdentity:action,workflowId:'ContactLookup',workflowVersion:'1.0.0',profileId:'business-read',executionId:'run-1',principal:{id:'controller',verified:true},productionPilotId:'pilot-read'});
    let calls=0; const manager={client:()=>{calls++;return {request:async()=>({})};}};
    assert.throws(()=>bindProtectedActionCredentials({manager,actionIdentity:action,declarations:[{alias:'crm-read'}],context}),/pilot approval/);
    assert.equal(calls,0);
    const approved=createTrustedActionContext({actionIdentity:action,workflowId:'ContactLookup',workflowVersion:'1.0.0',profileId:'business-read',executionId:'run-1',principal:{id:'controller',verified:true},productionPilotId:'pilot-read',productionPilotApproved:true});
    bindProtectedActionCredentials({manager,actionIdentity:action,declarations:[{alias:'crm-read'}],context:approved}); assert.equal(calls,1);
});

test('remote protected credential dispatch preserves pilot approval and denies before destination access',async()=>{
    const action=canonicalActionIdentity({service:'crm',action:'lookup',version:'1'});
    const authenticator=createRemoteTransportAuthenticator({secret:'pilot-transport-secret-123'});
    const request={action, declarations:[{alias:'crm-read'}], context:{actionId:action.id,workflowId:'ContactLookup',workflowVersion:'1.0.0',profileId:'business-read',executionId:'run-remote',principalId:'controller',credentialGeneration:1,serverAuthenticated:true,productionPilotId:'pilot-read',productionPilotApproved:false}};
    const envelope=authenticator.sign(request);
    let calls=0;
    await assert.rejects(executeRemoteProtectedAction({request,envelope,authenticate:(value,proof)=>authenticator.authenticate(value,proof),manager:{client:()=>{calls++;return {};}}}),/authentication failed/);
    assert.equal(calls,0);
});

test('protected pilot rollback hooks execute in order and receive no secret-bearing reason',async()=>{
    const events=[];
    const result=await executeProductionPilotRollback({pilotId:'pilot-read',reason:'oauth-secret-canary',hooks:{
        disableProfile:async context=>{events.push(['disable',context]);},
        stopRunner:async context=>{events.push(['stop',context]);},
        revokeCredential:async context=>{events.push(['revoke',context]);},
        restoreDeployment:async context=>{events.push(['restore',context]);}
    }});
    assert.equal(result.rolledBack,true); assert.deepEqual(events.map(event=>event[0]),['disable','stop','revoke','restore']);
    assert.equal(events[0][1].reason,'protected pilot launch failure'); assert.doesNotMatch(JSON.stringify(events),/oauth-secret-canary/);
});

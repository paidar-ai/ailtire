const assert=require('node:assert/strict');
const test=global.test||require('node:test').test;
const {validateProductionPilotReadiness,serializePilotEvidence}=require('../../src/Process/ProductionPilotReadiness');

const now=Date.parse('2026-12-16T12:00:00.000Z');
const digest='sha256:'+'b'.repeat(64);
function valid(){return {id:'pilot-crm-read',scope:{readOnly:true,writeEnabled:false,workflowId:'crmLookup',workflowVersion:'1.0.0',actions:['contact/read'],credentialAliases:['crm-read'],operations:['lookup'],maxConcurrentRuns:1,maxDailyRuns:20},approvals:[
    {role:'owner',principalId:'owner-1',verified:true,approvedAt:'2026-12-15T12:00:00Z',expiresAt:'2026-12-20T12:00:00Z'},
    {role:'security',principalId:'security-1',verified:true,approvedAt:'2026-12-15T12:00:00Z',expiresAt:'2026-12-20T12:00:00Z'},
    {role:'operations',principalId:'ops-1',verified:true,approvedAt:'2026-12-15T12:00:00Z',expiresAt:'2026-12-20T12:00:00Z'}
],owner:{id:'owner-1',team:'automation',escalation:'on-call@example.invalid'},rollback:{emergencyStop:true,tested:true,steps:['disable profile','stop runner','restore prior image'],previousImageDigest:digest,lastTestedAt:'2026-12-15T10:00:00Z'},audit:{retentionDays:365,immutable:true,secretFree:true,storage:'append-only-audit-v1',access:'security-and-operations',eventTypes:['deployment','approval','denial','rollback','credential-lifecycle']},evidence:{secretFree:true,topologyVerified:true,provenanceVerified:true,rollbackVerified:true,checks:[{name:'image digest',status:'passed'},{name:'secret-free artifact scan',status:'passed'}]}};}

test('admits one narrow read-only pilot with quorum, ownership, rollback, and audit policy',()=>{
    const result=validateProductionPilotReadiness(valid(),{now,secretValues:['pilot-secret-canary']});
    assert.equal(result.id,'pilot-crm-read'); assert.equal(result.scope.readOnly,true); assert.equal(result.scope.maxConcurrentRuns,1);
    assert.equal(result.approvals.length,3); assert.equal(result.owner.team,'automation'); assert.equal(result.rollback.tested,true); assert.equal(result.audit.retentionDays,365); assert.ok(Object.isFrozen(result));
});

test('denies writes, broad scope, missing approval roles, and unverified approvals',()=>{
    assert.throws(()=>validateProductionPilotReadiness({...valid(),scope:{...valid().scope,writeEnabled:true}},{now}),/read-only/);
    assert.throws(()=>validateProductionPilotReadiness({...valid(),scope:{...valid().scope,actions:['contact/update']}},{now}),/action scope/);
    const missing=valid(); missing.approvals=missing.approvals.slice(0,2); assert.throws(()=>validateProductionPilotReadiness(missing,{now}),/quorum/);
    const unverified=valid(); unverified.approvals[0]={...unverified.approvals[0],verified:false}; assert.throws(()=>validateProductionPilotReadiness(unverified,{now}),/verified/);
});

test('denies expired approval, untested rollback, short audit retention, and incomplete evidence',()=>{
    const expired=valid(); expired.approvals[0]={...expired.approvals[0],expiresAt:'2026-12-16T11:59:00Z'}; assert.throws(()=>validateProductionPilotReadiness(expired,{now}),/expired/);
    const rollback=valid(); rollback.rollback.tested=false; assert.throws(()=>validateProductionPilotReadiness(rollback,{now}),/rollback/);
    const audit=valid(); audit.audit.retentionDays=30; assert.throws(()=>validateProductionPilotReadiness(audit,{now}),/retention/);
    const evidence=valid(); evidence.evidence.topologyVerified=false; assert.throws(()=>validateProductionPilotReadiness(evidence,{now}),/evidence/);
});

test('deployment evidence serialization never exposes secret-bearing diagnostics',()=>{
    const canary='production-pilot-secret-canary';
    const serialized=serializePilotEvidence({dockerInspect:{Env:[`OAUTH_TOKEN=${canary}`]},logs:`Authorization: Bearer ${canary}`,artifact:{credentialRef:'crm-read',value:canary},status:'passed'},{secretValues:[canary]});
    assert.doesNotMatch(serialized,/production-pilot-secret-canary|Bearer/); assert.match(serialized,/redacted/);
    const poisoned=valid(); poisoned.evidence={...poisoned.evidence,diagnostic:`leaked ${canary}`};
    const admitted=validateProductionPilotReadiness(poisoned,{now,secretValues:[canary]});
    assert.equal(Object.hasOwn(admitted.evidence,'diagnostic'),false);
});

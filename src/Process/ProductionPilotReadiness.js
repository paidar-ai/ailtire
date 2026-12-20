'use strict';

const {serializeProtectedRuntimeArtifact}=require('./ProtectedRunnerBoundary');
const DIGEST=/^sha256:[a-f0-9]{64}$/i;
const NAME=/^[a-zA-Z][a-zA-Z0-9_.:-]{0,127}$/;
const ACTION=/^[a-zA-Z][a-zA-Z0-9_.\/:\-]{0,127}$/;
const ROLES=new Set(['owner','security','operations']);
const SECRET_KEY=/(secret|token|password|api[-_]?key|authorization|cookie|private[-_]?key|credential)/i;

function deny(message) { throw new Error(`Production pilot readiness denied: ${message}`); }
function object(value,label) { if (!value||typeof value!=='object'||Array.isArray(value)) deny(`invalid ${label}`); return value; }
function text(value,label) { if (typeof value!=='string'||!value.trim()) deny(`invalid ${label}`); return value; }
function digest(value,label) { if (typeof value!=='string'||!DIGEST.test(value)) deny(`invalid ${label}`); return value.toLowerCase(); }
function date(value,label) { const result=Date.parse(value); if (!Number.isFinite(result)) deny(`invalid ${label}`); return result; }

function validateApproval(approval, now) {
    object(approval,'approval');
    text(approval.principalId,'approval principal');
    if (!ROLES.has(approval.role)) deny('approval role');
    if (approval.verified!==true) deny('approval is not verified');
    const approvedAt=date(approval.approvedAt,'approval timestamp');
    const expiresAt=date(approval.expiresAt,'approval expiry');
    if (approvedAt>now || expiresAt<=now || expiresAt<=approvedAt) deny('approval is expired or invalid');
    return {role:approval.role,principalId:approval.principalId,approvedAt:new Date(approvedAt).toISOString(),expiresAt:new Date(expiresAt).toISOString()};
}

function validateRollback(rollback, now) {
    object(rollback,'rollback procedure');
    if (rollback.emergencyStop!==true || rollback.tested!==true) deny('rollback is not tested');
    if (!Array.isArray(rollback.steps)||rollback.steps.length<3||rollback.steps.some(step=>typeof step!=='string'||!step.trim())) deny('rollback steps');
    digest(rollback.previousImageDigest,'rollback image digest');
    if (date(rollback.lastTestedAt,'rollback test timestamp')>now) deny('rollback test timestamp');
    return {emergencyStop:true,tested:true,steps:[...rollback.steps],previousImageDigest:rollback.previousImageDigest.toLowerCase(),lastTestedAt:new Date(date(rollback.lastTestedAt,'rollback test timestamp')).toISOString()};
}

function validateOwner(owner) {
    object(owner,'operational owner');
    text(owner.id,'owner id'); text(owner.team,'owner team'); text(owner.escalation,'owner escalation');
    if (!NAME.test(owner.id)||!NAME.test(owner.team)||owner.escalation.length>256||/[\r\n]/.test(owner.escalation)) deny('owner/escalation configuration');
    return {id:owner.id,team:owner.team,escalation:owner.escalation};
}

function validateAudit(audit) {
    object(audit,'audit policy');
    if (!Number.isInteger(audit.retentionDays)||audit.retentionDays<90) deny('audit retention');
    if (audit.immutable!==true||audit.secretFree!==true) deny('audit storage policy');
    text(audit.storage,'audit storage'); text(audit.access,'audit access');
    const required=['deployment','approval','denial','rollback','credential-lifecycle'];
    if (!Array.isArray(audit.eventTypes)||required.some(type=>!audit.eventTypes.includes(type))) deny('audit event coverage');
    return {retentionDays:audit.retentionDays,immutable:true,secretFree:true,storage:audit.storage,access:audit.access,eventTypes:[...audit.eventTypes]};
}

function validateEvidence(evidence, secretValues=[]) {
    object(evidence,'deployment evidence');
    if (evidence.secretFree!==true||evidence.topologyVerified!==true||evidence.provenanceVerified!==true||evidence.rollbackVerified!==true) deny('deployment evidence incomplete');
    if (!Array.isArray(evidence.checks)||evidence.checks.length===0||evidence.checks.some(check=>!check||check.status!=='passed')) deny('deployment evidence checks');
    const serialized=serializeProtectedRuntimeArtifact(evidence,{secretValues});
    if (secretValues.some(secret=>typeof secret==='string'&&secret&&serialized.includes(secret))) deny('deployment evidence contains secret material');
    return {secretFree:true,topologyVerified:true,provenanceVerified:true,rollbackVerified:true,checks:evidence.checks.map(check=>({name:text(check.name,'evidence check name'),status:'passed'}))};
}

function validateProductionPilotReadiness(config,{now=Date.now(),secretValues=[]}={}) {
    object(config,'pilot configuration');
    const id=text(config.id,'pilot id');
    object(config.scope,'pilot scope');
    if (config.scope.readOnly!==true||config.scope.writeEnabled===true) deny('pilot must be read-only');
    text(config.scope.workflowId,'workflow scope'); text(config.scope.workflowVersion,'workflow version');
    if (!Array.isArray(config.scope.actions)||config.scope.actions.length!==1||config.scope.actions.some(action=>!ACTION.test(action)||/write|delete|update|create|send|payment/i.test(action))) deny('pilot action scope');
    if (!Array.isArray(config.scope.credentialAliases)||config.scope.credentialAliases.length!==1||config.scope.credentialAliases.some(alias=>!NAME.test(alias))) deny('pilot credential scope');
    if (!Array.isArray(config.scope.operations)||config.scope.operations.length!==1||config.scope.operations.some(operation=>!NAME.test(operation))) deny('pilot operation scope');
    if (config.scope.maxConcurrentRuns!==1||config.scope.maxDailyRuns!==undefined&&(!Number.isInteger(config.scope.maxDailyRuns)||config.scope.maxDailyRuns<1)) deny('pilot run budget');

    if (!Array.isArray(config.approvals)||config.approvals.length<3) deny('approval quorum');
    const approvals=config.approvals.map(approval=>validateApproval(approval,now));
    const roles=new Set(approvals.map(approval=>approval.role)); const principals=new Set(approvals.map(approval=>approval.principalId));
    for (const role of ROLES) if (!roles.has(role)) deny('approval quorum role');
    if (principals.size!==approvals.length) deny('approval principals must be distinct');
    const owner=validateOwner(config.owner); const rollback=validateRollback(config.rollback,now); const audit=validateAudit(config.audit);
    const evidence=validateEvidence(config.evidence,secretValues);
    return Object.freeze({id,scope:Object.freeze({readOnly:true,writeEnabled:false,workflowId:config.scope.workflowId,workflowVersion:config.scope.workflowVersion,actions:Object.freeze([...config.scope.actions]),credentialAliases:Object.freeze([...config.scope.credentialAliases]),operations:Object.freeze([...config.scope.operations]),maxConcurrentRuns:1,...(config.scope.maxDailyRuns===undefined?{}:{maxDailyRuns:config.scope.maxDailyRuns})}),approvals:Object.freeze(approvals),owner:Object.freeze(owner),rollback:Object.freeze(rollback),audit:Object.freeze(audit),evidence:Object.freeze(evidence),admittedAt:new Date(now).toISOString()});
}

function authorizeProductionPilot({registry,pilotId,profile,workflow,now=Date.now(),secretValues=[],approvalRecord}={}) {
    if (!registry||typeof registry!=='object'||Array.isArray(registry)||typeof pilotId!=='string'||!NAME.test(pilotId)) deny('pilot is not server-approved');
    const config=registry[pilotId]; if (!config) deny('pilot is not server-approved');
    const result=validateProductionPilotReadiness(config,{now,secretValues});
    if (config.profileId !== undefined && config.profileId !== profile?.id) deny('pilot profile binding');
    const workflowId=workflow?.id||workflow?.name;
    if (result.scope.workflowId!==workflowId||result.scope.workflowVersion!==workflow?.version) deny('pilot workflow binding');
    if (profile?.productionPilotId!==undefined && profile.productionPilotId!==pilotId) deny('pilot profile binding');
    if (profile?.bundleDigest && config.bundleDigest && profile.bundleDigest!==config.bundleDigest) deny('pilot bundle binding');
    if (approvalRecord) {
        const record=approvalRecord;
        if (record.status!=='approved'||!record.expiresAt||Date.parse(record.expiresAt)<=now) deny('approval is expired or inactive');
        if (record.pilotId!==pilotId||record.profileId!==profile?.id||record.workflowId!==result.scope.workflowId||record.workflowVersion!==result.scope.workflowVersion||record.bundleDigest!==profile?.bundleDigest) deny('persisted approval binding');
    }
    return result;
}

module.exports={validateProductionPilotReadiness,authorizeProductionPilot,validateEvidence,serializePilotEvidence:(value,options={})=>serializeProtectedRuntimeArtifact(value,options)};

'use strict';

const fs=require('node:fs/promises');
const DIGEST=/^sha256:[a-f0-9]{64}$/i;
const NAME=/^[a-zA-Z][a-zA-Z0-9_.:/-]{0,127}$/;
const ROLES=new Set(['owner','security','operations']);
const FORBIDDEN=/(secret|token|password|api[-_]?key|authorization|cookie|private[-_]?key|credential)/i;

function deny(message) { throw new Error(`Production pilot approval unavailable: ${message}`); }
function text(value,label) { if (typeof value!=='string'||!value.trim()) deny(`invalid ${label}`); return value; }
function date(value,label) { const parsed=Date.parse(value); if (!Number.isFinite(parsed)) deny(`invalid ${label}`); return parsed; }
function rejectSecretKeys(value) {
    if (!value||typeof value!=='object') return;
    for (const [key,child] of Object.entries(value)) {
        if (FORBIDDEN.test(key)) deny('secret-bearing approval record');
        rejectSecretKeys(child);
    }
}
function validateRecord(record,pilotId=record?.pilotId) {
    if (!record||typeof record!=='object'||Array.isArray(record)) deny('invalid approval record');
    rejectSecretKeys(record);
    if (typeof pilotId!=='string'||!NAME.test(pilotId)||record.pilotId!==pilotId) deny('approval pilot binding');
    if (record.status!=='approved') deny('approval is not active');
    text(record.profileId,'approval profile'); text(record.workflowId,'approval workflow'); text(record.workflowVersion,'approval workflow version');
    if (typeof record.bundleDigest!=='string'||!DIGEST.test(record.bundleDigest)) deny('approval bundle digest');
    const approvedAt=date(record.approvedAt,'approval timestamp'); const expiresAt=date(record.expiresAt,'approval expiry');
    if (expiresAt<=approvedAt) deny('approval expiry');
    if (!Array.isArray(record.approvals)||record.approvals.length<3) deny('approval quorum');
    const roles=new Set(), principals=new Set();
    for (const approval of record.approvals) {
        if (!ROLES.has(approval?.role)||typeof approval.principalId!=='string'||!approval.principalId||principals.has(approval.principalId)) deny('approval quorum');
        roles.add(approval.role); principals.add(approval.principalId); date(approval.approvedAt,'approval timestamp'); date(approval.expiresAt,'approval expiry');
    }
    for (const role of ROLES) if (!roles.has(role)) deny('approval quorum');
    if (!record.owner||typeof record.owner.id!=='string'||typeof record.owner.team!=='string'||typeof record.owner.escalation!=='string'||!NAME.test(record.owner.id)||!NAME.test(record.owner.team)||record.owner.escalation.length>256||/[\r\n]/.test(record.owner.escalation)) deny('owner configuration');
    if (!record.rollback||record.rollback.tested!==true||record.rollback.emergencyStop!==true||typeof record.rollback.previousImageDigest!=='string'||!DIGEST.test(record.rollback.previousImageDigest)) deny('rollback configuration');
    return Object.freeze({...record,profileId:record.profileId,workflowId:record.workflowId,workflowVersion:record.workflowVersion,bundleDigest:record.bundleDigest.toLowerCase(),approvedAt:new Date(approvedAt).toISOString(),expiresAt:new Date(expiresAt).toISOString(),approvals:Object.freeze(record.approvals.map(value=>Object.freeze({...value}))),owner:Object.freeze({...record.owner}),rollback:Object.freeze({...record.rollback,previousImageDigest:record.rollback.previousImageDigest.toLowerCase()})});
}

class ProductionPilotApprovalStore {
    #file; #pending=Promise.resolve();
    constructor(filePath) { if (typeof filePath!=='string'||!filePath) throw new Error('Production pilot approval path required'); this.#file=filePath; }
    async #read() { try { const value=JSON.parse(await fs.readFile(this.#file,'utf8')); return value&&typeof value==='object'&&!Array.isArray(value)?value:{}; } catch (error) { if (error.code==='ENOENT') return {}; throw new Error('Production pilot approvals unavailable'); } }
    async #write(value) { const temporary=`${this.#file}.${process.pid}.${Date.now()}.tmp`; await fs.writeFile(temporary,JSON.stringify(value),{encoding:'utf8',mode:0o600}); await fs.rename(temporary,this.#file); }
    async get(pilotId) { const value=await this.#read(); const record=value[pilotId]; return record ? validateRecord(record,pilotId) : null; }
    async save(record) { const validated=validateRecord(record); this.#pending=this.#pending.then(async()=>{const value=await this.#read(); value[validated.pilotId]=validated; await this.#write(value);}); await this.#pending; return validated; }
    async revoke(pilotId) { text(pilotId,'pilot id'); this.#pending=this.#pending.then(async()=>{const value=await this.#read(); if (value[pilotId]) {value[pilotId]={...value[pilotId],status:'revoked'}; await this.#write(value);}}); return this.#pending; }
    async clear(pilotId) { text(pilotId,'pilot id'); this.#pending=this.#pending.then(async()=>{const value=await this.#read(); delete value[pilotId]; await this.#write(value);}); return this.#pending; }
}

module.exports={ProductionPilotApprovalStore,validateApprovalRecord:validateRecord};

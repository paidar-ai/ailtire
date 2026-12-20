const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const test=global.test||require('node:test').test;
const {ProductionPilotApprovalStore}=require('../../src/Process/ProductionPilotApprovalStore');

function record(overrides={}) { return {pilotId:'pilot-read',profileId:'business-read',workflowId:'ContactLookup',workflowVersion:'1.0.0',bundleDigest:'sha256:'+'e'.repeat(64),status:'approved',approvedAt:'2026-12-15T12:00:00Z',expiresAt:'2026-12-20T12:00:00Z',approvals:[
    {role:'owner',principalId:'owner-1',approvedAt:'2026-12-15T12:00:00Z',expiresAt:'2026-12-20T12:00:00Z'},
    {role:'security',principalId:'security-1',approvedAt:'2026-12-15T12:00:00Z',expiresAt:'2026-12-20T12:00:00Z'},
    {role:'operations',principalId:'ops-1',approvedAt:'2026-12-15T12:00:00Z',expiresAt:'2026-12-20T12:00:00Z'}
],owner:{id:'owner-1',team:'automation',escalation:'on-call@example.invalid'},rollback:{emergencyStop:true,tested:true,previousImageDigest:'sha256:'+'f'.repeat(64)},...overrides}; }

test('approval records persist metadata-only and revoke across store recreation',async()=>{
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ailtire-pilot-')); const file=path.join(dir,'approvals.json');
    try {
        const first=new ProductionPilotApprovalStore(file); await first.save(record());
        const second=new ProductionPilotApprovalStore(file); const loaded=await second.get('pilot-read');
        assert.equal(loaded.status,'approved'); assert.equal(loaded.owner.escalation,'on-call@example.invalid');
        const raw=await fs.readFile(file,'utf8'); assert.doesNotMatch(raw,/token|secret|password|credential/i);
        await second.revoke('pilot-read'); await assert.rejects(second.get('pilot-read'),/not active/);
    } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

test('approval store rejects invalid owner, expired, and secret-bearing records',async()=>{
    const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ailtire-pilot-')); const store=new ProductionPilotApprovalStore(path.join(dir,'approvals.json'));
    try {
        await assert.rejects(store.save(record({owner:{id:'bad owner',team:'automation',escalation:'on-call'} })),/owner/);
        await assert.rejects(store.save(record({expiresAt:'2026-12-10T12:00:00Z'})),/expiry/);
        await assert.rejects(store.save(record({oauthToken:'canary'})),/secret-bearing/);
    } finally { await fs.rm(dir,{recursive:true,force:true}); }
});

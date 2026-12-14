const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let heartbeat;
let lockFile;

function config() { return global.ailtire?.config?.workflowEngine || {}; }
function enforced() { return global.ailtire?.config?.workflowEngine !== undefined; }
function enabled() { return config().enabled === true; }
function owner() { return enabled() && global.ailtire?.workflowStateOwner === true; }
function assertOwner(operation) {
    if (enforced() && !owner()) throw new Error(`Only the configured Ailtire workflow-engine owner may ${operation}.`);
}

async function claim() {
    if (!enabled()) return false;
    const rootPath = path.resolve(config().rootPath || global.ailtire.baseDir || process.cwd());
    const directory = path.join(rootPath, '.ailtire', 'workflow-engine');
    lockFile = path.join(directory, 'owner.json');
    await fs.promises.mkdir(directory, {recursive: true});
    const staleAfterMs = config().staleAfterMs || 60000;
    try {
        const existing = JSON.parse(await fs.promises.readFile(lockFile, 'utf8'));
        const age = Date.now() - new Date(existing.heartbeatAt || existing.startedAt || 0).getTime();
        if (age <= staleAfterMs) throw new Error(`Workflow-engine ownership is held by ${existing.ownerId || 'another process'}.`);
        await fs.promises.rm(lockFile, {force: true});
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }
    const record = {ownerId: config().ownerId || `${require('os').hostname()}:${process.pid}:${crypto.randomUUID()}`, pid: process.pid, startedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString()};
    try {
        const handle = await fs.promises.open(lockFile, 'wx');
        await handle.writeFile(JSON.stringify(record, null, 2));
        await handle.close();
    } catch (error) {
        if (error.code === 'EEXIST') throw new Error('Unable to claim workflow-engine ownership; another process won the race.');
        throw error;
    }
    global.ailtire.workflowStateOwner = true;
    global.ailtire.workflowOwnerId = record.ownerId;
    heartbeat = setInterval(async () => {
        try {
            const current = JSON.parse(await fs.promises.readFile(lockFile, 'utf8'));
            if (current.ownerId !== record.ownerId) throw new Error('Ownership was transferred to another process.');
            record.heartbeatAt = new Date().toISOString();
            await fs.promises.writeFile(lockFile, JSON.stringify(record, null, 2), 'utf8');
        }
        catch (error) {
            console.error('Workflow-engine ownership heartbeat failed:', error.message);
            if (error.message === 'Ownership was transferred to another process.') {
                clearInterval(heartbeat);
                heartbeat = undefined;
                global.ailtire.workflowStateOwner = false;
            }
        }
    }, Math.max(5000, Math.floor(staleAfterMs / 3)));
    heartbeat.unref?.();
    return true;
}

async function release() {
    if (heartbeat) clearInterval(heartbeat);
    heartbeat = undefined;
    if (lockFile && owner()) {
        try {
            const current = JSON.parse(await fs.promises.readFile(lockFile, 'utf8'));
            if (current.ownerId === global.ailtire.workflowOwnerId) await fs.promises.rm(lockFile, {force: true});
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    if (global.ailtire) global.ailtire.workflowStateOwner = false;
}

module.exports = {enforced, enabled, owner, assertOwner, claim, release};

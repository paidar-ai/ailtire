const fs = require('fs');
const path = require('path');

function policyFile(rootPath, workflowId) {
    const safeId = String(workflowId).replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(path.resolve(rootPath || global.ailtire?.baseDir || process.cwd()), '.ailtire', 'workflow-controls', `${safeId}.json`);
}

async function isEnabled(definition, rootPath) {
    if (definition.enabled === false) return false;
    try {
        const override = JSON.parse(await fs.promises.readFile(policyFile(rootPath, definition.id), 'utf8'));
        return override.enabled !== false;
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        return true;
    }
}

async function setEnabled(rootPath, workflowId, enabled) {
    const file = policyFile(rootPath, workflowId);
    await fs.promises.mkdir(path.dirname(file), {recursive: true});
    const record = {workflowId, enabled: Boolean(enabled), updatedAt: new Date().toISOString()};
    await fs.promises.writeFile(file, `${JSON.stringify(record, null, 2)}${require('os').EOL}`, 'utf8');
    return record;
}

async function get(rootPath, workflowId) {
    try { return JSON.parse(await fs.promises.readFile(policyFile(rootPath, workflowId), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return {workflowId, enabled: true}; throw error; }
}

module.exports = {policyFile, isEnabled, setEnabled, get};

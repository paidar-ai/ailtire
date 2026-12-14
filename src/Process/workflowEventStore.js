const fs = require('fs');
const path = require('path');

function eventDirectory(rootPath) {
    return path.join(path.resolve(rootPath || global.ailtire?.baseDir || process.cwd()), '.ailtire', 'workflow-events');
}

function eventFile(rootPath, id) {
    const safeId = String(id).replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(eventDirectory(rootPath), `${safeId}.json`);
}

async function writeAtomic(file, value) {
    await fs.promises.mkdir(path.dirname(file), {recursive: true});
    const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
    const seen = new WeakSet();
    const serialized = JSON.stringify(value, (key, item) => {
        if (!item || typeof item !== 'object') return item;
        if (seen.has(item)) return '[Circular]';
        seen.add(item);
        return item;
    }, 2);
    await fs.promises.writeFile(temporary, `${serialized}${require('os').EOL}`, 'utf8');
    await fs.promises.rename(temporary, file);
}

async function enqueue(event, rootPath) {
    const file = eventFile(rootPath, event.id);
    try {
        const existing = JSON.parse(await fs.promises.readFile(file, 'utf8'));
        if (existing.status === 'completed') return {record: existing, duplicate: true};
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const record = {
        id: event.id,
        type: event.type,
        payload: event.payload || {},
        correlationId: event.correlationId,
        createdAt: event.createdAt || new Date().toISOString(),
        attempts: 0,
        status: 'pending'
    };
    await writeAtomic(file, record);
    return {record, duplicate: false};
}

async function update(record, rootPath, patch) {
    const next = {...record, ...patch, updatedAt: new Date().toISOString()};
    await writeAtomic(eventFile(rootPath, record.id), next);
    return next;
}

async function pending(rootPath) {
    const directory = eventDirectory(rootPath);
    if (!fs.existsSync(directory)) return [];
    const entries = await fs.promises.readdir(directory, {withFileTypes: true});
    const records = [];
    for (const entry of entries.filter(item => item.isFile() && item.name.endsWith('.json'))) {
        try {
            const record = JSON.parse(await fs.promises.readFile(path.join(directory, entry.name), 'utf8'));
            if (record.status === 'pending' || record.status === 'failed') records.push(record);
        } catch { /* ignore partial or invalid records */ }
    }
    return records.sort((left, right) => String(left.createdAt).localeCompare(String(right.createdAt)));
}

module.exports = {eventDirectory, enqueue, update, pending};

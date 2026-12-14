const fs = require('fs');
const path = require('path');

function lockFile(rootPath, key) {
    const safeKey = String(key).replace(/[^a-zA-Z0-9._-]/g, '_');
    return path.join(path.resolve(rootPath || global.ailtire?.baseDir || process.cwd()), '.ailtire', 'locks', `${safeKey}.lock`);
}

async function withLock(rootPath, key, fn, options = {}) {
    const file = lockFile(rootPath, key);
    await fs.promises.mkdir(path.dirname(file), {recursive: true});
    const timeoutMs = options.timeoutMs || 10000;
    const started = Date.now();
    let handle;
    while (!handle) {
        try {
            handle = await fs.promises.open(file, 'wx');
            await handle.writeFile(JSON.stringify({pid: process.pid, createdAt: new Date().toISOString()}));
        } catch (error) {
            if (error.code !== 'EEXIST' || Date.now() - started >= timeoutMs) {
                if (error.code === 'EEXIST') {
                    try {
                        const stat = await fs.promises.stat(file);
                        if (Date.now() - stat.mtimeMs > (options.staleLockMs || 60000)) {
                            await fs.promises.rm(file, {force: true});
                            continue;
                        }
                    } catch { /* another worker removed it */ }
                }
                throw new Error(`Unable to acquire execution lock: ${key}`);
            }
            await new Promise(resolve => setTimeout(resolve, 25));
        }
    }
    try { return await fn(); }
    finally { await handle.close(); await fs.promises.rm(file, {force: true}); }
}

module.exports = {withLock};

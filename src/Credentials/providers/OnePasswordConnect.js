const fs = require('node:fs/promises');
const CredentialProvider = require('../CredentialProvider');
const MAX_RESPONSE_BYTES = 256 * 1024;
class OnePasswordConnect extends CredentialProvider {
    #url; #tokenFile; #fetch;
    constructor({url, tokenFile, fetchImpl = global.fetch, allowInsecurePrivateEndpoint = false}) {
        super();
        const endpoint = new URL(url);
        if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash || endpoint.pathname !== '/') throw new Error('Invalid Connect endpoint');
        if (endpoint.protocol === 'http:' && allowInsecurePrivateEndpoint !== true) throw new Error('Connect endpoint requires TLS');
        if (!tokenFile) throw new Error('Connect token file required');
        this.#url = endpoint.origin; this.#tokenFile = tokenFile; this.#fetch = fetchImpl;
    }
    async get({vaultId, itemId, fields}) {
        if (![vaultId,itemId].every(id => typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id)) || !fields || typeof fields !== 'object') throw new Error('Invalid Connect reference');
        let data;
        try {
            const tokenStat = await fs.lstat(this.#tokenFile);
            if (!tokenStat.isFile()) throw new Error('Invalid token file');
            const token = (await fs.readFile(this.#tokenFile, 'utf8')).trim();
            if (!token) throw new Error('Missing token');
            const res = await this.#fetch(`${this.#url}/v1/vaults/${vaultId}/items/${itemId}`, {headers: {Authorization: `Bearer ${token}`, Accept: 'application/json'}, redirect: 'error', signal: AbortSignal.timeout(5000)});
            if (!res.ok) throw new Error('Request failed');
            const raw = await res.text();
            if (Buffer.byteLength(raw, 'utf8') > MAX_RESPONSE_BYTES) throw new Error('Response too large');
            data = JSON.parse(raw);
            if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid response');
        } catch { throw new Error('Connect credential retrieval failed'); }
        const result = Object.create(null);
        for (const [name, id] of Object.entries(fields)) {
            const field = data.fields?.find(f => f.id === id);
            if (typeof field?.value !== 'string' || !field.value) throw new Error('Required credential field unavailable');
            result[name] = field.value;
        }
        return result;
    }
    async health() {
        try { return (await this.#fetch(`${this.#url}/health`, {redirect:'error', signal:AbortSignal.timeout(5000)})).ok; } catch {return false;}
    }
}
module.exports = OnePasswordConnect;

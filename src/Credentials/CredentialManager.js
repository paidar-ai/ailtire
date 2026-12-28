// Trusted runtime only. Not a sandbox for arbitrary JavaScript.
const MAX_BODY_BYTES = 64 * 1024;
const MAX_RESPONSE_BYTES = 256 * 1024;
const NAME = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;

function freeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        Object.freeze(value);
        for (const child of Object.values(value)) freeze(child);
    }
    return value;
}

function mapOf(value, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid ${label} configuration`);
    return Object.entries(value);
}

function validateMaps({providers, handlers, credentials, profiles}) {
    for (const [name, provider] of mapOf(providers, 'provider')) {
        if (!NAME.test(name) || !provider || typeof provider.get !== 'function') throw new Error('Invalid provider configuration');
    }
    for (const [name, handler] of mapOf(handlers, 'handler')) {
        if (!NAME.test(name) || !handler || typeof handler.headers !== 'function') throw new Error('Invalid authentication handler configuration');
    }
    for (const [alias, credential] of mapOf(credentials, 'credential')) {
        if (!NAME.test(alias) || !credential || credential.enabled !== true ||
            typeof credential.provider !== 'string' || typeof credential.profile !== 'string' ||
            !Array.isArray(credential.allowedActions) || credential.allowedActions.length === 0 ||
            credential.allowedActions.some(action => typeof action !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_.\/-]{0,127}$/.test(action)) ||
            !Object.hasOwn(providers, credential.provider) || !Object.hasOwn(profiles, credential.profile)) {
            throw new Error('Invalid credential configuration');
        }
    }
    for (const [name, profile] of mapOf(profiles, 'profile')) {
        if (!NAME.test(name) || !profile || profile.enabled === false || typeof profile.type !== 'string' ||
            typeof profile.baseUrl !== 'string' || !profile.operations || typeof profile.operations !== 'object' || Array.isArray(profile.operations)) {
            throw new Error('Invalid authentication profile configuration');
        }
        for (const [operation, spec] of Object.entries(profile.operations)) {
            if (!NAME.test(operation) || !spec || !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(spec.method) ||
                typeof spec.path !== 'string' || !spec.path.startsWith('/') || spec.path.includes('://') ||
                (spec.query !== undefined && (!plainObject(spec.query) || Object.values(spec.query).some(value => typeof value !== 'string'))) ||
                (spec.bodyType !== undefined && !['json', 'form', 'stream'].includes(spec.bodyType)) ||
                (spec.retry !== undefined && (!plainObject(spec.retry) || !Number.isInteger(spec.retry.maxAttempts) || spec.retry.maxAttempts < 1 || spec.retry.maxAttempts > 3 || (spec.bodyType === 'stream' && spec.retry.maxAttempts > 1))) ||
                !Array.isArray(spec.allowedActions) || spec.allowedActions.some(action => typeof action !== 'string') ||
                !Array.isArray(spec.outputFields) || spec.outputFields.some(field => typeof field !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(field))) {
                throw new Error('Invalid credential operation configuration');
            }
        }
    }
}

function plainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function safeProjectedValue(value, secretValues) {
    if (typeof value === 'string') return secretValues.some(secret => value.includes(secret)) ? undefined : value;
    if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
    if (Array.isArray(value)) return value.map(item => safeProjectedValue(item, secretValues)).filter(item => item !== undefined);
    if (plainObject(value)) {
        const result = {};
        for (const [key, child] of Object.entries(value)) {
            const projected = safeProjectedValue(child, secretValues);
            if (projected !== undefined) result[key] = projected;
        }
        return result;
    }
    return undefined;
}
function readProjected(value, parts, secretValues) {
    if (Array.isArray(value)) return value.map(item => readProjected(item, parts, secretValues));
    if (!value || typeof value !== 'object') return undefined;
    const [part, ...rest] = parts;
    if (!Object.hasOwn(value, part)) return undefined;
    return rest.length ? readProjected(value[part], rest, secretValues) : safeProjectedValue(value[part], secretValues);
}
function writeProjected(target, parts, value) {
    if (value === undefined) return;
    const [part, ...rest] = parts;
    if (!rest.length) { target[part] = value; return; }
    if (Array.isArray(value)) {
        target[part] = value.map(item => { const child = {}; writeProjected(child, rest, item); return child; });
        return;
    }
    target[part] ||= {};
    writeProjected(target[part], rest, value);
}

class CredentialManager {
    #providers; #handlers; #credentials; #profiles; #fetch; #generation = 1;
    constructor({providers, handlers, credentials, profiles, fetchImpl=global.fetch} = {}) {
        if (typeof fetchImpl !== 'function') throw new Error('Credential transport unavailable');
        validateMaps({providers, handlers, credentials, profiles});
        this.#providers = new Map(Object.entries(providers)); this.#handlers = new Map(Object.entries(handlers));
        this.#credentials = new Map(Object.entries(freeze(structuredClone(credentials)))); this.#profiles = new Map(Object.entries(freeze(structuredClone(profiles)))); this.#fetch=fetchImpl;
    }
    get generation() { return this.#generation; }
    invalidateConfiguration() { this.#generation += 1; }
    invalidate(alias) {
        const credential=this.#credentials.get(alias); if (!credential) return;
        const profile=this.#profiles.get(credential.profile); const handler=profile && this.#handlers.get(profile.type);
        if (handler?.invalidate) handler.invalidate(this.#identity(alias,credential));
    }
    async clearReauthorization(alias) {
        const credential=this.#credentials.get(alias); const profile=credential && this.#profiles.get(credential.profile);
        const handler=profile && this.#handlers.get(profile.type);
        if (handler?.clearReauthorization) await handler.clearReauthorization(this.#identity(alias,credential));
    }
    #identity(alias, credential) { return {provider:credential.provider, alias, profile:credential.profile, generation:this.#generation}; }
    client(alias, action, context) {
        if (context !== undefined && (!context || context.action !== action || context.generation !== this.#generation || context.verified !== true)) throw new Error('Credential access denied');
        const credential = this.#credentials.get(alias);
        if (!credential || credential.enabled !== true || !credential.allowedActions?.includes(action)) throw new Error('Credential access denied');
        const profile = this.#profiles.get(credential.profile);
        const provider = this.#providers.get(credential.provider);
        const handler = this.#handlers.get(profile?.type);
        if (!profile || profile.enabled === false || !provider || !handler) throw new Error('Credential configuration unavailable');
        const base = new URL(profile.baseUrl);
        if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || base.pathname !== '/') throw new Error('Invalid service origin');
        return Object.freeze({request: async ({operation, params={}, body} = {}) => {
            // Operation definitions, not caller input, determine destinations and methods.
            const spec = profile.operations?.[operation];
            if (!Object.hasOwn(profile.operations || {},operation) || !spec || !spec.allowedActions?.includes(action)) throw new Error('Operation access denied');
            if (!plainObject(params) || Object.keys(params).length > 16 || Object.values(params).some(value => typeof value !== 'string' && typeof value !== 'number')) throw new Error('Invalid request parameters');
            if (body !== undefined && spec.bodyType !== 'stream' && (!plainObject(body) || Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_BODY_BYTES)) throw new Error('Invalid request body');
            if (spec.bodyType === 'stream' && (!body || typeof body !== 'object' || typeof body.stream?.pipe !== 'function' || typeof body.contentType !== 'string' || (body.contentLength !== undefined && !Number.isSafeInteger(body.contentLength)))) throw new Error('Invalid stream body');
            const replaceParameter = (template, queryParameter = false) => template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_,key)=>{
                if (!Object.hasOwn(params,key) || (queryParameter ? (typeof params[key] !== 'string' && typeof params[key] !== 'number') : !/^[a-zA-Z0-9_-]+$/.test(String(params[key])))) throw new Error('Invalid path parameter');
                return encodeURIComponent(params[key]);
            });
            const route = replaceParameter(spec.path);
            const query = new URLSearchParams();
            for (const [name, template] of Object.entries(spec.query || {})) query.set(name, replaceParameter(template, true));
            const url = new URL(route,base); for (const [name,value] of query) url.searchParams.set(name,value);
            if (url.origin !== base.origin || !route.startsWith('/') || route.startsWith('//') || url.username || url.password || url.hash) throw new Error('Invalid service destination');
            try {
                const material=await provider.get(credential.reference);
                const identity=this.#identity(alias,credential);
                const headers=await handler.headers(material,profile,identity);
                let requestBody;
                let contentType;
                if (body !== undefined && spec.bodyType === 'stream') { requestBody = body.stream; contentType = body.contentType; }
                else if (body !== undefined && spec.bodyType === 'form') {
                    const form = new URLSearchParams();
                    for (const [name, value] of Object.entries(body)) for (const item of Array.isArray(value) ? value : [value]) form.append(name, String(item));
                    requestBody = form; contentType = 'application/x-www-form-urlencoded';
                } else if (body !== undefined) { requestBody = JSON.stringify(body); contentType = 'application/json'; }
                const requestHeaders = {...headers, Accept:'application/json', ...(contentType ? {'Content-Type': contentType} : {})};
                if (spec.bodyType === 'stream' && body.contentLength !== undefined) requestHeaders['Content-Length'] = String(body.contentLength);
                const maxAttempts = spec.retry?.maxAttempts || 1;
                let response;
                for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
                    try {
                        response=await this.#fetch(url,{method:spec.method,headers:requestHeaders,body:requestBody,redirect:'error',...(spec.bodyType === 'stream' ? {duplex:'half'} : {}),signal:AbortSignal.timeout(15000)});
                    } catch (error) {
                        if (attempt === maxAttempts) throw error;
                        await new Promise(resolve => setTimeout(resolve, 10 * attempt));
                        continue;
                    }
                    const transient = response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500;
                    if (!transient || attempt === maxAttempts) break;
                    await new Promise(resolve => setTimeout(resolve, 10 * attempt));
                }
                if (response.status===401 && handler.invalidate) handler.invalidate(identity);
                if (!response.ok) throw new Error('External operation rejected');
                if (response.status===204) return {};
                const data=await response.json();
                if (Buffer.byteLength(JSON.stringify(data), 'utf8') > MAX_RESPONSE_BYTES || !plainObject(data)) throw new Error('External response exceeded policy');
                const output=Object.create(null);
                const values=[...Object.values(material), ...Object.values(headers).flatMap(v=>[v, typeof v==='string' ? v.split(' ').slice(1).join(' ') : ''])].filter(v=>typeof v==='string' && v.length);
                for (const key of spec.outputFields || []) writeProjected(output, key.split('.'), readProjected(data, key.split('.'), values));
                return output;
            } catch {throw new Error('Authenticated operation failed');}
        }});
    }
}
module.exports=CredentialManager;

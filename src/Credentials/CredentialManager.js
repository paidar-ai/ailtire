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
                !Array.isArray(spec.allowedActions) || spec.allowedActions.some(action => typeof action !== 'string') ||
                !Array.isArray(spec.outputFields) || spec.outputFields.some(field => typeof field !== 'string' || !NAME.test(field))) {
                throw new Error('Invalid credential operation configuration');
            }
        }
    }
}

function plainObject(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }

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
            if (body !== undefined && (!plainObject(body) || Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_BODY_BYTES)) throw new Error('Invalid request body');
            const route = spec.path.replace(/\{([a-zA-Z0-9_]+)\}/g, (_,key)=>{
                if (!Object.hasOwn(params,key) || !/^[a-zA-Z0-9_-]+$/.test(String(params[key]))) throw new Error('Invalid path parameter');
                return encodeURIComponent(params[key]);
            });
            const url = new URL(route,base);
            if (url.origin !== base.origin || !route.startsWith('/') || route.startsWith('//') || url.username || url.password || url.hash) throw new Error('Invalid service destination');
            try {
                const material=await provider.get(credential.reference);
                const identity=this.#identity(alias,credential);
                const headers=await handler.headers(material,profile,identity);
                const response=await this.#fetch(url,{method:spec.method,headers:{...headers,Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
                if (response.status===401 && handler.invalidate) handler.invalidate(identity);
                if (!response.ok) throw new Error('External operation rejected');
                if (response.status===204) return {};
                const data=await response.json();
                if (Buffer.byteLength(JSON.stringify(data), 'utf8') > MAX_RESPONSE_BYTES || !plainObject(data)) throw new Error('External response exceeded policy');
                // Explicit allowlist of top-level primitive result fields; no raw response.
                const output=Object.create(null);
                const values=[...Object.values(material), ...Object.values(headers).flatMap(v=>[v, typeof v==='string' ? v.split(' ').slice(1).join(' ') : ''])].filter(v=>typeof v==='string' && v.length);
                for (const key of spec.outputFields || []) {
                    const value=data?.[key];
                    if (['boolean','number'].includes(typeof value) || (typeof value==='string' && !values.some(s=>value.includes(s)) && !Object.values(headers).some(h=>value.includes(h)))) output[key]=value;
                }
                return output;
            } catch {throw new Error('Authenticated operation failed');}
        }});
    }
}
module.exports=CredentialManager;

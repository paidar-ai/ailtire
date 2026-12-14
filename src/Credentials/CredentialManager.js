// Trusted runtime only. Not a sandbox for arbitrary JavaScript.
class CredentialManager {
    #providers; #handlers; #credentials; #profiles; #fetch;
    constructor({providers, handlers, credentials, profiles, fetchImpl=global.fetch}) {
        this.#providers = new Map(Object.entries(providers)); this.#handlers = new Map(Object.entries(handlers));
        this.#credentials = new Map(Object.entries(structuredClone(credentials))); this.#profiles = new Map(Object.entries(structuredClone(profiles))); this.#fetch=fetchImpl;
    }
    client(alias, action) {
        const credential = this.#credentials.get(alias);
        if (!credential || credential.enabled !== true || !credential.allowedActions?.includes(action)) throw new Error('Credential access denied');
        const profile = this.#profiles.get(credential.profile);
        const provider = this.#providers.get(credential.provider);
        const handler = this.#handlers.get(profile?.type);
        if (!profile || !provider || !handler) throw new Error('Credential configuration unavailable');
        const base = new URL(profile.baseUrl);
        if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || base.pathname !== '/') throw new Error('Invalid service origin');
        return Object.freeze({request: async ({operation, params={}, body}) => {
            // Operation definitions, not caller input, determine destinations and methods.
            const spec = profile.operations?.[operation];
            if (!Object.hasOwn(profile.operations || {},operation) || !spec || !spec.allowedActions?.includes(action)) throw new Error('Operation access denied');
            const route = spec.path.replace(/\{([a-zA-Z0-9_]+)\}/g, (_,key)=>{
                if (!Object.hasOwn(params,key) || !/^[a-zA-Z0-9_-]+$/.test(String(params[key]))) throw new Error('Invalid path parameter');
                return encodeURIComponent(params[key]);
            });
            const url = new URL(route,base);
            if (url.origin !== base.origin || !route.startsWith('/') || route.startsWith('//') || url.username || url.password || url.hash) throw new Error('Invalid service destination');
            try {
                const material=await provider.get(credential.reference);
                const headers=await handler.headers(material,profile,alias);
                const response=await this.#fetch(url,{method:spec.method,headers:{...headers,Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
                if (!response.ok) throw new Error('External operation rejected');
                if (response.status===204) return {};
                const data=await response.json();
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

const AuthenticationHandler = require('../AuthenticationHandler');
// Read-only refresh-token mode. Rotating refresh tokens require durable operator recovery.
const PROCESS_STATE = new Map();
function identityOf(identity) {
    if (identity && typeof identity === 'object') return {
        provider:String(identity.provider || identity.providerId || 'default'), alias:String(identity.alias || 'default'),
        profile:String(identity.profile || identity.profileName || 'default'), generation:String(identity.generation ?? identity.configurationGeneration ?? '1')
    };
    return {provider:'default',alias:String(identity || 'default'),profile:'default',generation:'1'};
}
function keyFor(identity) { return Object.values(identityOf(identity)).map(part=>`${part.length}:${part}`).join('|'); }
class OAuth2 extends AuthenticationHandler {
    #cache=new Map(); #pending=new Map(); #blocked=new Set(); #fetch; #clock; #expirySkewMs; #state; #onEvent;
    constructor({fetchImpl=global.fetch,clock=()=>Date.now(),expirySkewMs=30000,stateStore,onEvent}={}) {
        super(); if (typeof fetchImpl !== 'function') throw new Error('OAuth transport unavailable');
        if (typeof clock !== 'function' || !Number.isFinite(expirySkewMs) || expirySkewMs<0) throw new Error('Invalid OAuth lifecycle configuration');
        this.#fetch=fetchImpl; this.#clock=clock; this.#expirySkewMs=expirySkewMs;
        this.#state=stateStore || {load:key=>PROCESS_STATE.has(key),save:key=>{PROCESS_STATE.set(key,true);},clear:key=>{PROCESS_STATE.delete(key);}};
        this.#onEvent=typeof onEvent==='function'?onEvent:undefined;
    }
    async headers(material,profile,identity) {
        if (profile?.rotation !== 'non-rotating') throw new Error('OAuth refresh requires explicit non-rotating configuration');
        const key=keyFor(identity); if (await this.#isBlocked(key)) throw new Error('OAuth credential requires reauthorization');
        const cached=this.#cache.get(key); if (cached && cached.expiresAt>this.#clock()+this.#expirySkewMs) return this.#header(cached.token,profile);
        if (!this.#pending.has(key)) this.#pending.set(key,this.#refresh(material,profile,key).finally(()=>this.#pending.delete(key)));
        return this.#header(await this.#pending.get(key),profile);
    }
    #header(token,profile) { return {Authorization:`${profile.authorizationScheme || 'Bearer'} ${token}`}; }
    invalidate(identity) { this.#cache.delete(keyFor(identity)); }
    async clearReauthorization(identity) { const key=keyFor(identity); this.#blocked.delete(key); if (typeof this.#state.clear==='function') await this.#state.clear(key); }
    async isReauthorizationRequired(identity) { return this.#isBlocked(keyFor(identity)); }
    async #isBlocked(key) { if (this.#blocked.has(key)) return true; const blocked=typeof this.#state.load==='function' && await this.#state.load(key); if (blocked) this.#blocked.add(key); return Boolean(blocked); }
    async #block(key) { this.#blocked.add(key); if (typeof this.#state.save==='function') await this.#state.save(key); this.#cache.delete(key); this.#onEvent?.({type:'reauthorization-required'}); }
    async #refresh(material,profile,key) {
        try {
            const endpoint=new URL(profile.tokenEndpoint); if (endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.hash) throw new Error('Invalid token endpoint');
            if (!material?.clientId||!material?.clientSecret||!material?.refreshToken) throw new Error('Missing refresh material');
            const body=new URLSearchParams({grant_type:'refresh_token',client_id:material.clientId,client_secret:material.clientSecret,refresh_token:material.refreshToken});
            const response=await this.#fetch(endpoint,{method:'POST',body,redirect:'error',signal:AbortSignal.timeout(10000)}); if (!response.ok) throw new Error('Refresh rejected');
            const result=await response.json(); if (result.refresh_token&&result.refresh_token!==material.refreshToken) {await this.#block(key);throw new Error('Unexpected rotation');}
            if (typeof result.access_token!=='string'||!result.access_token) throw new Error('Invalid access token');
            const lifetime=Number(result.expires_in); if (Number.isFinite(lifetime)&&lifetime>0) this.#cache.set(key,{token:result.access_token,expiresAt:this.#clock()+lifetime*1000});
            this.#onEvent?.({type:'refreshed'}); return result.access_token;
        } catch { throw new Error('OAuth refresh failed; check credential configuration'); }
    }
}
module.exports = OAuth2;

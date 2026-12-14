const AuthenticationHandler = require('../AuthenticationHandler');
// Read-only refresh-token mode. Rotating refresh tokens require a durable single-owner implementation.
class OAuth2 extends AuthenticationHandler {
    #cache = new Map(); #pending = new Map(); #blocked = new Set(); #fetch;
    constructor({fetchImpl=global.fetch}={}) {super(); this.#fetch=fetchImpl;}
    async headers(material, profile, alias) {
        if (profile.rotation !== 'non-rotating') throw new Error('OAuth refresh requires explicit non-rotating configuration');
        if (this.#blocked.has(alias)) throw new Error('OAuth credential requires reauthorization');
        const cached = this.#cache.get(alias);
        if (cached && cached.expiresAt > Date.now()+30000) return this.#header(cached.token,profile);
        if (!this.#pending.has(alias)) this.#pending.set(alias,this.#refresh(material,profile,alias).finally(()=>this.#pending.delete(alias)));
        return this.#header(await this.#pending.get(alias),profile);
    }
    #header(token, profile) {return {Authorization: `${profile.authorizationScheme || 'Bearer'} ${token}`};}
    invalidate(alias) {this.#cache.delete(alias);}
    async #refresh(material,profile,alias) {
        try {
            const endpoint = new URL(profile.tokenEndpoint);
            if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.hash) throw new Error('Invalid token endpoint');
            if (!material.clientId || !material.clientSecret || !material.refreshToken) throw new Error('Missing refresh material');
            const body = new URLSearchParams({grant_type:'refresh_token', client_id:material.clientId, client_secret:material.clientSecret,refresh_token:material.refreshToken});
            const response = await this.#fetch(endpoint,{method:'POST',body,redirect:'error',signal:AbortSignal.timeout(10000)});
            if (!response.ok) throw new Error('Refresh rejected');
            const result = await response.json();
            if (result.refresh_token && result.refresh_token !== material.refreshToken) {this.#blocked.add(alias); throw new Error('Unexpected rotation');}
            if (typeof result.access_token !== 'string' || !result.access_token) throw new Error('Invalid access token');
            const lifetime = Number(result.expires_in);
            if (Number.isFinite(lifetime) && lifetime > 0) this.#cache.set(alias,{token:result.access_token,expiresAt:Date.now()+lifetime*1000});
            return result.access_token;
        } catch {throw new Error('OAuth refresh failed; check credential configuration');}
    }
}
module.exports = OAuth2;

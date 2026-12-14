const AuthenticationHandler = require('../AuthenticationHandler');
class ApiKey extends AuthenticationHandler {
    async headers(material, profile) {
        if (!material.apiKey || !/^[a-zA-Z0-9-]+$/.test(profile.headerName || '') || /^(host|cookie|content-length|connection|transfer-encoding)$/i.test(profile.headerName)) throw new Error('Invalid API key configuration');
        return {[profile.headerName]: material.apiKey};
    }
}
module.exports = ApiKey;

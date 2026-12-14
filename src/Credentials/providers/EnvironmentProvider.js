const CredentialProvider = require('../CredentialProvider');
class EnvironmentProvider extends CredentialProvider {
    async get({fields}) {
        const result = Object.create(null);
        for (const [name,key] of Object.entries(fields)) {
            if (!/^[A-Z_][A-Z0-9_]*$/.test(key) || !process.env[key]) throw new Error('Environment credential unavailable');
            result[name] = process.env[key];
        }
        return result;
    }
    async health() { return true; }
}
module.exports = EnvironmentProvider;

class CredentialProvider {
    async get(reference) { throw new Error('Provider get not implemented'); }
    async health() { throw new Error('Provider health not implemented'); }
    capabilities() { return {read: true, write: false}; }
}
module.exports = CredentialProvider;

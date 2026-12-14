class ACredentialProvider {
    static definition = {
        name: 'ACredentialProvider', description: 'Metadata identifying an administrator-configured vault adapter.',
        attributes: {name: {type: 'string'}, type: {type: 'string'}, enabled: {type: 'boolean'}}
    };
}
module.exports = ACredentialProvider;

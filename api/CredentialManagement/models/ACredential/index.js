class ACredential {
    static definition = {
        name: 'ACredential', description: 'Non-secret reference to credential material.',
        attributes: {name: {type: 'string'}, reference: {type: 'json'}, allowedActions: {type: 'json'}, enabled: {type: 'boolean'}},
        associations: {
            provider: {type: 'ACredentialProvider', cardinality: 1, composition: false, owner: false},
            authenticationProfile: {type: 'AAuthenticationProfile', cardinality: 1, composition: false, owner: false}
        }
    };
}
module.exports = ACredential;

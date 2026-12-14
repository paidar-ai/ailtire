class AAuthenticationProfile {
    static definition = {
        name: 'AAuthenticationProfile', description: 'Reference to a trusted runtime authentication configuration.',
        attributes: {name: {type: 'string'}, type: {type: 'string'}, enabled: {type: 'boolean'}}
    };
}
module.exports = AAuthenticationProfile;

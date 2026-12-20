module.exports = {
    CredentialManager: require('./CredentialManager'),
    CredentialProvider: require('./CredentialProvider'),
    AuthenticationHandler: require('./AuthenticationHandler'),
    ReauthorizationState: require('./ReauthorizationState'),
    providers: {
        OnePasswordConnect: require('./providers/OnePasswordConnect'),
        MockProvider: require('./providers/MockProvider'),
        DockerSecretsProvider: require('./providers/DockerSecretsProvider'),
        EnvironmentProvider: require('./providers/EnvironmentProvider')
    },
    authentication: {
        BearerToken: require('./authentication/BearerToken'),
        ApiKey: require('./authentication/ApiKey'),
        OAuth2: require('./authentication/OAuth2')
    }
};

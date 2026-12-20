'use strict';

const NAME = /^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/;

function migrateGenAIProviderMetadata(input = {}, {legacyCredentialRef} = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid GenAI provider metadata');
    if (input.apiKey !== undefined && input.credentialRef !== undefined) throw new Error('GenAI provider contains both apiKey and credentialRef');
    let credentialRef = input.credentialRef;
    let migrated = false;
    if (input.apiKey !== undefined) {
        if (typeof input.apiKey !== 'string' || !input.apiKey) throw new Error('Legacy GenAI apiKey is invalid');
        if (typeof legacyCredentialRef !== 'string' || !NAME.test(legacyCredentialRef)) throw new Error('Legacy GenAI apiKey requires explicit credentialRef migration');
        credentialRef = legacyCredentialRef;
        migrated = true;
    }
    if (typeof input.name !== 'string' || !NAME.test(input.name) || typeof credentialRef !== 'string' || !NAME.test(credentialRef)) {
        throw new Error('GenAI provider requires name and credentialRef');
    }
    const result = {name: input.name, credentialRef,
        ...(input.defaultModelName !== undefined ? {defaultModelName: input.defaultModelName} : {}),
        ...(input.url !== undefined ? {url: input.url} : {}),
        ...(input.adaptorName !== undefined ? {adaptorName: input.adaptorName} : {})};
    return Object.freeze({...result, ...(migrated ? {legacyMigrated: true} : {})});
}

function serializeGenAIProviderMetadata(input, options = {}) {
    return JSON.stringify(migrateGenAIProviderMetadata(input, options), null, 2);
}

module.exports = {migrateGenAIProviderMetadata, serializeGenAIProviderMetadata};

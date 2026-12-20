const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = global.test || require('node:test').test;
const {migrateGenAIProviderMetadata, serializeGenAIProviderMetadata} = require('../src/AI/GenAIProviderMetadata');

test('serializes credentialRef metadata and never apiKey values', () => {
    const serialized = serializeGenAIProviderMetadata({name: 'openai', credentialRef: 'openai-prod', defaultModelName: 'gpt-5.4-mini', apiKey: undefined});
    assert.equal(serialized.includes('apiKey'), false);
    assert.equal(serialized.includes('openai-prod'), true);
    assert.equal(serialized.includes('secret'), false);
});

test('requires explicit credentialRef mapping for legacy apiKey migration', () => {
    assert.throws(() => migrateGenAIProviderMetadata({name: 'openai', apiKey: 'legacy-secret'}), /explicit credentialRef/);
    const migrated = migrateGenAIProviderMetadata({name: 'openai', apiKey: 'legacy-secret', defaultModelName: 'gpt-5.4-mini'}, {legacyCredentialRef: 'openai-prod'});
    assert.equal(migrated.credentialRef, 'openai-prod');
    assert.equal(Object.hasOwn(migrated, 'apiKey'), false);
    assert.equal(migrated.legacyMigrated, true);
    assert.equal(JSON.stringify(migrated).includes('legacy-secret'), false);
});

test('rejects conflicting credentialRef and apiKey metadata', () => {
    assert.throws(() => migrateGenAIProviderMetadata({name: 'openai', credentialRef: 'openai-prod', apiKey: 'legacy-secret'}), /both/);
});

test('save writes only migrated metadata and load migration refuses unmapped legacy files', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ailtire-genai-'));
    const previous = {ailtire: global.ailtire, GenAIProvider: global.GenAIProvider};
    global.ailtire = {config: {baseDir: root}};
    global.GenAIProvider = class { constructor(attributes) { Object.assign(this, attributes); } };
    try {
        const save = require('../api/GenAI/models/GenAIProvider/save');
        save.fn({_attributes: {name: 'openai', apiKey: 'legacy-secret', adaptorName: 'openai'}, name: 'openai'}, {legacyCredentialRef: 'openai-prod'});
        const saved = fs.readFileSync(path.join(root, '.ailtire/GenAIProvider/openai.json'), 'utf8');
        assert.equal(saved.includes('apiKey'), false);
        assert.equal(saved.includes('legacy-secret'), false);
        const load = require('../api/GenAI/models/GenAIProvider/load');
        const loaded = load.fn({fileName: path.join(root, '.ailtire/GenAIProvider/openai.json')}, {notFound: () => {}});
        assert.equal(loaded.credentialRef, 'openai-prod');
        const legacyFile = path.join(root, 'legacy.json');
        fs.writeFileSync(legacyFile, JSON.stringify({name: 'openai', apiKey: 'legacy-secret'}));
        assert.throws(() => load.fn({fileName: legacyFile}, {notFound: () => {}}), /explicit credentialRef/);
        assert.equal(load.fn({fileName: legacyFile, legacyCredentialRef: 'openai-prod'}, {notFound: () => {}}).credentialRef, 'openai-prod');
    } finally {
        global.ailtire = previous.ailtire;
        global.GenAIProvider = previous.GenAIProvider;
        fs.rmSync(root, {recursive: true, force: true});
    }
});

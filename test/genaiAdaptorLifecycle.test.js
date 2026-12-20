const assert = require('node:assert/strict');
const test = global.test || require('node:test').test;
const AOpenAI = require('../src/AI/AOpenAI');
const createProvider = require('../api/GenAI/models/GenAIProvider/create');

test('resolves credentialRef only at initialization and isolates providers', async () => {
    const values = {openaiOne: {apiKey: 'key-one'}, openaiTwo: {apiKey: 'key-two'}};
    const resolver = async ref => values[ref];
    const first = new AOpenAI({credentialRef: 'openaiOne', resolveCredential: resolver});
    const second = new AOpenAI({credentialRef: 'openaiTwo', resolveCredential: resolver});
    assert.equal(first.apiKey, undefined);
    assert.equal(second.apiKey, undefined);
    await first.init();
    await second.init();
    assert.equal(first.apiKey, 'key-one');
    assert.equal(second.apiKey, 'key-two');
    assert.notEqual(first.apiKey, second.apiKey);
    assert.equal(first.credentialRef, 'openaiOne');
    assert.equal(second.credentialRef, 'openaiTwo');
});

test('does not fall back to OPENAI_KEY when credential resolution is unavailable', async () => {
    const previous = process.env.OPENAI_KEY;
    process.env.OPENAI_KEY = 'plaintext-environment-canary';
    try {
        const adaptor = new AOpenAI({credentialRef: 'openai-prod'});
        await assert.rejects(adaptor.init(), error => error.message === 'GenAI provider initialization failed' && !error.message.includes('plaintext-environment-canary'));
        assert.equal(adaptor.apiKey, undefined);
    } finally {
        if (previous === undefined) delete process.env.OPENAI_KEY;
        else process.env.OPENAI_KEY = previous;
    }
});

test('converts resolver failures to a safe initialization error', async () => {
    const adaptor = new AOpenAI({credentialRef: 'openai-prod', resolveCredential: async () => { throw new Error('vault secret resolver canary'); }});
    await assert.rejects(adaptor.init(), error => error.message === 'GenAI provider initialization failed' && !error.message.includes('vault secret resolver canary'));
});

test('provider creation carries credentialRef into the adaptor without plaintext metadata', () => {
    const obj = {_attributes: {name: 'openai', credentialRef: 'openai-prod', adaptorName: 'openai'}, adaptorName: 'openai'};
    const previous = global.ailtire;
    global.ailtire = {credentialResolver: async () => ({apiKey: 'runtime-only'})};
    try {
        createProvider.fn(obj, {}, {});
        assert.equal(obj._adaptor.credentialRef, 'openai-prod');
        assert.equal(obj._attributes.apiKey, undefined);
    } finally { global.ailtire = previous; }
});

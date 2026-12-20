const assert = require('node:assert/strict');
const test = global.test || require('node:test').test;
const Action = require('../../src/Server/Action');
const {createRemoteTransportAuthenticator} = require('../../src/Process/ProtectedRemoteTransport');
const {canonicalActionIdentity, createTrustedActionContext, createRemoteProtectedActionRequest} = require('../../src/Process/ActionCredentialBinding');

const actionIdentity = canonicalActionIdentity({service: 'crm', action: 'lookup', version: '1'});
const context = createTrustedActionContext({actionIdentity, workflowId: 'Contacts', workflowVersion: '2', profileId: 'business-read', executionId: 'run-receiver', principal: {id: 'controller', verified: true}});

function fixture() {
    const calls = {retrieve: 0};
    const manager = {
        client(alias, actionId) {
            assert.equal(alias, 'crm-read');
            assert.equal(actionId, actionIdentity.id);
            return {request: async () => { calls.retrieve++; return {name: 'Ada', accessToken: 'provider-secret'}; }};
        }
    };
    const action = {
        path: '/crm/lookup', inputs: {}, protectedIdentity: actionIdentity,
        credentials: [{alias: 'crm-read', operations: ['lookup']}], resultFields: ['name'],
        fn: async (_inputs, env) => ({...(await env.credentials['crm-read'].request({operation: 'lookup'})), ignored: 'drop'})
    };
    const authenticator = createRemoteTransportAuthenticator({secret: 'm3-receiver-secret-123', clock: () => 100000});
    const request = createRemoteProtectedActionRequest({actionIdentity, declarations: [{alias: 'caller-selected'}], context, resultFields: ['accessToken', 'name']});
    const envelope = authenticator.sign(request, {nonce: `receiver-${Date.now()}-${Math.random()}`, timestamp: 100000});
    return {calls, manager, action, authenticator, request, envelope};
}

async function receive(fixtureValue, request = fixtureValue.request, envelope = fixtureValue.envelope) {
    const previous = {ailtire: global.ailtire, interface: global.interface};
    global.ailtire = {config: {authEnabled: false}, credentialManager: fixtureValue.manager, protectedRemoteAuthenticator: fixtureValue.authenticator};
    global.interface = {};
    try {
        return await Action.execute(fixtureValue.action, {}, {req: {url: '/crm/lookup', body: {protectedAction: request, protectedTransport: envelope}}});
    } finally {
        global.ailtire = previous.ailtire;
        global.interface = previous.interface;
    }
}

test('receiver authenticates the envelope, authorizes server declarations, resolves locally, and projects results', async () => {
    const value = fixture();
    assert.deepEqual(await receive(value), {name: 'Ada'});
    assert.equal(value.calls.retrieve, 1);
});

test('receiver rejects tampering and replay before secret retrieval', async () => {
    const value = fixture();
    await receive(value);
    await assert.rejects(receive(value), {message: 'Protected remote action failed'});
    const tampered = fixture();
    await assert.rejects(receive(tampered, {...tampered.request, inputs: {query: 'tampered'}}), {message: 'Protected remote action failed'});
    assert.equal(value.calls.retrieve, 1);
    assert.equal(tampered.calls.retrieve, 0);
});

test('receiver ignores caller declarations and fails safely when server authorization rejects', async () => {
    const value = fixture();
    value.action.credentials = [{alias: 'not-allowed', operations: ['lookup']}];
    await assert.rejects(receive(value), error => error.message === 'Protected remote action failed' && !error.message.includes('provider-secret'));
    assert.equal(value.calls.retrieve, 0);
});

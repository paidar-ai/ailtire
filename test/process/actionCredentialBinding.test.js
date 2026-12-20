const assert = require('node:assert/strict');
const test = global.test || require('node:test').test;
const {
    canonicalActionIdentity, createTrustedActionContext, bindProtectedActionCredentials,
    executeLocalProtectedAction, createRemoteProtectedActionRequest, executeRemoteProtectedAction
} = require('../../src/Process/ActionCredentialBinding');
const {createRemoteTransportAuthenticator} = require('../../src/Process/ProtectedRemoteTransport');

const action = canonicalActionIdentity({service: 'crm', action: 'lookup', version: '1'});
const context = createTrustedActionContext({
    actionIdentity: action, workflowId: 'Contacts', workflowVersion: '2', profileId: 'business-read',
    executionId: 'run-1', principal: {id: 'workflow-controller', verified: true}
});

function manager({request} = {}) {
    const calls = {client: 0, retrieve: 0};
    return {
        calls,
        client(alias, actionId, suppliedContext) {
            calls.client++;
            assert.equal(alias, 'crm-read');
            assert.equal(actionId, action.id);
            assert.deepEqual(suppliedContext, {action: action.id, generation: 1, verified: true});
            return {request: async value => { calls.retrieve++; return request ? request(value) : {name: 'Ada'}; }};
        }
    };
}

test('binds credentials only to the canonical trusted action identity', () => {
    const credentialManager = manager();
    const bound = bindProtectedActionCredentials({manager: credentialManager, actionIdentity: action,
        declarations: [{alias: 'crm-read', operations: ['lookup']}], context});
    assert.deepEqual(Object.keys(bound), ['crm-read']);
    assert.equal(credentialManager.calls.client, 1);
    assert.equal(credentialManager.calls.retrieve, 0);
    assert.throws(() => bindProtectedActionCredentials({manager: credentialManager, actionIdentity: {...action, id: 'crm:write@1'}, declarations: [{alias: 'crm-read'}], context}), /identity|denied/);
});

test('authorizes before provider retrieval and denies undeclared operations', async () => {
    const credentialManager = manager();
    const bound = bindProtectedActionCredentials({manager: credentialManager, actionIdentity: action,
        declarations: [{alias: 'crm-read', operations: ['lookup']}], context});
    await assert.rejects(bound['crm-read'].request({operation: 'write'}), /operation/);
    assert.equal(credentialManager.calls.retrieve, 0);
    assert.deepEqual(await bound['crm-read'].request({operation: 'lookup'}), {name: 'Ada'});
    assert.equal(credentialManager.calls.retrieve, 1);
});

test('local dispatch receives a restricted credential surface after authorization', async () => {
    const credentialManager = manager();
    let received;
    const result = await executeLocalProtectedAction({manager: credentialManager, actionIdentity: action,
        declarations: [{alias: 'crm-read'}], context, inputs: {query: 'Ada'},
        resultFields: ['ok'],
        execute: async (inputs, env) => { received = {inputs, env}; return {ok: true, ignored: 'not exposed', accessToken: 'secret-result'}; }});
    assert.deepEqual(result, {ok: true});
    assert.equal(received.inputs.query, 'Ada');
    assert.equal(typeof received.env.credentials['crm-read'].request, 'function');
    assert.equal(Object.hasOwn(received.env, 'secret'), false);
    assert.equal(credentialManager.calls.retrieve, 0);
});

test('projects protected local and remote results without secret-bearing fields', async () => {
    const credentialManager = manager();
    const local = await executeLocalProtectedAction({manager: credentialManager, actionIdentity: action,
        declarations: [{alias: 'crm-read'}], context, resultFields: ['name', 'nested'],
        execute: async () => ({name: 'Ada', ignored: 'drop', accessToken: 'secret-result', nested: {ok: true, password: 'secret'}})});
    assert.deepEqual(local, {name: 'Ada', nested: {ok: true}});
    const request = createRemoteProtectedActionRequest({actionIdentity: action, declarations: [{alias: 'crm-read'}], context, resultFields: ['name']});
    const remote = await executeRemoteProtectedAction({request, manager: credentialManager, authenticate: async () => context,
        execute: async () => ({name: 'Ada', accessToken: 'secret-result', extra: 'drop'})});
    assert.deepEqual(remote, {name: 'Ada'});
});

test('remote dispatch authenticates at the destination and resolves credentials locally', async () => {
    const request = createRemoteProtectedActionRequest({actionIdentity: action, declarations: [{alias: 'crm-read', operations: ['lookup']}], inputs: {query: 'Ada'}, context});
    assert.equal(JSON.stringify(request).includes('secret'), false);
    const credentialManager = manager();
    let authenticated = false;
    const result = await executeRemoteProtectedAction({request, manager: credentialManager,
        authenticate: async (receivedContext, receivedAction) => { authenticated = receivedContext.serverAuthenticated && receivedAction.id === action.id; return context; },
        execute: async (inputs, env) => ({name: await env.credentials['crm-read'].request({operation: 'lookup'}).then(value => value.name), query: inputs.query})});
    assert.deepEqual(result, {name: 'Ada', query: 'Ada'});
    assert.equal(authenticated, true);
    assert.equal(credentialManager.calls.retrieve, 1);
});

test('remote caller cannot supply a trusted context or bypass destination authentication', async () => {
    const request = createRemoteProtectedActionRequest({actionIdentity: action, declarations: [{alias: 'crm-read'}], context});
    await assert.rejects(executeRemoteProtectedAction({request: {...request, context: {...request.context, principalId: 'attacker'}}, manager: manager(),
        authenticate: async receivedContext => {
            if (receivedContext.principalId !== context.principalId) throw new Error('remote context denied');
            return context;
        }, execute: async () => ({})}), /context|denied/);
});

test('resolves credentials end-to-end through an authenticated signed remote envelope', async () => {
    const sender = createRemoteTransportAuthenticator({secret: 'm3-transport-secret-123', clock: () => 100000});
    const receiver = createRemoteTransportAuthenticator({secret: 'm3-transport-secret-123', clock: () => 100000});
    const request = createRemoteProtectedActionRequest({actionIdentity: action, declarations: [{alias: 'crm-read'}], context, resultFields: ['name']});
    const envelope = sender.sign(request, {nonce: 'nonce-1', timestamp: 100000});
    const credentialManager = manager();
    const result = await executeRemoteProtectedAction({request, manager: credentialManager,
        authenticate: async () => receiver.authenticate(request, envelope),
        execute: async (inputs, env) => ({name: await env.credentials['crm-read'].request({operation: 'lookup'}).then(value => value.name), ignored: 'drop'})});
    assert.deepEqual(result, {name: 'Ada'});
    assert.throws(() => receiver.authenticate(request, envelope), /authentication failed/);
    assert.throws(() => receiver.authenticate({...request, inputs: {query: 'tampered'}}, envelope), /authentication failed/);
});

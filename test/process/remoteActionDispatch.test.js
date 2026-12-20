const assert = require('node:assert/strict');
const test = global.test || require('node:test').test;
const axios = require('axios');
const {createRemoteTransportAuthenticator} = require('../../src/Process/ProtectedRemoteTransport');
const {canonicalActionIdentity, createTrustedActionContext, createRemoteProtectedActionRequest} = require('../../src/Process/ActionCredentialBinding');

test('AService remote calls send signed protected envelopes and redact transport failures', async () => {
    const AService = require('../../src/Server/AService');
    const previous = {ailtire: global.ailtire, instances: global._instances, paths: global._servicePaths};
    global.ailtire = {};
    global._instances = {};
    global._servicePaths = {};
    const service = new AService({name: 'remote', interface: {'/crm/lookup': {host: 'remote.test', port: 443, protocol: 'https'}}, policies: {retry: {maxRetries: 1}}});
    service.launchContainer = () => { throw new Error('must not launch after protected failure'); };
    const authenticator = createRemoteTransportAuthenticator({secret: 'm3-transport-secret-123', clock: () => 100000});
    const action = canonicalActionIdentity({service: 'crm', action: 'lookup', version: '1'});
    const context = createTrustedActionContext({actionIdentity: action, workflowId: 'Contacts', workflowVersion: '2', profileId: 'business-read', executionId: 'run-1', principal: {id: 'controller', verified: true}});
    const protectedRequest = createRemoteProtectedActionRequest({actionIdentity: action, declarations: [], context});
    let received;
    const originalPost = axios.post;
    axios.post = async (url, payload) => {
        received = {url, payload};
        return {data: {ok: true}};
    };
    try {
        const result = await service.call('crm/lookup', protectedRequest, {protectedRemote: authenticator});
        assert.deepEqual(result, {ok: true});
        assert.equal(received.payload.protectedAction.action.id, 'crm:lookup@1');
        const trusted = createRemoteTransportAuthenticator({secret: 'm3-transport-secret-123', clock: () => 100000})
            .authenticate(received.payload.protectedAction, received.payload.protectedTransport);
        assert.equal(trusted.actionId, 'crm:lookup@1');
    } finally { axios.post = originalPost; global.ailtire = previous.ailtire; global._instances = previous.instances; global._servicePaths = previous.paths; }

    axios.post = async () => { throw new Error('upstream secret response: m3-secret-canary'); };
    try {
        await assert.rejects(service.call('crm/lookup', protectedRequest, {protectedRemote: authenticator}),
            error => error.message === 'Protected remote action failed' && !error.message.includes('m3-secret-canary'));
    } finally { axios.post = originalPost; }
});

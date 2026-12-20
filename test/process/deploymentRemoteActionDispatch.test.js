const assert = require('node:assert/strict');
const test = global.test || require('node:test').test;
const axios = require('axios');
const callAction = require('../../api/Deployment/models/AService/call');
const {createRemoteTransportAuthenticator} = require('../../src/Process/ProtectedRemoteTransport');
const {canonicalActionIdentity, createTrustedActionContext, createRemoteProtectedActionRequest} = require('../../src/Process/ActionCredentialBinding');

test('deployment service calls send authenticated protected envelopes and safely fail', async () => {
    const action = canonicalActionIdentity({service: 'crm', action: 'lookup', version: '1'});
    const context = createTrustedActionContext({actionIdentity: action, workflowId: 'Contacts', workflowVersion: '2', profileId: 'business-read', executionId: 'run-2', principal: {id: 'controller', verified: true}});
    const request = createRemoteProtectedActionRequest({actionIdentity: action, declarations: [], context});
    const authenticator = createRemoteTransportAuthenticator({secret: 'm3-transport-secret-123', clock: () => 100000});
    const service = {interface: {'crm/lookup': {host: 'remote.test', port: 443, protocol: 'https'}}, launchContainer: () => { throw new Error('must not launch'); }};
    let payload;
    const originalPost = axios.post;
    axios.post = async (_url, value) => { payload = value; return {data: {ok: true}}; };
    try {
        assert.deepEqual(await callAction._invoke(service, 'crm/lookup', request, authenticator), {ok: true});
        assert.equal(payload.protectedAction.context.actionId, action.id);
        assert.equal(payload.protectedTransport.algorithm, 'hmac-sha256');
    } finally { axios.post = originalPost; }

    axios.post = async () => { throw new Error('remote provider secret m3-secret-canary'); };
    try {
        await assert.rejects(callAction._invoke(service, 'crm/lookup', request, authenticator),
            error => error.message === 'Protected remote action failed' && !error.message.includes('m3-secret-canary'));
    } finally { axios.post = originalPost; }
});

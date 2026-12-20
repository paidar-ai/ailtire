'use strict';

const crypto = require('crypto');
const {createTrustedActionContext} = require('./ActionCredentialBinding');

function deny() { throw new Error('Protected remote action authentication failed'); }
function stable(value) {
    if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
    return JSON.stringify(value);
}
function signingInput(request, envelope, audience) { return `${stable(request)}|${envelope.timestamp}|${envelope.nonce}|${audience}`; }
function secretKey(secret) { if (typeof secret !== 'string' || secret.length < 16) deny(); return Buffer.from(secret, 'utf8'); }
function signature(request, envelope, secret, audience) {
    return crypto.createHmac('sha256', secretKey(secret)).update(signingInput(request, envelope, audience)).digest('base64url');
}

function createRemoteTransportAuthenticator({secret, audience = 'ailtire-protected-action', clock = () => Date.now(), maxAgeMs = 30000} = {}) {
    secretKey(secret);
    const usedNonces = new Set();
    return Object.freeze({
        sign(request, {nonce = crypto.randomUUID(), timestamp = clock()} = {}) {
            const envelope = {algorithm: 'hmac-sha256', audience, timestamp, nonce};
            return Object.freeze({...envelope, signature: signature(request, envelope, secret, audience)});
        },
        authenticate(request, envelope) {
            if (!request || !envelope || envelope.algorithm !== 'hmac-sha256' || envelope.audience !== audience ||
                typeof envelope.nonce !== 'string' || usedNonces.has(envelope.nonce) ||
                !Number.isInteger(envelope.timestamp) || Math.abs(clock() - envelope.timestamp) > maxAgeMs) deny();
            const expected = signature(request, envelope, secret, audience);
            const received = Buffer.from(String(envelope.signature || ''), 'base64url');
            const actual = Buffer.from(expected, 'base64url');
            if (received.length !== actual.length || !crypto.timingSafeEqual(received, actual)) deny();
            if (request.context?.serverAuthenticated !== true || request.context.actionId !== request.action?.id) deny();
            usedNonces.add(envelope.nonce);
            return createTrustedActionContext({actionIdentity: request.action, workflowId: request.context.workflowId,
                workflowVersion: request.context.workflowVersion, profileId: request.context.profileId,
                executionId: request.context.executionId, principal: {id: request.context.principalId, verified: true},
                credentialGeneration: request.context.credentialGeneration,
                productionPilotId: request.context.productionPilotId,
                productionPilotApproved: request.context.productionPilotApproved === true});
        }
    });
}

module.exports = {createRemoteTransportAuthenticator};

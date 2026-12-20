'use strict';

const {assertProtectedControlMetadata, safeControlError} = require('./ProtectedControl');
const {replayProtectedResponse} = require('./ProtectedControlReplay');

const FORBIDDEN_TRANSPORT_KEYS = /^(configuration|environment|env|workflow|target|routes|peers?|mounts?|docker|socket|credentials?|secrets?|headers?)$/i;

function assertProtectedTransport({metadata, approvedDigest, transport} = {}) {
    assertProtectedControlMetadata(metadata, approvedDigest);
    if (!transport || transport.authenticated !== true || transport.authMode !== 'server-authenticated-internal' ||
        transport.principal !== 'server' || transport.route !== metadata.route ||
        String(transport.bundleDigest || '').toLowerCase() !== String(approvedDigest || '').toLowerCase()) {
        throw new Error('Protected transport authentication failed');
    }
    for (const key of Object.keys(transport)) if (FORBIDDEN_TRANSPORT_KEYS.test(key)) throw new Error('Protected transport configuration is not permitted');
    return transport;
}

async function dispatchProtectedControlMessage({metadata, approvedDigest, transport, response, replayState, dispatch} = {}) {
    try {
        assertProtectedTransport({metadata, approvedDigest, transport});
        return await replayProtectedResponse({metadata, approvedDigest, response, replayState, dispatch});
    } catch (_) {
        throw safeControlError();
    }
}

module.exports = {assertProtectedTransport, dispatchProtectedControlMessage};

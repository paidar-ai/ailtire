'use strict';

const {validateProtectedControlMessage, safeControlError} = require('./ProtectedControl');
const pendingReplays = new WeakMap();

async function replayProtectedResponse({metadata, approvedDigest, response, dispatch, replayState} = {}) {
    try {
        const message = validateProtectedControlMessage({
            metadata,
            approvedDigest,
            message: {
                type: 'respond',
                requestId: response?.requestId,
                values: response?.values,
                responder: response?.responder || 'workspace-launcher',
                ...(response?.correlationId ? {correlationId: response.correlationId} : {})
            }
        });
        if (typeof dispatch !== 'function') throw new Error('dispatcher unavailable');
        if (replayState && typeof replayState.has === 'function' && replayState.has(message.requestId)) return message;
        if (replayState && typeof replayState.has === 'function') {
            let pending = pendingReplays.get(replayState);
            if (!pending) {
                pending = new Map();
                pendingReplays.set(replayState, pending);
            }
            const existing = pending.get(message.requestId);
            if (existing) {
                await existing;
                return message;
            }
            const operation = (async () => {
                await dispatch({requestId: message.requestId, values: message.values, responder: message.responder, ...(message.correlationId ? {correlationId: message.correlationId} : {})});
                replayState.add(message.requestId);
            })();
            pending.set(message.requestId, operation);
            try {
                await operation;
            } finally {
                pending.delete(message.requestId);
            }
        } else {
            await dispatch({requestId: message.requestId, values: message.values, responder: message.responder, ...(message.correlationId ? {correlationId: message.correlationId} : {})});
        }
        return message;
    } catch (_) {
        throw safeControlError();
    }
}

module.exports = {replayProtectedResponse};

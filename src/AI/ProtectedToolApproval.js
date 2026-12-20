'use strict';

const crypto = require('crypto');
const NAME = /^[a-zA-Z][a-zA-Z0-9_.:/-]{0,127}$/;

function deny(message) { throw new Error(`Protected tool approval denied: ${message}`); }
function stable(value) {
    if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
    if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
    return JSON.stringify(value);
}
function argumentsDigest(args) { return crypto.createHash('sha256').update(stable(args)).digest('hex'); }

function createToolApproval({toolName, args, principalId, actionId, expiresAt, nonce = crypto.randomUUID()} = {}) {
    if (typeof toolName !== 'string' || !NAME.test(toolName) || typeof principalId !== 'string' || !principalId ||
        typeof actionId !== 'string' || !actionId || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) deny('invalid approval request');
    return Object.freeze({toolName, argsDigest: argumentsDigest(args), principalId, actionId, expiresAt, nonce});
}

function consumeToolApproval({approval, toolName, args, principalId, actionId, now = Date.now(), consumed, verify} = {}) {
    if (!approval || typeof verify !== 'function') deny('approval is required');
    if (approval.toolName !== toolName || approval.argsDigest !== argumentsDigest(args) || approval.principalId !== principalId || approval.actionId !== actionId) deny('approval binding mismatch');
    if (!Number.isFinite(approval.expiresAt) || approval.expiresAt <= now) deny('approval expired');
    if (typeof approval.nonce !== 'string' || !approval.nonce) deny('invalid approval nonce');
    const state = consumed || new Set();
    if (state.has(approval.nonce)) deny('approval already consumed');
    if (verify(approval) !== true) deny('approval authority rejected');
    state.add(approval.nonce);
    return true;
}

module.exports = {argumentsDigest, createToolApproval, consumeToolApproval};

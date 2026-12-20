'use strict';

const DEFAULT_JWT_SECRETS = new Set(['changeme', 'secret', 'default']);
const SECRET_KEY = /(authorization|api[-_]?key|access[-_]?token|refresh[-_]?token|client[-_]?secret|password|secret|credential|cookie|private[-_]?key)/i;
const BEARER = /\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi;

function deny(message) {
    throw new Error(`Protected runner boundary denied: ${message}`);
}

function validateTrustTopology(topology = {}) {
    if (topology.mode !== 'protected-swarm' || topology.encryptedNetwork !== true || topology.privateControl !== true ||
        topology.immutableImage !== true || topology.namedSecrets !== true || topology.publishedPorts !== false ||
        topology.dockerSocket !== false || topology.untrustedCodeIsolated !== true ||
        typeof topology.runnerNetwork !== 'string' || !topology.runnerNetwork ||
        typeof topology.controlNetwork !== 'string' || !topology.controlNetwork) deny('incomplete trust topology');
    if (topology.runnerNetwork === topology.controlNetwork && topology.separateControlNetwork === true) deny('conflicting trust topology');
    return Object.freeze({...topology});
}

function assertNoProtectedJwtFallback({protectedRunner = false, jwtSecret, refreshSecret, wildcardPermissions = false, authEnabled = true} = {}) {
    if (!protectedRunner) return true;
    if (typeof jwtSecret !== 'string' || !jwtSecret || DEFAULT_JWT_SECRETS.has(jwtSecret.toLowerCase())) deny('protected runner JWT secret fallback');
    if (typeof refreshSecret === 'string' && DEFAULT_JWT_SECRETS.has(refreshSecret.toLowerCase())) deny('protected runner refresh secret fallback');
    if (wildcardPermissions === true) deny('protected runner wildcard permissions');
    if (authEnabled !== true) deny('protected runner authentication is disabled');
    return true;
}

function sanitizeProtectedRuntimeValue(value, {secretValues = [], seen = new WeakSet()} = {}, key = '') {
    if (SECRET_KEY.test(key)) return '<redacted>';
    if (typeof value === 'string') {
        let safe = value.replace(BEARER, '<redacted-auth>');
        for (const secret of secretValues) if (typeof secret === 'string' && secret) safe = safe.split(secret).join('<redacted>');
        return safe;
    }
    if (value === null || typeof value !== 'object') return value;
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    if (value instanceof Error) return {name: value.name, message: 'Protected runner operation failed'};
    if (Array.isArray(value)) return value.map(item => sanitizeProtectedRuntimeValue(item, {secretValues, seen}, key));
    const safe = {};
    for (const [childKey, child] of Object.entries(value)) {
        if (childKey === 'stack' || SECRET_KEY.test(childKey)) safe[childKey] = '<redacted>';
        else safe[childKey] = sanitizeProtectedRuntimeValue(child, {secretValues, seen}, childKey);
    }
    return safe;
}

function serializeProtectedRuntimeArtifact(value, options = {}) {
    return JSON.stringify(sanitizeProtectedRuntimeValue(value, options));
}

module.exports = {validateTrustTopology, assertNoProtectedJwtFallback, sanitizeProtectedRuntimeValue, serializeProtectedRuntimeArtifact};

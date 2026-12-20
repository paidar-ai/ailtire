const assert = require('node:assert/strict');
const test = global.test || require('node:test').test;
const {
    validateTrustTopology,
    assertNoProtectedJwtFallback,
    serializeProtectedRuntimeArtifact,
    sanitizeProtectedRuntimeValue
} = require('../../src/Process/ProtectedRunnerBoundary');

const topology = {
    mode: 'protected-swarm', runnerNetwork: 'credential-private', controlNetwork: 'runner-control',
    encryptedNetwork: true, privateControl: true, immutableImage: true, namedSecrets: true,
    publishedPorts: false, dockerSocket: false, untrustedCodeIsolated: true
};

test('accepts only a complete protected trust topology', () => {
    assert.equal(validateTrustTopology(topology).mode, 'protected-swarm');
    for (const key of ['encryptedNetwork', 'privateControl', 'immutableImage', 'namedSecrets', 'untrustedCodeIsolated']) {
        assert.throws(() => validateTrustTopology({...topology, [key]: false}), /trust topology/);
    }
    assert.throws(() => validateTrustTopology({...topology, publishedPorts: true}), /trust topology/);
    assert.throws(() => validateTrustTopology({...topology, runnerNetwork: 'same', controlNetwork: 'same', separateControlNetwork: true}), /trust topology/);
});

test('rejects JWT defaults, wildcard permissions, and disabled auth for protected runners', () => {
    assert.equal(assertNoProtectedJwtFallback({protectedRunner: false}), true);
    assert.throws(() => assertNoProtectedJwtFallback({protectedRunner: true, jwtSecret: 'changeme'}), /JWT/);
    assert.throws(() => assertNoProtectedJwtFallback({protectedRunner: true, jwtSecret: 'real', refreshSecret: 'default'}), /refresh/);
    assert.throws(() => assertNoProtectedJwtFallback({protectedRunner: true, jwtSecret: 'real', wildcardPermissions: true}), /wildcard/);
    assert.throws(() => assertNoProtectedJwtFallback({protectedRunner: true, jwtSecret: 'real', authEnabled: false}), /disabled/);
    assert.equal(assertNoProtectedJwtFallback({protectedRunner: true, jwtSecret: 'random-long-secret'}), true);
});

test('serializes snapshots, logs, artifacts, and errors without secret-bearing details', () => {
    const canary = 'm2-secret-canary';
    const value = {
        snapshot: {state: 'failed', accessToken: canary, inputs: {safe: true}},
        log: `Authorization: Bearer ${canary}`,
        artifact: {credentialRef: 'business-read', password: canary},
        error: Object.assign(new Error(`provider failed with ${canary}`), {stack: `stack ${canary}`}),
        circular: null
    };
    value.circular = value;
    const serialized = serializeProtectedRuntimeArtifact(value, {secretValues: [canary]});
    assert.equal(serialized.includes(canary), false);
    assert.equal(serialized.includes('Bearer'), false);
    const parsed = JSON.parse(serialized);
    assert.equal(parsed.snapshot.accessToken, '<redacted>');
    assert.equal(parsed.artifact.password, '<redacted>');
    assert.equal(parsed.error.message, 'Protected runner operation failed');
    assert.equal(parsed.circular, '[Circular]');
    assert.equal(sanitizeProtectedRuntimeValue({apiKey: canary}, {secretValues: [canary]}).apiKey, '<redacted>');
});

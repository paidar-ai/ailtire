const assert = require('node:assert/strict');
const test = global.test || require('node:test').test;
const {resolveExecutionProfile, validateProfile, assertNoCallerOverrides} = require('../../src/Process/ExecutionProfile');

const workflow = {
    id: 'ContactLookup',
    version: '1.0.0',
    bundleDigest: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
};
const profile = {
    allowedWorkflows: [{id: 'ContactLookup', version: '1.0.0', digest: workflow.bundleDigest}],
    authorizedPrincipals: ['workflow-controller'],
    aliases: ['example.crm'],
    networks: ['credential-network'],
    secrets: [{source: 'op_business_token_v1', target: 'op_connect_token', mode: '0400'}],
    allowedEnvironment: ['AILTIRE_TEST_MODE'],
    allowedMounts: [{source: 'C:/workspace', target: '/workspace', readOnly: true}],
    runnerImage: 'registry.example/runner@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    bundleDigest: workflow.bundleDigest,
    dockerSocket: false,
    generatedCode: false,
    publishPort: false
};

test('resolves only an exact server-owned workflow identity and trusted principal', () => {
    const resolved = resolveExecutionProfile({
        registry: {'business-read': profile}, workflow,
        requestedProfile: 'business-read',
        principal: {id: 'workflow-controller', verified: true}
    });
    assert.equal(resolved.id, 'business-read');
    assert.equal(resolved.runnerImage, profile.runnerImage);
    assert.ok(Object.isFrozen(resolved));
    assert.ok(Object.isFrozen(resolved.secrets));
    assert.throws(() => { resolved.aliases.push('other'); }, /read only|object is not extensible/i);
});

test('denies profile spoofing, unverified identity, and digest mismatch', () => {
    assert.throws(() => resolveExecutionProfile({registry: {'business-read': profile}, workflow, requestedProfile: 'other', principal: {id: 'workflow-controller', verified: true}}), /denied/);
    assert.throws(() => resolveExecutionProfile({registry: {'business-read': profile}, workflow, requestedProfile: 'business-read', principal: {id: 'workflow-controller', verified: false}}), /denied/);
    assert.throws(() => resolveExecutionProfile({registry: {'business-read': profile}, workflow: {...workflow, bundleDigest: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'}, requestedProfile: 'business-read', principal: {id: 'workflow-controller', verified: true}}), /denied/);
});

test('rejects malformed profiles and all caller-owned protected overrides', () => {
    assert.throws(() => validateProfile('bad', {...profile, runnerImage: 'latest'}), /digest/);
    const resolved = resolveExecutionProfile({registry: {'business-read': profile}, workflow, requestedProfile: 'business-read', principal: {id: 'workflow-controller', verified: true}});
    assert.throws(() => assertNoCallerOverrides(resolved, {runnerImage: 'runner:latest', target: {}}), /override|mount/);
    assert.throws(() => assertNoCallerOverrides(resolved, {environment: {VAULT_TOKEN: 'spoof'}, target: {}}), /override/);
    assert.throws(() => assertNoCallerOverrides(resolved, {target: {workspaceMapping: {mount: {source: 'C:/other', target: '/workspace', readOnly: true}}}}), /mount/);
    assert.doesNotThrow(() => assertNoCallerOverrides(resolved, {
        environment: {AILTIRE_TEST_MODE: 'canary'},
        target: {workspaceMapping: {mount: {source: 'C:/workspace', target: '/workspace', readOnly: true}}}
    }));
});

test('launch entrypoint resolves identity before touching Docker and rejects overrides', async () => {
    const launch = require('../../api/Process/interface/workflowExecution/launch');
    const previous = global.ailtire;
    global.ailtire = {
        config: {executionProfiles: {'business-read': profile}},
        trustedPrincipal: {id: 'workflow-controller', verified: true}
    };
    try {
        await assert.rejects(launch.fn({
            workflow,
            target: {rootPath: 'C:/workspace', workspaceMapping: {mount: {source: 'C:/workspace', target: '/workspace', readOnly: true}}},
            mode: 'swarm',
            profileId: 'business-read',
            runnerImage: 'registry.example/runner:latest'
        }), /runner image override/);
    } finally {
        global.ailtire = previous;
    }
});

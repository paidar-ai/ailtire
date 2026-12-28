const assert = require('node:assert/strict');
const test = global.test || require('node:test').test;
const {buildProtectedRunnerServiceSpec} = require('../../src/Process/RunnerServiceSpec');

const profile = Object.freeze({
    id: 'business-read', protected: true, dockerSocket: false, generatedCode: false, publishPort: false,
    runnerImage: 'registry.example/runner@sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    bundleDigest: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    networks: ['credential-network'],
    secrets: [{source: 'op_business_token_v1', target: 'op_connect_token', mode: '0400'}],
    allowedEnvironment: ['AILTIRE_TEST_MODE'],
    credentialEnvironment: {
        TAIC_OPENAI_CREDENTIAL_REF: 'openai-local',
        TAIC_CONNECT_URL: 'https://connect.example.test',
        TAIC_CONNECT_TOKEN_FILE: '/run/secrets/op_connect_token',
        TAIC_OPENAI_VAULT_ID: 'vault-id',
        TAIC_OPENAI_ITEM_ID: 'item-id',
        TAIC_OPENAI_API_KEY_FIELD_ID: 'credential'
    },
    allowedMounts: [{source: 'C:/workspace', target: '/workspace', readOnly: true}]
});

test('constructs a protected spec from server-owned settings only', () => {
    const spec = buildProtectedRunnerServiceSpec({
        profile,
        serviceName: 'workflow-123',
        executionId: 'run-123',
        workflowEnvironment: {AILTIRE_RUNNER_NAME: 'workflow-123', AILTIRE_WORKFLOW: '{}'},
        callerEnvironment: {AILTIRE_TEST_MODE: 'canary'},
        workspaceMount: {source: 'C:/workspace', target: '/workspace', readOnly: true}
    });
    assert.equal(spec.publishedPort, null);
    assert.equal(spec.socket, false);
    assert.equal(spec.args.at(-1), profile.runnerImage);
    assert.ok(spec.args.includes('--network') && spec.args.includes('credential-network'));
    assert.ok(spec.args.includes('--secret'));
    assert.equal(spec.environment.AILTIRE_BUNDLE_DIGEST, profile.bundleDigest);
    assert.deepEqual(JSON.parse(spec.environment.AILTIRE_BUNDLE_PROVENANCE), {digest: profile.bundleDigest, immutable: true, generatedCode: false, runtimeDependencies: false});
    assert.equal(spec.environment.AILTIRE_PROTECTED_RUNNER, 'true');
    assert.equal(spec.environment.TAIC_OPENAI_CREDENTIAL_REF, 'openai-local');
    assert.equal(spec.environment.TAIC_CONNECT_TOKEN_FILE, '/run/secrets/op_connect_token');
    assert.ok(spec.args.includes('source=op_business_token_v1,target=op_connect_token,mode=0400'));
    assert.ok(!spec.args.some(value => /docker\.sock|--publish|--privileged/i.test(String(value))));
    assert.ok(!spec.args.some(value => /src=C:\/other|dst=\/unsafe/i.test(String(value))));
    assert.ok(Object.isFrozen(spec));
    assert.ok(Object.isFrozen(spec.args));
});

test('denies socket, port, unsafe mount, source mapping, and reserved environment inputs', () => {
    const base = {
        profile,
        serviceName: 'workflow-123',
        executionId: 'run-123',
        workflowEnvironment: {},
        workspaceMount: {source: 'C:/workspace', target: '/workspace', readOnly: true}
    };
    assert.throws(() => buildProtectedRunnerServiceSpec({...base, callerEnvironment: {AILTIRE_WORKFLOW: 'spoof'}}), /environment/);
    assert.throws(() => buildProtectedRunnerServiceSpec({...base, workspaceMount: {source: 'C:/other', target: '/workspace', readOnly: true}}), /mount/);
    assert.throws(() => buildProtectedRunnerServiceSpec({...base, sourceMappings: [{hostRoot: 'C:/other', containerRoot: '/unsafe'}]}), /mount|mapping/);
    assert.throws(() => buildProtectedRunnerServiceSpec({...base, profile: {...profile, dockerSocket: true}}), /unsafe/);
    assert.throws(() => buildProtectedRunnerServiceSpec({...base, profile: {...profile, publishPort: true}}), /unsafe/);
});

test('rejects caller attempts to replace approved credential metadata', () => {
    assert.throws(() => buildProtectedRunnerServiceSpec({
        profile,
        serviceName: 'workflow-123',
        executionId: 'run-123',
        workflowEnvironment: {},
        callerEnvironment: {TAIC_OPENAI_CREDENTIAL_REF: 'caller-owned'},
        workspaceMount: {source: 'C:/workspace', target: '/workspace', readOnly: true}
    }), /environment/);
});

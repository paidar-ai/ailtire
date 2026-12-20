const assert = require('node:assert/strict');
const test = global.test || require('node:test').test;
const {createProtectedControlMetadata, assertProtectedControlMetadata, controlListenConfig, validateProtectedControlMessage, MAX_MESSAGE_BYTES} = require('../../src/Process/ProtectedControl');

const digest = 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

test('creates authenticated internal progress/respond metadata without caller configuration', () => {
    const metadata = createProtectedControlMetadata({profileId: 'business-read', bundleDigest: digest});
    assert.deepEqual(metadata, {
        route: '/p/socket.io/', profileId: 'business-read', bundleDigest: digest,
        authMode: 'server-authenticated-internal', progress: true, respond: true, callerConfiguration: false
    });
    assert.equal(assertProtectedControlMetadata(metadata, digest), metadata);
    assert.throws(() => assertProtectedControlMetadata({...metadata, bundleDigest: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'}, digest), /control/);
});

test('control listen configuration strips caller workflow, target, environment, and route overrides', () => {
    const metadata = createProtectedControlMetadata({profileId: 'business-read', bundleDigest: digest});
    const config = controlListenConfig({
        name: 'runner', serviceName: 'runner', version: '1.0.0', baseDir: '/workflow', listenPort: 3130,
        target: 'caller-target', urlPrefix: '/caller', routes: {'/caller': 'unsafe'},
        environment: {VAULT_TOKEN: 'spoof'}, workflow: {activityBundle: {generatedCode: true}},
    }, metadata);
    assert.equal(config.urlPrefix, '/p');
    assert.equal(config.target, 'microservice');
    assert.deepEqual(config.routes, {});
    assert.equal(config.control.authMode, 'server-authenticated-internal');
    assert.equal(Object.hasOwn(config, 'environment'), false);
    assert.equal(Object.hasOwn(config, 'workflow'), false);
    assert.equal(Object.isFrozen(config), true);
});

test('accepts only bounded authenticated progress and respond messages', () => {
    const metadata = createProtectedControlMetadata({profileId: 'business-read', bundleDigest: digest});
    assert.equal(validateProtectedControlMessage({metadata, approvedDigest: digest, message: {
        type: 'progress', executionId: 'run-1', stream: 'stdout', text: 'step started', state: 'running', percent: 25
    }}).type, 'progress');
    assert.equal(validateProtectedControlMessage({metadata, approvedDigest: digest, message: {
        type: 'respond', requestId: 'task-1', values: {approved: true}, responder: 'operator'
    }}).type, 'respond');
});

test('rejects control messages carrying secrets, environment, workflow configuration, or spoofed context', () => {
    const metadata = createProtectedControlMetadata({profileId: 'business-read', bundleDigest: digest});
    const rejected = [
        {type: 'respond', requestId: 'task-1', values: {accessToken: 'secret'}},
        {type: 'respond', requestId: 'task-1', values: {environment: {OPENAI_API_KEY: 'secret'}}},
        {type: 'progress', executionId: 'run-1', stream: 'stdout', text: 'ok', workflow: {target: 'caller'}},
        {type: 'respond', requestId: 'task-1', values: {headers: {Authorization: 'Bearer secret'}}},
        {type: 'respond', requestId: 'task-1', values: {ok: true}, profileId: 'caller-selected'}
    ];
    for (const message of rejected) assert.throws(() => validateProtectedControlMessage({metadata, approvedDigest: digest, message}), /Protected control denied/);
    assert.throws(() => validateProtectedControlMessage({metadata: {...metadata, authMode: 'caller-supplied'}, approvedDigest: digest, message: {type: 'respond', requestId: 'task-1', values: {ok: true}}}), /Protected control denied/);
});

test('rejects oversized protected control messages before inspecting or dispatching them', () => {
    const metadata = createProtectedControlMetadata({profileId: 'business-read', bundleDigest: digest});
    const message = {type: 'progress', executionId: 'run-1', stream: 'stdout', text: 'x'.repeat(MAX_MESSAGE_BYTES)};
    assert.throws(() => validateProtectedControlMessage({metadata, approvedDigest: digest, message}), /size limit/);
});

test('rejects malformed progress and respond schemas', () => {
    const metadata = createProtectedControlMetadata({profileId: 'business-read', bundleDigest: digest});
    const malformed = [
        {type: 'progress', executionId: 'run-1', stream: 'stdout'},
        {type: 'progress', executionId: 'run-1', stream: 'stdout', text: 'ok', percent: '25'},
        {type: 'progress', executionId: 'run-1', stream: 'stdout', text: 'ok', timestamp: {}},
        {type: 'respond', requestId: 'task-1'},
        {type: 'respond', requestId: 'task-1', values: []},
        {type: 'respond', requestId: 'task-1', values: {}, responder: 42},
        {type: 'unknown', requestId: 'task-1', values: {ok: true}}
    ];
    for (const message of malformed) {
        assert.throws(() => validateProtectedControlMessage({metadata, approvedDigest: digest, message}), /Protected control denied/);
    }
});

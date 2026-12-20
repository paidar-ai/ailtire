const assert = require('node:assert/strict');
const test = global.test || require('node:test').test;
const {createProtectedControlMetadata} = require('../../src/Process/ProtectedControl');
const {replayProtectedResponse} = require('../../src/Process/ProtectedControlReplay');
const {dispatchProtectedControlMessage} = require('../../src/Process/ProtectedControlTransport');

const digest = 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function metadata() {
    return createProtectedControlMetadata({profileId: 'business-read', bundleDigest: digest});
}

function transport() {
    return {
        authenticated: true,
        authMode: 'server-authenticated-internal',
        principal: 'server',
        route: '/p/socket.io/',
        bundleDigest: digest
    };
}

test('requires authenticated protected transport context before workflow execution', async () => {
    let workflowExecutionCalls = 0;
    await assert.rejects(
        dispatchProtectedControlMessage({
            metadata: metadata(), approvedDigest: digest,
            transport: {...transport(), authenticated: false},
            response: {requestId: 'task-auth', values: {approved: true}},
            dispatch: async () => { workflowExecutionCalls++; }
        }),
        {message: 'Protected control message rejected'}
    );
    assert.equal(workflowExecutionCalls, 0);
});

test('rejects caller-controlled transport configuration before workflow execution', async () => {
    let workflowExecutionCalls = 0;
    await assert.rejects(
        dispatchProtectedControlMessage({
            metadata: metadata(), approvedDigest: digest,
            transport: {...transport(), workflow: {target: 'caller'}, environment: {SECRET: 'canary'}},
            response: {requestId: 'task-config', values: {approved: true}},
            dispatch: async () => { workflowExecutionCalls++; }
        }),
        {message: 'Protected control message rejected'}
    );
    assert.equal(workflowExecutionCalls, 0);
});

test('coalesces concurrent authenticated replays for one request ID', async () => {
    const replayState = new Set();
    const workflowCalls = [];
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const dispatch = async opts => {
        workflowCalls.push(opts);
        await gate;
    };
    const request = {metadata: metadata(), approvedDigest: digest, transport: transport(),
        response: {requestId: 'task-concurrent', values: {approved: true}}, replayState, dispatch};
    const first = dispatchProtectedControlMessage(request);
    await new Promise(resolve => setImmediate(resolve));
    const second = dispatchProtectedControlMessage(request);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(workflowCalls.length, 1);
    release();
    await Promise.all([first, second]);
    assert.equal(workflowCalls.length, 1);
    assert.equal(replayState.has('task-concurrent'), true);
});

test('recovers an authenticated replay after a transient workflow dispatch failure', async () => {
    const replayState = new Set();
    let attempts = 0;
    const request = {metadata: metadata(), approvedDigest: digest, transport: transport(),
        response: {requestId: 'task-recover', values: {approved: true}}, replayState,
        dispatch: async () => {
            attempts++;
            if (attempts === 1) throw new Error('transient workflow transport failure');
        }};

    await assert.rejects(dispatchProtectedControlMessage(request), {message: 'Protected control message rejected'});
    assert.equal(replayState.has('task-recover'), false);
    await dispatchProtectedControlMessage(request);
    assert.equal(attempts, 2);
    assert.equal(replayState.has('task-recover'), true);
});

test('rejects concurrent invalid messages without workflow calls or replay completion', async () => {
    const replayState = new Set();
    let workflowExecutionCalls = 0;
    const requests = Array.from({length: 8}, (_, index) => dispatchProtectedControlMessage({
        metadata: metadata(), approvedDigest: digest, transport: transport(), replayState,
        response: {requestId: `task-invalid-${index}`, values: {authorization: `secret-${index}`}},
        dispatch: async () => { workflowExecutionCalls++; }
    }));
    const results = await Promise.allSettled(requests);
    assert.equal(results.every(result => result.status === 'rejected' && result.reason.message === 'Protected control message rejected'), true);
    assert.equal(workflowExecutionCalls, 0);
    assert.equal(replayState.size, 0);
});

test('never marks a failed dispatch as completed, including after concurrent waiters fail', async () => {
    const replayState = new Set();
    let workflowExecutionCalls = 0;
    const request = {metadata: metadata(), approvedDigest: digest, transport: transport(),
        response: {requestId: 'task-failed', values: {approved: true}}, replayState,
        dispatch: async () => {
            workflowExecutionCalls++;
            throw new Error('workflow execution unavailable');
        }};
    const results = await Promise.allSettled([
        dispatchProtectedControlMessage(request),
        dispatchProtectedControlMessage(request)
    ]);
    assert.equal(results.every(result => result.status === 'rejected' && result.reason.message === 'Protected control message rejected'), true);
    assert.equal(workflowExecutionCalls, 1);
    assert.equal(replayState.has('task-failed'), false);
});

test('rejects invalid durable responses before the dispatcher is called', async () => {
    let dispatched = false;
    await assert.rejects(
        replayProtectedResponse({
            metadata: metadata(),
            approvedDigest: digest,
            response: {requestId: 'task-1', values: {accessToken: 'secret-canary'}},
            dispatch: async () => { dispatched = true; }
        }),
        error => error.message === 'Protected control message rejected'
    );
    assert.equal(dispatched, false);
});

test('does not replay a rejected response on repeated durable polls', async () => {
    let dispatchCount = 0;
    const response = {requestId: 'task-rejected', values: {refreshToken: 'secret-replay-canary'}};
    for (let attempt = 0; attempt < 2; attempt++) {
        await assert.rejects(
            replayProtectedResponse({
                metadata: metadata(),
                approvedDigest: digest,
                response,
                dispatch: async () => { dispatchCount++; }
            }),
            {message: 'Protected control message rejected'}
        );
    }
    assert.equal(dispatchCount, 0);
});

test('replays an accepted response idempotently and reaches workflow execution only once', async () => {
    const replayState = new Set();
    const workflowCalls = [];
    const response = {requestId: 'task-once', values: {approved: true}, responder: 'workspace-launcher'};
    const dispatch = async opts => workflowCalls.push(opts);

    await replayProtectedResponse({metadata: metadata(), approvedDigest: digest, response, replayState, dispatch});
    await replayProtectedResponse({metadata: metadata(), approvedDigest: digest, response, replayState, dispatch});

    assert.equal(workflowCalls.length, 1);
    assert.deepEqual(workflowCalls[0], {
        requestId: 'task-once', values: {approved: true}, responder: 'workspace-launcher'
    });
    assert.equal(replayState.has('task-once'), true);
});

test('does not reach workflow execution for malformed or secret-bearing control messages', async () => {
    const replayState = new Set();
    let workflowExecutionCalls = 0;
    const rejected = [
        {requestId: 'task-secret', values: {clientSecret: 'secret-workflow-canary'}},
        {requestId: 'task-malformed'}
    ];
    for (const response of rejected) {
        await assert.rejects(
            replayProtectedResponse({
                metadata: metadata(),
                approvedDigest: digest,
                response,
                replayState,
                dispatch: async () => { workflowExecutionCalls++; }
            }),
            {message: 'Protected control message rejected'}
        );
    }
    assert.equal(workflowExecutionCalls, 0);
    assert.equal(replayState.size, 0);
});

test('rejects missing response values rather than converting malformed data to an empty response', async () => {
    let dispatched = false;
    await assert.rejects(
        replayProtectedResponse({
            metadata: metadata(),
            approvedDigest: digest,
            response: {requestId: 'task-1'},
            dispatch: async () => { dispatched = true; }
        }),
        {message: 'Protected control message rejected'}
    );
    assert.equal(dispatched, false);
});

test('propagates only a safe error when protected dispatch fails', async () => {
    const canary = 'secret-dispatch-canary';
    await assert.rejects(
        replayProtectedResponse({
            metadata: metadata(),
            approvedDigest: digest,
            response: {requestId: 'task-1', values: {approved: true}},
            dispatch: async () => { throw new Error(`vault token ${canary}`); }
        }),
        error => error.message === 'Protected control message rejected' && !error.message.includes(canary)
    );
});

test('logs only the safe replay error and never the rejected response details', async () => {
    const canary = 'secret-log-canary';
    const logged = [];
    const originalError = console.error;
    console.error = (...values) => logged.push(values.join(' '));
    try {
        try {
            await replayProtectedResponse({
                metadata: metadata(),
                approvedDigest: digest,
                response: {requestId: 'task-1', values: {clientSecret: canary}},
                dispatch: async () => { throw new Error(`credential ${canary}`); }
            });
        } catch (error) {
            // This matches the workflow runner's durable-replay error boundary.
            console.error(`[workflow] Unable to replay durable response: ${error.message}`);
            assert.equal(error.message, 'Protected control message rejected');
            assert.equal(error.cause, undefined);
        }
    } finally {
        console.error = originalError;
    }
    assert.equal(logged.length, 1);
    assert.equal(logged[0], '[workflow] Unable to replay durable response: Protected control message rejected');
    assert.equal(logged.join('\n').includes(canary), false);
});

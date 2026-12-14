const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {evaluateCondition} = require('../../src/Process/condition');
const AAgentRunner = require('../../src/AI/AAgentRunner');
const executeReady = require('../../api/Process/models/AWorkflowExecution/executeReady').fn;
const eventStore = require('../../src/Process/workflowEventStore');
const {withLock} = require('../../src/Process/executionLock');
const workflowAuthority = require('../../src/Process/workflowAuthority');

describe('agent workflow runtime', () => {
    test('evaluates declarative trigger conditions without executing JavaScript', () => {
        assert.equal(evaluateCondition('payload.amount > 100 && payload.kind === "invoice"', {amount: 120, kind: 'invoice'}), true);
        assert.equal(evaluateCondition('payload.amount > 100 && payload.kind === "invoice"', {amount: 20, kind: 'invoice'}), false);
    });

    test('runs an allowed tool and returns the agent result', async () => {
        let calls = 0;
        global.ATool = {find: query => query.name === 'lookup' ? {
            name: 'lookup',
            inputs: {type: 'object'},
            fn: async () => ({found: true})
        } : null};
        global.ai = {
            chatWithTools: async () => {
                calls += 1;
                return calls === 1
                    ? {choices: [{message: {tool_calls: [{id: 'call-1', function: {name: 'lookup', arguments: '{}'}}]}}]}
                    : {choices: [{message: {content: '{"decision":"approved"}'}}]};
        }};
        const result = await new AAgentRunner().run({name: 'Reviewer', tools: ['lookup']}, {}, {allowedTools: ['lookup']});
        assert.deepEqual(result.outputs, {decision: 'approved'});
        assert.equal(calls, 2);
    });

    test('executes an agent as a workflow step', async () => {
        global.AAgentRunner = {run: async () => ({decision: 'approved'})};
        global.AEvent = {emit() {}};
        const step = {
            name: 'review',
            _state: 'Ready',
            stepDefinition: {type: 'agent', agent: {name: 'Reviewer'}, inputs: {}, outputs: {decision: {type: 'string', required: true}}},
            get state() { return this._state; },
            execute() { this._state = 'Running'; },
            complete() { this._state = 'Completed'; }
        };
        const run = {
            id: 'run-1',
            steps: {review: step},
            context: {},
            inputs: {},
            save: async () => {},
            completed() { this._state = 'Completed'; }
        };
        await executeReady(run, {});
        assert.equal(step._state, 'Completed');
        assert.deepEqual(step.outputs, {decision: 'approved'});
    });

    test('persists workflow events and suppresses completed duplicates', async () => {
        const rootPath = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ailtire-events-'));
        try {
            const first = await eventStore.enqueue({id: 'event-1', type: 'invoice.created', payload: {id: 7}}, rootPath);
            assert.equal(first.duplicate, false);
            await eventStore.update(first.record, rootPath, {status: 'completed', result: {started: 1}});
            const duplicate = await eventStore.enqueue({id: 'event-1', type: 'invoice.created', payload: {id: 7}}, rootPath);
            assert.equal(duplicate.duplicate, true);
            assert.equal((await eventStore.pending(rootPath)).length, 0);
        } finally {
            await fs.promises.rm(rootPath, {recursive: true, force: true});
        }
    });

    test('releases execution locks after the protected operation', async () => {
        const rootPath = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ailtire-locks-'));
        try {
            const result = await withLock(rootPath, 'workflow-1', async () => 'ok');
            assert.equal(result, 'ok');
            assert.deepEqual(await fs.promises.readdir(path.join(rootPath, '.ailtire', 'locks')), []);
        } finally {
            await fs.promises.rm(rootPath, {recursive: true, force: true});
        }
    });

    test('rejects workflow mutations from a configured non-owner', () => {
        const previous = global.ailtire;
        global.ailtire = {config: {workflowEngine: {enabled: false}}};
        try {
            assert.throws(() => workflowAuthority.assertOwner('mutate workflow state'), /configured Ailtire workflow-engine owner/);
        } finally {
            global.ailtire = previous;
        }
    });
});

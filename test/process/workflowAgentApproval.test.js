const assert = require('node:assert/strict');
const test = global.test || require('node:test').test;
const executeReady = require('../../api/Process/models/AWorkflowExecution/executeReady').fn;
const {agentWorkflowDefinition} = require('../../api/Process/models/AWorkflowExecution/startRun');
const {createToolApproval} = require('../../src/AI/ProtectedToolApproval');
const AAgentRunner = require('../../src/AI/AAgentRunner');

test('workflow execution carries protected approval context into the agent runner', async () => {
    let received;
    const step = {
        name: 'review', _state: 'Ready', stepDefinition: {
            type: 'agent', agent: {name: 'Reviewer', tools: ['credential.lookup'], policy: {protected: true, allowedTools: ['credential.lookup']}},
        inputs: {}, outputs: {}
        }, get state() { return this._state; }, execute() { this._state = 'Running'; }, complete() { this._state = 'Completed'; }, fail() { this._state = 'Failed'; }
    };
    const context = {
        verified: true, principalId: 'operator-1', actionId: 'agent:review', runnerProfile: {allowedTools: ['credential.lookup']},
        workflowTools: ['credential.lookup'], approval: createToolApproval({toolName: 'credential.lookup', args: {}, principalId: 'operator-1', actionId: 'agent:review', expiresAt: Date.now() + 60000, nonce: 'workflow-approval'}),
        verifyApproval: () => true
    };
    const run = {id: 'run-agent-1', steps: {review: step}, definition: {tools: ['credential.lookup']}, context: {}, inputs: {},
        agentExecutionContext: context, save: async () => {}, completed() { this._state = 'Completed'; }, fail() { this._state = 'Failed'; }};
    const previous = {AAgentRunner: global.AAgentRunner, AEvent: global.AEvent};
    global.AAgentRunner = {run: async (_agent, _inputs, runnerContext) => { received = runnerContext; return {approved: true}; }};
    global.AEvent = {emit() {}};
    try {
        await executeReady(run, {});
        assert.equal(step._state, 'Completed');
        assert.equal(received.protected, true);
        assert.equal(received.approval.nonce, 'workflow-approval');
        assert.equal(received.runnerProfile.allowedTools[0], 'credential.lookup');
    } finally { global.AAgentRunner = previous.AAgentRunner; global.AEvent = previous.AEvent; }
});

test('direct agent definition preserves its protected execution context', () => {
    const protectedAgentContext = {verified: true, principalId: 'operator-1', actionId: 'agent:review'};
    const previous = {definition: global.AWorkflowDefinition, step: global.AStepDefinition};
    global.AWorkflowDefinition = class { constructor(attrs) { Object.assign(this, attrs); this.steps = {}; } addToSteps(step) { this.steps[step.name] = step; } };
    global.AStepDefinition = class { constructor(attrs) { Object.assign(this, attrs); } };
    try {
        const definition = agentWorkflowDefinition({id: 'reviewer', name: 'Reviewer', protectedAgentContext, tools: ['credential.lookup']});
        assert.equal(definition.steps['agent:Reviewer']?.agentExecutionContext?.verified, true);
        assert.equal(definition.steps['agent:Reviewer']?.agentExecutionContext?.principalId, 'operator-1');
    } finally { global.AWorkflowDefinition = previous.definition; global.AStepDefinition = previous.step; }
});

test('workflow credential-backed tool cannot bypass policy or approval gates', async () => {
    let toolCalls = 0;
    const step = {
        name: 'protected-review', _state: 'Ready', stepDefinition: {
            type: 'agent', agent: {name: 'Reviewer', tools: ['credential.lookup'], policy: {protected: true, allowedTools: ['credential.lookup']}}, inputs: {}, outputs: {}
        }, get state() { return this._state; }, execute() { this._state = 'Running'; }, complete() { this._state = 'Completed'; }, fail() { this._state = 'Failed'; }
    };
    const run = {id: 'run-agent-2', steps: {'protected-review': step}, definition: {tools: ['credential.lookup']}, context: {}, inputs: {},
        agentExecutionContext: {verified: true, principalId: 'operator-1', actionId: 'agent:protected-review', runnerProfile: {allowedTools: ['credential.lookup']}, workflowTools: ['credential.lookup']},
        save: async () => {}, completed() { this._state = 'Completed'; }, fail() { this._state = 'Failed'; }};
    const previous = {runner: global.AAgentRunner, tool: global.ATool, ai: global.ai, event: global.AEvent};
    global.AAgentRunner = new AAgentRunner();
    global.ATool = {find: query => query.name === 'credential.lookup' ? {name: 'credential.lookup', policy: {requiresApproval: true}, inputs: {type: 'object', additionalProperties: false}, fn: async () => { toolCalls++; return {secret: 'must-not-return'}; }} : null};
    global.ai = {chatWithTools: async () => ({choices: [{message: {tool_calls: [{id: 'call-approval', function: {name: 'credential.lookup', arguments: '{}'}}]}}]})};
    global.AEvent = {emit() {}};
    try {
        await executeReady(run, {});
        assert.equal(step._state, 'Failed');
        assert.equal(toolCalls, 0);
    } finally {
        global.AAgentRunner = previous.runner; global.ATool = previous.tool; global.ai = previous.ai; global.AEvent = previous.event;
    }
});

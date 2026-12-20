const assert = require('node:assert/strict');
const test = global.test || require('node:test').test;
const AAgentRunner = require('../../src/AI/AAgentRunner');

function tool(name, fn, inputs = {type: 'object', properties: {}, additionalProperties: false}, outputs) {
    return {name, inputs, outputs, fn};
}

test('intersects runner, workflow, and agent tool permissions', () => {
    const runner = new AAgentRunner();
    global.ATool = {find: query => tool(query.name, async () => ({ok: true}))};
    const resolved = runner.resolveTools({tools: ['read', 'write'], policy: {protected: true, allowedTools: ['read', 'write']}}, {
        protected: true, runnerProfile: {allowedTools: ['read', 'write']}, workflowTools: ['read']
    });
    assert.deepEqual(resolved.map(item => item.name), ['read']);
    assert.deepEqual(runner.resolveTools({tools: ['read'], policy: {protected: true, allowedTools: []}}, {
        protected: true, runnerProfile: {allowedTools: ['read']}, workflowTools: ['read']
    }), []);
});

test('validates protected tool arguments before invocation', async () => {
    let calls = 0;
    const runner = new AAgentRunner();
    const protectedTool = tool('lookup', async () => { calls++; return {ok: true}; }, {
        type: 'object', properties: {query: {type: 'string'}}, required: ['query'], additionalProperties: false
    });
    await assert.rejects(runner.invokeTool(protectedTool, {unexpected: true}, {protected: true}), /unknown/);
    await assert.rejects(runner.invokeTool(protectedTool, {}, {protected: true}), /missing/);
    assert.equal(calls, 0);
    assert.deepEqual(await runner.invokeTool(protectedTool, {query: 'Ada'}, {protected: true}), {ok: true});
    assert.equal(calls, 1);
});

test('projects protected tool output and excludes secret-bearing fields', async () => {
    const runner = new AAgentRunner();
    const result = await runner.invokeTool(tool('lookup', async () => ({name: 'Ada', ignored: true, accessToken: 'secret'}),
        {type: 'object', properties: {}, additionalProperties: false}, {type: 'object', properties: {name: {type: 'string'}}}), {}, {protected: true});
    assert.deepEqual(result, {name: 'Ada'});
});

test('counts individual calls in a multi-call model response against the protected budget', async () => {
    let executions = 0;
    global.ATool = {find: query => tool(query.name, async () => { executions++; return {ok: true}; })};
    global.ai = {
        chatWithTools: async () => ({choices: [{message: {tool_calls: [
            {id: 'one', function: {name: 'lookup', arguments: '{}'}},
            {id: 'two', function: {name: 'lookup', arguments: '{}'}}
        ]}}]})
    };
    const runner = new AAgentRunner();
    await assert.rejects(runner.run({name: 'Protected', tools: ['lookup'], policy: {protected: true, allowedTools: ['lookup'], maxToolCalls: 1}}, {
        query: 'Ada'
    }, {protected: true, runnerProfile: {allowedTools: ['lookup']}, workflowTools: ['lookup']}), /budget/);
    assert.equal(executions, 0);
});

test('protected execution defaults to deny when an allowlist is missing', async () => {
    global.ATool = {find: query => tool(query.name, async () => ({ok: true}))};
    global.ai = {chatWithTools: async () => ({choices: [{message: {tool_calls: [{id: 'one', function: {name: 'lookup', arguments: '{}'}}]}}]})};
    await assert.rejects(new AAgentRunner().run({name: 'Protected', tools: ['lookup'], policy: {protected: true, allowedTools: ['lookup']}}, {}, {
        protected: true, runnerProfile: {allowedTools: ['lookup']}
    }), /unavailable/);
});

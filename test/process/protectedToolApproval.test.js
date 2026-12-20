const assert = require('node:assert/strict');
const test = global.test || require('node:test').test;
const {createToolApproval, consumeToolApproval, argumentsDigest} = require('../../src/AI/ProtectedToolApproval');
const AAgentRunner = require('../../src/AI/AAgentRunner');

const base = {toolName: 'crm.write', args: {recordId: 'r-1', value: 'approved'}, principalId: 'operator-1', actionId: 'crm:update', expiresAt: Date.now() + 60000, nonce: 'approval-1'};

test('binds approval to exact arguments, identity, action, expiry, and one-time nonce', () => {
    const approval = createToolApproval(base);
    const consumed = new Set();
    const verify = value => value === approval;
    assert.equal(argumentsDigest(base.args), approval.argsDigest);
    assert.equal(consumeToolApproval({approval, toolName: base.toolName, args: base.args, principalId: base.principalId, actionId: base.actionId, consumed, verify}), true);
    assert.throws(() => consumeToolApproval({approval, toolName: base.toolName, args: base.args, principalId: base.principalId, actionId: base.actionId, consumed, verify}), /consumed/);
});

test('rejects approval bypass, argument mutation, identity mismatch, and expiry before tool execution', () => {
    const approval = createToolApproval(base);
    const common = {approval, principalId: base.principalId, actionId: base.actionId, verify: () => true};
    assert.throws(() => consumeToolApproval({...common, toolName: base.toolName, args: base.args, consumed: new Set(), approval: undefined}), /required/);
    assert.throws(() => consumeToolApproval({...common, toolName: base.toolName, args: {...base.args, value: 'changed'}, consumed: new Set()}), /binding/);
    assert.throws(() => consumeToolApproval({...common, toolName: base.toolName, args: base.args, principalId: 'attacker', consumed: new Set()}), /binding/);
    assert.throws(() => consumeToolApproval({...common, toolName: base.toolName, args: base.args, now: base.expiresAt, consumed: new Set()}), /expired/);
});

test('agent approval gate consumes once and never invokes on bypass or replay', async () => {
    let calls = 0;
    const runner = new AAgentRunner();
    const protectedTool = {name: 'crm.write', policy: {requiresApproval: true}, inputs: {type: 'object', properties: {value: {type: 'string'}}, additionalProperties: false}, fn: async () => { calls++; return {ok: true}; }};
    const approval = createToolApproval({...base, args: {value: 'approved'}});
    const context = {protected: true, principalId: base.principalId, actionId: base.actionId, approval, approvalState: {consumed: new Set()}, verifyApproval: value => value === approval};
    await assert.rejects(runner.invokeTool(protectedTool, {value: 'approved'}, {...context, approval: undefined}), /approval/);
    assert.deepEqual(await runner.invokeTool(protectedTool, {value: 'approved'}, context), {ok: true});
    assert.equal(calls, 1);
    await assert.rejects(runner.invokeTool(protectedTool, {value: 'approved'}, context), /consumed/);
    assert.equal(calls, 1);
});

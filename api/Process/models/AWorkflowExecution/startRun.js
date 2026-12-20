const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {validateContract} = require('../../../../src/Process/contractValidator');
const {withLock} = require('../../../../src/Process/executionLock');
const workflowAuthority = require('../../../../src/Process/workflowAuthority');
const workflowPolicy = require('../../../../src/Process/workflowPolicy');

function debug(event, details = {}) {
    if (process.env.TAIC_WORKFLOW_DEBUG !== '1') return;
    console.error(`[ailtire-workflow-debug] ${JSON.stringify({event, ...details})}`);
}

function asList(value) {
    if (!value) return [];
    return Array.isArray(value) ? value : [value];
}

function definitionSteps(definition) {
    return Object.values(definition.steps || {});
}

function stepDependencies(definition, steps, index) {
    const explicit = steps.dependencyNames || steps.dependencies || [];
    if ((Array.isArray(explicit) && explicit.length) || (explicit && typeof explicit !== 'object')) return asList(explicit).filter(Boolean);
    const mode = definition.executionMode || definition.runMode || definition.actionsMode || definition.mode;
    if (mode === 'sequential' && index > 0 && !asList(steps.triggers || steps.waitFor).length) {
        return [definitionSteps(definition)[index - 1].name];
    }
    return [];
}

function checkpointFile(rootPath, executionId) {
    const safe = String(executionId).replace(/[^a-zA-Z0-9_.-]/g, '-');
    return path.join(rootPath, '.taic', 'executions', safe, 'execution.json');
}

async function restoreCheckpoint(definition, inputs, executionId) {
    if (!inputs.rootPath || !executionId) return null;
    const file = checkpointFile(inputs.rootPath, executionId);
    if (!fs.existsSync(file)) return null;
    let snapshot;
    try { snapshot = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
    const savedSteps = Array.isArray(snapshot.steps)
        ? Object.fromEntries(snapshot.steps.map(step => [step.name || step._attributes?.name || step.id, step]))
        : (snapshot.steps || {});
    const snapshotState = String(snapshot.state || '').toLowerCase();
    if (['completed', 'cancelled', 'skipped'].includes(snapshotState)) return null;

    const run = new AWorkflowExecution({id: executionId});
    run.workflowId = snapshot.workflowId || definition.id;
    run.workflowVersion = snapshot.workflowVersion || inputs.workflowVersion || definition.version;
    run.executionKind = snapshot.executionKind || 'workflow';
    run.rootPath = inputs.rootPath;
    run.target = snapshot.target || inputs.target;
    run.correlationId = snapshot.correlationId || inputs.correlationId;
    run.causationId = snapshot.causationId;
    run.idempotencyKey = snapshot.idempotencyKey || inputs.idempotencyKey;
    run.trigger = snapshot.trigger || inputs.trigger || {type: 'manual'};
    run.rootRunId = snapshot.rootRunId || executionId;
    run.inputs = snapshot.inputs || inputs.inputs || {};
    run.context = snapshot.context || {inputs: run.inputs, facts: {}, artifacts: {}, decisions: {}, observations: {}, outputs: {}, history: []};
    run.history = snapshot.history || run.context.history || [];
    run.definition = definition;
    run._state = snapshotState === 'waiting' || snapshotState === 'waiting_human' ? 'Waiting' : 'Running';

    for (const [index, stepDefinition] of definitionSteps(definition).entries()) {
        const saved = savedSteps[stepDefinition.name] || {};
        const step = new AStepExecution({id: `${executionId}:${stepDefinition.name}`});
        step.name = stepDefinition.name;
        step._attributes.name = stepDefinition.name;
        step.attempt = saved.attempt || 1;
        step.stepDefinition = stepDefinition;
        step.workflow = run;
        step.inputs = saved.inputs || {};
        step.outputs = saved.outputs || {};
        step.error = saved.error || undefined;
        step.startedAt = saved.startedAt;
        step.completedAt = saved.completedAt;
        const savedState = String(saved.state || '').toLowerCase();
        step._state = ['completed', 'skipped', 'cancelled'].includes(savedState)
            ? savedState[0].toUpperCase() + savedState.slice(1)
            : savedState === 'failed' ? 'Ready' : savedState === 'waiting' || savedState === 'waiting_human' ? 'Waiting' : 'Pending';
        const dependencies = stepDependencies(definition, stepDefinition, index);
        if (dependencies.length) step.waitingFor = dependencies.map(name => `workflow.step.${name}.completed`);
        const completedDependencies = dependencies.every(name => ['completed', 'skipped'].includes(String(savedSteps[name]?.state || '').toLowerCase()));
        if (!savedState || savedState === 'ready' || savedState === 'running' || (savedState === 'pending' && completedDependencies)) step._state = 'Ready';
        run.addToSteps(step);
        await step.save();
    }

    if (global.AHumanRequest) {
        const taskRoot = path.join(inputs.rootPath, '.taic', 'tasks');
        if (fs.existsSync(taskRoot)) for (const entry of fs.readdirSync(taskRoot, {withFileTypes: true}).filter(item => item.isDirectory())) {
            try {
                const requestFile = path.join(taskRoot, entry.name, 'task.json');
                const data = JSON.parse(fs.readFileSync(requestFile, 'utf8'));
                if (data.workflowExecutionId !== executionId || data.state !== 'Open') continue;
                const request = new AHumanRequest({id: data.id});
                request.baseDir = path.dirname(requestFile);
                request.prompt = data.prompt; request.form = data.form;
                request.requestedAt = data.requestedAt; request.workflowExecutionId = executionId;
                request.workflow = run; request._state = 'Open';
                request.step = run.steps?.[data.step] || Object.values(run.steps || {}).find(step => step.name === data.step);
                run.requests = run.requests || {}; run.requests[request.id] = request;
                if (request.step) request.step.request = request;
                await request.save();
            } catch (_) { /* ignore incomplete task records */ }
        }
    }
    await run.save();
    return run;
}

async function startDefinitionRunUnlocked(definition, inputs) {
    debug('start.begin', {workflowId: definition.id, rootPath: inputs.rootPath});
    workflowAuthority.assertOwner('start workflow executions');
    if (!(await workflowPolicy.isEnabled(definition, inputs.rootPath))) throw new Error(`Workflow definition is disabled: ${definition.id}`);
    validateContract(definition.inputs, inputs.inputs || inputs.event?.payload || {}, 'workflow.inputs');

    const idempotencyKey = inputs.idempotencyKey || inputs.event?.id;
    if (idempotencyKey) {
        const loaded = await AWorkflowExecution.instances();
        const executions = Array.isArray(loaded) ? loaded : Object.values(loaded || {});
        const existing = executions.find(run => run.idempotencyKey === idempotencyKey && run.workflowId === definition.id);
        if (existing) return {execution: {...(existing._attributes || {}), id: existing.id}, duplicate: true};
    }

    const restored = await restoreCheckpoint(definition, inputs, inputs.runId);
    if (restored) {
        const failed = Object.values(restored.steps || {}).filter(step => String(step._state || step.state).toLowerCase() === 'ready' && step.error);
        for (const step of failed) { step.error = undefined; step.attempt = Number(step.attempt || 1) + 1; await step.save(); }
        await restored.executeReady();
        return {execution: {...(restored._attributes || {}), id: restored.id}, duplicate: false, resumed: true};
    }

    const id = inputs.runId || `${definition.id}:${Date.now()}:${crypto.randomUUID()}`;
    const run = new AWorkflowExecution({id});
    debug('execution.created', {workflowId: definition.id, executionId: id});
    run.workflowId = definition.id;
    run.workflowVersion = inputs.workflowVersion || definition.version;
    run.executionKind = inputs.executionKind || 'workflow';
    run.agentExecutionContext = inputs.agentExecutionContext || inputs.protectedAgentContext;
    run.agentId = inputs.agentId;
    run.rootPath = inputs.rootPath;
    run.target = inputs.target;
    run.correlationId = inputs.correlationId || inputs.event?.correlationId;
    run.causationId = inputs.causationId || inputs.event?.id;
    run.idempotencyKey = idempotencyKey;
    run.trigger = inputs.trigger || (inputs.event ? {type: 'event', event: inputs.event.type} : {type: 'manual'});
    run.rootRunId = inputs.rootRunId || id;
    run.inputs = inputs.inputs || inputs.event?.payload || {};
    run.context = {inputs: run.inputs, facts: {}, artifacts: {}, decisions: {}, observations: {}, outputs: {}, history: []};
    run.history = [];
    run.definition = definition;
    run._state = 'Running';

    for (const [index, stepDefinition] of definitionSteps(definition).entries()) {
        const step = new AStepExecution({id: `${id}:${stepDefinition.name}`});
        step.name = stepDefinition.name;
        // Keep the modeled and attribute-backed name aligned so dependency
        // routing and human responses survive serialization and resume.
        step._attributes.name = stepDefinition.name;
        step.attempt = 1;
        step.stepDefinition = stepDefinition;
        step.workflow = run;
        step._state = 'Pending';
        step.lifecycleState = stepDefinition.lifecycle?.mode || 'transient';
        const dependencies = stepDependencies(definition, stepDefinition, index);
        const triggers = asList(stepDefinition.triggers || stepDefinition.waitFor);
        if (!dependencies.length && !triggers.length) step._state = 'Ready';
        if (dependencies.length) step.waitingFor = dependencies.map(name => `workflow.step.${name}.completed`);
        run.addToSteps(step);
        await step.save();
    }
    debug('steps.initialized', {
        executionId: id,
        steps: definitionSteps(definition).map(step => ({name: step.name, state: step._state || step.state})),
        ready: Object.values(run.steps || {}).filter(step => (step._state || step.state) === 'Ready').map(step => step.name)
    });
    await run.save();
    if (run.executionKind === 'agent') {
        AEvent.emit({event: 'agent.started', data: {type: 'agent.started', agentId: run.agentId, executionId: run.id, correlationId: run.correlationId, payload: run.inputs}});
    }
    if (inputs.event) await run.receiveEvent({event: inputs.event});
    debug('executeReady.start', {executionId: id});
    if (run.executeReady) await run.executeReady();
    debug('executeReady.complete', {executionId: id, state: run._state});
    return {execution: {...(run._attributes || {}), id: run.id}, duplicate: false};
}

async function startDefinitionRun(definition, inputs) {
    const key = inputs.idempotencyKey || inputs.event?.id || inputs.runId;
    if (!key) return startDefinitionRunUnlocked(definition, inputs);
    return withLock(inputs.rootPath, `${definition.id}:${key}`, () => startDefinitionRunUnlocked(definition, inputs));
}

async function startRun(inputs) {
    const definitionId = inputs.workflowId || `${inputs.workflowName}:${inputs.workflowVersion}`;
    const definition = AWorkflowDefinition.find(definitionId);
    if (!definition) throw new Error(`Workflow definition not found: ${definitionId}`);
    return startDefinitionRun(definition, inputs);
}

function agentWorkflowDefinition(agent) {
    const agentId = agent.id || agent.name;
    const definition = new AWorkflowDefinition({
        id: `agent:${agentId}`,
        name: `agent:${agent.name}`,
        version: agent.version || '1.0.0',
        description: agent.description,
        executionMode: 'event-driven',
        enabled: agent.enabled !== false,
        tools: agent.tools || agent.tool || [],
        inputs: agent.inputs || {},
        outputs: agent.outputs || {}
    });
    const stepName = `agent:${agent.name}`;
    const step = new AStepDefinition({id: `${definition.id}:${stepName}`, name: stepName, type: 'agent'});
    step.name = stepName;
    step.type = 'agent';
    step.ref = agentId;
    step.agent = agent;
    step.agentExecutionContext = agent.protectedAgentContext;
    step.emits = agent.emits || {};
    step.inputs = Object.fromEntries(Object.keys(agent.inputs || {}).map(name => [name, `$inputs.${name}`]));
    step.outputs = agent.outputs || {};
    step.workflow = definition;
    definition.addToSteps(step);
    return definition;
}

async function startAgentRun(inputs) {
    const agent = (inputs.agentId && AAgent.find(inputs.agentId)) || (inputs.agentName && AAgent.find({name: inputs.agentName}));
    if (!agent) throw new Error(`Agent not found: ${inputs.agentId || inputs.agentName}`);
    if (agent.enabled === false || agent.status === 'disabled') throw new Error(`Agent is disabled: ${agent.name}`);
    const definition = agentWorkflowDefinition(agent);
    return startDefinitionRun(definition, {
        ...inputs,
        workflowId: definition.id,
        workflowVersion: definition.version,
        executionKind: 'agent',
        agentId: agent.id || agent.name,
        agentExecutionContext: agent.protectedAgentContext || inputs.agentExecutionContext || inputs.protectedAgentContext
    });
}

module.exports = {startRun, startAgentRun, startDefinitionRun, agentWorkflowDefinition, asList};

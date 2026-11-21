const crypto = require('crypto');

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

async function startRun(inputs) {
    const definitionId = inputs.workflowId || `${inputs.workflowName}:${inputs.workflowVersion}`;
    const definition = AWorkflowDefinition.find(definitionId);
    if (!definition) throw new Error(`Workflow definition not found: ${definitionId}`);
    if (definition.enabled === false) throw new Error(`Workflow definition is disabled: ${definitionId}`);

    const idempotencyKey = inputs.idempotencyKey || inputs.event?.id;
    if (idempotencyKey) {
        const existing = (await AWorkflowExecution.instances()).find(run => run.idempotencyKey === idempotencyKey && run.workflowId === definition.id);
        if (existing) return {execution: {...(existing._attributes || {}), id: existing.id}, duplicate: true};
    }

    const id = inputs.runId || `${definition.id}:${Date.now()}:${crypto.randomUUID()}`;
    const run = new AWorkflowExecution({id});
    run.workflowId = definition.id;
    run.workflowVersion = inputs.workflowVersion || definition.version;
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
    await run.save();
    if (inputs.event) await run.receiveEvent({event: inputs.event});
    if (run.executeReady) await run.executeReady();
    return {execution: {...(run._attributes || {}), id: run.id}, duplicate: false};
}

module.exports = {startRun, asList};

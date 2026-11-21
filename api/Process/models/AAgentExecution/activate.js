function contractInputs(definition, values) {
    for (const [name, schema] of Object.entries(definition || {})) {
        if (schema?.required && (values?.[name] === undefined || values?.[name] === null)) throw new Error(`Missing required agent input: ${name}`);
    }
    return values || {};
}

function contractOutputs(definition, values) {
    for (const [name, schema] of Object.entries(definition || {})) {
        if (schema?.required && (values?.[name] === undefined || values?.[name] === null)) throw new Error(`Missing required agent output: ${name}`);
    }
    return values || {};
}

module.exports = {
    friendlyName: 'activate',
    description: 'Activate an agent with an event or direct invocation.',
    static: true,
    inputs: {
        agentId: {type: 'string', required: false}, agentName: {type: 'string', required: false},
        inputs: {type: 'json'}, event: {type: 'json'}, trigger: {type: 'json'},
        correlationId: {type: 'string'}, causationId: {type: 'string'}, idempotencyKey: {type: 'string'}
    },
    outputs: {execution: {type: 'json'}, duplicate: {type: 'boolean'}},
    exits: {json: obj => obj},
    fn: async function (inputs) {
        const agent = (inputs.agentId && AAgent.find(inputs.agentId)) || (inputs.agentName && AAgent.find({name: inputs.agentName}));
        if (!agent) throw new Error(`Agent not found: ${inputs.agentId || inputs.agentName}`);
        if (agent.enabled === false || agent.status === 'disabled') throw new Error(`Agent is disabled: ${agent.name}`);
        const key = inputs.idempotencyKey || inputs.event?.id;
        const executions = await AAgentExecution.instances();
        const existing = key && executions.find(run => run.idempotencyKey === key && run.agentId === (agent.id || agent.name));
        if (existing) return {execution: {...(existing._attributes || {}), id: existing.id}, duplicate: true};
        const id = `${agent.id || agent.name}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
        const execution = new AAgentExecution({id});
        execution.agentId = agent.id || agent.name;
        execution.agent = agent;
        execution.correlationId = inputs.correlationId || inputs.event?.correlationId;
        execution.causationId = inputs.causationId || inputs.event?.id;
        execution.idempotencyKey = key;
        execution.trigger = inputs.trigger || (inputs.event ? {type: 'event', event: inputs.event.type} : {type: 'manual'});
        execution.inputs = contractInputs(agent.inputs || {}, inputs.inputs || inputs.event?.payload || {});
        execution.startedAt = new Date().toISOString();
        execution._state = 'Running';
        await execution.save();
        try {
            const runner = global.AAgentRunner || global.ailtire?.agentRunner;
            if (!runner) throw new Error(`No AAgentRunner configured for agent ${agent.name}`);
            const context = {agent, execution, event: inputs.event, correlationId: execution.correlationId, tools: agent.tools || agent.tool || [], policy: agent.policy || {}};
            const result = typeof runner === 'function' ? await runner(agent, execution.inputs, context) : await runner.run(agent, execution.inputs, context);
            execution.outputs = contractOutputs(agent.outputs || {}, result?.outputs || result || {});
            execution._state = 'Completed';
            execution.completedAt = new Date().toISOString();
            await execution.save();
            for (const eventType of (Array.isArray(agent.emits) ? agent.emits : Object.keys(agent.emits || {}))) AEvent.emit({event: eventType, data: {type: eventType, correlationId: execution.correlationId, causationId: id, payload: execution.outputs}});
            AEvent.emit({event: 'agent.completed', data: {type: 'agent.completed', agentId: execution.agentId, executionId: id, correlationId: execution.correlationId, payload: execution.outputs}});
            return {execution: {...(execution._attributes || {}), id}, duplicate: false};
        } catch (error) {
            execution.error = {message: error.message, stack: error.stack}; execution._state = 'Failed'; execution.completedAt = new Date().toISOString(); await execution.save();
            AEvent.emit({event: 'agent.failed', data: {type: 'agent.failed', agentId: execution.agentId, executionId: id, correlationId: execution.correlationId, payload: execution.error}});
            throw error;
        }
    }
};

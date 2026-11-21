module.exports = {
    friendlyName: 'routeEvent',
    description: 'Route a normalized event to all matching active workflow executions.',
    static: true,
    inputs: {event: {type: 'json', required: true}},
    fn: async function (inputs) {
        const raw = inputs.event || {};
        const event = {
            id: raw.id || raw.deliveryId || `${raw.type || raw.event}:${Date.now()}`,
            type: raw.type || raw.event,
            timestamp: raw.timestamp || new Date().toISOString(),
            correlationId: raw.correlationId,
            causationId: raw.causationId,
            payload: raw.payload === undefined ? (raw.data || {}) : raw.payload
        };
        if (!event.type) throw new Error('Workflow events require a type');
        const loaded = await AWorkflowExecution.instances();
        const executions = Array.isArray(loaded) ? loaded : Object.values(loaded || {});
        const results = [];
        for (const run of executions) {
            if (!run || !['Running', 'Waiting'].includes(run._state)) continue;
            if (event.correlationId && run.correlationId && event.correlationId !== run.correlationId) continue;
            if (run.receiveEvent) results.push(await run.receiveEvent({event}));
        }
        const definitions = await AWorkflowDefinition.instances();
        const {startRun} = require('./startRun');
        const matches = value => {
            const rule = value || {};
            const types = rule.events || rule.event || [];
            const list = Array.isArray(types) ? types : [types];
            if (list.length && !list.includes(event.type)) return false;
            const guard = rule.guard || rule.condition;
            return !guard || Boolean(Function('payload', 'context', `return (${guard});`)(event.payload, {}));
        };
        for (const definition of (Array.isArray(definitions) ? definitions : Object.values(definitions || {}))) {
            if (!definition || definition.enabled === false || definition._state === 'Retired') continue;
            const triggers = definition.triggers || {};
            const triggerList = Array.isArray(triggers)
                ? triggers
                : (triggers.event || triggers.events || triggers.guard || triggers.condition)
                    ? [triggers]
                    : Object.values(triggers);
            if (!triggerList.some(matches)) continue;
            results.push(await startRun({
                workflowId: definition.id,
                workflowVersion: definition.version,
                inputs: event.payload,
                event,
                trigger: {type: 'event', event: event.type},
                correlationId: event.correlationId,
                causationId: event.id,
                idempotencyKey: event.id
            }));
        }
        const agents = global.AAgent?.instances ? await AAgent.instances() : [];
        const {fn: activateAgent} = require('../AAgentExecution/activate');
        for (const agent of (Array.isArray(agents) ? agents : Object.values(agents || {}))) {
            if (!agent || agent.enabled === false || agent.status === 'disabled') continue;
            const triggers = agent.triggers || [];
            const triggerList = Array.isArray(triggers)
                ? triggers
                : (triggers.event || triggers.events || triggers.guard || triggers.condition) ? [triggers] : Object.values(triggers);
            if (!triggerList.some(matches)) continue;
            results.push(await activateAgent({
                agentId: agent.id || agent.name,
                inputs: event.payload,
                event,
                trigger: {type: 'event', event: event.type},
                correlationId: event.correlationId,
                causationId: event.id,
                idempotencyKey: event.id
            }));
        }
        return results;
    }
};

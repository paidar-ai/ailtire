const {evaluateCondition} = require('../../../../src/Process/condition');
const workflowAuthority = require('../../../../src/Process/workflowAuthority');
const workflowPolicy = require('../../../../src/Process/workflowPolicy');

function normalizeEventInput(input) {
    let value = input;
    for (let index = 0; index < 4; index += 1) {
        if (typeof value === 'string') {
            try {
                value = JSON.parse(value);
            } catch {
                return {};
            }
        }
        if (!value || typeof value !== 'object') return {};
        if (value.type || value.eventType) return value;
        if (value.event && typeof value.event === 'object') {
            value = value.event;
            continue;
        }
        if (value.data && typeof value.data === 'object') {
            value = value.data;
            continue;
        }
        return value;
    }
    return value || {};
}

module.exports = {
    friendlyName: 'routeEvent',
    description: 'Route a normalized event to all matching active workflow executions.',
    static: true,
    inputs: {event: {type: 'json', required: true}},
    fn: async function (inputs) {
        workflowAuthority.assertOwner('route workflow events');
        const raw = normalizeEventInput(inputs);
        const event = {
            id: raw.id || raw.deliveryId || `${raw.type || raw.event}:${Date.now()}`,
            type: raw.type || raw.event,
            timestamp: raw.timestamp || new Date().toISOString(),
            correlationId: raw.correlationId,
            causationId: raw.causationId,
            payload: raw.payload === undefined ? (raw.data || {}) : raw.payload
        };
        if (!event.type) throw new Error('Workflow events require a type');
        const rootPath = event.payload?.rootPath || global.ailtire?.baseDir || process.cwd();
        const loaded = await AWorkflowExecution.instances();
        const executions = Array.isArray(loaded) ? loaded : Object.values(loaded || {});
        const results = [];
        for (const run of executions) {
            if (!run || !['Running', 'Waiting'].includes(run._state)) continue;
            // Some Ailtire class registries can expose method metadata through
            // inherited instance collections. Only workflow executions have a
            // workflowId and step collection and may receive workflow events.
            if (!run.workflowId || !run.steps) continue;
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
            return !guard || evaluateCondition(guard, event.payload, {});
        };
        for (const definition of (Array.isArray(definitions) ? definitions : Object.values(definitions || {}))) {
            if (!definition || definition.enabled === false || definition._state === 'Retired' || !(await workflowPolicy.isEnabled(definition, rootPath))) continue;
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
        const {startAgentRun} = require('./startRun');
        for (const agent of (Array.isArray(agents) ? agents : Object.values(agents || {}))) {
            if (!agent || agent.enabled === false || agent.status === 'disabled') continue;
            const triggers = agent.triggers || [];
            const triggerList = Array.isArray(triggers)
                ? triggers
                : (triggers.event || triggers.events || triggers.guard || triggers.condition) ? [triggers] : Object.values(triggers);
            if (!triggerList.some(matches)) continue;
            results.push(await startAgentRun({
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

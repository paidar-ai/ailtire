const AEvent = global.AEvent;
const {evaluateCondition} = require('../../../../src/Process/condition');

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
    friendlyName: 'receiveEvent',
    description: 'Record an event and release workflow steps whose triggers are satisfied.',
    inputs: {event: {type: 'json', required: true}},
    fn: async function (obj, inputs) {
        const event = normalizeEventInput(inputs);
        if (!event.type) throw new Error('Workflow events require a type');
        // `events` is a modeled JSON attribute. Use the execution's underlying attributes
        // directly because proxy assignment can discard an initially missing
        // JSON value during a state-net method call.
        obj._attributes = obj._attributes || {};
        const workflowEvents = obj._attributes.events || {};
        obj._attributes.events = workflowEvents;
        const hasWorkflowEvent = type => Object.entries(workflowEvents)
            .some(([registeredType, values]) => String(registeredType).toLowerCase() === String(type).toLowerCase()
                && Array.isArray(values) && values.length > 0);
        const received = Object.values(workflowEvents).flat();
        if (event.id && received.some(item => item.id === event.id)) return {event, duplicate: true, released: []};
        if (!workflowEvents[event.type]) workflowEvents[event.type] = [];
        workflowEvents[event.type].push({
            id: event.id || `${event.type}:${Date.now()}`,
            type: event.type,
            timestamp: event.timestamp || new Date().toISOString(),
            correlationId: event.correlationId,
            payload: event.payload || {}
        });

        const evaluate = (rule, payload) => {
            if (rule.any) return rule.any.some(item => evaluate(item, payload));
            if (rule.all) return rule.all.every(item => evaluate(item, payload));
            const types = rule.events || (rule.event ? [rule.event] : []);
            if (types.length) {
                const present = types.map(type => hasWorkflowEvent(type));
                if ((rule.mode || 'and') === 'or' ? !present.some(Boolean) : !present.every(Boolean)) return false;
            }
            const guard = rule.guard || rule.condition;
            return !guard || (typeof guard === 'function' ? Boolean(guard(payload, obj.context || {})) : evaluateCondition(guard, payload, obj.context || {}));
        };
        const resolveExpression = expression => {
            const source = String(expression || '').replace(/^\$/, '').split('.');
            if (source[0] !== 'steps') return undefined;
            const step = obj.steps?.[source[1]] || Object.values(obj.steps || {}).find(item => item?.name === source[1]);
            let current = step?.outputs || step?._attributes?.outputs;
            for (const part of source.slice(2)) current = current?.[part];
            return current;
        };

        let released = true;
        while (released) {
            released = false;
            for (const step of Object.values(obj.steps || {})) {
                const definition = step.stepDefinition || {};
                if (step._state === 'Waiting' && definition.lifecycle?.stopWhen && evaluate(definition.lifecycle.stopWhen, event.payload || {})) {
                    step._state = 'Completed';
                    step.completedAt = new Date().toISOString();
                    const completionType = `workflow.step.${step.name}.completed`;
                    workflowEvents[completionType] = workflowEvents[completionType] || [];
                    const completionEvent = {
                        type: completionType,
                        correlationId: obj.correlationId,
                        timestamp: new Date().toISOString(),
                        payload: step.outputs || {}
                    };
                    workflowEvents[completionType].push(completionEvent);
                    AEvent.emit({event: completionType, data: completionEvent});
                    released = true;
                    continue;
                }
                if (step._state !== 'Pending') continue;
                const dependencies = definition.dependencyNames || definition.dependencies || [];
                const dependencyEvents = (Array.isArray(dependencies) ? dependencies : [dependencies])
                    .filter(Boolean).map(name => `workflow.step.${name}.completed`);
                const triggers = definition.triggers || definition.waitFor || [];
                const triggerList = Array.isArray(triggers) ? triggers : (triggers ? [triggers] : []);
                const dependenciesReady = dependencyEvents.every(type => hasWorkflowEvent(type));
                const triggersReady = triggerList.length === 0 || triggerList.some(trigger =>
                    typeof trigger === 'string'
                        ? hasWorkflowEvent(trigger)
                        : evaluate(trigger, event.payload || {}));
                const heldByCondition = definition.skipWhen && resolveExpression(definition.skipWhen) === true;
                if ((dependencyEvents.length === 0 || dependenciesReady) && triggersReady && !heldByCondition) {
                    step._state = 'Ready';
                    released = true;
                }
            }
        }
        const steps = Object.values(obj.steps || {});
        if (steps.length && steps.every(step => ['Completed', 'Skipped'].includes(step._state))) {
            obj._state = 'Completed';
            if (global.AFileSystemWatcher?.stop) {
                global.AFileSystemWatcher.stop({correlationId: obj.correlationId});
            }
        }
        await obj.save();
        if (!Object.values(obj.steps || {}).some(step => step._state === 'Ready') && obj.planNext) {
            await obj.planNext();
        }
        if (Object.values(obj.steps || {}).some(step => step._state === 'Ready') && obj.executeReady) {
            await obj.executeReady();
        }
        if (process.env.TAIC_WORKFLOW_DEBUG === '1') {
            console.error(`[ailtire-workflow-debug] ${JSON.stringify({event: 'event.received', executionId: obj.id, type: event.type, released: Object.values(obj.steps || {}).filter(step => step._state === 'Ready').map(step => step.name)})}`);
        }
        return {event, duplicate: false, released: Object.values(obj.steps || {}).filter(step => step._state === 'Ready').map(step => step.name)};
    }
};

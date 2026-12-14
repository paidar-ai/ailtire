module.exports = {
    friendlyName: 'AWorkflowExecution/rerunStep',
    description: 'Rerun a workflow step and reset its downstream dependent steps.',
    static: true,
    inputs: {
        runId: {type: 'string', required: true},
        stepName: {type: 'string', required: true}
    },
    outputs: {execution: {type: 'json'}, steps: {type: 'json'}},
    exits: {json: value => value},
    fn: async function (inputs) {
        const run = AWorkflowExecution.find(inputs.runId);
        if (!run) throw new Error(`Workflow execution not found: ${inputs.runId}`);
        const steps = Object.values(run.steps || {});
        const selected = steps.find(step => (step.name || step._attributes?.name) === inputs.stepName);
        if (!selected) throw new Error(`Step not found: ${inputs.stepName}`);

        const definitions = new Map(steps.map(step => [step.name || step._attributes?.name, step.stepDefinition || {}]));
        const downstream = new Set([inputs.stepName]);
        let changed = true;
        while (changed) {
            changed = false;
            for (const [name, definition] of definitions.entries()) {
                const dependencies = definition.dependencyNames || definition.dependencies || definition.triggers || definition.waitFor || [];
                const values = Array.isArray(dependencies) ? dependencies : [dependencies];
                if (!downstream.has(name) && values.some(value => downstream.has(value))) {
                    downstream.add(name);
                    changed = true;
                }
            }
        }

        for (const step of steps) {
            const name = step.name || step._attributes?.name;
            if (!downstream.has(name)) continue;
            if (step.request && step.request._state === 'Open') {
                step.request._state = 'Cancelled';
                await step.request.save?.();
            }
            step.request = undefined;
            step.attempt = Number(step.attempt || 1) + 1;
            step.error = undefined;
            step.startedAt = null;
            step.completedAt = null;
            step.outputs = {};
            step._state = name === inputs.stepName ? 'Ready' : 'Pending';
            await step.save();
        }

        run.requests = Object.fromEntries(Object.entries(run.requests || {})
            .filter(([, request]) => !downstream.has(request.step?.name || request.step?._attributes?.name)));
        run.context = run.context || {};
        run.context.outputs = run.context.outputs || {};
        for (const name of downstream) {
            delete run.context.outputs[name];
            delete run.context[name];
        }
        for (const eventType of Object.keys(run.events || {})) {
            if (eventType.startsWith('workflow.step.') && eventType.endsWith('.completed')) {
                const name = eventType.slice('workflow.step.'.length, -'.completed'.length);
                if (downstream.has(name)) delete run.events[eventType];
            }
        }
        run.history = (run.history || []).filter(event => {
            const activity = event.activity || event.step || event.name;
            return !downstream.has(activity);
        });
        run._state = 'Running';
        await run.save();
        await run.executeReady();
        return {
            execution: {...(run._attributes || {}), id: run.id},
            steps: [...downstream]
        };
    }
};

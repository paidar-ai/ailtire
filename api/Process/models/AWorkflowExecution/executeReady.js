const path = require('path');
const fs = require('fs');
const {validateContract} = require('../../../../src/Process/contractValidator');

function activityLog(event) {
    // Activity progress is part of the public Ailtire event stream. Keep the
    // structured event separate from the human-readable logger so native
    // clients can subscribe through Ailtire comms without polling.
    if (global.AEvent?.emit) {
        global.AEvent.emit({event: event.type, data: event});
    }
    const logger = global.ailtire?.workflowLogger;
    const verbose = process.env.TAIC_WORKFLOW_DEBUG === '1';
    const compact = value => {
        const text = String(value || '').replace(/\s+/g, ' ').trim();
        return text.length > 360 ? `${text.slice(0, 357)}...` : text;
    };
    if (typeof logger === 'function') {
        logger(verbose ? event : {
            type: event.type,
            workflowExecutionId: event.workflowExecutionId,
            workflowId: event.workflowId,
            activity: event.activity,
            activityType: event.activityType,
            requestId: event.requestId,
            prompt: event.type === 'activity.waiting' ? compact(event.prompt) : undefined,
            error: event.error ? {message: event.error.message} : undefined
        });
        return;
    }
    if (global.ailtire?.workflowLogging === false) return;
    if (verbose) {
        console.log(`[workflow] ${JSON.stringify(event)}`);
        return;
    }
    if (event.type === 'activity.started') console.log(`[workflow] ▶ ${event.activity}`);
    else if (event.type === 'activity.completed') console.log(`[workflow] ✓ ${event.activity}`);
    else if (event.type === 'activity.skipped') console.log(`[workflow] ↷ ${event.activity} (skipped)`);
    else if (event.type === 'activity.waiting') console.log(`[workflow] ⏸ ${event.activity}: ${compact(event.prompt || 'human input required')}`);
    else if (event.type === 'activity.failed') console.error(`[workflow] ✗ ${event.activity}: ${compact(event.error?.message || 'failed')}`);
}

module.exports = {
    friendlyName: 'executeReady',
    description: 'Execute ready workflow steps and publish their completion events.',
    inputs: {},
    fn: async function (obj, inputs) {
        const completed = [];
        // Older executions persisted the step name only in _attributes. The
        // execution engine uses step.name for dependency routing and context
        // output keys, so normalize it before evaluating any ready step.
        for (const step of Object.values(obj.steps || {})) {
            if (!step.name) step.name = step._attributes?.name || step.stepDefinition?.name || String(step.id || '').split(':').pop();
        }
        const workflowInputs = {...(obj._attributes?.inputs || {})};
        const workflowDefinitionInputs = obj.definition?._attributes?.inputs || obj.definition?.inputs || {};
        for (const [name, inputDefinition] of Object.entries(workflowDefinitionInputs)) {
            if (workflowInputs[name] === undefined && inputDefinition?.default !== undefined) {
                workflowInputs[name] = inputDefinition.default;
            }
        }
        if (workflowInputs.installDailyTask === undefined) workflowInputs.installDailyTask = false;
        const resolve = value => {
            if (Array.isArray(value)) return value.map(resolve);
            if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolve(item)]));
            if (typeof value !== 'string') return value;
            const resolveExpression = expression => {
                const source = expression.split('.');
                const events = Object.fromEntries(Object.entries(obj.events || {}).map(([type, values]) => [type, values.at(-1)?.payload || {}]));
                let current;
                if (source[0] === 'workflow') {
                    current = {inputs: workflowInputs, execution: {id: obj.id}, context: obj._attributes?.context || {}};
                    source.shift();
                } else if (source[0] === 'event') {
                    current = Object.values(obj.events || {}).flat().at(-1)?.payload || {};
                    source.shift();
                } else if (source[0] === 'steps') {
                const stepValues = Array.isArray(obj.steps) ? obj.steps : Object.values(obj.steps || {});
                const stepOutputs = Object.fromEntries(stepValues
                    .filter(step => step?.name)
                    .map(step => [step.name, {outputs: step.outputs || step._attributes?.outputs || {}}]));
                const contextOutputs = obj._attributes?.context?.outputs || obj.context?.outputs || {};
                const eventOutputs = {};
                for (const values of Object.values(obj.events || {})) {
                    for (const event of (Array.isArray(values) ? values : [values])) {
                        const match = String(event?.type || '').match(/^workflow\.step\.(.+)\.completed$/);
                        const payload = event?.payload || event?.data?.payload;
                        if (match && payload) eventOutputs[match[1]] = {outputs: payload};
                    }
                }
                current = Object.fromEntries(Object.entries({
                    ...stepOutputs,
                    ...Object.fromEntries(Object.entries(contextOutputs).map(([name, outputs]) => [name, {outputs}])),
                    ...eventOutputs
                }));
                source.shift();
                } else {
                    current = {inputs: workflowInputs, context: obj._attributes?.context || {}, events};
                }
                for (const part of source) current = current?.[part];
                return current;
            };
            const exactExpression = value.match(/^\$\{(.+)\}$/)?.[1] || (value.startsWith('$') ? value.slice(1) : null);
            if (exactExpression) return resolveExpression(exactExpression);
            if (value.includes('${')) return value.replace(/\$\{([^}]+)\}/g, (_, expression) => String(resolveExpression(expression) ?? ''));
            return value;
        };
        let failed = false;
        for (const step of Object.values(obj.steps || {})) {
            const stepState = step._state || step.state;
            if (stepState !== 'Ready') continue;
            const definition = step.stepDefinition || {};
            try {
                const inputDefinition = definition.inputs || {};
                const inputs = Object.fromEntries(Object.entries(inputDefinition)
                    .map(([name, value]) => [name, resolve(value)])
                    .filter(([, value]) => value !== undefined));
                if (definition.skipWhen && resolve(definition.skipWhen) === true) {
                    step.outputs = inputs;
                    step.skip();
                    step.completedAt = new Date().toISOString();
                    obj.context = obj.context || {};
                    obj.context.outputs = obj.context.outputs || {};
                    obj.context.outputs[step.name] = step.outputs;
                    obj.context[step.name] = step.outputs;
                    activityLog({type: 'activity.skipped', workflowExecutionId: obj.id, workflowId: obj.workflowId, activity: step.name});
                    const eventType = `workflow.step.${step.name}.completed`;
                    const completionEvent = {id: `${obj.id}:${eventType}:${step.attempt || 1}`, type: eventType, correlationId: obj.correlationId, payload: step.outputs};
                    AEvent.emit({event: eventType, data: completionEvent});
                    if (global.AWorkflowExecution?.routeEvent) await global.AWorkflowExecution.routeEvent({event: completionEvent});
                    completed.push(step.name);
                    continue;
                }
                step.execute();
                step.startedAt = new Date().toISOString();
                activityLog({
                    type: 'activity.started',
                    workflowExecutionId: obj.id,
                    workflowId: obj.workflowId,
                    activity: step.name,
                    activityType: definition.type || 'task'
                });
                if (definition.type === 'human' || definition.humanRequest || definition.AHumanRequest) {
                    if (!global.AHumanRequest) throw new Error('AHumanRequest is not available');
                    const requestId = `${obj.id}:${step.name}:${Date.now()}`;
                    const request = new global.AHumanRequest({id: requestId});
                    const inputValues = obj._attributes?.inputs || {};
                    const contextValues = obj._attributes?.context || {};
                    const configuredRoot = inputValues.workspaceRoot || contextValues.workspaceRoot;
                    const stateRoot = typeof configuredRoot === 'string' && configuredRoot.trim()
                        ? configuredRoot
                        : process.cwd();
                    const requestDirectory = request.id.replace(/[<>:"/\\|?*]/g, '_');
                    request.baseDir = path.join(path.resolve(stateRoot), '.taic', 'tasks', requestDirectory);
                    fs.mkdirSync(request.baseDir, {recursive: true});
                    request.prompt = resolve(definition.humanRequest?.prompt || definition.description || `Complete ${step.name}`);
                    request.form = resolve(definition.humanRequest?.form || definition.inputs || {});
                    request.assignee = resolve(definition.humanRequest?.assignee);
                    request.requestedAt = new Date().toISOString();
                    request.workflow = obj;
                    request.step = step;
                    request.state = 'Open';
                    step.request = request;
                    step.wait();
                    obj.wait();
                    if (!obj.requests) obj.requests = {};
                    obj.requests[request.id] = request;
                    fs.writeFileSync(path.join(request.baseDir, 'task.json'), JSON.stringify({
                        id: request.id,
                        prompt: request.prompt,
                        form: request.form,
                        assignee: request.assignee,
                        requestedAt: request.requestedAt,
                        workflowExecutionId: obj.id,
                        step: step.name,
                        state: 'Open'
                    }, null, 2));
                    await request.save();
                    activityLog({
                        type: 'activity.waiting',
                        workflowExecutionId: obj.id,
                        workflowId: obj.workflowId,
                        activity: step.name,
                        requestId: request.id,
                        prompt: request.prompt
                    });
                    // A human step deliberately suspends this execution pass.
                    // Do not allow later sequential steps to run before the
                    // human response resumes the workflow.
                    break;
                }
                let result;
                if (definition.type === 'agent') {
                    let runner = global.AAgentRunner || global.ailtire?.agentRunner;
                    if (!runner && global.ailtire?.ai) {
                        const AAgentRunner = require('../../../../src/AI/AAgentRunner');
                        runner = new AAgentRunner();
                        global.ailtire.agentRunner = runner;
                    }
                    if (!runner) throw new Error(`No AAgentRunner configured for activity ${step.name}`);
                    const context = {
                        workflow: obj,
                        step,
                        activity: definition,
                        correlationId: obj.correlationId,
                        inputs,
                        values: obj.context || {},
                        event: Object.values(obj.events || {}).flat().at(-1)
                    };
                    const workflowTools = obj.definition?.tools || obj.workflow?.tools || [];
                    const protectedContext = obj.agentExecutionContext || definition.agent?.protectedAgentContext || step.agentExecutionContext;
                    if (protectedContext?.verified === true) {
                        Object.assign(context, {
                            protected: true,
                            principalId: protectedContext.principalId,
                            actionId: protectedContext.actionId,
                            runnerProfile: protectedContext.runnerProfile,
                            workflowTools: protectedContext.workflowTools || workflowTools,
                            approval: protectedContext.approval,
                            verifyApproval: protectedContext.verifyApproval,
                            now: protectedContext.now
                        });
                    }
                    const declaredTools = definition.agent?.tools || definition.tools || [];
                    context.toolCatalog = workflowTools;
                    context.allowedTools = declaredTools.length
                        ? declaredTools
                        : workflowTools.map(tool => typeof tool === 'string' ? tool : tool.name).filter(Boolean);
                    result = typeof runner === 'function'
                        ? await runner(definition.agent || definition.ref, inputs, context)
                        : await runner.run(definition.agent || definition.ref, inputs, context);
                } else {
                    result = definition.ref ? await AService.call({actionName: definition.ref.toLowerCase(), opts: inputs}) : {};
                }
                step.outputs = result?.outputs || result || {};
                validateContract(definition.outputs, step.outputs, `workflow.outputs.${step.name}`);
                obj.context = obj.context || {};
                obj.context.outputs = obj.context.outputs || {};
                obj.context.outputs[step.name] = step.outputs;
                obj.context[step.name] = step.outputs;
                obj.context.history = obj.context.history || [];
                obj.context.history.push({
                    type: 'activity.completed',
                    activity: step.name,
                    outputs: step.outputs,
                    timestamp: new Date().toISOString()
                });
                obj.history = obj.history || [];
                obj.history.push({
                    type: 'activity.completed',
                    activity: step.name,
                    timestamp: new Date().toISOString()
                });
                activityLog({
                    type: 'activity.completed',
                    workflowExecutionId: obj.id,
                    workflowId: obj.workflowId,
                    activity: step.name,
                    outputs: step.outputs
                });
                if (definition.lifecycle?.mode === 'presistent') {
                    step.wait();
                } else {
                    step.complete();
                }
                const completedState = step._state || step.state;
                step.completedAt = completedState === 'Completed' ? new Date().toISOString() : undefined;
                if (completedState === 'Completed') {
                    const declaredEvents = Array.isArray(definition.emits)
                        ? definition.emits
                        : Object.keys(definition.emits || {});
                    for (const eventType of declaredEvents) {
                        AEvent.emit({
                            event: eventType, data: {
                                type: eventType,
                                correlationId: obj.correlationId,
                                payload: step.outputs
                            }
                        });
                    }
                    const eventType = `workflow.step.${step.name}.completed`;
                    const completionEvent = {
                        id: `${obj.id}:${eventType}:${step.attempt || 1}`,
                        type: eventType,
                        correlationId: obj.correlationId,
                        payload: step.outputs
                    };
                    let repeated = false;
                    if (definition.repeatWhen && resolve(definition.repeatWhen) === true) {
                        repeated = true;
                        obj.context = obj.context || {};
                        obj.context.repeatCounts = obj.context.repeatCounts || {};
                        obj.context.repeatCounts[step.name] = (obj.context.repeatCounts[step.name] || 0) + 1;
                        if (obj.context.repeatCounts[step.name] > 50) throw new Error(`Workflow repeat limit exceeded for ${step.name}`);
                        const repeatNames = Array.isArray(definition.repeatSteps) && definition.repeatSteps.length
                            ? definition.repeatSteps
                            : [step.name];
                        const workflowEvents = obj._attributes.events || {};
                        for (const repeatName of repeatNames) {
                            const repeatStep = obj.steps[repeatName];
                            if (repeatStep) {
                                repeatStep._state = 'Pending';
                                repeatStep.completedAt = undefined;
                                repeatStep.error = undefined;
                                repeatStep.request = undefined;
                            }
                            for (const eventName of Object.keys(workflowEvents)) {
                                if (eventName === `workflow.step.${repeatName}.completed`) delete workflowEvents[eventName];
                            }
                        }
                    }
                    AEvent.emit({
                        event: eventType,
                        data: completionEvent
                    });
                    // Route locally as well as publishing externally. This keeps
                    // sequential workflows deterministic when the Kafka consumer
                    // is asynchronous or unavailable, while the event id makes
                    // dispatcher delivery idempotent.
                    if (global.AWorkflowExecution?.routeEvent) {
                        if (process.env.TAIC_WORKFLOW_DEBUG === '1') {
                            console.error(`[ailtire-workflow-debug] ${JSON.stringify({event: 'completion.route.local.start', executionId: obj.id, activity: step.name, completionType: eventType})}`);
                        }
                        await global.AWorkflowExecution.routeEvent({event: completionEvent});
                        if (process.env.TAIC_WORKFLOW_DEBUG === '1') {
                            console.error(`[ailtire-workflow-debug] ${JSON.stringify({event: 'completion.route.local.complete', executionId: obj.id, activity: step.name})}`);
                        }
                    }
                    completed.push(step.name);
                    if (repeated) break;
                }
            } catch (error) {
                step.error = {message: error.message, stack: error.stack};
                activityLog({
                    type: 'activity.failed',
                    workflowExecutionId: obj.id,
                    workflowId: obj.workflowId,
                    activity: step.name,
                    error: {message: error.message}
                });
                if (global.AEvent?.emit) {
                    global.AEvent.emit({event: 'workflow.failed', data: {
                        type: 'workflow.failed',
                        workflowExecutionId: obj.id,
                        workflowId: obj.workflowId,
                        activity: step.name,
                        state: obj._state || obj.state,
                        error: {message: error.message, stack: error.stack}
                    }});
                }
                step.fail();
                obj.fail();
                if (global.AFileSystemWatcher?.stop) {
                    global.AFileSystemWatcher.stop({correlationId: obj.correlationId});
                }
                if (typeof global.ailtire?.workflowStateWriter === 'function') {
                    await global.ailtire.workflowStateWriter(obj);
                }
                // The failure is persisted and published above. Do not rethrow
                // from the runner service as an unhandled rejection can stop
                // the process before subscribers receive the terminal event.
                failed = true;
                break;
            }
        }
        const steps = Object.values(obj.steps || {});
        if (!failed && steps.length && steps.every(step => ['Completed', 'Skipped'].includes(step._state || step.state))) {
            obj.completed();
            // The generated lifecycle helper does not reliably update the
            // in-memory state before this runner emits its terminal event.
            // Set the modeled state explicitly so persistence, subscribers,
            // and resume checks all observe the same terminal state.
            obj._state = 'Completed';
            await obj.save();
            if (typeof global.ailtire?.workflowStateWriter === 'function') {
                await global.ailtire.workflowStateWriter(obj);
            }
            if (global.AEvent?.emit) {
                global.AEvent.emit({event: 'workflow.completed', data: {
                    type: 'workflow.completed',
                    workflowExecutionId: obj.id,
                    workflowId: obj.workflowId,
                    state: 'Completed'
                }});
            }
            if (global.AFileSystemWatcher?.stop) {
                global.AFileSystemWatcher.stop({correlationId: obj.correlationId});
            }
        }
        await obj.save();
        if (typeof global.ailtire?.workflowStateWriter === 'function') {
            await global.ailtire.workflowStateWriter(obj);
        }
        return {completed};
    }
};

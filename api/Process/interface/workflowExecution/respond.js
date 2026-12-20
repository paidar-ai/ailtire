const fs = require('fs');
const path = require('path');

module.exports = {
    friendlyName: 'AWorkflowExecution/respond',
    description: 'Submit a human response and release the waiting workflow step.',
    static: true,
    inputs: {
        requestId: {type: 'string', required: true},
        values: {type: 'json', required: true},
        responder: {type: 'string'}
    },
    outputs: {response: {type: 'json'}},
    exits: {json: obj => obj},
    fn: async function (inputs) {
        let request = AHumanRequest.find(inputs.requestId);
        if (!request) {
            const workspaceRoot = process.env.AILTIRE_WORKSPACE_ROOT || process.env.TAIC_WORKSPACE_ROOT || process.cwd();
            const tasksRoot = path.join(workspaceRoot, '.taic', 'tasks');
            if (fs.existsSync(tasksRoot)) {
                for (const directory of fs.readdirSync(tasksRoot, {withFileTypes: true})) {
                    if (!directory.isDirectory()) continue;
                    const taskFile = path.join(tasksRoot, directory.name, 'task.json');
                    try {
                        const task = JSON.parse(fs.readFileSync(taskFile, 'utf8'));
                        if (task.id !== inputs.requestId) continue;
                        request = new AHumanRequest({id: task.id});
                        Object.assign(request, task);
                        request.baseDir = path.dirname(taskFile);
                        request.workflow = AWorkflowExecution.find(task.workflowExecutionId);
                        request.step = request.workflow?.steps?.[task.step];
                        break;
                    } catch (_) { /* ignore incomplete task files */ }
                }
            }
        }
        if (!request) throw new Error(`Human request not found: ${inputs.requestId}`);
        if (request._state !== 'Open') {
            const taskFile = request.baseDir ? path.join(request.baseDir, 'task.json') : null;
            let durableState;
            try {
                durableState = taskFile && fs.existsSync(taskFile)
                    ? JSON.parse(fs.readFileSync(taskFile, 'utf8')).state
                    : undefined;
            } catch (_) {
                durableState = undefined;
            }
            if (durableState === 'Open') request._state = 'Open';
            else throw new Error(`Human request is not open: ${inputs.requestId}`);
        }
        const response = new AHumanResponse({id: `${inputs.requestId}:response`});
        response.values = inputs.values;
        response.responder = inputs.responder;
        response.respondedAt = new Date().toISOString();
        response.request = request;
        request.response = response;
        request.respondedAt = response.respondedAt;
        request._state = 'Completed';
        const step = request.step;
        const workflow = request.workflow;
        if (step) {
            if (!step.name) step.name = step._attributes?.name || step.stepDefinition?.name || request.stepName;
            // Expose submitted form fields directly as step outputs. Task inputs
            // commonly resolve values as `${steps.<humanStep>.outputs.field}`;
            // nesting the response only under `human` makes those expressions
            // resolve to undefined and silently triggers downstream defaults.
            step.outputs = {...(step.outputs || {}), ...(inputs.values || {}), human: inputs.values};
            workflow.context = workflow.context || {};
            workflow.context.outputs = workflow.context.outputs || {};
            workflow.context.outputs[step.name] = step.outputs;
            workflow.context[step.name] = step.outputs;
            workflow.context.history = workflow.context.history || [];
            workflow.context.history.push({
                type: 'activity.completed',
                activity: step.name,
                outputs: step.outputs,
                timestamp: response.respondedAt
            });
            workflow.history = workflow.history || [];
            workflow.history.push({
                type: 'activity.completed',
                activity: step.name,
                timestamp: response.respondedAt
            });
            // A human response completes the gate. Marking it Ready causes
            // executeReady() to create the same approval request again.
            step.complete();
            step.completedAt = response.respondedAt;
            await step.save();
            AEvent.emit({
                event: `workflow.step.${step.name}.completed`,
                data: {
                    type: `workflow.step.${step.name}.completed`,
                    correlationId: workflow?.correlationId,
                    payload: step.outputs
                }
            });
        }
        if (workflow) {
            workflow._state = 'Running';
            await workflow.save();
            if (workflow.executeReady) await workflow.executeReady();
        }
        await response.save();
        await request.save();
        if (request.baseDir) {
            fs.writeFileSync(path.join(request.baseDir, 'response.json'), JSON.stringify({
                requestId: request.id,
                values: inputs.values,
                responder: inputs.responder,
                respondedAt: response.respondedAt,
                state: 'Completed'
            }, null, 2));
            fs.writeFileSync(path.join(request.baseDir, 'task.json'), JSON.stringify({
                id: request.id,
                prompt: request.prompt,
                form: request.form,
                assignee: request.assignee,
                requestedAt: request.requestedAt,
                respondedAt: request.respondedAt,
                workflowExecutionId: workflow?.id,
                step: step?.name,
                state: 'Completed'
            }, null, 2));
        }
        if (typeof global.ailtire?.workflowStateWriter === 'function' && workflow) {
            await global.ailtire.workflowStateWriter(workflow);
        }
        return {response: {...(response._attributes || {}), id: response.id}};
    }
};

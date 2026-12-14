const fs = require('fs');
const path = require('path');

module.exports = {
    friendlyName: 'workflowExecution/requests',
    description: 'List open human requests.',
    static: true,
    inputs: {},
    outputs: {requests: {type: 'json'}},
    exits: {json: obj => obj},
    fn: async function () {
        const loaded = await AHumanRequest.instances();
        let requests = Array.isArray(loaded) ? loaded : Object.values(loaded || {});
        let openRequests = requests.filter(item => item._state === 'Open' || item.state === 'Open');
        // A workflow execution owns its request association. During an
        // in-process launcher run the request may be visible there before
        // the global AHumanRequest collection has been rehydrated.
        if (!openRequests.length && global.AWorkflowExecution) {
            const executions = await AWorkflowExecution.instances();
            for (const execution of (Array.isArray(executions) ? executions : Object.values(executions || {}))) {
                const associated = execution.requests || {};
                requests = requests.concat(Object.values(associated));
                for (const step of Object.values(execution.steps || {})) {
                    if (step.request && !requests.includes(step.request)) requests.push(step.request);
                }
            }
            openRequests = requests.filter(item => item._state === 'Open' || item.state === 'Open');
        }
        // Last-resort durable view for a launcher process that has not
        // rehydrated its model collections yet. AHumanRequest writes these
        // task records before waiting for a human response.
        if (!openRequests.length) {
            const workspaceRoot = process.env.AILTIRE_WORKSPACE_ROOT || process.env.TAIC_WORKSPACE_ROOT || process.cwd();
            const tasksRoot = path.join(workspaceRoot, '.taic', 'tasks');
            if (fs.existsSync(tasksRoot)) {
                for (const directory of fs.readdirSync(tasksRoot, {withFileTypes: true})) {
                    if (!directory.isDirectory()) continue;
                    const file = path.join(tasksRoot, directory.name, 'task.json');
                    try {
                        const task = JSON.parse(fs.readFileSync(file, 'utf8'));
                        if (task.state === 'Open') requests.push(task);
                    } catch (_) { /* ignore incomplete task files */ }
                }
            }
            openRequests = requests.filter(item => item._state === 'Open' || item.state === 'Open');
        }
        return {
            requests: openRequests.map(item => {
                const attributes = item._attributes || {};
                return {
                    ...attributes,
                    id: item.id || attributes.id,
                    prompt: item.prompt || attributes.prompt || item.instructions || attributes.instructions || item.description || attributes.description,
                    form: item.form || attributes.form || {},
                    step: item.step?.name || item.step || attributes.step,
                    state: item.state || item._state || attributes.state,
                    workflowExecutionId: item.workflow?.id || item.workflowExecutionId || item.workflow?._attributes?.id || attributes.workflowExecutionId
                };
            })
        };
    }
};

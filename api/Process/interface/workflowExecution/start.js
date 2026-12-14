module.exports = {
    friendlyName: 'AWorkflowExecution/start', static: true,
    inputs: {
        workflowId: {type: 'string', required: false},
        workflowName: {type: 'string', required: false},
        workflowVersion: {type: 'string', required: false},
        inputs: {type: 'json'},
        correlationId: {type: 'string'},
        causationId: {type: 'string'},
        idempotencyKey: {type: 'string'},
        event: {type: 'json'},
        trigger: {type: 'json'},
        runId: {type: 'string'},
        rootPath: {type: 'string'},
        target: {type: 'json'}
    },
    outputs: {execution: {type: 'json'}}, exits: {json: obj => obj},
    fn: async function (inputs) { return require('../../models/AWorkflowExecution/startRun').startRun(inputs); }
};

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
        return require('../AWorkflowExecution/startRun').startAgentRun(inputs);
    }
};

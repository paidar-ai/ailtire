module.exports = {
    friendlyName: 'agent/executions',
    description: 'List workflow executions created for an agent.',
    static: true,
    inputs: {agentId: {type: 'string', required: false}, state: {type: 'string', required: false}},
    outputs: {executions: {type: 'json'}},
    exits: {json: obj => obj},
    fn: async function (inputs) {
        const loaded = await AWorkflowExecution.instances();
        const runs = Array.isArray(loaded) ? loaded : Object.values(loaded || {});
        return {executions: (Array.isArray(runs) ? runs : Object.values(runs || {}))
            .filter(run => run.executionKind === 'agent')
            .filter(run => !inputs.agentId || run.agentId === inputs.agentId)
            .filter(run => !inputs.state || run._state === inputs.state)
            .map(run => ({...(run._attributes || {}), id: run.id, state: run._state}))};
    }
};

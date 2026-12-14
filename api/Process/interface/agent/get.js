module.exports = {
    friendlyName: 'agent/get',
    description: 'Get an agent definition.',
    static: true,
    inputs: {id: {type: 'string', required: true}},
    outputs: {agent: {type: 'json'}},
    exits: {json: obj => obj},
    fn: async function (inputs) {
        const agent = AAgent.find(inputs.id) || AAgent.find({name: inputs.id});
        if (!agent) throw new Error(`Agent not found: ${inputs.id}`);
        return {agent: {...(agent._attributes || {}), id: agent.id}};
    }
};

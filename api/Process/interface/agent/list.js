module.exports = {
    friendlyName: 'agent/list',
    description: 'List registered agent definitions.',
    static: true,
    inputs: {},
    outputs: {agents: {type: 'json'}},
    exits: {json: obj => obj},
    fn: async function () {
        const agents = await AAgent.instances();
        return {agents: (Array.isArray(agents) ? agents : Object.values(agents || {})).map(agent => ({...(agent._attributes || {}), id: agent.id}))};
    }
};

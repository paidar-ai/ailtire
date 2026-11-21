class AAgent {
    static definition = {
        name: 'AAgent',
        extends: 'AExecutable',
        description: 'An event-activatable agent that decides how to use tools on behalf of an identity.',
        attributes: {
            name: {
                type: 'string',
                description: 'Name of the agent',
            },
            description: {
                type: 'string',
                description: 'Description of the agent',
            },
            status: {
                type: 'string',
                description: 'Operational status of the agent',
            },
            inputs: {type: 'json', description: 'Input contract for an agent activation.'},
            outputs: {type: 'json', description: 'Output contract produced by an agent activation.'},
            triggers: {type: 'json', description: 'Event trigger definitions that activate this agent.'},
            emits: {type: 'json', description: 'Events emitted after a successful agent activation.'},
            capabilities: {type: 'json', description: 'Capabilities the agent may use while deciding.'},
            policy: {type: 'json', description: 'Authorization, approval, retry, and runtime policy.'},
            enabled: {type: 'boolean', description: 'Whether event activation is enabled.'}
        },
        associations: {
            identity: {
                type: 'AIdentity',
                cardinality: 1,
                composition: false,
                owner: false,
                description: 'Identity the agent represents',
            },
            tool: {
                type: 'ATool',
                cardinality: 1,
                composition: false,
                owner: false,
                description: 'Tool the agent uses to act',
            },
            tools: {
                type: 'ATool',
                cardinality: 'n',
                composition: false,
                owner: false,
                description: 'Tools available to the agent.',
            }
        }
    }
}

module.exports = AAgent;

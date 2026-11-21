class ATool {
    static definition = {
        name: 'ATool',
        extends: 'AExecutable',
        description: 'Defines an executable tool that performs specific actions in workflows.',
        attributes: {
            name: {
                type: 'string',
                description: 'The name of the tool',
            },
            description: {
                type: 'string',
                description: 'Overview of what the tool does',
            },
            inputs: {
                type: 'json',
                description: 'Parameters required for the operation of the tool',
            },
            outputs: {
                type: 'json',
                description: 'Expected outputs from the tool execution',
            },
            capabilities: {type: 'json', description: 'Capabilities exposed by this tool.'},
            policy: {type: 'json', description: 'Execution and authorization policy for this tool.'},
            fn: {
                type: 'function',
                description: 'Function to execute the tool’s operation',
            },
        },
        associations: {
            toolbox: {
                type: 'AToolBox',
                cardinality: 'n',
                description: 'A list of toolboxes that the tools can be a part of',
            },
        },
    }
}

module.exports = ATool;

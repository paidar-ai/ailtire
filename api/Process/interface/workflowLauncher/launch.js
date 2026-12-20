const launcher = require('../../WorkflowLauncher');

module.exports = {
    friendlyName: 'Generic Workflow Launcher/launch',
    description: 'Launch a workflow for a directory without workspace-specific semantics.',
    static: true,
    inputs: {
        workflow: {type: 'json', required: true},
        directory: {type: 'string', required: true},
        target: {type: 'json', required: false},
        inputs: {type: 'json'},
        trigger: {type: 'json'},
        executionId: {type: 'string'},
        mode: {type: 'string'},
        keepRunnerAlive: {type: 'boolean'},
        runnerImage: {type: 'string'},
        profileId: {type: 'string'},
        serviceName: {type: 'string'},
        workspaceMapping: {type: 'json'},
        environment: {type: 'json'}
    },
    exits: {success: result => result, json: result => result},
    fn: async function (inputs) { return launcher.launch(inputs); }
};

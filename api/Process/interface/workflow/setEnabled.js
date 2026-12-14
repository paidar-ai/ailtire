const workflowPolicy = require('../../../../src/Process/workflowPolicy');
const workflowAuthority = require('../../../../src/Process/workflowAuthority');

module.exports = {
    friendlyName: 'workflow/setEnabled',
    description: 'Enable or disable new executions of a workflow for a workspace root.',
    static: true,
    inputs: {
        rootPath: {type: 'string', required: true},
        workflowId: {type: 'string', required: true},
        enabled: {type: 'boolean', required: true}
    },
    outputs: {policy: {type: 'json'}},
    exits: {json: value => value},
    fn: async function (inputs) {
        workflowAuthority.assertOwner('change workflow policies');
        return {policy: await workflowPolicy.setEnabled(inputs.rootPath, inputs.workflowId, inputs.enabled)};
    }
};

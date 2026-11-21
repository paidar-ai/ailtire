const action = require('../../models/AWorkflowExecution/routeEvent');

module.exports = {
    ...action,
    friendlyName: 'workflow/routeEvent',
    description: 'Route an event to active workflow executions and start matching workflow definitions.'
};

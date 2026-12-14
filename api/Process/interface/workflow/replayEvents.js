const eventStore = require('../../../../src/Process/workflowEventStore');

module.exports = {
    friendlyName: 'workflow/replayEvents',
    description: 'Replay pending or failed workflow events from the durable outbox.',
    static: true,
    inputs: {rootPath: {type: 'string', required: false}, limit: {type: 'number', required: false}},
    outputs: {processed: {type: 'array'}, failed: {type: 'array'}},
    exits: {json: obj => obj},
    fn: async function (inputs) {
        const rootPath = inputs.rootPath || global.ailtire?.baseDir || process.cwd();
        const records = (await eventStore.pending(rootPath)).slice(0, inputs.limit || 100);
        const processed = [];
        const failed = [];
        for (const record of records) {
            try {
                const result = await AWorkflowExecution.routeEvent({event: record}, {event: 'workflow.event.replayed'});
                await eventStore.update(record, rootPath, {status: 'completed', completedAt: new Date().toISOString(), attempts: (record.attempts || 0) + 1, result});
                processed.push(record.id);
            } catch (error) {
                await eventStore.update(record, rootPath, {status: 'failed', attempts: (record.attempts || 0) + 1, error: {message: error.message}});
                failed.push({id: record.id, error: error.message});
            }
        }
        return {processed, failed};
    }
};

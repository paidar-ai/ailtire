class AAgentExecution {
    static definition = {
        name: 'AAgentExecution',
        description: 'Durable execution record for an event-activated agent.',
        attributes: {
            agentId: {type: 'string', required: true},
            correlationId: {type: 'string'},
            causationId: {type: 'string'},
            idempotencyKey: {type: 'string'},
            trigger: {type: 'json'},
            inputs: {type: 'json'},
            outputs: {type: 'json'},
            error: {type: 'json'},
            startedAt: {type: 'string'},
            completedAt: {type: 'string'}
        },
        associations: {
            agent: {type: 'AAgent', cardinality: 1, owner: false, composition: false}
        },
        statenet: {
            Init: {events: {start: {Running: {}}, fail: {Failed: {}}}},
            Running: {events: {complete: {Completed: {}}, fail: {Failed: {}}}},
            Completed: {}, Failed: {}
        }
    };
}

module.exports = AAgentExecution;

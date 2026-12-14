module.exports = {
    friendlyName: 'record',
    description: 'Record an event received by a workflow execution.',
    inputs: {event: {type: 'json', required: true}},
    fn: function (inputs) {
        let event = inputs;
        for (let index = 0; index < 4; index += 1) {
            if (typeof event === 'string') {
                try {
                    event = JSON.parse(event);
                } catch {
                    event = {};
                }
            }
            if (!event || typeof event !== 'object') {
                event = {};
                break;
            }
            if (event.type || event.eventType) break;
            if (event.event && typeof event.event === 'object') {
                event = event.event;
                continue;
            }
            if (event.data && typeof event.data === 'object') {
                event = event.data;
                continue;
            }
            break;
        }
        if (!event.type) throw new Error('Workflow events require a type');
        this.events = this.events || {};
        if (!this.events[event.type]) this.events[event.type] = [];
        const recorded = {
            id: event.id || `${event.type}:${Date.now()}`,
            type: event.type,
            timestamp: event.timestamp || new Date().toISOString(),
            correlationId: event.correlationId,
            payload: event.payload || {}
        };
        this.events[event.type].push(recorded);
        return recorded;
    }
};

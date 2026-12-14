const AClass = require("../../../../src/Server/AClass");
const Action = require("../../../../src/Server/Action");
const funcHandler = require("../../../../src/Proxy/MethodProxy");
const eventStore = require("../../../../src/Process/workflowEventStore");
module.exports = {
    friendlyName: 'emit',
    description: 'Description of the method',
    static: true, // True is for Class methods. False is for object based.
    inputs: {
        "event": {
            "type": "string",
            "description": "The Event to emit",
            "required": true
        },
        "data": {
            "type": "json",
            "description": "The data to send with the event",
            "required": false
        },
    },
    outputs: {
            "type": "AEvent",
            "description": "An AEvent is created and returned",
    },
    exits: {
        json: (obj) => {
            return obj;
        },
    },

    fn: function (inputs, env) {
        let { event, data } = inputs;
        try {
            const nevent = event.toLowerCase();
            let sdata = data.toJSON;
            if (!sdata) {
                if (data.hasOwnProperty('obj')) {
                    sdata = data.obj.toJSON;
                }
            }
            sdata = sdata || data;
            try {
                sdata = _toJSON(sdata);
            } catch (e) {
                console.error("Problem converting event message to JSON", e);
            }
            if (global.ailtire?.comms?.services) {
                for (let i in global.ailtire.comms?.services) {
                    let commsService = global.ailtire.comms.services[i];
                    commsService.publish(nevent, sdata);
                }
            }
            // Workflow routing is a first-class Ailtire concern. Keep it on the
            // normalized event path so external events and internal completion
            // events can both start or advance workflow executions.
            const internalWorkflowStateEvent = /^a(?:step|workflow)execution\./i.test(nevent)
                || /^workflow\.runner\./i.test(nevent);
            if (global.AWorkflowExecution?.routeEvent && nevent !== 'workflow.event.routed' && !internalWorkflowStateEvent) {
                global.ailtire = global.ailtire || {};
                const eventId = sdata?.id || sdata?.deliveryId || `${nevent}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
                const routedEvent = {event: {
                    type: nevent,
                    payload: sdata?.payload === undefined ? sdata : sdata.payload,
                    correlationId: sdata?.correlationId,
                    id: eventId
                }};
                const queue = global.ailtire.workflowEventQueue || Promise.resolve();
                global.ailtire.workflowEventQueue = queue
                    .then(async () => {
                        const rootPath = sdata?.rootPath || sdata?.payload?.rootPath || global.ailtire.baseDir;
                        const queued = await eventStore.enqueue({...routedEvent.event, rootPath, createdAt: new Date().toISOString()}, rootPath);
                        if (queued.duplicate) return queued.record;
                        if (global.ailtire.eventDispatcher?.publish) {
                            await global.ailtire.eventDispatcher.publish({...routedEvent.event, rootPath});
                            return queued.record;
                        }
                        const routed = await global.AWorkflowExecution.routeEvent(routedEvent, {event: 'workflow.event.routed'});
                        await eventStore.update(queued.record, rootPath, {status: 'completed', completedAt: new Date().toISOString(), result: routed});
                        return routed;
                    })
                    .catch(error => {
                        const rootPath = sdata?.rootPath || sdata?.payload?.rootPath || global.ailtire.baseDir;
                        eventStore.enqueue({...routedEvent.event, createdAt: new Date().toISOString()}, rootPath)
                            .then(queued => eventStore.update(queued.record, rootPath, {status: 'failed', attempts: (queued.record.attempts || 0) + 1, error: {message: error.message}}))
                            .catch(() => {});
                        global.ailtire.workflowEventFailures = global.ailtire.workflowEventFailures || [];
                        global.ailtire.workflowEventFailures.push({event: nevent, id: eventId, error: error.message, timestamp: new Date().toISOString()});
                        console.error(`Unable to route workflow event ${nevent}:`, error.message);
                        if (process.env.TAIC_WORKFLOW_DEBUG === '1') console.error(error.stack);
                    });
            }
            // Check to see if the current server handles this event.
            // If it does then call the Call the handlers defined.
            // This allows for a server to have events handled.
            if (global.handlers?.hasOwnProperty(nevent)) {
                callActions(nevent, data);
            }
        } catch (e) {
            console.log("Error on Event Emit:", e);
        }
    }
};

const callActions = async (event, data) => {
    // This is first class object assigned to a class.
    if (data?.obj && data.obj.hasOwnProperty('definition') && data.obj.hasOwnProperty('_attributes')) {
        let cls = AClass.getClass({name:{name: data.obj.definition.name}});
        data.obj = await cls.findDeep(data.obj._attributes.id);
    }
    // Ok now call the handlers.
    for (let i in global.handlers[event].handlers) {

        let handler = global.handlers[event].handlers[i];
        if (handler.hasOwnProperty('action')) {
            let action = Action.find(handler.action);
            if (action) {
                let convertedData = data;
                if (handler.hasOwnProperty('fn')) {
                    convertedData = handler.fn(data);
                }
                funcHandler.run(action, convertedData, event);
            } else {
                console.error("Action not found, for event!", handler)
            }
        } else {
            handler.fn(data, event);
        }
    }
}
const sanitizeString = (input) => input.replace(/"/g, ``).replace(/'/g, ``);
function _toJSON(obj) {
    let cache = new Set();

    function clone(obj) {
        // if it is a primitive or function, return as is
        if (obj === null || typeof obj !== 'object') {
            if (typeof obj === 'string') {
                return sanitizeString(obj);
            } else {
                return obj;
            }
        }
        // if circular detected, return undefined
        if (cache.has(obj)) {
            return undefined;
        }
        cache.add(obj);
        // handle Array
        if (Array.isArray(obj)) {
            let newArray = [];
            for (let value of obj) {
                newArray.push(clone(value));
            }
            return newArray;
        }
        // handle generic object
        let newObj = {};
        for (let key in obj) {
            newObj[key] = clone(obj[key]);
        }
        return newObj;
    }

    return clone(obj);
}

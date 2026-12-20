'use strict';

const NAME = /^[a-zA-Z][a-zA-Z0-9_.:/-]{0,127}$/;
const SECRET_KEY = /(secret|token|password|credential|authorization|api[-_]?key|private[-_]?key)/i;

function deny(message) { throw new Error(`Protected agent tool denied: ${message}`); }
function list(value) { return Array.isArray(value) ? value : null; }
function names(value) { return list(value)?.map(item => typeof item === 'string' ? item : item?.name).filter(Boolean) || []; }

function intersectToolNames({requested, runner, workflow, agent, protectedExecution = false} = {}) {
    const requestedNames = names(requested);
    if (!protectedExecution) return requestedNames;
    const allowlists = [runner, workflow, agent];
    if (allowlists.some(value => !Array.isArray(value))) return [];
    const sets = allowlists.map(value => new Set(names(value)));
    return requestedNames.filter(name => sets.every(set => set.has(name)));
}

function schemaForTool(tool) {
    const raw = tool?.inputs || tool?.inputSchema || {};
    return raw.type ? raw : {type: 'object', properties: raw, additionalProperties: false};
}

function validateToolArguments(tool, inputs) {
    const schema = schemaForTool(tool);
    if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs) || schema.type !== 'object') deny('invalid tool arguments');
    const properties = schema.properties || {};
    if (schema.additionalProperties === false && Object.keys(inputs).some(key => !Object.hasOwn(properties, key))) deny('unknown tool argument');
    for (const required of schema.required || []) if (!Object.hasOwn(inputs, required)) deny(`missing tool argument: ${required}`);
    for (const [key, value] of Object.entries(inputs)) {
        const spec = properties[key];
        if (!spec) continue;
        if (spec.type === 'string' && typeof value !== 'string') deny('invalid tool argument type');
        if (spec.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) deny('invalid tool argument type');
        if (spec.type === 'boolean' && typeof value !== 'boolean') deny('invalid tool argument type');
        if (spec.enum && !spec.enum.includes(value)) deny('invalid tool argument value');
    }
    return Object.freeze({...inputs});
}

function projectToolResult(value, outputSchema) {
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return value;
    if (Array.isArray(value)) return value.map(item => projectToolResult(item));
    if (!value || typeof value !== 'object') deny('unsupported tool result');
    const schema = outputSchema;
    const properties = !schema ? null : (schema.properties || (Array.isArray(schema) ? Object.fromEntries(schema.map(key => [key, {}])) :
        (schema.type ? null : schema)));
    const result = {};
    for (const [key, child] of Object.entries(value)) {
        if (SECRET_KEY.test(key) || (properties && !Object.hasOwn(properties, key))) continue;
        result[key] = projectToolResult(child, properties?.[key]);
    }
    return Object.freeze(result);
}

module.exports = {intersectToolNames, schemaForTool, validateToolArguments, projectToolResult};

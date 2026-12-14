function isSchema(value) {
    return value && typeof value === 'object' && typeof value.type === 'string';
}

function typeMatches(type, value) {
    if (type === 'json' || type === 'any') return true;
    if (type === 'string') return typeof value === 'string';
    if (type === 'number' || type === 'integer') return typeof value === 'number' && Number.isFinite(value) && (type !== 'integer' || Number.isInteger(value));
    if (type === 'boolean') return typeof value === 'boolean';
    if (type === 'array') return Array.isArray(value);
    if (type === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
    return true;
}

function validateSchema(schema, value, path) {
    if (value === undefined || value === null) {
        if (schema?.required) throw new Error(`Missing required contract value: ${path}`);
        return;
    }
    if (schema?.type && !typeMatches(schema.type, value)) throw new Error(`Invalid type for ${path}: expected ${schema.type}`);
    if (schema?.enum && !schema.enum.includes(value)) throw new Error(`Invalid value for ${path}`);
    if (schema?.type === 'object' || schema?.properties) {
        for (const [name, child] of Object.entries(schema.properties || {})) validateSchema(child, value[name], `${path}.${name}`);
    }
    if (schema?.type === 'array' && schema.items) value.forEach((item, index) => validateSchema(schema.items, item, `${path}[${index}]`));
}

function validateContract(contract, value, label = 'contract') {
    if (!contract) return value;
    if (isSchema(contract)) return validateSchema(contract, value, label), value;
    const objectValue = value || {};
    for (const [name, schema] of Object.entries(contract)) validateSchema(schema, objectValue[name], `${label}.${name}`);
    return value;
}

module.exports = {validateContract};

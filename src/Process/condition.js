function split(expression, operator) {
    const parts = [];
    let start = 0;
    let depth = 0;
    let quote = null;
    for (let i = 0; i < expression.length; i++) {
        const char = expression[i];
        if (quote) { if (char === quote && expression[i - 1] !== '\\') quote = null; continue; }
        if (char === "'" || char === '"') { quote = char; continue; }
        if (char === '(') depth++;
        if (char === ')') depth--;
        if (depth === 0 && expression.slice(i, i + operator.length) === operator) {
            parts.push(expression.slice(start, i)); start = i + operator.length; i += operator.length - 1;
        }
    }
    if (parts.length) { parts.push(expression.slice(start)); return parts; }
    return null;
}

function unwrap(value) {
    let result = value.trim();
    while (result.startsWith('(') && result.endsWith(')')) result = result.slice(1, -1).trim();
    return result;
}

function valueOf(token, payload, context) {
    const value = token.trim();
    if ((value.startsWith("'") && value.endsWith("'")) || (value.startsWith('"') && value.endsWith('"'))) return value.slice(1, -1);
    if (value === 'true') return true;
    if (value === 'false') return false;
    if (value === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
    const root = value.startsWith('payload.') ? payload : value.startsWith('context.') ? context : undefined;
    if (root === undefined) return undefined;
    const path = value.split('.').slice(1);
    return path.reduce((current, key) => current?.[key], root);
}

function evaluateCondition(expression, payload = {}, context = {}) {
    if (!expression) return true;
    if (typeof expression !== 'string') return false;
    const expr = unwrap(expression);
    const any = split(expr, '||');
    if (any) return any.some(item => evaluateCondition(item, payload, context));
    const all = split(expr, '&&');
    if (all) return all.every(item => evaluateCondition(item, payload, context));
    if (expr.startsWith('!')) return !evaluateCondition(expr.slice(1), payload, context);
    const comparison = expr.match(/^(.*?)\s*(===|!==|==|!=|>=|<=|>|<)\s*(.*?)$/);
    if (!comparison) return Boolean(valueOf(expr, payload, context));
    const left = valueOf(comparison[1], payload, context);
    const right = valueOf(comparison[3], payload, context);
    switch (comparison[2]) {
        case '===': case '==': return left === right;
        case '!==': case '!=': return left !== right;
        case '>': return left > right;
        case '<': return left < right;
        case '>=': return left >= right;
        case '<=': return left <= right;
        default: return false;
    }
}

module.exports = {evaluateCondition};

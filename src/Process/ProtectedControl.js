'use strict';

const DIGEST = /^sha256:[a-f0-9]{64}$/i;

function deny(message) {
    throw new Error(`Protected control denied: ${message}`);
}

function createProtectedControlMetadata({profileId, bundleDigest, route = '/p/socket.io/'} = {}) {
    if (typeof profileId !== 'string' || !profileId || typeof bundleDigest !== 'string' || !DIGEST.test(bundleDigest)) deny('invalid server control identity');
    if (typeof route !== 'string' || !route.startsWith('/') || route.includes('..') || !route.endsWith('/')) deny('invalid control route');
    return Object.freeze({
        route,
        profileId,
        bundleDigest: bundleDigest.toLowerCase(),
        authMode: 'server-authenticated-internal',
        progress: true,
        respond: true,
        callerConfiguration: false
    });
}

function assertProtectedControlMetadata(metadata, approvedDigest) {
    if (!metadata || metadata.authMode !== 'server-authenticated-internal' || metadata.callerConfiguration !== false ||
        metadata.progress !== true || metadata.respond !== true || typeof metadata.route !== 'string' ||
        typeof metadata.profileId !== 'string' || !DIGEST.test(String(metadata.bundleDigest)) ||
        String(metadata.bundleDigest).toLowerCase() !== String(approvedDigest || '').toLowerCase()) deny('untrusted control metadata');
    return metadata;
}

function controlListenConfig(listenConfig, metadata) {
    assertProtectedControlMetadata(metadata, metadata.bundleDigest);
    const safe = {
        name: listenConfig?.name,
        serviceName: listenConfig?.serviceName,
        version: listenConfig?.version,
        baseDir: listenConfig?.baseDir,
        urlPrefix: '/p',
        target: 'microservice',
        packages: [{path: 'api/Process', prefix: ''}],
        prefix: '/p',
        routes: {},
        host: '0.0.0.0',
        listenHost: '0.0.0.0',
        listenPort: listenConfig?.listenPort,
        peers: [],
        disablePeerDiscovery: true,
        services: {},
        control: metadata
    };
    return Object.freeze(safe);
}

const FORBIDDEN_KEYS = /^(authorization|api[-_]?key|access[-_]?token|refresh[-_]?token|client[-_]?secret|password|secret|secrets|credential|credentials|environment|env|workflow|target|activitybundle|config|headers|cookie|docker|socket|mounts?)$/i;
const FORBIDDEN_VALUE = /^(bearer\s|basic\s|[A-Z_][A-Z0-9_]{2,}=|-----BEGIN)/i;
const MAX_MESSAGE_BYTES = 64 * 1024;

function inspectMessageValue(value, depth = 0) {
    if (depth > 6) deny('message nesting is too deep');
    if (typeof value === 'string') {
        if (value.length > 8192 || FORBIDDEN_VALUE.test(value)) deny('message contains secret material');
        return;
    }
    if (value === null || typeof value === 'number' || typeof value === 'boolean') return;
    if (Array.isArray(value)) {
        if (value.length > 100) deny('message array is too large');
        value.forEach(item => inspectMessageValue(item, depth + 1));
        return;
    }
    if (typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
            if (FORBIDDEN_KEYS.test(key)) deny(`message field is not permitted: ${key}`);
            inspectMessageValue(child, depth + 1);
        }
        return;
    }
    deny('message contains unsupported data');
}

function validateProtectedControlMessage({metadata, approvedDigest, message} = {}) {
    assertProtectedControlMetadata(metadata, approvedDigest);
    if (!message || typeof message !== 'object' || Array.isArray(message)) deny('invalid control message');
    const type = message.type;
    const allowed = type === 'progress'
        ? new Set(['type', 'executionId', 'stream', 'text', 'timestamp', 'state', 'percent', 'step'])
        : type === 'respond'
            ? new Set(['type', 'requestId', 'values', 'responder', 'correlationId'])
            : null;
    if (!allowed) deny('unknown control message type');
    let serialized;
    try { serialized = JSON.stringify(message); } catch (_) { deny('message is not serializable'); }
    if (Buffer.byteLength(serialized, 'utf8') > MAX_MESSAGE_BYTES) deny('message exceeds size limit');
    for (const key of Object.keys(message)) if (!allowed.has(key)) deny(`control field is not permitted: ${key}`);
    for (const required of type === 'progress' ? ['executionId', 'stream', 'text'] : ['requestId', 'values']) {
        if (typeof message[required] !== 'string' && required !== 'values') deny(`control field is required: ${required}`);
        if (required === 'values' && (!message.values || typeof message.values !== 'object' || Array.isArray(message.values))) deny('respond values must be an object');
    }
    if (type === 'progress') {
        for (const field of ['executionId', 'stream', 'text', 'state', 'step']) {
            if (field in message && (typeof message[field] !== 'string' || !message[field])) deny(`progress field is invalid: ${field}`);
        }
        if ('timestamp' in message && (typeof message.timestamp !== 'string' && typeof message.timestamp !== 'number')) deny('progress field is invalid: timestamp');
        if ('percent' in message && (typeof message.percent !== 'number' || !Number.isFinite(message.percent))) deny('progress field is invalid: percent');
    } else {
        for (const field of ['requestId', 'responder', 'correlationId']) {
            if (field in message && (typeof message[field] !== 'string' || !message[field])) deny(`respond field is invalid: ${field}`);
        }
    }
    inspectMessageValue(message, 0);
    return Object.freeze({...message});
}

function safeControlError() {
    return new Error('Protected control message rejected');
}

module.exports = {createProtectedControlMetadata, assertProtectedControlMetadata, controlListenConfig, validateProtectedControlMessage, safeControlError, MAX_MESSAGE_BYTES};

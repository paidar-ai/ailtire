'use strict';

const TRUSTED_CONTEXT = Symbol('ailtire.trustedActionContext');
const NAME = /^[a-zA-Z][a-zA-Z0-9_.:/-]{0,127}$/;
const SECRET_RESULT_KEY = /(secret|token|password|credential|authorization|api[-_]?key|private[-_]?key)/i;
const VERSION = /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,127}$/;

function deny(message) {
    throw new Error(`Protected action denied: ${message}`);
}

function canonicalActionIdentity({service, action, version} = {}) {
    if (typeof service !== 'string' || !NAME.test(service) || typeof action !== 'string' || !NAME.test(action) ||
        (version !== undefined && (typeof version !== 'string' || !VERSION.test(version)))) deny('invalid canonical action identity');
    return Object.freeze({id: `${service}:${action}${version ? `@${version}` : ''}`, service, action, ...(version ? {version} : {})});
}

function createTrustedActionContext({actionIdentity, workflowId, workflowVersion, profileId, executionId, principal, credentialGeneration = 1, productionPilotId, productionPilotApproved = false} = {}) {
    if (!actionIdentity?.id || typeof workflowId !== 'string' || !workflowId || typeof workflowVersion !== 'string' || !workflowVersion ||
        typeof profileId !== 'string' || !profileId || typeof executionId !== 'string' || !executionId ||
        !principal || principal.verified !== true || typeof principal.id !== 'string' || !NAME.test(principal.id) ||
        !Number.isInteger(credentialGeneration) || credentialGeneration < 1) deny('untrusted action context');
    if (productionPilotId !== undefined && (typeof productionPilotId !== 'string' || !NAME.test(productionPilotId))) deny('invalid production pilot context');
    const context = {actionId: actionIdentity.id, workflowId, workflowVersion, profileId, executionId,
        principalId: principal.id, credentialGeneration, verified: true,
        ...(productionPilotId ? {productionPilotId, productionPilotApproved: productionPilotApproved === true} : {})};
    Object.defineProperty(context, TRUSTED_CONTEXT, {value: true, enumerable: false});
    return Object.freeze(context);
}

function assertTrustedActionContext(context, actionIdentity) {
    if (!context || context[TRUSTED_CONTEXT] !== true || context.verified !== true || context.actionId !== actionIdentity?.id) deny('action identity is not server-bound');
    if (context.productionPilotId && context.productionPilotApproved !== true) deny('production pilot approval is required');
    return context;
}

function assertCanonicalActionMatch(requestIdentity, registeredIdentity) {
    if (!requestIdentity?.id || !registeredIdentity?.id || requestIdentity.id !== registeredIdentity.id) deny('remote action identity mismatch');
    return registeredIdentity;
}

function normalizeDeclarations(declarations) {
    if (declarations === undefined) return [];
    if (!Array.isArray(declarations)) deny('invalid action credential declaration');
    return declarations.map(declaration => {
        if (!declaration || typeof declaration.alias !== 'string' || !NAME.test(declaration.alias)) deny('invalid credential declaration');
        const operations = declaration.operations === undefined ? undefined : declaration.operations;
        if (operations !== undefined && (!Array.isArray(operations) || operations.some(operation => typeof operation !== 'string' || !NAME.test(operation)))) deny('invalid credential operations');
        return Object.freeze({alias: declaration.alias, ...(operations ? {operations: [...operations]} : {})});
    });
}

function bindProtectedActionCredentials({manager, actionIdentity, declarations, context} = {}) {
    if (!manager || typeof manager.client !== 'function') deny('credential manager unavailable');
    assertTrustedActionContext(context, actionIdentity);
    const bound = {};
    for (const declaration of normalizeDeclarations(declarations)) {
        // CredentialManager performs alias/action/profile policy checks here.
        const client = manager.client(declaration.alias, actionIdentity.id, {
            action: actionIdentity.id,
            generation: context.credentialGeneration,
            verified: true
        });
        bound[declaration.alias] = Object.freeze({
            request: async request => {
                if (declaration.operations && !declaration.operations.includes(request?.operation)) deny('credential operation is not declared for action');
                return client.request(request);
            }
        });
    }
    return Object.freeze(bound);
}

function projectProtectedActionResult(value, allowedFields) {
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return value;
    if (Array.isArray(value)) return value.map(item => projectProtectedActionResult(item));
    if (!value || typeof value !== 'object') deny('unsupported action result');
    const fields = Array.isArray(allowedFields) ? new Set(allowedFields) : null;
    const output = {};
    for (const [key, child] of Object.entries(value)) {
        if (fields && !fields.has(key)) continue;
        if (SECRET_RESULT_KEY.test(key)) continue;
        output[key] = projectProtectedActionResult(child);
    }
    return Object.freeze(output);
}

async function executeLocalProtectedAction({manager, actionIdentity, declarations, context, inputs = {}, execute, resultFields} = {}) {
    if (typeof execute !== 'function') deny('local action executor unavailable');
    const credentials = bindProtectedActionCredentials({manager, actionIdentity, declarations, context});
    const result = await execute(inputs, Object.freeze({action: actionIdentity, context, credentials}));
    return projectProtectedActionResult(result, resultFields);
}

function createRemoteProtectedActionRequest({actionIdentity, declarations, inputs = {}, context, resultFields} = {}) {
    assertTrustedActionContext(context, actionIdentity);
    return Object.freeze({
        action: Object.freeze({...actionIdentity}),
        declarations: normalizeDeclarations(declarations),
        inputs,
        ...(resultFields ? {resultFields: [...resultFields]} : {}),
        context: Object.freeze({actionId: context.actionId, workflowId: context.workflowId, workflowVersion: context.workflowVersion,
            profileId: context.profileId, executionId: context.executionId, principalId: context.principalId,
            credentialGeneration: context.credentialGeneration, serverAuthenticated: true,
            ...(context.productionPilotId ? {productionPilotId: context.productionPilotId, productionPilotApproved: context.productionPilotApproved === true} : {})})
    });
}

async function executeRemoteProtectedAction({request, authenticate, manager, execute} = {}) {
    if (!request || typeof authenticate !== 'function') deny('remote action authentication unavailable');
    const trusted = await authenticate(request.context, request.action);
    const actionIdentity = canonicalActionIdentity(request.action);
    const context = trusted?.[TRUSTED_CONTEXT] === true ? trusted : deny('remote action context was not server-bound');
    return executeLocalProtectedAction({manager, actionIdentity, declarations: request.declarations, context, inputs: request.inputs, resultFields: request.resultFields, execute});
}

async function executeAuthenticatedRemoteAction({request, envelope, authenticate, manager, actionIdentity, declarations, inputs, execute, resultFields} = {}) {
    if (typeof authenticate !== 'function') deny('remote action authentication unavailable');
    const trusted = await authenticate(request, envelope);
    assertCanonicalActionMatch(request?.action, actionIdentity);
    const context = trusted?.verified === true ? trusted : deny('remote action context was not authenticated');
    return executeLocalProtectedAction({manager, actionIdentity, declarations, context,
        inputs: inputs === undefined ? request?.inputs : inputs, resultFields, execute});
}

module.exports = {canonicalActionIdentity, createTrustedActionContext, assertTrustedActionContext, assertCanonicalActionMatch,
    bindProtectedActionCredentials, projectProtectedActionResult, executeLocalProtectedAction, createRemoteProtectedActionRequest,
    executeRemoteProtectedAction, executeAuthenticatedRemoteAction};

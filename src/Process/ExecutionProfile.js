'use strict';

const DIGEST = /^sha256:[a-f0-9]{64}$/i;
const NAME = /^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/;
const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,127}$/;
const SAFE_VALUE = /^[a-zA-Z0-9_.:@/+\-]+$/;
const CREDENTIAL_METADATA_ENVIRONMENT = new Set([
    'TAIC_OPENAI_CREDENTIAL_REF', 'TAIC_CONNECT_URL', 'TAIC_CONNECT_TOKEN_FILE',
    'TAIC_OPENAI_VAULT_ID', 'TAIC_OPENAI_ITEM_ID', 'TAIC_OPENAI_API_KEY_FIELD_ID',
    'TAIC_ALLOW_INSECURE_LOCAL_CONNECT'
]);
const RESERVED_ENVIRONMENT = new Set(['AILTIRE_RUNNER_NAME', 'AILTIRE_EXECUTION_ID', 'AILTIRE_WORKSPACE_ROOT', 'AILTIRE_WORKSPACE_HOST_ROOT', 'AILTIRE_WORKSPACE_MAPPING', 'AILTIRE_WORKFLOW', 'AILTIRE_WORKFLOW_INPUTS', 'AILTIRE_WORKFLOW_TRIGGER', 'AILTIRE_WORKFLOW_TARGET', 'AILTIRE_SOURCE_MAPPINGS', 'AILTIRE_RUNNER_PEER_URL', 'AILTIRE_RUNNER_KEEP_ALIVE', 'AILTIRE_EXECUTION_PROFILE', 'AILTIRE_PROTECTED_RUNNER', 'AILTIRE_BUNDLE_DIGEST', 'AILTIRE_BUNDLE_PROVENANCE', 'AILTIRE_CONTROL_ROUTE', 'AILTIRE_PRODUCTION_PILOT', ...CREDENTIAL_METADATA_ENVIRONMENT]);

function fail(message) {
    throw new Error(`Execution profile denied: ${message}`);
}

function cloneFreeze(value) {
    if (value && typeof value === 'object') {
        for (const child of Object.values(value)) cloneFreeze(child);
        Object.freeze(value);
    }
    return value;
}

function object(value, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`invalid ${label}`);
    return value;
}

function list(value, label, {required = false} = {}) {
    if (!Array.isArray(value) || (required && value.length === 0)) fail(`invalid ${label}`);
    return value;
}

function digest(value, label) {
    if (typeof value !== 'string' || !DIGEST.test(value)) fail(`invalid ${label}`);
    return value.toLowerCase();
}

function workflowKey(workflow) {
    object(workflow, 'workflow identity');
    const id = workflow.id || workflow.name;
    const version = workflow.version;
    if (typeof id !== 'string' || !id || typeof version !== 'string' || !version) fail('incomplete workflow identity');
    return `${id}:${version}`;
}

function workflowDigest(workflow) {
    return workflow.bundleDigest || workflow.workflowDigest || workflow.definitionDigest || workflow.digest;
}

function normalizeWorkflowRef(ref) {
    if (typeof ref === 'string' && ref.length > 0) return {key: ref};
    object(ref, 'workflow authorization');
    const id = ref.id || ref.name;
    if (typeof id !== 'string' || !id || typeof ref.version !== 'string' || !ref.version) fail('invalid workflow authorization');
    return {
        key: `${id}:${ref.version}`,
        digest: ref.digest || ref.bundleDigest || ref.workflowDigest || ref.definitionDigest
    };
}

function validateProfile(id, raw) {
    if (!NAME.test(id)) fail('invalid profile name');
    const profile = object(raw, 'profile');
    if (profile.enabled === false) fail('profile is disabled');
    const workflows = list(profile.allowedWorkflows, 'allowed workflows', {required: true}).map(normalizeWorkflowRef);
    const aliases = profile.aliases || profile.permittedCredentials || [];
    list(aliases, 'credential aliases').forEach(alias => {
        if (typeof alias !== 'string' || !NAME.test(alias)) fail('invalid credential alias');
    });
    const networks = profile.networks || [];
    list(networks, 'networks').forEach(network => {
        if (typeof network !== 'string' || !SAFE_VALUE.test(network)) fail('invalid network');
    });
    const secrets = profile.secrets || [];
    list(secrets, 'named secrets').forEach(secret => {
        object(secret, 'named secret');
        if (typeof secret.source !== 'string' || !SAFE_VALUE.test(secret.source) ||
            typeof secret.target !== 'string' || !SAFE_VALUE.test(secret.target)) fail('invalid named secret');
        if (secret.mode !== undefined && !['0440', '0400'].includes(String(secret.mode))) fail('invalid named secret mode');
    });
    const allowedEnvironment = profile.allowedEnvironment || [];
    list(allowedEnvironment, 'environment allowlist').forEach(name => {
        if (typeof name !== 'string' || !ENV_NAME.test(name)) fail('invalid environment name');
    });
    const credentialEnvironment = profile.credentialEnvironment || {};
    object(credentialEnvironment, 'credential metadata environment');
    for (const [name, value] of Object.entries(credentialEnvironment)) {
        if (!CREDENTIAL_METADATA_ENVIRONMENT.has(name) || typeof value !== 'string' || !value || /(?:api[-_]?key|token|secret|password)=/i.test(`${name}=${value}`)) {
            fail(`invalid credential metadata environment ${name}`);
        }
    }
    const allowedMounts = profile.allowedMounts || [];
    list(allowedMounts, 'mount allowlist').forEach(mount => {
        object(mount, 'allowed mount');
        if (typeof mount.source !== 'string' || typeof mount.target !== 'string' ||
            !mount.target.startsWith('/') || mount.source.includes('..') || mount.target.includes('..') ||
            mount.readOnly !== true) fail('invalid allowed mount');
    });
    const principals = profile.authorizedPrincipals || profile.principals || [];
    list(principals, 'authorized principals');
    principals.forEach(principal => {
        if (typeof principal !== 'string' || !NAME.test(principal)) fail('invalid authorized principal');
    });
    const runnerImage = profile.runnerImage;
    if (typeof runnerImage !== 'string' || !runnerImage.includes('@sha256:')) fail('runner image must be digest-pinned');
    digest(runnerImage.split('@sha256:')[1] ? `sha256:${runnerImage.split('@sha256:')[1]}` : '', 'runner image digest');
    const bundleDigest = digest(profile.bundleDigest, 'bundle digest');
    const controlRoute = profile.controlRoute === undefined ? '/p/socket.io/' : profile.controlRoute;
    if (controlRoute !== undefined && (typeof controlRoute !== 'string' || !controlRoute.startsWith('/') || controlRoute.includes('..'))) fail('invalid control route');
    const protectedProfile = profile.protected !== false;
    if (protectedProfile && (profile.dockerSocket === true || profile.generatedCode === true || profile.publishPort === true)) fail('protected profile enables unsafe runtime feature');
    return {
        id,
        protected: protectedProfile,
        allowedWorkflows: workflows,
        authorizedPrincipals: [...principals],
        aliases: [...aliases],
        permittedCredentials: [...aliases],
        networks: [...networks],
        secrets: secrets.map(secret => ({source: secret.source, target: secret.target, ...(secret.mode ? {mode: String(secret.mode)} : {})})),
        allowedEnvironment: [...allowedEnvironment],
        credentialEnvironment: {...credentialEnvironment},
        allowedMounts: allowedMounts.map(mount => ({source: mount.source, target: mount.target, readOnly: true})),
        runnerImage,
        bundleDigest,
        dockerSocket: false,
        generatedCode: false,
        publishPort: false,
        controlRoute,
        ...(profile.productionPilotRequired === true ? {productionPilotRequired:true} : {}),
        ...(typeof profile.productionPilotId === 'string' ? {productionPilotId:profile.productionPilotId} : {})
    };
}

function resolveExecutionProfile({registry, workflow, requestedProfile, principal} = {}) {
    const profiles = object(registry, 'execution profile registry');
    const key = workflowKey(workflow);
    const suppliedDigest = workflowDigest(workflow);
    if (suppliedDigest !== undefined && !DIGEST.test(String(suppliedDigest))) fail('invalid workflow digest');
    if (!principal || principal.verified !== true || typeof principal.id !== 'string' || !NAME.test(principal.id)) fail('unverified principal');
    const candidates = [];
    for (const [id, raw] of Object.entries(profiles)) {
        const profile = validateProfile(id, raw);
        const workflowRef = profile.allowedWorkflows.find(ref => ref.key === key && (!ref.digest || ref.digest.toLowerCase() === String(suppliedDigest || '').toLowerCase()));
        if (!workflowRef) continue;
        if (profile.authorizedPrincipals.length && !profile.authorizedPrincipals.includes(principal.id)) continue;
        if (profile.authorizedPrincipals.length === 0 && principal.kind !== 'system' && principal.kind !== 'controller') continue;
        if (profile.bundleDigest !== String(suppliedDigest || '').toLowerCase() && workflowRef.digest === undefined) continue;
        candidates.push(profile);
    }
    if (requestedProfile !== undefined && (typeof requestedProfile !== 'string' || !NAME.test(requestedProfile))) fail('invalid requested profile');
    if (requestedProfile !== undefined) {
        const selected = candidates.find(profile => profile.id === requestedProfile);
        if (!selected) fail('requested profile is not authorized for workflow and principal');
        return cloneFreeze(selected);
    }
    if (candidates.length !== 1) fail(candidates.length ? 'ambiguous execution profile' : 'no approved execution profile');
    return cloneFreeze(candidates[0]);
}

function assertNoCallerOverrides(profile, {runnerImage, environment = {}, target = {}} = {}) {
    if (runnerImage !== undefined && runnerImage !== profile.runnerImage) fail('runner image override');
    if (!environment || typeof environment !== 'object' || Array.isArray(environment)) fail('invalid environment override');
    for (const name of Object.keys(environment)) {
        if (RESERVED_ENVIRONMENT.has(name) || !profile.allowedEnvironment.includes(name)) fail(`environment override ${name}`);
    }
    const mapping = target.workspaceMapping || {};
    const matches = mount => profile.allowedMounts.some(allowed => allowed.source === mount?.source && allowed.target === mount?.target && mount.readOnly === true);
    if (profile.protected && (profile.allowedMounts.length === 0 || (!mapping.mount && !mapping.sourceMappings?.length))) fail('no approved workspace mount');
    if (profile.protected && (mapping.mount || mapping.sourceMappings?.length) &&
        !matches(mapping.mount) && !mapping.sourceMappings?.every(mount => matches({...mount, readOnly: true}))) fail('workspace mount override');
    return true;
}

module.exports = {resolveExecutionProfile, validateProfile, workflowKey, assertNoCallerOverrides, DIGEST};

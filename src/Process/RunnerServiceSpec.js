'use strict';

const {assertNoCallerOverrides} = require('./ExecutionProfile');

function fail(message) {
    throw new Error(`Protected runner denied: ${message}`);
}

function safeName(value) {
    const name = String(value || '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63);
    if (!name) fail('invalid service name');
    return name;
}

function mountSpec(mount) {
    if (!mount || mount.readOnly !== true || typeof mount.source !== 'string' || typeof mount.target !== 'string') fail('workspace mount is not approved');
    return `type=bind,src=${mount.source},dst=${mount.target},readonly`;
}

function protectedBundleMetadata(profile) {
    if (!profile?.id || !profile.bundleDigest) fail('bundle provenance metadata is incomplete');
    return {
        AILTIRE_EXECUTION_PROFILE: profile.id,
        AILTIRE_PROTECTED_RUNNER: 'true',
        AILTIRE_BUNDLE_DIGEST: profile.bundleDigest,
        AILTIRE_BUNDLE_PROVENANCE: JSON.stringify({digest: profile.bundleDigest, immutable: true, generatedCode: false, runtimeDependencies: false}),
        AILTIRE_CONTROL_ROUTE: profile.controlRoute || '/p/socket.io/',
        ...(profile.productionPilotId ? {AILTIRE_PRODUCTION_PILOT: profile.productionPilotId} : {})
    };
}

function buildProtectedRunnerServiceSpec({profile, serviceName, executionId, workflowEnvironment = {}, callerEnvironment = {}, workspaceMount, sourceMappings = []} = {}) {
    if (!profile || profile.protected !== true) fail('protected profile required');
    if (profile.dockerSocket !== false || profile.publishPort !== false || profile.generatedCode !== false) fail('unsafe profile flags');
    if (typeof profile.runnerImage !== 'string' || !profile.runnerImage.includes('@sha256:')) fail('image is not digest-pinned');
    if (!profile.bundleDigest) fail('bundle digest is required');
    if (!Array.isArray(profile.networks) || !Array.isArray(profile.secrets)) fail('profile network or secret policy missing');
    if (!Array.isArray(profile.allowedMounts) || profile.allowedMounts.length === 0) fail('mount allowlist is empty');
    assertNoCallerOverrides(profile, {environment: callerEnvironment, target: {workspaceMapping: {mount: workspaceMount, sourceMappings}}});
    if (!profile.allowedMounts.some(mount => mount.source === workspaceMount?.source && mount.target === workspaceMount?.target && workspaceMount.readOnly === true)) fail('workspace mount is not approved');
    if (sourceMappings.length) fail('additional source mappings are not allowed for protected runners');

    const environment = Object.freeze({
        ...workflowEnvironment,
        ...protectedBundleMetadata(profile),
        ...(profile.credentialEnvironment || {}),
        ...callerEnvironment
    });
    const args = [
        'service', 'create', '--detach=true', '--name', safeName(serviceName),
        '--restart-condition', 'on-failure', '--mount', mountSpec(workspaceMount)
    ];
    for (const network of profile.networks) args.push('--network', network);
    for (const secret of profile.secrets) {
        args.push('--secret', `source=${secret.source},target=${secret.target}${secret.mode ? `,mode=${secret.mode}` : ''}`);
    }
    for (const [name, value] of Object.entries(environment)) args.push('--env', `${name}=${value}`);
    args.push(profile.runnerImage);

    const forbidden = args.filter(value => /docker\.sock|--publish|--privileged|--volume|--mount.*\.\.|--env.*(TOKEN|SECRET|KEY)=/i.test(String(value)));
    if (forbidden.length) fail('unsafe service argument generated');
    return Object.freeze({
        profileId: profile.id,
        serviceName: safeName(serviceName),
        executionId,
        args: Object.freeze(args),
        environment,
        publishedPort: null,
        socket: false
    });
}

module.exports = {buildProtectedRunnerServiceSpec, protectedBundleMetadata};

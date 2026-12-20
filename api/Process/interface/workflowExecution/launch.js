const {execFile, spawn} = require('child_process');
const {promisify} = require('util');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const {startDefinitionRun} = require('../../models/AWorkflowExecution/startRun');
const {resolveExecutionProfile, assertNoCallerOverrides} = require('../../../../src/Process/ExecutionProfile');
const {buildProtectedRunnerServiceSpec, protectedBundleMetadata} = require('../../../../src/Process/RunnerServiceSpec');
const {serializeProtectedRuntimeArtifact, sanitizeProtectedRuntimeValue} = require('../../../../src/Process/ProtectedRunnerBoundary');
const {authorizeProductionPilot} = require('../../../../src/Process/ProductionPilotReadiness');
const {executeProductionPilotRollback} = require('../../../../src/Process/ProductionPilotRollback');

const exec = promisify(execFile);

function redactedDockerCommand(command) {
    const secretNames = /^(AILTIRE_OPENAI_KEY|OPENAI_API_KEY|OPENAI_KEY|ELEVENLABS_API_KEY)$/i;
    return command.map((value, index) => {
        const text = String(value);
        const name = text.split('=', 1)[0];
        if (secretNames.test(name)) return `${name}=<redacted>`;
        if (command[index - 1] === '--env' && secretNames.test(name)) return `${name}=<redacted>`;
        return text;
    });
}

function resolveProfile(inputs, workflow, target) {
    if (inputs.profileId === undefined) return null;
    const registry = global.ailtire?.config?.executionProfiles;
    const profile = resolveExecutionProfile({
        registry,
        workflow,
        requestedProfile: inputs.profileId,
        // This is deliberately server-owned. A request field named principal
        // is never accepted as proof of identity.
        principal: global.ailtire?.trustedPrincipal
    });
    assertNoCallerOverrides(profile, {runnerImage: inputs.runnerImage, environment: inputs.environment || {}, target});
    return profile;
}

async function resolvePilot(inputs, workflow, profile) {
    if (!profile) return null;
    const required = profile.productionPilotRequired === true || profile.productionPilotId !== undefined || inputs.pilotId !== undefined;
    if (!required) return null;
    const pilotId = inputs.pilotId || profile.productionPilotId;
    const store=global.ailtire?.config?.productionPilotApprovalStore;
    if (!store||typeof store.get!=='function') throw new Error('Production pilot approval unavailable');
    const approvalRecord=await store.get(pilotId);
    if (!approvalRecord) throw new Error('Production pilot approval unavailable');
    const pilot = authorizeProductionPilot({registry:global.ailtire?.config?.productionPilots, pilotId, profile, workflow, approvalRecord});
    return Object.freeze({...pilot, id:pilotId});
}

function executionDirectory(rootPath, executionId) {
    const safe = String(executionId).replace(/[^a-zA-Z0-9_.-]/g, '-');
    return path.join(rootPath, '.taic', 'executions', safe);
}

function writeRunnerRecord(rootPath, executionId, record) {
    const directory = executionDirectory(rootPath, executionId);
    fs.mkdirSync(directory, {recursive: true});
    fs.writeFileSync(path.join(directory, 'runner.json'), serializeProtectedRuntimeArtifact(record));
}

async function runnerConnection(serviceName, publishedPort) {
    const publicHost = process.env.AILTIRE_RUNNER_PUBLIC_HOST || '127.0.0.1';
    for (let attempt = 0; attempt < 60; attempt += 1) {
        try {
            if (publishedPort) {
                const endpoint = `http://${publicHost}:${publishedPort}`;
                return {
                    endpoint,
                    websocket: `${endpoint}/p/socket.io/`,
                    serviceName,
                    port: Number(publishedPort)
                };
            }
            const inspected = await exec('docker', ['service', 'inspect', serviceName, '--format', '{{json .Endpoint.Ports}}']);
            const ports = JSON.parse(String(inspected.stdout || '[]').trim() || '[]');
            const port = ports.find(item => Number(item.TargetPort) === 3130 && item.PublishedPort);
            if (port) {
                const endpoint = `http://${publicHost}:${port.PublishedPort}`;
                return {
                    endpoint,
                    websocket: `${endpoint}/p/socket.io/`,
                    serviceName,
                    port: Number(port.PublishedPort)
                };
            }
        } catch (_) { /* service port may not be allocated yet */ }
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    return {serviceName};
}

async function serviceExists(serviceName) {
    try {
        await exec('docker', ['service', 'inspect', serviceName]);
        return true;
    } catch (_) { return false; }
}

async function serviceIsRunning(serviceName) {
    try {
        const result = await exec('docker', ['service', 'ps', serviceName, '--filter', 'desired-state=running', '--format', '{{.CurrentState}}']);
        return String(result.stdout || '').split(/\r?\n/).some(line => /^Running\b/i.test(line.trim()));
    } catch (_) { return false; }
}

function readRunnerRecord(rootPath, executionId) {
    try {
        const file = path.join(executionDirectory(rootPath, executionId), 'runner.json');
        return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    } catch (_) { return null; }
}

function checkpointState(rootPath, executionId) {
    try {
        const file = path.join(executionDirectory(rootPath, executionId), 'execution.json');
        if (!fs.existsSync(file)) return '';
        return String(JSON.parse(fs.readFileSync(file, 'utf8')).state || '').toLowerCase();
    } catch (_) { return ''; }
}

async function swarmPortInUse(port) {
    try {
        const listed = await exec('docker', ['service', 'ls', '--format', '{{.Name}}']);
        const services = String(listed.stdout || '').split(/\r?\n/).map(value => value.trim()).filter(Boolean);
        for (const service of services) {
            try {
                const inspected = await exec('docker', ['service', 'inspect', service, '--format', '{{json .Endpoint.Ports}}']);
                const ports = JSON.parse(String(inspected.stdout || '[]').trim() || '[]');
                if (ports.some(item => Number(item.PublishedPort) === Number(port))) return true;
            } catch (_) { /* service may disappear during inspection */ }
        }
    } catch (_) { /* Docker may be temporarily unavailable; create will report it */ }
    return false;
}

function publishRunnerOutput(executionId, workflowId, stream, chunk) {
    const event = `workflow.runner.${stream}`;
    const data = {
        type: event,
        executionId,
        workflowExecutionId: executionId,
        workflowId,
        stream,
        text: String(typeof sanitizeProtectedRuntimeValue(chunk) === 'string'
            ? sanitizeProtectedRuntimeValue(chunk)
            : JSON.stringify(sanitizeProtectedRuntimeValue(chunk))),
        timestamp: new Date().toISOString()
    };
    if (global.AEvent?.emit) global.AEvent.emit({event, data});
}

function publishRunnerFailure(executionId, workflowId, snapshot) {
    const error = snapshot?.error || {};
    const data = {
        type: 'workflow.failed',
        executionId,
        workflowExecutionId: executionId,
        workflowId,
        activity: snapshot?.activity,
        state: snapshot?.state || 'failed',
        error: {
            message: error.message || String(error || 'Workflow runner failed'),
            ...(error.stack ? {stack: error.stack} : {})
        },
        timestamp: new Date().toISOString()
    };
    if (global.AEvent?.emit) global.AEvent.emit({event: 'workflow.failed', data});
}

function monitorRunner({serviceName, executionId, workflowId, hostRoot, processHandle, keepRunnerAlive = false}) {
    const stateFile = path.join(executionDirectory(hostRoot, executionId), 'execution.json');
    const logDirectory = executionDirectory(hostRoot, executionId);
    fs.mkdirSync(logDirectory, {recursive: true});
    const logProcess = spawn('docker', ['service', 'logs', '--follow', '--raw', serviceName], {windowsHide: true});
    const forward = stream => chunk => {
        fs.appendFileSync(path.join(logDirectory, `${stream}.log`), chunk);
        publishRunnerOutput(executionId, workflowId, stream, chunk);
    };
    logProcess.stdout?.on('data', forward('stdout'));
    logProcess.stderr?.on('data', forward('stderr'));

    let finished = false;
    const finish = async (state, error) => {
        if (finished) return;
        finished = true;
        clearInterval(timer);
        if (error) publishRunnerOutput(executionId, workflowId, 'stderr', `${error.message || error}\n`);
        writeRunnerRecord(hostRoot, executionId, {
            serviceName,
            executionId,
            workflowId,
            state: state || 'failed',
            finishedAt: new Date().toISOString(),
            error: error ? {message: error.message || String(error)} : undefined
        });
        if (!keepRunnerAlive) {
            try { await exec('docker', ['service', 'rm', serviceName]); } catch (_) { /* already removed */ }
        }
        try { logProcess.kill(); } catch (_) { /* already exited */ }
    };
    const timer = setInterval(() => {
        try {
            if (!fs.existsSync(stateFile)) return;
            const snapshot = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
            const state = String(snapshot.state || '').toLowerCase();
            if (['completed', 'failed', 'cancelled'].includes(state)) {
                if (state === 'failed') publishRunnerFailure(executionId, workflowId, snapshot);
                finish(state, snapshot.error?.message ? new Error(snapshot.error.message) : undefined);
            }
        } catch (_) { /* tolerate a partially written checkpoint */ }
    }, 500);
    timer.unref?.();
    logProcess.on('close', code => {
        if (code && !finished) finish('failed', new Error(`Runner log stream exited with code ${code}.`));
    });
    processHandle?.on('close', code => {
        if (code !== 0 && !finished) finish('failed', new Error(`Runner service command exited with code ${code}.`));
    });
}

function safeName(value) {
    const name = String(value || 'workflow-run')
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 63)
        .replace(/-+$/g, '');
    return name || 'workflow-run';
}

function runtimeRootFor(mode, rootPath, mapping = {}) {
    return mode === 'swarm' ? (mapping.containerRoot || '/workspace') : rootPath;
}

function remapValue(value, hostRoot, runtimeRoot) {
    if (typeof value === 'string') {
        const normalized = value.replace(/\\/g, '/');
        const host = String(hostRoot || '').replace(/\\/g, '/').replace(/\/$/, '');
        if (host && (normalized === host || normalized.startsWith(`${host}/`))) {
            return `${runtimeRoot}${normalized.slice(host.length)}`;
        }
        return value;
    }
    if (Array.isArray(value)) return value.map(item => remapValue(item, hostRoot, runtimeRoot));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, remapValue(item, hostRoot, runtimeRoot)]));
    return value;
}

function remapValueWithMappings(value, mappings = []) {
    if (typeof value === 'string') {
        const normalized = value.replace(/\\/g, '/');
        for (const mapping of mappings) {
            const host = String(mapping.hostRoot || '').replace(/\\/g, '/').replace(/\/$/, '');
            if (host && (normalized === host || normalized.startsWith(`${host}/`))) {
                return `${mapping.containerRoot}${normalized.slice(host.length)}`;
            }
        }
        return value;
    }
    if (Array.isArray(value)) return value.map(item => remapValueWithMappings(item, mappings));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, remapValueWithMappings(item, mappings)]));
    return value;
}

function loadDefinition(workflow) {
    // The implementation contains the executable workflow graph. The
    // definition path may only contain catalog metadata and therefore can
    // legitimately load with zero steps.
    const file = workflow.implementationPath || workflow.definitionPath;
    if (!file) return null;
    return AWorkflowDefinition.load({file: path.resolve(file), replace: true}).then(result => {
        const attributes = result?.workflow || result || {};
        const id = attributes.id || `${attributes.name}:${attributes.version}`;
        const definition = AWorkflowDefinition.find(id);
        if (!definition) throw new Error(`Loaded workflow definition was not registered: ${id}`);
        return definition;
    });
}

module.exports = {
    friendlyName: 'AWorkflowExecution/launch',
    description: 'Launch a workflow execution in-process or as an isolated runner service.',
    static: true,
    inputs: {
        workflow: {type: 'json', required: true},
        target: {type: 'json', required: true},
        inputs: {type: 'json'},
        trigger: {type: 'json'},
        runId: {type: 'string'},
        mode: {type: 'string', required: false, description: 'in-process or swarm; defaults to in-process.'},
        keepRunnerAlive: {type: 'boolean', required: false},
        runnerImage: {type: 'string'},
        serviceName: {type: 'string'},
        environment: {type: 'json'},
        profileId: {type: 'string', description: 'Server-approved execution profile request.'},
        pilotId: {type: 'string', description: 'Server-approved production pilot request.'}
    },
    outputs: {execution: {type: 'json'}, serviceName: {type: 'string'}, mode: {type: 'string'}},
    exits: {success: r => r, json: r => r},
    fn: async function (inputs) {
        const workflow = inputs.workflow || {};
        const target = inputs.target || {};
        const hostRoot = target.rootPath || target.path || target.directory;
        if (!hostRoot) throw new Error('Workflow launch target requires rootPath, path, or directory.');

        const profile = resolveProfile(inputs, workflow, target);
        const pilot = await resolvePilot(inputs, workflow, profile);

        const mode = String(inputs.mode || process.env.AILTIRE_WORKFLOW_LAUNCH_MODE || 'in-process').toLowerCase();
        const mapping = target.workspaceMapping || {};
        const sourceMappings = Array.isArray(mapping.sourceMappings) ? mapping.sourceMappings : [];
        const rootPath = runtimeRootFor(mode, hostRoot, mapping);
        const storageRoot = process.env.TAIC_WORKSPACE_ROOT || (mode === 'swarm' ? rootPath : hostRoot);
        const runtimeInputs = remapValueWithMappings(remapValue(inputs.inputs || {}, mapping.hostRoot || hostRoot, rootPath), sourceMappings);
        // Human-task durability is workspace-scoped. Ensure AWorkflowExecution
        // uses the mounted runtime workspace rather than the runner image's
        // application directory when it creates .taic/tasks records.
        if (runtimeInputs && typeof runtimeInputs === 'object' && !Array.isArray(runtimeInputs) && !runtimeInputs.workspaceRoot) {
            runtimeInputs.workspaceRoot = rootPath;
        }
        const runtimeTarget = {
            ...remapValueWithMappings(remapValue({...target, workspaceMapping: undefined, rootPath}, mapping.hostRoot || hostRoot, rootPath), sourceMappings),
            workspaceMapping: mapping,
            rootPath
        };
        if (mode === 'in-process') {
            const definition = await loadDefinition(workflow);
            if (!definition) throw new Error('Workflow launch requires workflow.definitionPath or workflow.implementationPath in in-process mode.');
            const started = await startDefinitionRun(definition, {
                workflowId: definition.id,
                workflowVersion: definition.version,
                inputs: runtimeInputs,
                trigger: inputs.trigger || {type: 'manual'},
                target: runtimeTarget,
                rootPath,
                runId: inputs.runId,
                idempotencyKey: inputs.trigger?.idempotencyKey,
                correlationId: inputs.trigger?.correlationId
            });
            return {mode, execution: started.execution, duplicate: started.duplicate || false};
        }

        if (mode !== 'swarm') throw new Error(`Unsupported workflow launch mode: ${mode}`);
        const executionId = inputs.runId || `${workflow.id || workflow.name}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
        let serviceName = safeName(inputs.serviceName || `workflow-${executionId}`);
        if (inputs.runId) {
            const previous = readRunnerRecord(storageRoot, executionId);
            const savedState = checkpointState(storageRoot, executionId);
            if (previous?.serviceName && savedState !== 'failed' && await serviceIsRunning(previous.serviceName)) {
                const runner = await runnerConnection(previous.serviceName);
                return {mode, serviceName: previous.serviceName, executionId, workflowId: workflow.id || workflow.name, runner, resumed: true};
            }
            if (await serviceExists(serviceName)) {
                serviceName = safeName(`${serviceName}-recovery-${Date.now()}`);
            }
        }
        const image = profile?.runnerImage
            || inputs.runnerImage
            || process.env.TAIC_WORKFLOW_RUNNER_IMAGE
            || process.env.AILTIRE_WORKFLOW_RUNNER_IMAGE
            || '_p_runner';
        const runtimeWorkflow = remapValueWithMappings(remapValue(workflow, mapping.hostRoot || hostRoot, rootPath), sourceMappings);
        // The native CLI connects directly to the runner. Only configure a
        // launcher peer when an explicit event bridge is supplied; otherwise
        // the runner should not retry a nonexistent localhost/socket peer.
        const runnerPeerUrl = process.env.AILTIRE_RUNNER_PEER_URL;
        const keepRunnerAlive = inputs.keepRunnerAlive === true
            || String(process.env.AILTIRE_KEEP_RUNNER_ALIVE || '').toLowerCase() === 'true';
        const baseEnvironment = {
            AILTIRE_RUNNER_NAME: serviceName,
            AILTIRE_EXECUTION_ID: executionId,
            AILTIRE_WORKSPACE_ROOT: rootPath,
            AILTIRE_WORKSPACE_HOST_ROOT: mapping.hostRoot || hostRoot,
            AILTIRE_WORKSPACE_MAPPING: JSON.stringify(mapping),
            AILTIRE_WORKFLOW: JSON.stringify(runtimeWorkflow),
            AILTIRE_WORKFLOW_INPUTS: JSON.stringify(runtimeInputs),
            AILTIRE_WORKFLOW_TRIGGER: JSON.stringify(inputs.trigger || {type: 'manual'}),
            AILTIRE_WORKFLOW_TARGET: JSON.stringify(runtimeTarget),
            AILTIRE_SOURCE_MAPPINGS: JSON.stringify(sourceMappings),
            ...(profile ? protectedBundleMetadata(profile) : {}),
            ...(pilot ? {AILTIRE_PRODUCTION_PILOT: pilot.id} : {}),
            ...(runnerPeerUrl ? {AILTIRE_RUNNER_PEER_URL: runnerPeerUrl} : {}),
            ...(keepRunnerAlive ? {AILTIRE_RUNNER_KEEP_ALIVE: 'true'} : {})
        };
        const mount = mapping.mount || {type: 'bind', source: mapping.hostRoot || hostRoot, target: rootPath};
        const protectedSpec = profile ? buildProtectedRunnerServiceSpec({
            profile,
            serviceName,
            executionId,
            workflowEnvironment: baseEnvironment,
            callerEnvironment: inputs.environment || {},
            workspaceMount: mapping.mount,
            sourceMappings
        }) : null;
        const environment = protectedSpec?.environment || {...baseEnvironment, ...(inputs.environment || {})};
        const mountParts = [`type=${mount.type || 'bind'}`];
        if (mount.source) mountParts.push(`src=${mount.source}`);
        if (mount.target) mountParts.push(`dst=${mount.target}`);
        if (mount.readOnly) mountParts.push('readonly');
        // Do not wait for Swarm's convergence monitor here. A runner can fail
        // while booting, and waiting for service stability would keep the
        // launch HTTP request open until the CLI times out before it can see
        // the runner logs and failure event.
        const legacyArgs = ['service', 'create', '--detach=true', '--name', serviceName,
            '--restart-condition', keepRunnerAlive ? 'none' : 'on-failure', '--mount', mountParts.join(',')];
        const args = protectedSpec ? [...protectedSpec.args] : legacyArgs;
        const workingDirectory = runtimeTarget.directory || rootPath;
        if (!protectedSpec && workingDirectory) args.push('--workdir', workingDirectory);
        if (!profile || profile.dockerSocket === true) {
            // Legacy runners may invoke Docker for document/video builds.
            // Protected profiles explicitly exclude the Docker socket.
            args.push('--mount', 'type=bind,src=/var/run/docker.sock,dst=/var/run/docker.sock');
        }
        for (const source of sourceMappings) {
            if (protectedSpec) break;
            if (!source.hostRoot || !source.containerRoot) continue;
            args.push('--mount', `type=bind,src=${source.hostRoot},dst=${source.containerRoot}`);
        }
        if (!protectedSpec) {
            for (const network of profile?.networks || []) args.push('--network', network);
            for (const secret of profile?.secrets || []) args.push('--secret', `source=${secret.source},target=${secret.target}${secret.mode ? `,mode=${secret.mode}` : ''}`);
            for (const [name, value] of Object.entries(environment)) args.push('--env', `${name}=${value}`);
            args.push(image);
        }

        // Docker Desktop's Swarm implementation may allocate a port for
        // published=0 without creating a host listener. Allocate an explicit
        // host port instead so the native CLI can connect directly to the
        // runner. Retry only on a real ingress-port collision.
        // Keep runner ports away from common desktop development ports. The
        // launcher also checks Swarm allocations; the host OS may have an
        // unrelated listener that Swarm cannot see (for example IntelliJ).
        const portStart = Number(process.env.AILTIRE_RUNNER_PORT_START || 31000);
        let publishedPort;
        let serviceProcess;
        for (let offset = 0; profile?.publishPort !== false && offset < 100; offset += 1) {
            const candidate = portStart + offset;
            if (await swarmPortInUse(candidate)) continue;
            try {
                // Docker Desktop's Swarm host-publish mode can accept a TCP
                // connection and then close it before forwarding to the
                // task. Ingress mode reliably exposes the runner endpoint
                // through the published port on local Swarm installations.
                const publishMode = process.env.AILTIRE_RUNNER_PUBLISH_MODE || 'ingress';
                serviceProcess = exec('docker', [...args.slice(0, 5), '--publish', `published=${candidate},target=3130,mode=${publishMode}`, ...args.slice(5)], {windowsHide: true});
                await serviceProcess;
                publishedPort = candidate;
                break;
            } catch (error) {
                const message = `${error?.message || ''} ${error?.stderr || ''}`;
                if (!/port.*(already in use|is already allocated)|already in use.*port/i.test(message)) throw error;
            }
        }
        if (!publishedPort && profile?.publishPort !== false) throw new Error(`Unable to allocate a host port for workflow runner ${serviceName}.`);
        if (protectedSpec) {
            const dockerCommand = ['docker', ...args];
            console.log(`[runner] launching protected service ${serviceName}: ${redactedDockerCommand(dockerCommand).join(' ')}`);
            try {
                await exec('docker', args, {windowsHide: true});
            } catch (error) {
                if (pilot) {
                    try { await executeProductionPilotRollback({hooks:global.ailtire?.config?.productionPilotRollbackHooks, pilotId:pilot.id}); } catch (_) { /* preserve generic launch failure */ }
                }
                throw new Error('Protected runner launch failed');
            }
            monitorRunner({serviceName, executionId, workflowId: workflow.id || workflow.name, hostRoot: storageRoot, keepRunnerAlive});
            const runner = {serviceName, controlRoute: profile.controlRoute};
            writeRunnerRecord(storageRoot, executionId, {serviceName, executionId, workflowId: workflow.id || workflow.name, profileId: profile.id, state: 'starting', startedAt: new Date().toISOString(), workspaceRoot: storageRoot, runtimeRoot: rootPath, runner});
            return {mode, serviceName, executionId, workflowId: workflow.id || workflow.name, profileId: profile.id, runner};
        }
        const dockerCommand = ['docker', ...args.slice(0, 5), '--publish', `published=${publishedPort},target=3130,mode=${process.env.AILTIRE_RUNNER_PUBLISH_MODE || 'ingress'}`, ...args.slice(5)];
        console.log(`[runner] launching service ${serviceName}: ${redactedDockerCommand(dockerCommand).join(' ')}`);
        monitorRunner({serviceName, executionId, workflowId: workflow.id || workflow.name, hostRoot: storageRoot, keepRunnerAlive});
        const runner = await runnerConnection(serviceName, publishedPort);
        writeRunnerRecord(storageRoot, executionId, {
            serviceName,
            executionId,
            workflowId: workflow.id || workflow.name,
            state: 'starting',
            startedAt: new Date().toISOString(),
            workspaceRoot: storageRoot,
            runtimeRoot: rootPath,
            runner
        });
        return {mode, serviceName, executionId, workflowId: workflow.id || workflow.name, runner};
    }
};

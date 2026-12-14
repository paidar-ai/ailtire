const fs = require('fs');
const path = require('path');
const {execFile} = require('child_process');
const {promisify} = require('util');
const server = require('@paidar-ai/ailtire');
const exec = promisify(execFile);

const rootPath = path.resolve(__dirname, '../../../../..');
const workflow = process.env.AILTIRE_WORKFLOW ? JSON.parse(process.env.AILTIRE_WORKFLOW) : null;
const sourceMappings = process.env.AILTIRE_SOURCE_MAPPINGS ? JSON.parse(process.env.AILTIRE_SOURCE_MAPPINGS) : [];
const keepRunnerAlive = String(process.env.AILTIRE_RUNNER_KEEP_ALIVE || process.env.AILTIRE_KEEP_RUNNER_ALIVE || '').toLowerCase() === 'true';
const dispatcher = process.env.AILTIRE_EVENT_DISPATCHER
    ? JSON.parse(process.env.AILTIRE_EVENT_DISPATCHER)
    : undefined;
// A standalone runner has no need to print the framework's complete route
// registration table. Keep normal service startup diagnostics unchanged.
process.env.AILTIRE_QUIET_ROUTES = 'true';

function safeExecutionId(id) {
    return String(id).replace(/[^a-zA-Z0-9_.-]/g, '-');
}

function executionSnapshot(execution) {
    const attributes = execution?._attributes || {};
    const steps = Object.values(execution?.steps || {}).map(step => ({
        id: step.id,
        name: step.name || step._attributes?.name,
        state: step._state || step.state,
        attempt: step.attempt,
        inputs: step.inputs,
        outputs: step.outputs,
        error: step.error,
        startedAt: step.startedAt,
        completedAt: step.completedAt
    }));
    return {
        id: execution?.id,
        workflowId: execution?.workflowId || attributes.workflowId,
        workflowVersion: execution?.workflowVersion || attributes.workflowVersion,
        state: execution?._state || execution?.state,
        rootPath: execution?.rootPath || attributes.rootPath,
        inputs: execution?.inputs || attributes.inputs || {},
        context: execution?.context || attributes.context || {},
        outputs: execution?.outputs || attributes.outputs || {},
        history: execution?.history || attributes.history || [],
        steps,
        updatedAt: new Date().toISOString()
    };
}

function persistExecutionState(execution) {
    const root = execution?.rootPath || process.env.AILTIRE_WORKSPACE_ROOT;
    if (!root || !execution?.id) return;
    const directory = path.join(root, '.taic', 'executions', safeExecutionId(execution.id));
    fs.mkdirSync(directory, {recursive: true});
    const file = path.join(directory, 'execution.json');
    const temporary = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(executionSnapshot(execution), null, 2));
    fs.renameSync(temporary, file);
}

const appliedResponses = new Set();

function workflowStepIsWaiting(execution, stepName) {
    if (!execution || !stepName) return null;
    const steps = Array.isArray(execution.steps) ? execution.steps : Object.values(execution.steps || {});
    const step = steps.find(item => (item?.name || item?._attributes?.name) === stepName);
    if (!step) return null;
    const state = String(step._state || step.state || '').toLowerCase();
    return ['waiting', 'waiting-human', 'blocked', 'ready'].includes(state);
}

function activityBundle(workflow) {
    return workflow?.activityBundle || workflow?.implementation?.activityBundle || null;
}

function activityEntries(bundle) {
    if (!bundle?.activities) return [];
    if (Array.isArray(bundle.activities)) return bundle.activities.map(item => [item.ref || item.name, item]);
    return Object.entries(bundle.activities);
}

async function installActivityDependencies(bundle, root) {
    const packageJson = path.resolve(root, bundle?.packageJson || 'package.json');
    if (!fs.existsSync(packageJson)) return;
    const runtime = path.join('/tmp', `ailtire-workflow-${safeExecutionId(process.env.AILTIRE_EXECUTION_ID || 'runtime')}`);
    fs.mkdirSync(runtime, {recursive: true});
    fs.copyFileSync(packageJson, path.join(runtime, 'package.json'));
    const lockfile = path.resolve(root, bundle?.lockfile || 'package-lock.json');
    if (fs.existsSync(lockfile)) fs.copyFileSync(lockfile, path.join(runtime, 'package-lock.json'));
    const command = fs.existsSync(path.join(runtime, 'package-lock.json')) ? 'ci' : 'install';
    await exec('npm', [command, '--omit=dev', '--ignore-scripts', '--prefix', runtime], {windowsHide: true});
    process.env.NODE_PATH = [path.join(runtime, 'node_modules'), process.env.NODE_PATH || ''].filter(Boolean).join(path.delimiter);
    require('module').Module._initPaths();
}

async function loadWorkflowActivities(workflow) {
    const bundle = activityBundle(workflow);
    if (!bundle) return;
    global.interface = global.interface || {};
    const root = path.resolve(bundle.root || '/workflow');
    await installActivityDependencies(bundle, root);
    for (const [ref, descriptor] of activityEntries(bundle)) {
        if (!ref || !descriptor?.module) continue;
        const modulePath = path.resolve(root, descriptor.module);
        if (!modulePath.startsWith(`${root}${path.sep}`) && modulePath !== root) {
            throw new Error(`Workflow activity escapes its bundle root: ${descriptor.module}`);
        }
        if (!fs.existsSync(modulePath)) throw new Error(`Workflow activity module not found: ${modulePath}`);
        delete require.cache[require.resolve(modulePath)];
        const loaded = require(modulePath);
        const functionName = descriptor.function || descriptor.functionName || 'run';
        const fn = functionName === 'default' && typeof loaded === 'function' ? loaded : loaded[functionName];
        if (typeof fn !== 'function') throw new Error(`Workflow activity function not found: ${functionName} in ${modulePath}`);
        const actionName = String(ref).replace(/[\\.]/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
        global.interface[actionName] = {
            friendlyName: `Workflow activity ${ref}`,
            static: true,
            inputs: descriptor.inputs || {},
            outputs: {},
            exits: {success: result => result, json: result => result},
            fn: inputs => fn(inputs || {}, {
                workflow,
                workspaceRoot: process.env.AILTIRE_WORKSPACE_ROOT,
                activityRoot: root
            })
        };
        global.interface[`/${actionName}`] = global.interface[actionName];
    }
}

function installConsoleEventBridge() {
    const originalLog = console.log.bind(console);
    const originalError = console.error.bind(console);
    const publish = (event, stream, values) => {
        const text = values.map(value => typeof value === 'string' ? value : JSON.stringify(value)).join(' ');
        const data = {
            workflowExecutionId: process.env.AILTIRE_EXECUTION_ID,
            executionId: process.env.AILTIRE_EXECUTION_ID,
            stream,
            text: `${text}\n`,
            timestamp: new Date().toISOString()
        };
        try {
            global.AEvent?.emit({event, data});
        } catch (_) {
            // Logging must never break workflow execution.
        }
    };
    console.log = (...values) => {
        originalLog(...values);
        publish('workflow.runner.stdout', 'stdout', values);
    };
    console.error = (...values) => {
        originalError(...values);
        publish('workflow.runner.stderr', 'stderr', values);
    };
}

async function replayDurableResponses(executionId) {
    const root = process.env.AILTIRE_WORKSPACE_ROOT;
    if (!root) return;
    const tasksRoot = path.join(root, '.taic', 'tasks');
    if (!fs.existsSync(tasksRoot)) return;

    for (const entry of fs.readdirSync(tasksRoot, {withFileTypes: true})) {
        if (!entry.isDirectory()) continue;
        const directory = path.join(tasksRoot, entry.name);
        const taskFile = path.join(directory, 'task.json');
        const responseFile = path.join(directory, 'response.json');
        try {
            if (!fs.existsSync(taskFile) || !fs.existsSync(responseFile)) continue;
            const task = JSON.parse(fs.readFileSync(taskFile, 'utf8'));
            if (task.workflowExecutionId !== executionId || task.state !== 'Completed') continue;
            if (appliedResponses.has(task.id)) continue;
            // A response file remains durable after the original request has
            // been consumed. Do not submit it again when the monitor sees the
            // same file on a later poll. If the execution is not in memory,
            // retain the replay behavior for runner-restart recovery.
            const execution = global.AWorkflowExecution?.find?.(executionId);
            const waiting = workflowStepIsWaiting(execution, task.step);
            if (waiting === false) {
                appliedResponses.add(task.id);
                console.log(`[workflow] skipped durable response for ${task.step}: request is no longer open`);
                continue;
            }
            const response = JSON.parse(fs.readFileSync(responseFile, 'utf8'));
            appliedResponses.add(task.id);
            await global.AService.call({actionName: 'p/workflowexecution/respond', opts: {
                requestId: task.id,
                values: response.values || {},
                responder: response.responder || 'workspace-launcher'
            }});
            console.log(`[workflow] ↻ replayed response for ${task.step}`);
        } catch (error) {
            try {
                const task = JSON.parse(fs.readFileSync(taskFile, 'utf8'));
                // A completed durable task can outlive the in-memory request
                // that originally consumed it. Do not replay it forever when
                // the runner is restarted or a workflow has already advanced.
                if (/Human request is not open/i.test(error.message || '')) {
                    appliedResponses.add(task.id);
                    console.log(`[workflow] skipped durable response for ${task.step}: request is no longer open`);
                } else {
                    appliedResponses.delete(task.id);
                }
            } catch (_) { /* ignore incomplete task files */ }
            if (!/Human request is not open/i.test(error.message || '')) {
                console.error(`[workflow] Unable to replay durable response: ${error.message}`);
            }
        }
    }
}

server.listen({
    name: process.env.AILTIRE_RUNNER_NAME || 'WorkflowRunner',
    serviceName: 'microservice',
    version: '1.0.0',
    baseDir: rootPath,
    urlPrefix: '/p',
    target: 'microservice',
    packages: [{path: 'api/Process', prefix: ''}],
    prefix: '/p',
    routes: {},
    host: '0.0.0.0',
    listenHost: '0.0.0.0',
    listenPort: Number(process.env.AILTIRE_RUNNER_PORT || 3130),
    peers: process.env.AILTIRE_RUNNER_PEER_URL ? [{url: process.env.AILTIRE_RUNNER_PEER_URL}] : [],
    disablePeerDiscovery: true,
    services: {},
    eventDispatcher: dispatcher
}).then(async () => {
    installConsoleEventBridge();
    global.ailtire.workflowStateWriter = persistExecutionState;
    if (!workflow) throw new Error('AILTIRE_WORKFLOW is required.');
    await loadWorkflowActivities(workflow);
    const definitionPath = workflow.definitionPath || workflow.implementationPath;
    if (!definitionPath || !fs.existsSync(definitionPath)) throw new Error(`Workflow definition not found: ${definitionPath}`);
    const started = await global.AService.call({actionName: 'p/workflowexecution/launch', opts: {
        workflow,
        target: process.env.AILTIRE_WORKFLOW_TARGET ? JSON.parse(process.env.AILTIRE_WORKFLOW_TARGET) : {rootPath: process.env.AILTIRE_WORKSPACE_ROOT},
        inputs: process.env.AILTIRE_WORKFLOW_INPUTS ? JSON.parse(process.env.AILTIRE_WORKFLOW_INPUTS) : {},
        trigger: process.env.AILTIRE_WORKFLOW_TRIGGER ? JSON.parse(process.env.AILTIRE_WORKFLOW_TRIGGER) : {type: 'manual'},
        // AWorkflowExecution/launch declares this caller-supplied execution
        // identifier as `runId`; using another name is discarded by the
        // action proxy and creates an execution the CLI cannot poll.
        runId: process.env.AILTIRE_EXECUTION_ID || undefined,
        mode: 'in-process'
    }});
    const executionId = process.env.AILTIRE_EXECUTION_ID || started.execution?.id;
    if (!executionId) throw new Error('Workflow runner did not receive an execution ID.');
    const startedExecution = global.AWorkflowExecution?.find?.(executionId);
    if (startedExecution) persistExecutionState(startedExecution);
    const monitor = setInterval(() => {
        replayDurableResponses(executionId).then(() => {
            const execution = global.AWorkflowExecution?.find?.(executionId);
            const state = String(execution?._state || execution?.state || '').toLowerCase();
            if (['completed', 'failed', 'cancelled'].includes(state)) {
                clearInterval(monitor);
                if (keepRunnerAlive) {
                    console.log(`[workflow] Terminal state: ${state}; runner kept alive for inspection.`);
                } else {
                    process.exit(state === 'completed' ? 0 : 1);
                }
            }
        }).catch(error => console.error(`[workflow] Response replay failed: ${error.message}`));
    }, Number(process.env.AILTIRE_RUNNER_POLL_MS || 1000));
    // In inspection mode the monitor must keep the Node process alive after
    // the workflow reaches a terminal state so Docker retains the service.
    if (!keepRunnerAlive) monitor.unref?.();
}).catch(error => {
    console.error('Unable to initialize WorkflowRunner:', error);
    if (!keepRunnerAlive) process.exitCode = 1;
});

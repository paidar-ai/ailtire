function runtimeTarget(directory, target = {}, workspaceMapping) {
    return {
        ...target,
        rootPath: directory,
        directory: target.directory || directory,
        workspaceMapping: workspaceMapping || target.workspaceMapping
    };
}

async function launch(options = {}) {
    const directory = options.directory || options.target?.rootPath || options.target?.directory;
    if (!directory) throw new Error('Ailtire workflow launcher requires a directory.');
    if (!options.workflow) throw new Error('Ailtire workflow launcher requires a workflow.');
    const launchInputs = {
        workflow: options.workflow,
        target: runtimeTarget(directory, options.target, options.workspaceMapping),
        inputs: options.inputs || {},
        trigger: options.trigger || {type: 'manual'},
        mode: options.mode || process.env.AILTIRE_WORKFLOW_LAUNCH_MODE || 'in-process',
        runnerImage: options.runnerImage,
        profileId: options.profileId,
        pilotId: options.pilotId,
        environment: options.environment || {},
        keepRunnerAlive: options.keepRunnerAlive === true
    };
    if (options.executionId || options.runId) launchInputs.runId = options.executionId || options.runId;
    if (options.serviceName) launchInputs.serviceName = options.serviceName;
    return AService.call({actionName: 'p/workflowexecution/launch', opts: launchInputs});
}

module.exports = {launch, runtimeTarget};

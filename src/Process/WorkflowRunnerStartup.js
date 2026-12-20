'use strict';

const {preflightProtectedRunner} = require('./ProtectedRunnerStartup');
const {assertProtectedControlMetadata, controlListenConfig} = require('./ProtectedControl');

async function startWorkflowRunner({server, workflow, protectedRunner = false, approvedDigest, controlMetadata, listenConfig, loadActivities} = {}) {
    if (!server || typeof server.listen !== 'function') throw new Error('Workflow runner server is unavailable');
    if (!workflow) throw new Error('AILTIRE_WORKFLOW is required.');
    const bundle = workflow.activityBundle || workflow.implementation?.activityBundle || null;
    const control = protectedRunner ? assertProtectedControlMetadata(controlMetadata, approvedDigest) : null;
    const validatedBundle = protectedRunner
        ? preflightProtectedRunner({workflow, bundle, root: bundle?.root, approvedDigest})
        : null;
    await server.listen(protectedRunner ? controlListenConfig(listenConfig, control) : listenConfig);
    if (typeof loadActivities === 'function') await loadActivities(workflow, protectedRunner, validatedBundle);
    return Object.freeze({validatedBundle, control});
}

module.exports = {startWorkflowRunner};

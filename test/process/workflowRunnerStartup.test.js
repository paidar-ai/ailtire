const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = global.test || require('node:test').test;
const {computeBundleDigest} = require('../../src/Process/BundleProvenance');
const {startWorkflowRunner} = require('../../src/Process/WorkflowRunnerStartup');
const {createProtectedControlMetadata} = require('../../src/Process/ProtectedControl');

function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ailtire-startup-'));
    fs.mkdirSync(path.join(root, 'activities'));
    fs.writeFileSync(path.join(root, 'activities', 'read.js'), 'module.exports.run = () => ({ok: true});\n');
    const bundle = {root, activities: {read: {module: 'activities/read.js'}}};
    bundle.digest = computeBundleDigest(bundle, root);
    return {root, bundle, workflow: {id: 'ContactLookup', version: '1.0.0', bundleDigest: bundle.digest, activityBundle: bundle}};
}

function fakeServer(events) {
    return {listen: async () => { events.push('listen'); }};
}

test('valid protected startup validates, listens, then loads activities', async () => {
    const {root, bundle, workflow} = fixture();
    const events = [];
    try {
        const result = await startWorkflowRunner({
            server: fakeServer(events), workflow, protectedRunner: true, approvedDigest: bundle.digest,
            controlMetadata: createProtectedControlMetadata({profileId: 'business-read', bundleDigest: bundle.digest}),
            listenConfig: {name: 'test-runner'},
            loadActivities: async () => { events.push('activities'); }
        });
        assert.deepEqual(events, ['listen', 'activities']);
        assert.equal(result.validatedBundle.digest, bundle.digest);
    } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test('invalid provenance fails before listen or activity loading', async () => {
    for (const mutate of [
        bundle => ({...bundle, digest: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'}),
        bundle => ({...bundle, generatedCode: true}),
        bundle => ({...bundle, packageJson: 'package.json'})
    ]) {
        const {root, bundle, workflow} = fixture();
        const events = [];
        try {
            await assert.rejects(startWorkflowRunner({
                server: fakeServer(events), workflow: {...workflow, activityBundle: mutate(bundle)}, protectedRunner: true,
                approvedDigest: bundle.digest, controlMetadata: createProtectedControlMetadata({profileId: 'business-read', bundleDigest: bundle.digest}), listenConfig: {}, loadActivities: async () => { events.push('activities'); }
            }), /Protected bundle denied/);
            assert.deepEqual(events, []);
        } finally { fs.rmSync(root, {recursive: true, force: true}); }
    }
});

test('symlink escape fails before listen or activity loading', async () => {
    const {root, bundle, workflow} = fixture();
    const outside = path.join(os.tmpdir(), `ailtire-startup-outside-${process.pid}-${Date.now()}.js`);
    const events = [];
    try {
        fs.writeFileSync(outside, 'module.exports.run = () => ({outside: true});\n');
        try { fs.symlinkSync(outside, path.join(root, 'activities', 'escape.js'), 'file'); } catch (_) { return; }
        const escaped = {...bundle, activities: {escape: {module: 'activities/escape.js'}}};
        await assert.rejects(startWorkflowRunner({
            server: fakeServer(events), workflow: {...workflow, activityBundle: escaped}, protectedRunner: true,
            approvedDigest: bundle.digest, controlMetadata: createProtectedControlMetadata({profileId: 'business-read', bundleDigest: bundle.digest}), listenConfig: {}, loadActivities: async () => { events.push('activities'); }
        }), /Protected bundle denied/);
        assert.deepEqual(events, []);
    } finally {
        fs.rmSync(root, {recursive: true, force: true});
        fs.rmSync(outside, {force: true});
    }
});

test('untrusted control metadata cannot bypass bundle provenance or start the runner', async () => {
    const {root, bundle, workflow} = fixture();
    const events = [];
    try {
        await assert.rejects(startWorkflowRunner({
            server: fakeServer(events), workflow, protectedRunner: true, approvedDigest: bundle.digest,
            controlMetadata: {route: '/p/socket.io/', profileId: 'caller-selected', bundleDigest: bundle.digest, authMode: 'caller-supplied', progress: true, respond: true, callerConfiguration: true},
            listenConfig: {}, loadActivities: async () => { events.push('activities'); }
        }), /Protected control denied/);
        assert.deepEqual(events, []);
    } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

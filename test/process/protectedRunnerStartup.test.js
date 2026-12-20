const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = global.test || require('node:test').test;
const {computeBundleDigest} = require('../../src/Process/BundleProvenance');
const {preflightProtectedRunner} = require('../../src/Process/ProtectedRunnerStartup');

function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ailtire-runner-'));
    fs.mkdirSync(path.join(root, 'activities'));
    fs.writeFileSync(path.join(root, 'activities', 'read.js'), 'module.exports.run = () => ({ok: true});\n');
    const bundle = {root, activities: {read: {module: 'activities/read.js', function: 'run'}}};
    bundle.digest = computeBundleDigest(bundle, root);
    return {root, bundle, workflow: {id: 'ContactLookup', version: '1.0.0', bundleDigest: bundle.digest}};
}

function assertFailsBeforeStartup(run) {
    let started = false;
    assert.throws(() => {
        run();
        started = true;
    }, /Protected bundle denied/);
    assert.equal(started, false);
}

test('validates approved digest before protected runner startup', () => {
    const {root, bundle, workflow} = fixture();
    try {
        const prepared = preflightProtectedRunner({workflow, bundle, root, approvedDigest: bundle.digest});
        assert.equal(prepared.digest, bundle.digest);
        assert.equal(prepared.runtimeDependencies, false);
    } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test('invalid digest and generated bundle fail before startup', () => {
    const first = fixture();
    try {
        assertFailsBeforeStartup(() => preflightProtectedRunner({workflow: first.workflow, bundle: first.bundle, root: first.root, approvedDigest: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'}));
    } finally { fs.rmSync(first.root, {recursive: true, force: true}); }
    const second = fixture();
    try {
        assertFailsBeforeStartup(() => preflightProtectedRunner({workflow: second.workflow, bundle: {...second.bundle, generatedCode: true}, root: second.root, approvedDigest: second.bundle.digest}));
    } finally { fs.rmSync(second.root, {recursive: true, force: true}); }
});

test('symlink escapes and dependency-install attempts fail before startup', () => {
    const linked = fixture();
    const outside = path.join(os.tmpdir(), `ailtire-runner-outside-${process.pid}-${Date.now()}.js`);
    try {
        fs.writeFileSync(outside, 'module.exports.run = () => ({outside: true});\n');
        try { fs.symlinkSync(outside, path.join(linked.root, 'activities', 'escape.js'), 'file'); } catch (_) { return; }
        const bundle = {...linked.bundle, activities: {escape: {module: 'activities/escape.js'}}};
        assertFailsBeforeStartup(() => preflightProtectedRunner({workflow: linked.workflow, bundle, root: linked.root, approvedDigest: linked.bundle.digest}));
    } finally {
        fs.rmSync(linked.root, {recursive: true, force: true});
        fs.rmSync(outside, {force: true});
    }
    const dependency = fixture();
    try {
        fs.writeFileSync(path.join(dependency.root, 'package.json'), '{"dependencies":{"left-pad":"1.3.0"}}');
        assertFailsBeforeStartup(() => preflightProtectedRunner({workflow: dependency.workflow, bundle: dependency.bundle, root: dependency.root, approvedDigest: dependency.bundle.digest}));
    } finally { fs.rmSync(dependency.root, {recursive: true, force: true}); }
});

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = global.test || require('node:test').test;
const {validateProtectedBundle, computeBundleDigest} = require('../../src/Process/BundleProvenance');

function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ailtire-bundle-'));
    fs.mkdirSync(path.join(root, 'activities'));
    fs.writeFileSync(path.join(root, 'activities', 'read.js'), 'module.exports.run = async () => ({ok: true});\n');
    const bundle = {root, activities: {read: {module: 'activities/read.js', function: 'run'}}};
    bundle.digest = computeBundleDigest(bundle, root);
    return {root, bundle, workflow: {id: 'ContactLookup', version: '1.0.0', bundleDigest: bundle.digest}};
}

test('accepts an immutable bundle whose content matches the approved digest', () => {
    const {root, bundle, workflow} = fixture();
    try {
        const result = validateProtectedBundle({workflow, bundle, root, expectedDigest: bundle.digest});
        assert.equal(result.digest, bundle.digest);
        assert.equal(result.files[0].path, 'activities/read.js');
        assert.ok(path.isAbsolute(result.files[0].realpath));
    } finally {
        fs.rmSync(root, {recursive: true, force: true});
    }
});

test('denies content mutation, digest mismatch, traversal, generated code, and runtime installs', () => {
    const {root, bundle, workflow} = fixture();
    try {
        fs.appendFileSync(path.join(root, 'activities', 'read.js'), 'module.exports.extra = true;\n');
        assert.throws(() => validateProtectedBundle({workflow, bundle, root, expectedDigest: bundle.digest}), /digest/);
        const fresh = fixture();
        try {
            assert.throws(() => validateProtectedBundle({workflow: fresh.workflow, bundle: {...fresh.bundle, digest: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'}, root: fresh.root, expectedDigest: fresh.bundle.digest}), /digest/);
            assert.throws(() => validateProtectedBundle({workflow: fresh.workflow, bundle: {...fresh.bundle, activities: {read: {module: '../outside.js'}}}, root: fresh.root, expectedDigest: fresh.bundle.digest}), /escapes|digest/);
            assert.throws(() => validateProtectedBundle({workflow: fresh.workflow, bundle: {...fresh.bundle, generatedCode: true}, root: fresh.root, expectedDigest: fresh.bundle.digest}), /generated/);
            assert.throws(() => validateProtectedBundle({workflow: fresh.workflow, bundle: {...fresh.bundle, packageJson: 'package.json'}, root: fresh.root, expectedDigest: fresh.bundle.digest}), /dependency/);
        } finally {
            fs.rmSync(fresh.root, {recursive: true, force: true});
        }
    } finally {
        fs.rmSync(root, {recursive: true, force: true});
    }
});

test('denies a symlinked activity that resolves outside the bundle root', () => {
    const {root, bundle, workflow} = fixture();
    const outside = path.join(os.tmpdir(), `ailtire-outside-${process.pid}-${Date.now()}.js`);
    try {
        fs.writeFileSync(outside, 'module.exports.run = () => ({outside: true});\n');
        const link = path.join(root, 'activities', 'escape.js');
        try {
            fs.symlinkSync(outside, link, 'file');
        } catch (_) {
            return;
        }
        const linkedBundle = {...bundle, activities: {escape: {module: 'activities/escape.js'}}};
        assert.throws(() => validateProtectedBundle({workflow: {...workflow, bundleDigest: computeBundleDigest(linkedBundle, root)}, bundle: linkedBundle, root, expectedDigest: workflow.bundleDigest}), /escapes|digest/);
    } finally {
        fs.rmSync(root, {recursive: true, force: true});
        fs.rmSync(outside, {force: true});
    }
});

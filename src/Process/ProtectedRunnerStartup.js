'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {validateProtectedBundle} = require('./BundleProvenance');

function deny(message) {
    throw new Error(`Protected runner denied: ${message}`);
}

function assertNoRuntimeDependencies(bundle, root) {
    if (bundle?.installDependencies === true || bundle?.runtimeInstall === true || bundle?.packageJson || bundle?.lockfile || bundle?.dependencies) {
        deny('runtime dependency installation is not permitted');
    }
    const packageJson = path.resolve(root, 'package.json');
    const lockfile = path.resolve(root, 'package-lock.json');
    if (fs.existsSync(packageJson) || fs.existsSync(lockfile)) deny('runtime dependency installation is not permitted');
}

function preflightProtectedRunner({workflow, bundle, root, approvedDigest} = {}) {
    if (typeof approvedDigest !== 'string' || !/^sha256:[a-f0-9]{64}$/i.test(approvedDigest)) deny('approved bundle digest metadata is missing');
    const bundleRoot = path.resolve(root || bundle?.root || '/workflow');
    const provenance = validateProtectedBundle({workflow, bundle, root: bundleRoot, expectedDigest: approvedDigest});
    assertNoRuntimeDependencies(bundle, bundleRoot);
    return Object.freeze({
        root: provenance.root,
        digest: provenance.digest,
        files: provenance.files,
        generatedCode: false,
        runtimeDependencies: false
    });
}

module.exports = {preflightProtectedRunner, assertNoRuntimeDependencies};

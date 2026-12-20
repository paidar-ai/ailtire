'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DIGEST = /^sha256:[a-f0-9]{64}$/i;

function deny(message) {
    throw new Error(`Protected bundle denied: ${message}`);
}

function digestFile(file) {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function inside(root, file) {
    const relative = path.relative(root, file);
    return relative === '' || (relative && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function safeRealpath(root, candidate, label) {
    let realRoot;
    let realCandidate;
    try {
        realRoot = fs.realpathSync(root);
        realCandidate = fs.realpathSync(candidate);
    } catch (_) {
        deny(`${label} is missing`);
    }
    if (!inside(realRoot, realCandidate)) deny(`${label} escapes bundle root`);
    return realCandidate;
}

function activityEntries(bundle) {
    if (!bundle?.activities) return [];
    if (Array.isArray(bundle.activities)) return bundle.activities.map(item => [item.ref || item.name, item]);
    return Object.entries(bundle.activities);
}

function declaredFiles(bundle) {
    const files = [];
    if (Array.isArray(bundle?.manifest)) {
        for (const item of bundle.manifest) {
            if (typeof item === 'string') files.push({path: item});
            else if (item && typeof item.path === 'string') files.push({path: item.path, digest: item.digest});
            else deny('invalid bundle manifest entry');
        }
    }
    for (const [, descriptor] of activityEntries(bundle)) {
        if (!descriptor || typeof descriptor.module !== 'string') deny('activity module declaration is missing');
        files.push({path: descriptor.module, digest: descriptor.digest || descriptor.fileDigest});
        if (descriptor.generated === true || descriptor.generatedCode === true || descriptor.codeGenerated === true) deny('generated activity code is not permitted');
    }
    if (!files.length) deny('bundle has no declared files');
    const unique = new Map();
    for (const file of files) {
        if (unique.has(file.path) && unique.get(file.path).digest !== file.digest) deny('duplicate file declaration');
        unique.set(file.path, file);
    }
    return [...unique.values()].sort((a, b) => a.path.localeCompare(b.path));
}

function computeBundleDigest(bundle, root) {
    const rootPath = path.resolve(root);
    const files = declaredFiles(bundle).map(file => {
        if (typeof file.path !== 'string' || file.path.length === 0 || path.isAbsolute(file.path)) deny('absolute bundle path');
        const candidate = path.resolve(rootPath, file.path);
        if (!inside(rootPath, candidate)) deny(`bundle path escapes root: ${file.path}`);
        const real = safeRealpath(rootPath, candidate, `bundle file ${file.path}`);
        if (!fs.statSync(real).isFile()) deny(`bundle file is not a regular file: ${file.path}`);
        const contentDigest = digestFile(real);
        if (file.digest !== undefined && (!DIGEST.test(String(file.digest)) || String(file.digest).toLowerCase() !== `sha256:${contentDigest}`)) deny(`file digest mismatch: ${file.path}`);
        return `${file.path.replace(/\\/g, '/')}:sha256:${contentDigest}`;
    });
    return `sha256:${crypto.createHash('sha256').update(files.join('\n')).digest('hex')}`;
}

function validateProtectedBundle({workflow, bundle, root, expectedDigest} = {}) {
    if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) deny('activity bundle is required');
    if (workflow?.generated === true || workflow?.generatedCode === true || workflow?.allowGeneratedCode === true) deny('generated workflow code is not permitted');
    if (bundle.generated === true || bundle.generatedCode === true || bundle.allowGeneratedCode === true) deny('generated code is not permitted');
    if (bundle.installDependencies === true || bundle.runtimeInstall === true || bundle.dependencies || bundle.packageJson || bundle.lockfile) deny('runtime dependency installation is not permitted');
    const rootPath = path.resolve(root || bundle.root || '/workflow');
    if (!fs.existsSync(rootPath) || !fs.statSync(rootPath).isDirectory()) deny('bundle root is missing');
    const declaredDigest = bundle.digest || bundle.bundleDigest || expectedDigest;
    if (typeof declaredDigest !== 'string' || !DIGEST.test(declaredDigest)) deny('immutable bundle digest is required');
    if (expectedDigest !== undefined && String(declaredDigest).toLowerCase() !== String(expectedDigest).toLowerCase()) deny('bundle digest does not match approved profile');
    const workflowDigest = workflow?.bundleDigest || workflow?.workflowDigest || workflow?.definitionDigest;
    if (workflowDigest !== undefined && String(declaredDigest).toLowerCase() !== String(workflowDigest).toLowerCase()) deny('bundle digest does not match workflow identity');
    const computedDigest = computeBundleDigest(bundle, rootPath);
    if (computedDigest.toLowerCase() !== declaredDigest.toLowerCase()) deny('bundle content digest mismatch');
    const files = declaredFiles(bundle).map(file => ({path: file.path, realpath: safeRealpath(rootPath, path.resolve(rootPath, file.path), `bundle file ${file.path}`)}));
    return Object.freeze({root: fs.realpathSync(rootPath), digest: computedDigest, files: Object.freeze(files)});
}

module.exports = {validateProtectedBundle, computeBundleDigest, safeRealpath, DIGEST};

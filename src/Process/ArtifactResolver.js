'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {fileURLToPath} = require('node:url');
const {pipeline} = require('node:stream/promises');
const {Readable} = require('node:stream');
const {S3Client, GetObjectCommand, PutObjectCommand} = require('@aws-sdk/client-s3');
const {Storage} = require('@google-cloud/storage');

const DIGEST = /^sha256:[a-f0-9]{64}$/i;

function fail(message) {
    throw new Error(`Artifact resolver: ${message}`);
}

function normalizeRoots(roots, label) {
    if (!Array.isArray(roots)) fail(`${label} must be an array`);
    return roots.map(root => {
        if (typeof root !== 'string' || !root) fail(`invalid ${label} entry`);
        return path.resolve(root);
    });
}

function isWithin(candidate, root) {
    const relative = path.relative(root, candidate);
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function assertWithin(candidate, roots, label) {
    const resolved = path.resolve(candidate);
    if (!roots.some(root => isWithin(resolved, root))) fail(`${label} is outside the allowed roots`);
    return resolved;
}

function validateDigest(value) {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string' || !DIGEST.test(value)) fail('sha256 must use sha256:<64 hex characters>');
    return value.slice('sha256:'.length).toLowerCase();
}

function parseUri(value) {
    if (typeof value !== 'string' || !value) fail('artifact URI is required');
    let uri;
    try {
        uri = new URL(value);
    } catch (error) {
        fail(`invalid artifact URI: ${error.message}`);
    }
    const scheme = uri.protocol.slice(0, -1).toLowerCase();
    if (!['s3', 'gs', 'file'].includes(scheme)) fail(`unsupported URI scheme: ${scheme}`);
    if (scheme === 'file') {
        if (uri.hostname && uri.hostname !== 'localhost') fail('UNC file URIs are not allowed');
        if (uri.search || uri.hash) fail('file URI cannot contain query or fragment');
        return {scheme, path: fileURLToPath(uri)};
    }
    if (!uri.hostname) fail(`${scheme} URI must include a bucket`);
    const key = decodeURIComponent(uri.pathname.replace(/^\//, ''));
    if (!key) fail(`${scheme} URI must include an object key`);
    return {scheme, bucket: uri.hostname, key};
}

function readable(value) {
    if (value && typeof value.pipe === 'function') return value;
    if (value && typeof value.transformToByteArray === 'function') return Readable.from(value.transformToByteArray());
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) return Readable.from([value]);
    fail('provider returned an unsupported response body');
}

async function hashFile(filePath) {
    const hash = crypto.createHash('sha256');
    await pipeline(fs.createReadStream(filePath), async function* (source) {
        for await (const chunk of source) {
            hash.update(chunk);
            yield chunk;
        }
    }, new (require('node:stream').Writable)({write(_chunk, _encoding, callback) { callback(); }}));
    return hash.digest('hex');
}

class ArtifactResolver {
    constructor({s3, gcs, fileRoots = [], outputRoots = [], tempRoot} = {}) {
        this.fileRoots = normalizeRoots(fileRoots, 'file roots');
        this.outputRoots = normalizeRoots(outputRoots, 'output roots');
        this.tempRoot = path.resolve(tempRoot || path.join(os.tmpdir(), 'ailtire-artifacts'));

        this.s3 = s3?.client || (s3 ? new S3Client({
            region: s3.region || process.env.AWS_REGION || 'us-east-1',
            endpoint: s3.endpoint,
            forcePathStyle: s3.forcePathStyle !== false,
            credentials: s3.credentials
        }) : null);
        this.gcs = gcs?.storage || (gcs ? new Storage(gcs.options || {}) : null);
    }

    async stage({uri, relativePath, sha256, size} = {}, destinationRoot) {
        const parsed = parseUri(uri);
        const expectedDigest = validateDigest(sha256);
        if (typeof relativePath !== 'string' || !relativePath || path.isAbsolute(relativePath) || relativePath.split(/[\\/]/).includes('..')) {
            fail('relativePath must be a safe relative path');
        }
        const root = path.resolve(destinationRoot || this.tempRoot);
        const destination = assertWithin(path.join(root, relativePath), [root], 'staging destination');
        await fsp.mkdir(path.dirname(destination), {recursive: true});
        const temporary = path.join(path.dirname(destination), `.${path.basename(destination)}.${process.pid}.part`);
        try {
            if (parsed.scheme === 'file') {
                const source = assertWithin(await fsp.realpath(parsed.path), this.fileRoots, 'file source');
                await pipeline(fs.createReadStream(source), fs.createWriteStream(temporary));
            } else if (parsed.scheme === 's3') {
                if (!this.s3) fail('S3 provider is not configured');
                const response = await this.s3.send(new GetObjectCommand({Bucket: parsed.bucket, Key: parsed.key}));
                await pipeline(readable(response.Body), fs.createWriteStream(temporary));
            } else {
                if (!this.gcs) fail('GCS provider is not configured');
                await pipeline(this.gcs.bucket(parsed.bucket).file(parsed.key).createReadStream(), fs.createWriteStream(temporary));
            }
            const actualSize = (await fsp.stat(temporary)).size;
            const actualDigest = await hashFile(temporary);
            if (size !== undefined && Number(size) !== actualSize) fail(`size mismatch for ${uri}`);
            if (expectedDigest && expectedDigest !== actualDigest) fail(`checksum mismatch for ${uri}`);
            await fsp.rename(temporary, destination);
            return {uri, path: destination, size: actualSize, sha256: `sha256:${actualDigest}`};
        } catch (error) {
            await fsp.rm(temporary, {force: true}).catch(() => {});
            throw error;
        }
    }

    async upload({path: sourcePath, uri, contentType, sha256} = {}) {
        if (typeof sourcePath !== 'string' || !sourcePath) fail('output path is required');
        const source = assertWithin(await fsp.realpath(sourcePath), this.outputRoots, 'output source');
        const stat = await fsp.stat(source);
        if (!stat.isFile()) fail('output source must be a regular file');
        const actualDigest = await hashFile(source);
        const expectedDigest = validateDigest(sha256);
        if (expectedDigest && expectedDigest !== actualDigest) fail(`checksum mismatch for output ${sourcePath}`);
        const parsed = parseUri(uri);
        if (parsed.scheme === 'file') {
            const destination = assertWithin(parsed.path, this.fileRoots, 'file destination');
            await fsp.mkdir(path.dirname(destination), {recursive: true});
            assertWithin(await fsp.realpath(path.dirname(destination)), this.fileRoots, 'file destination parent');
            if (await fsp.stat(destination).then(() => true).catch(() => false)) {
                assertWithin(await fsp.realpath(destination), this.fileRoots, 'file destination');
            }
            await fsp.copyFile(source, destination);
        } else if (parsed.scheme === 's3') {
            if (!this.s3) fail('S3 provider is not configured');
            await this.s3.send(new PutObjectCommand({
                Bucket: parsed.bucket,
                Key: parsed.key,
                Body: fs.createReadStream(source),
                ...(contentType ? {ContentType: contentType} : {})
            }));
        } else {
            if (!this.gcs) fail('GCS provider is not configured');
            await this.gcs.bucket(parsed.bucket).upload(source, {
                destination: parsed.key,
                resumable: true,
                ...(contentType ? {metadata: {contentType}} : {})
            });
        }
        return {uri, path: source, size: stat.size, sha256: `sha256:${actualDigest}`};
    }
}

module.exports = {ArtifactResolver, parseUri};

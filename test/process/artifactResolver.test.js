'use strict';

const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {Readable} = require('node:stream');
const {pathToFileURL} = require('node:url');
const test = global.test || require('node:test').test;
const {ArtifactResolver, parseUri} = require('../../src/Process/ArtifactResolver');

test('parses supported artifact URI schemes', () => {
    assert.deepEqual(parseUri('s3://bucket/path/to/file.mp4'), {scheme: 's3', bucket: 'bucket', key: 'path/to/file.mp4'});
    assert.deepEqual(parseUri('gs://bucket/path/to/file.md'), {scheme: 'gs', bucket: 'bucket', key: 'path/to/file.md'});
    assert.equal(parseUri('file:///C:/DTA/input.mp4').scheme, 'file');
    assert.throws(() => parseUri('https://example.test/file.mp4'), /unsupported URI scheme/);
});

test('stages file inputs, verifies checksum, and rejects paths outside the allowlist', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ailtire-artifact-test-'));
    const allowed = path.join(root, 'allowed');
    const staging = path.join(root, 'staging');
    await fsp.mkdir(allowed, {recursive: true});
    const source = path.join(allowed, 'source.txt');
    await fsp.writeFile(source, 'artifact contents');
    const resolver = new ArtifactResolver({fileRoots: [allowed], outputRoots: [staging], tempRoot: staging});
    const staged = await resolver.stage({
        uri: pathToFileURL(source).href,
        relativePath: 'episode/source.txt',
        sha256: `sha256:${'0'.repeat(64)}`
    }).catch(error => error);
    assert.match(staged.message, /checksum mismatch/);
    const contents = 'artifact contents';
    const crypto = require('node:crypto');
    const digest = `sha256:${crypto.createHash('sha256').update(contents).digest('hex')}`;
    const result = await resolver.stage({uri: pathToFileURL(source).href, relativePath: 'episode/source.txt', sha256: digest}, staging);
    assert.equal(await fsp.readFile(result.path, 'utf8'), contents);
    await fsp.writeFile(path.join(root, 'outside.txt'), 'no');
    await assert.rejects(() => resolver.stage({uri: pathToFileURL(path.join(root, 'outside.txt')).href, relativePath: 'x'}, staging), /outside the allowed roots/);
});

test('downloads and uploads through S3 without exposing provider credentials', async () => {
    let uploaded;
    const client = {send: async command => {
        if (command.constructor.name === 'GetObjectCommand') return {Body: Readable.from(['s3 input'])};
        uploaded = command.input;
        return {};
    }};
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ailtire-s3-test-'));
    const resolver = new ArtifactResolver({s3: {client}, outputRoots: [root], fileRoots: [root], tempRoot: root});
    const staged = await resolver.stage({uri: 's3://bucket/input.txt', relativePath: 'input.txt'}, root);
    assert.equal(await fsp.readFile(staged.path, 'utf8'), 's3 input');
    await resolver.upload({path: staged.path, uri: 's3://bucket/output.txt', contentType: 'text/plain'});
    assert.equal(uploaded.Bucket, 'bucket');
    assert.equal(uploaded.Key, 'output.txt');
    assert.equal(uploaded.ContentType, 'text/plain');
});

test('uploads through GCS and restricted file destinations', async () => {
    const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ailtire-gcs-test-'));
    const source = path.join(root, 'source.txt');
    const destination = path.join(root, 'copy.txt');
    await fsp.writeFile(source, 'gcs input');
    let uploaded;
    const storage = {bucket: () => ({upload: async (file, options) => { uploaded = {file, options}; }})};
    const resolver = new ArtifactResolver({gcs: {storage}, fileRoots: [root], outputRoots: [root]});
    await resolver.upload({path: source, uri: 'gs://bucket/output.txt', contentType: 'text/plain'});
    assert.equal(uploaded.options.destination, 'output.txt');
    await resolver.upload({path: source, uri: pathToFileURL(destination).href});
    assert.equal(await fsp.readFile(destination, 'utf8'), 'gcs input');
});

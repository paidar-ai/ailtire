const path = require('node:path');
const {execFileSync} = require('node:child_process');

describe('credential management framework loading', () => {
    it('bootstraps the framework and registers the native credential package models', () => {
        const root = path.resolve(__dirname, '../..');
        const script = `
            const fs = require('node:fs');
            const os = require('node:os');
            const nodePath = require('node:path');
            const artifact = nodePath.resolve(process.cwd(), '.ailtire', 'workflow-events');
            process.on('exit', () => fs.rmSync(artifact, {recursive: true, force: true}));
            const temp = fs.mkdtempSync(nodePath.join(os.tmpdir(), 'ailtire-loader-'));
            global.ailtire = {config: {baseDir: process.cwd()}};
            global.classes = {};
            global.packages = {};
            require('./src/BootStrap').init(process.cwd());
            global.AActor.loadAll = () => ({});
            global.ANote.loadAll = () => ([]);
            global.AEvent.emit = () => {};
            global.ailtire.config.baseDir = temp;
            const root = require('./src/Server/Loader').processPackage(process.cwd());
            fs.rmSync(artifact, {recursive: true, force: true});
            const pkg = global.packages.CredentialManagement;
            if (!pkg || pkg.name !== 'CredentialManagement') process.exit(11);
            if (!root || root.name !== 'Ailtire') process.exit(16);
            for (const name of ['ACredential', 'ACredentialProvider', 'AAuthenticationProfile']) {
                if (typeof global[name] !== 'function') process.exit(12);
                if (!global.classes[name]) process.exit(13);
            }
            if (global.ACredential.definition.attributes.reference.type !== 'json') process.exit(14);
            if (Object.hasOwn(global.ACredential.definition.attributes, 'token')) process.exit(15);
            fs.rmSync(temp, {recursive: true, force: true});
        `;
        expect(() => execFileSync(process.execPath, ['-e', script], {
            cwd: root,
            stdio: 'pipe',
            windowsHide: true,
        })).not.toThrow();
    });
});

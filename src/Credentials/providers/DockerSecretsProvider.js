const fs = require('node:fs/promises');
const path = require('node:path');
const CredentialProvider = require('../CredentialProvider');
class DockerSecretsProvider extends CredentialProvider {
    #directory;
    constructor({directory='/run/secrets'}={}) {super(); this.#directory=directory;}
    async get({fields}) {
        const values = Object.create(null);
        try {
            for (const [name,file] of Object.entries(fields)) {
                if (!/^[a-zA-Z0-9_-]+$/.test(file)) throw new Error('Invalid file');
                values[name] = (await fs.readFile(path.join(this.#directory,file),'utf8')).trim();
                if (!values[name]) throw new Error('Empty secret');
            }
        } catch {throw new Error('Docker secret retrieval failed');}
        return values;
    }
    async health() {try {await fs.access(this.#directory); return true;} catch {return false;}}
}
module.exports = DockerSecretsProvider;

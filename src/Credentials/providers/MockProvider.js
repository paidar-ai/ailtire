const CredentialProvider = require('../CredentialProvider');
class MockProvider extends CredentialProvider {
    #values;
    constructor(values = {}) { super(); this.#values = values; }
    async get({key}) {
        if (!Object.hasOwn(this.#values, key)) throw new Error('Mock credential unavailable');
        return {...this.#values[key]};
    }
    async health() { return true; }
}
module.exports = MockProvider;

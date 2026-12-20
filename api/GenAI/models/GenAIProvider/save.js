const path = require('path');
const fs = require('fs');
const {serializeGenAIProviderMetadata} = require('../../../../src/AI/GenAIProviderMetadata');

module.exports = {
    friendlyName: 'save',
    description: 'Save the GenAIProvider to the .ailtire/GenAIProvider/',
    static: false, // True is for Class methods. False is for object based.
    inputs: {legacyCredentialRef: {type: 'string'}},
    outputs: {
        "retval": {
            "type": "GenAIProvider",
            "description": "GenAIProvider saved"
        }
    },
    exits: {
        json: (obj) => {
            return obj;
        },
    },

    fn: function (obj, inputs, env) {
        const json = JSON.parse(serializeGenAIProviderMetadata(obj._attributes, {legacyCredentialRef: inputs?.legacyCredentialRef}));
        let dir = path.resolve(global.ailtire.config.baseDir, `.ailtire/GenAIProvider/`);
        if(!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        fs.writeFileSync(path.resolve(global.ailtire.config.baseDir, `.ailtire/GenAIProvider/${obj.name}.json`), JSON.stringify(json, null, 2));
        return obj;
    }
};

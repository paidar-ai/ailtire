const AOpenAI = require("../../../../src/AI/AOpenAI");
const AOVMS = require("../../../../src/AI/AOVMS");
const AOLlama = require("../../../../src/AI/AOLlama");
const {migrateGenAIProviderMetadata} = require("../../../../src/AI/GenAIProviderMetadata");

module.exports = {
    friendlyName: 'create',
    description: 'Description of the method',
    static: false, // True is for Class methods. False is for object based.
    inputs: {},
    outputs: {
        "retval": {
            "type": "GenAIProvider",
            "description": "A newly created GenAIProvider instance."
        }
    },
    exits: {},

    fn: function (obj, inputs, env) {
        Object.assign(obj._attributes, migrateGenAIProviderMetadata(obj._attributes));
        if (!obj.adaptorName) {
            obj.adaptorName = "ollama";
        }
        const adaptorConfig = {...obj._attributes, resolveCredential: global.ailtire?.credentialResolver};
        switch (obj.adaptorName) {
            case "ollama":
                obj._adaptor = new AOLlama(adaptorConfig);
                break;
            case 'openai':
                obj._adaptor = new AOpenAI(adaptorConfig);
                break;
            case 'ovms':
                obj._adaptor = new AOVMS(adaptorConfig);
                break;
            default:
                obj._adaptor = new AOLlama(adaptorConfig);
                break;
        }
        return obj;
    }
};

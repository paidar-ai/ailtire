const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = global.test || require('node:test').test;
const loader = require('../../api/Process/models/AWorkflowDefinition/load');

test('preserves activity credential declarations through workflow registration', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ailtire-activity-'));
    const workflowDirectory = path.join(root, 'workflows', 'test');
    const activities = path.join(workflowDirectory, 'activities');
    fs.mkdirSync(activities, {recursive: true});
    const file = path.join(activities, 'lookup.js');
    fs.writeFileSync(file, "module.exports = { credentials: [{alias: 'crm-read', operations: ['lookup']}], outputs: ['name'], fn: async () => ({name: 'Ada'}) };\n");
    const previous = {actions: global.actions, interface: global.interface, topPackage: global.topPackage};
    global.actions = {};
    global.interface = {};
    global.topPackage = {shortname: 'test'};
    try {
        const registered = loader.registerWorkflowActivities(path.join(workflowDirectory, 'workflow.js'));
        assert.deepEqual(registered, ['test/lookup']);
        assert.deepEqual(global.interface['test/lookup'].credentials, [{alias: 'crm-read', operations: ['lookup']}]);
        assert.deepEqual(global.interface['test/lookup'].outputs, ['name']);
    } finally {
        global.actions = previous.actions;
        global.interface = previous.interface;
        global.topPackage = previous.topPackage;
        fs.rmSync(root, {recursive: true, force: true});
    }
});

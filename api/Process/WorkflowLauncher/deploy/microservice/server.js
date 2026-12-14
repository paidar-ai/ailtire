const path = require('path');
const server = require('@paidar-ai/ailtire');

const rootPath = path.resolve(__dirname, '../../../../..');
server.listen({
    name: process.env.WL_NAME || 'AiltireWorkflowLauncher',
    serviceName: 'microservice',
    version: '1.0.0',
    baseDir: rootPath,
    urlPrefix: '/wl',
    target: 'microservice',
    packages: [{path: 'api/Process', prefix: ''}],
    prefix: '/wl',
    routes: {},
    listenPort: Number(process.env.WL_PORT || 3120),
    peers: [],
    services: {}
}).catch(error => {
    console.error('Unable to initialize Ailtire WorkflowLauncher:', error);
    process.exitCode = 1;
});

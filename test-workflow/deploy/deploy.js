
module.exports = {
    name: 'test-workflow',
    contexts: {
        dev: {
            type: 'swarm',
            tag: 'test-workflow_dev',
            file: 'docker-compose.yml',
            env: {}
        },
        test: {
            type: 'swarm',
            tag: 'test-workflow_test',
            file: 'docker-compose.yml',
            env: {}
        },
        prod: {
            type: 'swarm',
            tag: 'test-workflow_prod',
            file: 'docker-compose.yml',
            env: {}
        }
    }
}

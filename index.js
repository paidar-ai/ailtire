const Server = require('./src/Server');

Server.ArtifactResolver = require('./src/Process/ArtifactResolver').ArtifactResolver;

module.exports = Server;

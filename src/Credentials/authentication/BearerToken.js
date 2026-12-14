const AuthenticationHandler = require('../AuthenticationHandler');
class BearerToken extends AuthenticationHandler {
    async headers(material) {
        if (!material.token) throw new Error('Token unavailable');
        return {Authorization: `Bearer ${material.token}`};
    }
}
module.exports = BearerToken;

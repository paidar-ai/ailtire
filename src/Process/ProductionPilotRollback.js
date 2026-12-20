'use strict';

function deny() { throw new Error('Production pilot rollback failed'); }

async function executeProductionPilotRollback({hooks, reason='protected pilot launch failure', pilotId}={}) {
    if (!hooks||typeof hooks!=='object'||typeof hooks.disableProfile!=='function'||typeof hooks.stopRunner!=='function'||typeof hooks.restoreDeployment!=='function') deny();
    const context=Object.freeze({pilotId,reason:'protected pilot launch failure'});
    try {
        await hooks.disableProfile(context);
        await hooks.stopRunner(context);
        if (typeof hooks.revokeCredential==='function') await hooks.revokeCredential(context);
        await hooks.restoreDeployment(context);
    } catch { deny(); }
    return Object.freeze({pilotId,rolledBack:true});
}

module.exports={executeProductionPilotRollback};

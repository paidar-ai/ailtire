// Proposed action integration; not executable until dispatch binding is implemented.
module.exports = {
  friendlyName:'readContact',
  description:'Read an approved contact',
  credentials:{crm:{alias:'example.crm',required:true}},
  inputs:{id:{type:'string',required:true}},
  fn: async function(inputs, env) {
    return env.credentials.crm.request({operation:'read',params:{id:inputs.id}});
  }
};

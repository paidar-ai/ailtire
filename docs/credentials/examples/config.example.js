// Illustrative private registry shape. Do not copy real configuration into public Git.
// Compatible with phase-1 manager after instantiating provider/handler maps.
module.exports = {
  providerConfigs: {
    business: {type:'OnePasswordConnect', url:'http://op-connect_connect-api:8080', tokenFile:'/run/secrets/op_connect_token'}
  },
  credentials: {
    'example.crm': {enabled:true, provider:'business', profile:'example-bearer', allowedActions:['crm/contact/read'], reference:{vaultId:'VAULT_ID', itemId:'ITEM_ID', fields:{token:'FIELD_ID'}}}
  },
  profiles: {
    'example-bearer': {type:'bearer', baseUrl:'https://example.invalid', operations:{read:{method:'GET', path:'/contacts/{id}', allowedActions:['crm/contact/read'], outputFields:['id','name']}}}
  },
  // Proposed launcher config, not existing Ailtire runtime syntax.
  executionProfiles: {
    'business-read': {allowedWorkflows:['ContactLookup:1.0.0'], aliases:['example.crm'], networks:['credential-network'], secrets:[{source:'op_business_token_v1',target:'op_connect_token'}], dockerSocket:false, generatedCode:false, publishPort:false, allowedEnvironment:[], runnerImage:'REPLACE_WITH_APPROVED_IMAGE_DIGEST', bundleDigest:'REPLACE_WITH_APPROVED_BUNDLE_DIGEST'}
  }
};

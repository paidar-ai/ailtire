# Production approval configuration input guide

Use this guide with [`production-pilot.approval-record.example.json`](../examples/production-pilot.approval-record.example.json). The file is intentionally non-deployable until every `REPLACE_*` value is replaced by an operator and the three approvers have approved the exact configuration.

## Exact entry points

| Value | JSON location | What to enter |
|---|---|---|
| Pilot ID | `pilotId` | Server-owned pilot name, for example `pilot-crm-read` |
| Execution profile ID | `profileId` | Exact protected profile ID, for example `business-read` |
| Workflow ID | `workflowId` | Exact registered workflow ID/name |
| Workflow version | `workflowVersion` | Exact approved workflow version |
| Bundle digest | `bundleDigest` | Full lowercase `sha256:` digest of the approved activity bundle |
| Approval start | `approvedAt` | ISO-8601 timestamp when the quorum approved |
| Approval expiry | `expiresAt` | ISO-8601 expiry before which the pilot must be reviewed again |
| Operational owner ID | `owner.id` | Verified production principal ID of the accountable owner |
| Owner team | `owner.team` | Internal team identifier |
| Escalation route | `owner.escalation` | Non-secret on-call route, ticket queue, or incident channel |
| Previous image digest | `rollback.previousImageDigest` | Full digest of the last known-good runner image |
| Owner approval | `approvals[0]` | Set `role` to `owner`, then enter that approver’s principal ID and timestamps |
| Security approval | `approvals[1]` | Set `role` to `security`, then enter that approver’s principal ID and timestamps |
| Operations approval | `approvals[2]` | Set `role` to `operations`, then enter that approver’s principal ID and timestamps |

## Example with non-secret placeholders

```json
{
  "status": "pending-operator-input",
  "pilotId": "REPLACE_WITH_PILOT_ID",
  "profileId": "REPLACE_WITH_PROFILE_ID",
  "workflowId": "REPLACE_WITH_WORKFLOW_ID",
  "workflowVersion": "REPLACE_WITH_WORKFLOW_VERSION",
  "bundleDigest": "sha256:REPLACE_WITH_64_HEX_DIGEST",
  "approvedAt": "REPLACE_WITH_ISO8601_APPROVAL_TIME",
  "expiresAt": "REPLACE_WITH_ISO8601_EXPIRY_TIME",
  "approvals": [
    {"role":"owner","principalId":"REPLACE_WITH_OWNER_PRINCIPAL_ID","verified":true,"approvedAt":"REPLACE","expiresAt":"REPLACE"},
    {"role":"security","principalId":"REPLACE_WITH_SECURITY_PRINCIPAL_ID","verified":true,"approvedAt":"REPLACE","expiresAt":"REPLACE"},
    {"role":"operations","principalId":"REPLACE_WITH_OPERATIONS_PRINCIPAL_ID","verified":true,"approvedAt":"REPLACE","expiresAt":"REPLACE"}
  ],
  "owner": {
    "id": "REPLACE_WITH_OWNER_PRINCIPAL_ID",
    "team": "REPLACE_WITH_OWNER_TEAM",
    "escalation": "REPLACE_WITH_ESCALATION_ROUTE"
  },
  "rollback": {
    "emergencyStop": true,
    "tested": false,
    "previousImageDigest": "sha256:REPLACE_WITH_PRIOR_IMAGE_DIGEST"
  }
}
```

Before changing `status` or saving the record, verify:

1. The profile, workflow/version, and bundle digest match the server-approved registry.
2. The three principal IDs are distinct, verified, and correspond to the named owner/security/operations approvers.
3. All approval timestamps are valid, the expiry is in the future, and the rollback image is a known-good digest.
4. `rollback.tested` is changed to `true` only after the rollback drill succeeds.
5. No token, password, OAuth secret, Connect credential, field value, or secret-bearing environment value appears anywhere in the record.

The production approval record contains metadata only. Store Connect credentials, access tokens, OAuth client secrets, and refresh tokens in the approved secret system; never put them in this file or send them in chat.

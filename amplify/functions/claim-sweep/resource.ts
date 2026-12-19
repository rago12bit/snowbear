import { defineFunction } from '@aws-amplify/backend';

export const claimSweep = defineFunction({
  name: 'claim-sweep',
  // Claims are held for hours; a look every quarter hour hands lapsed ones back promptly.
  schedule: 'every 15m',
  timeoutSeconds: 60,
  resourceGroupName: 'data',
});

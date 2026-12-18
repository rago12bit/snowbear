import { defineFunction } from '@aws-amplify/backend';

export const shelterSync = defineFunction({
  name: 'shelter-sync',
  // DUSIB updates its report through the day; four looks a day keeps the beds current.
  schedule: 'every 6h',
  timeoutSeconds: 120,
  resourceGroupName: 'data',
});

import { defineFunction } from '@aws-amplify/backend';

export const ops = defineFunction({
  name: 'ops',
  timeoutSeconds: 20,
  memoryMB: 256,
  resourceGroupName: 'data',
});

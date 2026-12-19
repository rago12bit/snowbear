import { defineFunction } from '@aws-amplify/backend';

export const roads = defineFunction({
  name: 'roads',
  timeoutSeconds: 15,
  memoryMB: 256,
  resourceGroupName: 'data',
});

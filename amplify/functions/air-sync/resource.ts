import { defineFunction, secret } from '@aws-amplify/backend';

export const airSync = defineFunction({
  name: 'air-sync',
  schedule: 'every 30m',
  timeoutSeconds: 120,
  resourceGroupName: 'data',
  environment: {
    OPENAQ_API_KEY: secret('OPENAQ_API_KEY'),
  },
});

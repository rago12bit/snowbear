import { defineFunction, secret } from '@aws-amplify/backend';

export const fogCheck = defineFunction({
  name: 'fog-check',
  schedule: 'every 5m',
  timeoutSeconds: 60,
  resourceGroupName: 'data',
  environment: {
    // Optional live status endpoint: GET {url}/{trainNo} -> { delayMin, updatedAt }
    TRAIN_STATUS_URL: '',
    VAPID_PRIVATE_KEY: secret('VAPID_PRIVATE_KEY'),
  },
});

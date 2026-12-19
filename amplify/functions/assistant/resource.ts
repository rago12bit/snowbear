import { defineFunction } from '@aws-amplify/backend';

export const assistant = defineFunction({
  name: 'assistant',
  timeoutSeconds: 20,
  memoryMB: 256,
  resourceGroupName: 'data',
  environment: {
    MODEL_ID: 'us.anthropic.claude-haiku-5-5',
  },
});

import { defineFunction } from '@aws-amplify/backend';

export const recipeAgent = defineFunction({
  name: 'recipe-agent',
  timeoutSeconds: 300,
  memoryMB: 1024,
  resourceGroupName: 'data',
  environment: {
    // Leave empty to use the Strands default Bedrock model.
    BEDROCK_MODEL_ID: '',
  },
});

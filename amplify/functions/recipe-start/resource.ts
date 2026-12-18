import { defineFunction } from '@aws-amplify/backend';

export const recipeStart = defineFunction({
  name: 'recipe-start',
  timeoutSeconds: 30,
  resourceGroupName: 'data',
});

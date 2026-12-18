import { defineFunction } from '@aws-amplify/backend';

export const recipeIngest = defineFunction({
  name: 'recipe-ingest',
  timeoutSeconds: 30,
  // Lives with the bucket that triggers it, to avoid a circular stack reference.
  resourceGroupName: 'storage',
});

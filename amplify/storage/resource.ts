import { defineStorage } from '@aws-amplify/backend';
import { recipeIngest } from '../functions/recipe-ingest/resource';

export const storage = defineStorage({
  name: 'snowbearMedia',
  access: (allow) => ({
    'recipes/{entity_id}/*': [
      allow.entity('identity').to(['read', 'write', 'delete']),
      allow.resource(recipeIngest).to(['read']),
    ],
    'transcripts/*': [allow.resource(recipeIngest).to(['write'])],
  }),
  triggers: {
    onUpload: recipeIngest,
  },
});

import { defineStorage } from '@aws-amplify/backend';

export const storage = defineStorage({
  name: 'snowbearMedia',
  access: (allow) => ({
    'recipes/{entity_id}/*': [allow.entity('identity').to(['read', 'write', 'delete'])],
  }),
});

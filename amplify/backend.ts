import { defineBackend } from '@aws-amplify/backend';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { fogCheck } from './functions/fog-check/resource';
import { airSync } from './functions/air-sync/resource';
import { shelterSync } from './functions/shelter-sync/resource';

defineBackend({ auth, data, fogCheck, airSync, shelterSync });

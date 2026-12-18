import { defineBackend } from '@aws-amplify/backend';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Stack } from 'aws-cdk-lib';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { fogCheck } from './functions/fog-check/resource';
import { airSync } from './functions/air-sync/resource';
import { shelterSync } from './functions/shelter-sync/resource';

const backend = defineBackend({ auth, data, fogCheck, airSync, shelterSync });

// The shelter job looks up shelters DUSIB gives no place for with Amazon Location Service.
const shelterLambda = backend.shelterSync.resources.lambda;
shelterLambda.addToRolePolicy(
  new PolicyStatement({
    actions: ['geo-places:Geocode'],
    resources: [`arn:aws:geo-places:${Stack.of(shelterLambda).region}::provider/default`],
  }),
);

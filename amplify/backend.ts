import { defineBackend } from '@aws-amplify/backend';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { Duration, Stack } from 'aws-cdk-lib';
import { Architecture, DockerImageCode, DockerImageFunction } from 'aws-cdk-lib/aws-lambda';
import { Platform } from 'aws-cdk-lib/aws-ecr-assets';
import { fileURLToPath } from 'node:url';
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

// Chronos-Bolt forecasts each ground's nearest air monitor from its last three
// days; the air job blends that into the model's forecast. A container image
// built with the model's weights; it sits in the air job's own stack.
const airLambda = backend.airSync.resources.lambda;
const chronos = new DockerImageFunction(Stack.of(airLambda), 'AirChronos', {
  code: DockerImageCode.fromImageAsset(fileURLToPath(new URL('./functions/air-chronos', import.meta.url)), { platform: Platform.LINUX_ARM64 }),
  architecture: Architecture.ARM_64,
  memorySize: 512,
  timeout: Duration.seconds(30),
  description: 'PM2.5 at an air monitor for the next 24 h, from its last 72 h (Chronos-Bolt Tiny)',
});
chronos.grantInvoke(airLambda);
backend.airSync.addEnvironment('CHRONOS_FUNCTION', chronos.functionName);

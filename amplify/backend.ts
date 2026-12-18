import { defineBackend } from '@aws-amplify/backend';
import { Stack } from 'aws-cdk-lib';
import { Rule } from 'aws-cdk-lib/aws-events';
import { LambdaFunction } from 'aws-cdk-lib/aws-events-targets';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { auth } from './auth/resource';
import { data } from './data/resource';
import { storage } from './storage/resource';
import { fogCheck } from './functions/fog-check/resource';
import { airSync } from './functions/air-sync/resource';
import { recipeIngest } from './functions/recipe-ingest/resource';
import { recipeAgent } from './functions/recipe-agent/resource';

const backend = defineBackend({ auth, data, storage, fogCheck, airSync, recipeIngest, recipeAgent });

// recipe-ingest: start Transcribe jobs on new uploads.
backend.recipeIngest.resources.lambda.addToRolePolicy(
  new PolicyStatement({ actions: ['transcribe:StartTranscriptionJob'], resources: ['*'] }),
);

// recipe-agent: read finished transcripts, then structure them with Bedrock.
const agentFn = backend.recipeAgent.resources.lambda;
backend.storage.resources.bucket.grantRead(agentFn, 'transcripts/*');
agentFn.addToRolePolicy(
  new PolicyStatement({ actions: ['transcribe:GetTranscriptionJob'], resources: ['*'] }),
);
agentFn.addToRolePolicy(
  new PolicyStatement({
    actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
    resources: ['arn:aws:bedrock:*::foundation-model/*', 'arn:aws:bedrock:*:*:inference-profile/*'],
  }),
);

// Run the agent whenever one of our transcription jobs finishes.
new Rule(Stack.of(agentFn), 'TranscribeDone', {
  eventPattern: {
    source: ['aws.transcribe'],
    detailType: ['Transcribe Job State Change'],
    detail: {
      TranscriptionJobStatus: ['COMPLETED', 'FAILED'],
      TranscriptionJobName: [{ prefix: 'sb-' }],
    },
  },
  targets: [new LambdaFunction(agentFn)],
});

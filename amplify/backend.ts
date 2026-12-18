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
import { recipeStart } from './functions/recipe-start/resource';
import { recipeAgent } from './functions/recipe-agent/resource';

const backend = defineBackend({ auth, data, storage, fogCheck, airSync, recipeStart, recipeAgent });
const bucket = backend.storage.resources.bucket;

// recipe-start: Transcribe reads the upload and writes the transcript with this role.
const startFn = backend.recipeStart.resources.lambda;
backend.recipeStart.addEnvironment('MEDIA_BUCKET', bucket.bucketName);
bucket.grantRead(startFn, 'recipes/*');
bucket.grantPut(startFn, 'transcripts/*');
startFn.addToRolePolicy(
  new PolicyStatement({ actions: ['transcribe:StartTranscriptionJob'], resources: ['*'] }),
);

// recipe-agent: read finished transcripts, then structure them with Bedrock.
const agentFn = backend.recipeAgent.resources.lambda;
bucket.grantRead(agentFn, 'transcripts/*');
agentFn.addToRolePolicy(
  new PolicyStatement({ actions: ['transcribe:GetTranscriptionJob'], resources: ['*'] }),
);
agentFn.addToRolePolicy(
  new PolicyStatement({
    actions: ['bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream'],
    resources: ['arn:aws:bedrock:*::foundation-model/*', 'arn:aws:bedrock:*:*:inference-profile/*'],
  }),
);

// recipe-start hands typed or dictated recipes straight to the agent.
agentFn.grantInvoke(startFn);
backend.recipeStart.addEnvironment('AGENT_FUNCTION', agentFn.functionName);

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

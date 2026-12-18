import type { S3Handler } from 'aws-lambda';
import { StartTranscriptionJobCommand, TranscribeClient } from '@aws-sdk/client-transcribe';

const transcribe = new TranscribeClient();
const MEDIA = /\.(mp4|m4a|mp3|wav|webm|ogg|flac)$/i;

// Uploads land at recipes/{identityId}/{recipeId}/{file}. Start a transcription
// that handles Hindi and English mixed in the same sentence.
export const handler: S3Handler = async (event) => {
  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    const key = decodeURIComponent(record.s3.object.key.replace(/\+/g, ' '));
    const match = key.match(/^recipes\/[^/]+\/([^/]+)\/[^/]+$/);
    if (!match || !MEDIA.test(key)) continue;

    const recipeId = match[1];
    await transcribe.send(
      new StartTranscriptionJobCommand({
        TranscriptionJobName: `sb-${recipeId}-${Date.now()}`,
        Media: { MediaFileUri: `s3://${bucket}/${key}` },
        IdentifyMultipleLanguages: true,
        LanguageOptions: ['hi-IN', 'en-IN'],
        OutputBucketName: bucket,
        OutputKey: `transcripts/${recipeId}.json`,
      }),
    );
  }
};

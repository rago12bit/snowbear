import { StartTranscriptionJobCommand, TranscribeClient } from '@aws-sdk/client-transcribe';
import type { Schema } from '../../data/resource';
import { dataClient, must } from '../data-client';

const transcribe = new TranscribeClient();
const MEDIA = /\.(mp4|m4a|mp3|wav|webm|ogg|flac)$/i;

/**
 * Called by the app right after a recording is uploaded. Starts a transcription
 * that handles Hindi and English in the same sentence. Any failure marks the
 * recipe FAILED and is returned to the caller, so nothing waits forever.
 */
export const handler: Schema['startRecipe']['functionHandler'] = async (event) => {
  const { recipeId } = event.arguments;
  const sub = (event.identity as { sub?: string } | null)?.sub;
  const client = await dataClient();

  const recipe = await must(client.models.Recipe.get({ id: recipeId }), 'load recipe');
  if (!recipe || !sub || !recipe.owner?.startsWith(sub)) throw new Error('Recipe not found');

  const key = recipe.videoKey ?? '';
  if (!key.startsWith('recipes/') || !MEDIA.test(key)) throw new Error('Unsupported or missing recording');

  try {
    await transcribe.send(
      new StartTranscriptionJobCommand({
        TranscriptionJobName: `sb-${recipeId}-${Date.now()}`,
        Media: { MediaFileUri: `s3://${process.env.MEDIA_BUCKET}/${key}` },
        IdentifyMultipleLanguages: true,
        LanguageOptions: ['hi-IN', 'en-IN'],
        OutputBucketName: process.env.MEDIA_BUCKET,
        OutputKey: `transcripts/${recipeId}.json`,
      }),
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await must(client.models.Recipe.update({ id: recipeId, status: 'FAILED', error: `Transcription could not start: ${message}` }), 'mark failed');
    throw new Error(`Transcription could not start: ${message}`);
  }

  await must(client.models.Recipe.update({ id: recipeId, status: 'TRANSCRIBING', error: null }), 'mark transcribing');
  return true;
};

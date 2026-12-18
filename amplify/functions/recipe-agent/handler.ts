import type { EventBridgeHandler } from 'aws-lambda';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GetTranscriptionJobCommand, TranscribeClient } from '@aws-sdk/client-transcribe';
import { Agent, BedrockModel } from '@strands-agents/sdk';
import { z } from 'zod';
import { flagVagueness, segmentsFromTranscribe, type StructuredRecipe } from '../../../shared/recipe';
import { dataClient, must } from '../data-client';

const s3 = new S3Client();
const transcribe = new TranscribeClient();

interface JobStateChange {
  TranscriptionJobName: string;
  TranscriptionJobStatus: 'COMPLETED' | 'FAILED';
  FailureReason?: string;
}

const RecipeSchema = z.object({
  title: z.string(),
  servings: z.string().optional(),
  ingredients: z.array(
    z.object({
      item: z.string(),
      amount: z.string().optional().describe('Exact amount only if the cook said one; otherwise omit'),
      vague: z.boolean().optional(),
    }),
  ),
  steps: z.array(
    z.object({
      order: z.number().int(),
      instruction: z.string().describe('Plain English, one action per step'),
      cues: z.array(z.string()).describe('What to look, smell, hear or feel for before moving on'),
      askTheCook: z.array(z.string()).describe('Vague quantities or gestures to clarify with the cook'),
      startSec: z.number().optional(),
    }),
  ),
});

const SYSTEM = `You turn a home cook's spoken, mixed Hindi-English commentary into a recipe a first-timer can follow.
Rules:
- Keep every sensory cue the cook gives ("carrots should look glossy", "jab ghee alag hone lage"). Cues matter more than times.
- Never invent a quantity. If the cook says "thoda sa", "andaaz se" or gestures, leave amount empty and add the phrase to askTheCook.
- Translate to plain English but keep dish and ingredient names as the cook says them.
- Use the [mm:ss] markers to set startSec for each step.`;

const stamp = (sec: number) =>
  `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

export const handler: EventBridgeHandler<'Transcribe Job State Change', JobStateChange, void> = async (event) => {
  const { TranscriptionJobName: jobName, TranscriptionJobStatus: status } = event.detail;
  const recipeId = jobName.match(/^sb-(.+)-\d+$/)?.[1];
  if (!recipeId) return;

  const client = await dataClient();

  if (status === 'FAILED') {
    await must(
      client.models.Recipe.update({ id: recipeId, status: 'FAILED', error: event.detail.FailureReason ?? 'Transcription failed' }),
      'mark failed',
    );
    return;
  }

  try {
    await must(client.models.Recipe.update({ id: recipeId, status: 'STRUCTURING' }), 'mark structuring');

    const job = await transcribe.send(new GetTranscriptionJobCommand({ TranscriptionJobName: jobName }));
    const uri = new URL(job.TranscriptionJob!.Transcript!.TranscriptFileUri!);
    const [, bucket, ...rest] = uri.pathname.split('/');
    const obj = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: decodeURIComponent(rest.join('/')) }));
    const transcript = JSON.parse(await obj.Body!.transformToString());

    const timed = segmentsFromTranscribe(transcript)
      .map((s) => `[${stamp(s.startSec)}] ${s.text}`)
      .join('\n');

    const modelId = process.env.BEDROCK_MODEL_ID;
    const agent = new Agent({
      ...(modelId ? { model: new BedrockModel({ modelId }) } : {}),
      systemPrompt: SYSTEM,
      structuredOutputSchema: RecipeSchema,
      printer: false,
    });
    const result = await agent.invoke(`Transcript:\n${timed}`);
    const recipe = flagVagueness(result.structuredOutput as StructuredRecipe);

    await must(
      client.models.Recipe.update({ id: recipeId, status: 'READY', recipe: JSON.stringify(recipe), error: null }),
      'save recipe',
    );
  } catch (err) {
    console.error(err);
    const message = err instanceof Error ? err.message : String(err);
    await must(
      client.models.Recipe.update({ id: recipeId, status: 'FAILED', error: `Couldn't write up the recipe: ${message}` }),
      'mark failed',
    );
  }
};

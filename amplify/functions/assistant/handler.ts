import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime';
import { PollyClient, SynthesizeSpeechCommand, type VoiceId } from '@aws-sdk/client-polly';
import { checkAnswer, prompt, readReply, ruleAnswer, tidy, type Answer, type Fact } from '../../../shared/assistant';

const bedrock = new BedrockRuntimeClient({ maxAttempts: 2 });
const polly = new PollyClient({});
const MAX_SPEECH = 900;

interface Event {
  /** Amplify's resolver passes the field at the top; plain AppSync events nest it in info. */
  fieldName?: string;
  info?: { fieldName: string };
  arguments: { question?: string; facts?: unknown; text?: string; lang?: string };
}

export const handler = async (event: Event) => {
  if ((event.fieldName ?? event.info?.fieldName) === 'speak') return speak(event.arguments.text ?? '', event.arguments.lang ?? 'en');
  return ask(event.arguments.question ?? '', event.arguments.facts);
};

/** Answers from the facts: the model words it if it keeps to them, the rules otherwise. */
async function ask(rawQuestion: string, rawFacts: unknown): Promise<Answer & { note?: string }> {
  // AppSync hands AWSJSON arguments over parsed; a direct call may send the string.
  let parsed: unknown = rawFacts;
  if (typeof rawFacts === 'string') {
    try {
      parsed = JSON.parse(rawFacts);
    } catch {
      parsed = [];
    }
  }
  const { question, facts } = tidy(rawQuestion, Array.isArray(parsed) ? (parsed as Fact[]) : []);
  const fallback = ruleAnswer(question, facts);
  if (!question || !facts.length) return fallback;
  const { system, user } = prompt(question, facts);
  try {
    const res = await bedrock.send(
      new ConverseCommand({
        modelId: process.env.MODEL_ID,
        system: [{ text: system }],
        messages: [{ role: 'user', content: [{ text: user }] }],
        inferenceConfig: { maxTokens: 300, temperature: 0 },
      }),
    );
    const text = res.output?.message?.content?.map((c) => c.text ?? '').join('') ?? '';
    const reply = readReply(text);
    if (!reply) return { ...fallback, note: 'unreadable reply' };
    const why = checkAnswer(reply.answer, reply.facts, facts, question);
    if (why) {
      console.warn('worded answer rejected:', why, JSON.stringify({ question, answer: reply.answer }));
      return { ...fallback, note: why };
    }
    return { answer: reply.answer, facts: reply.facts, by: 'model' };
  } catch (e) {
    console.warn('model unavailable:', (e as Error).name, (e as Error).message);
    return { ...fallback, note: 'model unavailable' };
  }
}

/** Speech from Amazon Polly, as base64 MP3. */
async function speak(rawText: string, lang: string): Promise<string> {
  const text = rawText.replace(/\s+/g, ' ').trim().slice(0, MAX_SPEECH);
  if (!text) return '';
  const hindi = lang === 'hi';
  const res = await polly.send(
    new SynthesizeSpeechCommand({
      Text: text,
      Engine: 'neural',
      VoiceId: 'Kajal' as VoiceId,
      LanguageCode: hindi ? 'hi-IN' : 'en-IN',
      OutputFormat: 'mp3',
    }),
  );
  const bytes = await res.AudioStream!.transformToByteArray();
  return Buffer.from(bytes).toString('base64');
}

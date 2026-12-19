import { remote, parseJson } from './amplify';
import { ruleAnswer, tidy, type Answer, type Fact } from '../../shared/assistant';

/**
 * Asks the backend, which has Claude on Bedrock word the answer and checks it;
 * the same rules in the browser if the backend can't be reached.
 */
export async function askSnowbear(question: string, facts: Fact[]): Promise<Answer> {
  const asked = tidy(question, facts);
  if (remote) {
    try {
      const { data, errors } = await remote.queries.ask({ question: asked.question, facts: JSON.stringify(asked.facts) });
      const answer = parseJson<Answer>(data);
      if (!errors?.length && answer?.answer) return answer;
    } catch {
      /* fall through to the rules */
    }
  }
  return ruleAnswer(asked.question, asked.facts);
}

import { useRef, useState } from 'react';
import { Mic } from 'lucide-react';
import type { StructuredRecipe } from '../../../shared/recipe';
import { dictationSupported, useDictation } from '../../lib/dictation';
import { Select } from '../../lib/pickers';
import { Button, ErrorNote, TextArea, type Tone } from '../../lib/ui';

export const STATUS: Record<string, { text: string; tone: Tone }> = {
  UPLOADING: { text: 'Uploading', tone: 'neutral' },
  TRANSCRIBING: { text: 'Listening to the recording', tone: 'tight' },
  STRUCTURING: { text: 'Writing it up', tone: 'tight' },
  READY: { text: 'Ready to cook', tone: 'safe' },
  FAILED: { text: 'Could not finish', tone: 'missed' },
};

/** How many amounts are still "thoda sa" and need asking about. */
export const openAsks = (r: StructuredRecipe) => r.ingredients.filter((i) => i.vague).length + r.steps.reduce((n, s) => n + s.askTheCook.length, 0);

const LANGS = [
  { value: 'hi-IN', label: 'Hindi' },
  { value: 'en-IN', label: 'English (India)' },
];

const EXAMPLE =
  'Pehle do glass paani ubalne rakho. Usme adrak kootke daal do aur 2 minute ubalo. Phir chai patti do chammach aur cheeni andaaz se. Doodh ek glass daalo aur 5 minute pakao, jab tak rang gehra bhura na ho jaye. Elaichi thodi si kootke daal do aur chhaan lo.';

/** A text box for what the cook said, with optional live dictation. */
export function WordsBox({ value, onChange, example }: { value: string; onChange: (v: string) => void; example?: boolean }) {
  const [lang, setLang] = useState('hi-IN');
  const latest = useRef(value);
  latest.current = value;
  const dictation = useDictation((text) => {
    const cur = latest.current;
    onChange(cur && !/\s$/.test(cur) ? `${cur} ${text}` : cur + text);
  });

  return (
    <div className="space-y-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">What the cook says</span>
        {example && !value && (
          <button type="button" className="text-xs font-medium text-ice-deep hover:underline" onClick={() => onChange(EXAMPLE)}>
            Fill in an example
          </button>
        )}
      </div>
      <TextArea
        value={value + (dictation.interim ? ` ${dictation.interim}` : '')}
        onChange={(e) => onChange(e.target.value)}
        readOnly={dictation.listening}
        placeholder="Pehle gajar ghis lo. Phir ghee garam karo aur gajar bhuno jab tak naram na ho jaye. Cheeni andaaz se..."
      />
      {dictationSupported ? (
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-44">
            <Select value={lang} onChange={setLang} options={LANGS} disabled={dictation.listening} label="Dictation language" />
          </div>
          <Button type="button" variant={dictation.listening ? 'danger' : 'ghost'} onClick={() => (dictation.listening ? dictation.stop() : dictation.start(lang))}>
            <Mic size={16} /> {dictation.listening ? 'Stop' : 'Dictate'}
          </Button>
          {dictation.listening && (
            <span className="flex items-center gap-1.5 text-xs text-stop">
              <span className="h-2 w-2 animate-pulse rounded-full bg-stop" /> Listening
            </span>
          )}
        </div>
      ) : (
        <span className="block text-xs text-muted">Type or paste it. Dictation works in Chrome, Edge and Safari.</span>
      )}
      <ErrorNote message={dictation.error} />
    </div>
  );
}


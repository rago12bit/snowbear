import { useEffect, useRef, useState } from 'react';

// The browser's own speech recognition (Chrome, Edge, Safari). Not in every
// TypeScript DOM lib yet, so the few pieces used here are typed locally.
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

const Ctor = (globalThis as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition })
  .SpeechRecognition ?? (globalThis as unknown as { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition;

export const dictationSupported = !!Ctor;

/**
 * Live dictation. Finished phrases go to onText; `interim` shows what is
 * being heard right now. Keeps listening until stopped.
 */
export function useDictation(onText: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const wanted = useRef(false);
  const push = useRef(onText);
  push.current = onText;

  useEffect(() => () => {
    wanted.current = false;
    rec.current?.stop();
  }, []);

  const start = (lang: string) => {
    if (!Ctor) return;
    setError(null);
    const r = new Ctor();
    r.lang = lang;
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) push.current(res[0].transcript.trim());
        else live += res[0].transcript;
      }
      setInterim(live);
    };
    r.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      wanted.current = false;
      setError(e.error === 'not-allowed' ? 'Microphone permission was denied.' : `Dictation stopped: ${e.error}`);
    };
    // Browsers end a session after a pause; carry on until the user stops.
    r.onend = () => {
      if (wanted.current) r.start();
      else {
        setListening(false);
        setInterim('');
      }
    };
    rec.current = r;
    wanted.current = true;
    r.start();
    setListening(true);
  };

  const stop = () => {
    wanted.current = false;
    rec.current?.stop();
  };

  return { listening, interim, error, start, stop };
}

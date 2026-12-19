import { useEffect, useRef, useState } from 'react';
import { remote } from './amplify';

// Read-outs in Amazon Polly's Kajal voice (Indian English and Hindi), fetched
// through the backend; the browser's own voice if that can't be reached.
const cache = new Map<string, Promise<string | null>>();

function pollyAudio(text: string, lang: 'en' | 'hi'): Promise<string | null> {
  const key = `${lang}:${text}`;
  if (!cache.has(key)) {
    const call = remote
      ? remote.queries
          .speak({ text, lang })
          .then(({ data }) => (data ? `data:audio/mpeg;base64,${data}` : null))
          .catch(() => null)
      : Promise.resolve(null);
    // A failed fetch isn't kept, so the next tap tries again.
    void call.then((url) => url ?? cache.delete(key));
    cache.set(key, call);
  }
  return cache.get(key)!;
}

/** Speaks one text at a time; `playing` names what is being read, `loading` what is being fetched. */
export function useSpeech() {
  const [playing, setPlaying] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const turn = useRef(0);

  const stop = () => {
    turn.current++;
    audio.current?.pause();
    audio.current = null;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    setPlaying(null);
    setLoading(null);
  };
  useEffect(() => stop, []);

  const speak = async (id: string, text: string, lang: 'en' | 'hi' = 'en') => {
    if (playing === id || loading === id) return stop();
    stop();
    const mine = ++turn.current;
    setLoading(id);
    const url = await pollyAudio(text, lang);
    if (mine !== turn.current) return;
    setLoading(null);
    const done = () => mine === turn.current && setPlaying(null);
    if (url) {
      const a = new Audio(url);
      audio.current = a;
      a.onended = done;
      a.onerror = done;
      setPlaying(id);
      void a.play().catch(done);
      return;
    }
    if (!('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
    u.rate = 0.95;
    u.onend = done;
    setPlaying(id);
    speechSynthesis.speak(u);
  };

  return { speak, stop, playing, loading };
}

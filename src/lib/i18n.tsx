import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export type Lang = 'en' | 'hi';
/** Pick the English or Hindi version. Translations live next to their English. */
export type T = (en: string, hi: string) => string;

const KEY = 'sb-lang';
const initial = (): Lang => (localStorage.getItem(KEY) === 'hi' ? 'hi' : 'en');

const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: T }>({
  lang: 'en',
  setLang: () => undefined,
  t: (en) => en,
});

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initial);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const setLang = (l: Lang) => {
    localStorage.setItem(KEY, l);
    setLangState(l);
  };
  const t: T = (en, hi) => (lang === 'hi' ? hi : en);
  return <Ctx.Provider value={{ lang, setLang, t }}>{children}</Ctx.Provider>;
}

export const useLang = () => useContext(Ctx);
export const useT = () => useContext(Ctx).t;

/** "5 min ago" in the chosen language. */
export function agoT(t: T, iso?: string | null) {
  if (!iso) return t('never', 'कभी नहीं');
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return t('just now', 'अभी-अभी');
  if (m < 60) return t(`${m} min ago`, `${m} मिनट पहले`);
  const h = Math.round(m / 60);
  return t(`${h} h ago`, `${h} घंटे पहले`);
}

/** The हिं / EN switch. */
export function LangSwitch({ className }: { className?: string }) {
  const { lang, setLang } = useLang();
  return (
    <div role="group" aria-label="Language / भाषा" className={`inline-flex rounded-full border border-line bg-card p-0.5 text-[13px] ${className ?? ''}`}>
      {(
        [
          ['en', 'EN'],
          ['hi', 'हिं'],
        ] as const
      ).map(([l, label]) => (
        <button
          key={l}
          onClick={() => setLang(l)}
          aria-pressed={lang === l}
          lang={l}
          className={`min-w-9 rounded-full px-2.5 py-1 font-semibold ${lang === l ? 'bg-ink text-paper' : 'text-muted hover:text-ink'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Hindi for the phrases Amplify's sign-in form shows (it ships no Hindi of its own). */
export const SIGN_IN_HINDI: Record<string, string> = {
  'Sign In': 'साइन इन',
  'Sign in': 'साइन इन करें',
  'Signing in': 'साइन इन हो रहा है',
  'Sign in to your account': 'अपने खाते में साइन इन करें',
  'Create Account': 'खाता बनाएँ',
  'Creating Account': 'खाता बन रहा है',
  Email: 'ईमेल',
  'Enter your Email': 'अपना ईमेल लिखें',
  Password: 'पासवर्ड',
  'Enter your Password': 'अपना पासवर्ड लिखें',
  'Confirm Password': 'पासवर्ड दोबारा लिखें',
  'Please confirm your Password': 'कृपया पासवर्ड दोबारा लिखें',
  'Show password': 'पासवर्ड दिखाएँ',
  'Hide password': 'पासवर्ड छिपाएँ',
  'Forgot your password?': 'पासवर्ड भूल गए?',
  'Reset your password': 'पासवर्ड बदलें',
  'Reset Password': 'पासवर्ड बदलें',
  'Reset your Password': 'पासवर्ड बदलें',
  'Send code': 'कोड भेजें',
  'Resend Code': 'कोड दोबारा भेजें',
  'Back to Sign In': 'साइन इन पर वापस',
  Confirm: 'पुष्टि करें',
  Confirming: 'पुष्टि हो रही है',
  'Confirmation Code': 'पुष्टि कोड',
  'Enter your Confirmation Code': 'अपना पुष्टि कोड लिखें',
  'It may take a minute to arrive': 'कोड आने में एक मिनट लग सकता है',
  'New password': 'नया पासवर्ड',
  Code: 'कोड',
  Submit: 'भेजें',
};

/** IMD fog levels. */
export const FOG_HI: Record<string, string> = { none: 'साफ़', shallow: 'हल्का', moderate: 'मध्यम', dense: 'घना', 'very dense': 'बहुत घना' };
/** India's AQI bands, as CPCB words them in Hindi. */
export const BAND_HI: Record<string, string> = {
  Good: 'अच्छी',
  Satisfactory: 'संतोषजनक',
  Moderate: 'मध्यम',
  Poor: 'ख़राब',
  'Very poor': 'बहुत ख़राब',
  Severe: 'गंभीर',
  unknown: 'रीडिंग नहीं',
};
export const KIND_HI: Record<string, string> = { blanket: 'कंबल', jacket: 'जैकेट', sweater: 'स्वेटर', socks: 'मोज़े', cap: 'टोपी', other: 'अन्य सामान' };

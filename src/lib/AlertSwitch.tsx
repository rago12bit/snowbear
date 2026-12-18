import { Bell, BellOff, Share } from 'lucide-react';
import { usePush } from './push';
import { Button, ErrorNote, cx } from './ui';
import { useT } from './i18n';

const onIPhone = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
const installed = () => (navigator as Navigator & { standalone?: boolean }).standalone === true || matchMedia('(display-mode: standalone)').matches;

/** Turn push alerts on or off for this device; one switch covers trains and grounds. */
export function AlertSwitch({ about }: { about: string }) {
  const t = useT();
  const { state, error, turnOn, turnOff } = usePush();
  if (state === 'unsupported') {
    // iPhones only allow notifications for apps on the Home Screen.
    if (!onIPhone() || installed()) return null;
    return (
      <div className="mt-4 flex items-start gap-3 rounded-2xl border border-line bg-card px-3.5 py-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-frost text-ice-deep">
          <Bell size={17} />
        </span>
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-semibold">{t('Get alerts on this iPhone', 'इस iPhone पर अलर्ट पाएँ')}</p>
          <p className="text-xs text-muted">
            {t('Add Snowbear to your Home Screen first: tap ', 'पहले स्नोबेयर को होम स्क्रीन पर जोड़ें: ')}
            <Share size={12} className="inline align-[-1px]" aria-label="Share" />
            {t(', then Add to Home Screen, and open it from there.', ', फिर Add to Home Screen, और वहीं से खोलें।')}
          </p>
        </div>
      </div>
    );
  }
  const on = state === 'on';
  return (
    <div className="mt-4 rounded-2xl border border-line bg-card px-3.5 py-3">
      <div className="flex items-center gap-3">
        <span className={cx('grid h-9 w-9 shrink-0 place-items-center rounded-full', on ? 'bg-go/15 text-go' : 'bg-frost text-ice-deep')}>
          {state === 'blocked' ? <BellOff size={17} /> : <Bell size={17} />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{on ? t('Alerts are on for this device', 'इस डिवाइस पर अलर्ट चालू हैं') : t('Get alerts on this device', 'इस डिवाइस पर अलर्ट पाएँ')}</p>
          <p className="text-xs text-muted">
            {state === 'blocked'
              ? t('Notifications are blocked for this site. Allow them in your browser settings, then come back.', 'इस साइट के लिए नोटिफ़िकेशन बंद हैं। ब्राउज़र सेटिंग में चालू करें।')
              : about}
          </p>
        </div>
        {state !== 'blocked' && (
          <Button variant={on ? 'quiet' : 'primary'} className="!min-h-9 shrink-0" disabled={state === 'working'} onClick={on ? turnOff : turnOn}>
            {state === 'working' ? t('One moment', 'एक पल') : on ? t('Turn off', 'बंद करें') : t('Turn on', 'चालू करें')}
          </Button>
        )}
      </div>
      <ErrorNote message={error} />
    </div>
  );
}

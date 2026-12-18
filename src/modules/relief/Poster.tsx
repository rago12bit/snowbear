import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import { Printer, X } from 'lucide-react';
import { Button } from '../../lib/ui';
import { BearMark } from '../home/Bears';

/**
 * A printable sign for a collection point: what shelters still need, and a QR
 * code that opens Snowbear so passers-by can see more or volunteer.
 */
export function Poster({ point, needs, onClose }: { point: { name: string; lat: number; lon: number }; needs: string[]; onClose: () => void }) {
  const [qr, setQr] = useState<string | null>(null);
  const link = `${location.origin}${location.pathname}`;

  useEffect(() => {
    QRCode.toDataURL(link, { margin: 1, width: 360, color: { dark: '#0f2140', light: '#ffffff' } })
      .then(setQr)
      .catch(() => setQr(null));
  }, [link]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="page-in fixed inset-0 z-[1400] flex items-center justify-center bg-ink/40 p-4 backdrop-blur-[2px] print:static print:bg-white print:p-0" onClick={onClose}>
      <div className="w-full max-w-md" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex justify-end gap-2 print:hidden">
          <Button onClick={() => window.print()}>
            <Printer size={16} /> Print
          </Button>
          <Button variant="ghost" onClick={onClose} aria-label="Close">
            <X size={16} />
          </Button>
        </div>
        <article id="poster" className="snowcap rounded-3xl border border-white bg-white p-7 text-center shadow-[0_30px_60px_-30px_rgb(15_33_64/0.6)]">
          <BearMark className="mx-auto h-14 w-14" />
          <h2 className="board mt-3 text-4xl text-ink">Warm clothes, here</h2>
          <p className="mt-1 text-lg text-muted">Drop them at {point.name}</p>
          {needs.length > 0 ? (
            <div className="mt-5 rounded-2xl bg-frost/60 p-4 text-left">
              <p className="text-sm font-semibold text-ice-deep">Needed tonight</p>
              <ul className="mt-1.5 space-y-1 text-base">
                {needs.slice(0, 5).map((n) => (
                  <li key={n}>• {n}</li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="mt-5 text-base">Every shelter is covered for now. Blankets and jackets are always welcome.</p>
          )}
          {qr && <img src={qr} alt="QR code that opens Snowbear" className="mx-auto mt-5 h-40 w-40" />}
          <p className="mt-2 text-sm text-muted">Scan to see what's needed or pick up a load</p>
        </article>
      </div>
    </div>,
    document.body,
  );
}

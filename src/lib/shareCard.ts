// A square picture to post or send: a thank-you after a delivery, today's
// air flag for a class group. Shared through the phone's share sheet when it
// can take files, otherwise saved as a PNG.

const SIZE = 1080;
const FONT = '"Anek Devanagari Variable", system-ui, sans-serif';

export interface Card {
  /** Small line at the top. */
  kicker: string;
  /** The big words. */
  big: string;
  lines: string[];
  /** The band down the left and the big words' colour. */
  color: string;
  /** File name, without .png. */
  file: string;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > width && line) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}

export function drawCard(card: Card): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const ctx = c.getContext('2d')!;
  const sky = ctx.createLinearGradient(0, 0, 0, SIZE);
  sky.addColorStop(0, '#eaf4ff');
  sky.addColorStop(1, '#cfe3f7');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.fillStyle = card.color;
  ctx.fillRect(0, 0, 36, SIZE);

  const x = 110;
  const w = SIZE - x - 90;
  let y = 170;
  ctx.fillStyle = '#4d6178';
  ctx.font = `500 44px ${FONT}`;
  for (const l of wrap(ctx, card.kicker, w)) {
    ctx.fillText(l, x, y);
    y += 58;
  }
  y += 40;
  ctx.fillStyle = card.color;
  ctx.font = `700 110px ${FONT}`;
  for (const l of wrap(ctx, card.big, w).slice(0, 3)) {
    ctx.fillText(l, x, y + 80);
    y += 120;
  }
  y += 110;
  ctx.fillStyle = '#0f2140';
  ctx.font = `500 46px ${FONT}`;
  for (const para of card.lines) {
    for (const l of wrap(ctx, para, w)) {
      if (y > SIZE - 180) break;
      ctx.fillText(l, x, y);
      y += 62;
    }
    y += 20;
  }
  ctx.fillStyle = '#1b4fa3';
  ctx.font = `600 40px ${FONT}`;
  ctx.fillText('Snowbear', x, SIZE - 90);
  return c;
}

/** Share the card, or save it when the phone can't share files. */
export async function shareCard(card: Card): Promise<'shared' | 'saved' | 'cancelled'> {
  await document.fonts?.ready;
  const canvas = drawCard(card);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
  if (!blob) return 'cancelled';
  const file = new File([blob], `${card.file}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: card.big });
      return 'shared';
    } catch {
      return 'cancelled';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'saved';
}

/** Download a text file, such as a calendar entry. */
export function downloadText(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

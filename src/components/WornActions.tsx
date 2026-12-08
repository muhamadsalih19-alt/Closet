import { useStore } from '../state';
import { useNav } from '../nav';
import { logWear, saveOutfit } from '../lib/actions';
import { dayKey, parseDay } from '../lib/storage';
import { occasionLabel, type WearLog } from '../lib/types';

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Save / wear again / tweak buttons for an outfit that was already worn. */
export default function WornActions({ wear }: { wear: WearLog }) {
  const { data, update, toast } = useStore();
  const { open } = useNav();
  const saved = data.outfits.find((o) => same(o.itemIds, wear.itemIds));
  const today = dayKey();
  const wornToday = data.wears.some((w) => w.date === today && same(w.itemIds, wear.itemIds));
  const when = parseDay(wear.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const name = `${wear.occasion ? occasionLabel(wear.occasion) : 'My'} outfit · ${when}`;
  return (
    <div className="row wrap">
      {saved ? (
        <span className="pill good">Saved as “{saved.name}”</span>
      ) : (
        <button className="btn small" onClick={() => { update((d) => saveOutfit(d, { name, itemIds: wear.itemIds, occasion: wear.occasion || 'Everyday', note: '', source: 'manual' })); toast('Saved to your outfits'); }}>
          ♡ Save outfit
        </button>
      )}
      {wear.date !== today && !wornToday && (
        <button className="btn small" onClick={() => { update((d) => logWear(d, wear.itemIds, today, wear.occasion, saved?.id ?? null)); toast('Added to today’s outfits'); }}>
          Wear again today
        </button>
      )}
      <button className="btn small" onClick={() => open({ kind: 'outfit', id: saved?.id, itemIds: saved ? undefined : wear.itemIds, name: saved ? undefined : name, occasion: wear.occasion || undefined })}>
        Tweak
      </button>
    </div>
  );
}

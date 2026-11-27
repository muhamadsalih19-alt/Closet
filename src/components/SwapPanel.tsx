import { useEffect, useState } from 'react';
import { useStore, useDayWeather, useLaundry } from '../state';
import { rankSwaps, friendlyError } from '../lib/ai';
import { localRankSwaps } from '../lib/local';
import { dayKey } from '../lib/storage';
import { CATEGORY_LABEL } from '../lib/types';
import { ItemPhoto, ItemTile, Spinner } from './ui';

/** Suggests replacements for one piece in an outfit: the stylist's best picks first, then further and further from the look. */
export default function SwapPanel({ removeId, keepIds, occasion, onSwap, onRemove, onCancel }: {
  removeId: string;
  keepIds: string[];
  occasion: string;
  onSwap: (newId: string) => void;
  onRemove: () => void;
  onCancel: () => void;
}) {
  const { data, ai } = useStore();
  const wx = useDayWeather(dayKey());
  const lx = useLaundry(dayKey());
  const piece = data.items.find((i) => i.id === removeId);
  const candidates = lx.items.filter((i) => i.status === 'owned' && !i.inLaundry && i.category === piece?.category && i.id !== removeId && !keepIds.includes(i.id)).map((i) => i.id);
  const [ranked, setRanked] = useState<{ id: string; why: string }[]>(() => localRankSwaps(data.items, data.wears, keepIds, candidates).map((id) => ({ id, why: '' })));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const candKey = candidates.join(',');

  useEffect(() => {
    let live = true;
    setRanked(localRankSwaps(data.items, data.wears, keepIds, candidates).map((id) => ({ id, why: '' })));
    if (!ai.apiKey || candidates.length < 2) return;
    setBusy(true);
    setNote('');
    rankSwaps(ai, { items: lx.items, wears: data.wears, profile: data.profile, keepIds, removeId, candidateIds: candidates, occasion, weather: wx.forAi, laundry: lx.forAi })
      .then((r) => live && setRanked(r))
      .catch((e) => live && setNote(friendlyError(e) + ' Showing a simple ranking instead.'))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [removeId, candKey, keepIds.join(','), occasion]);

  if (!piece) return null;
  const top = ranked.slice(0, 3);
  const also = ranked.slice(3, 9);
  const rest = ranked.slice(9);
  const item = (id: string) => data.items.find((i) => i.id === id)!;

  return (
    <section className="card swap stack-sm">
      <div className="row between">
        <div className="row">
          <ItemPhoto item={piece} size="sm" />
          <div>
            <strong>Swap {piece.name}</strong>
            <div className="muted small">Best matches first</div>
          </div>
        </div>
        <button className="icon-btn" aria-label="Cancel swap" onClick={onCancel}>✕</button>
      </div>

      {!candidates.length && <p className="muted small">No other {CATEGORY_LABEL[piece.category].toLowerCase()} available{lx.hamper.size ? ' (some are in the wash)' : ''}.</p>}
      {busy && <Spinner label="Your stylist is picking the best swaps…" />}
      {note && <div className="note small">{note}</div>}

      {top.length > 0 && (
        <>
          <h4>{ai.apiKey ? '✦ Stylist’s picks' : 'Best matches'}</h4>
          <div className="stack-sm">
            {top.map((r) => (
              <button key={r.id} className="list-btn swap-pick" onClick={() => onSwap(r.id)}>
                <ItemPhoto item={item(r.id)} size="sm" />
                <span className="grow">
                  <strong>{item(r.id).name}</strong>
                  {r.why && <span className="muted small block">{r.why}</span>}
                </span>
                <span className="link small">Swap in</span>
              </button>
            ))}
          </div>
        </>
      )}
      {also.length > 0 && (
        <>
          <h4>Also works</h4>
          <div className="grid small">{also.map((r) => <ItemTile key={r.id} item={item(r.id)} onClick={() => onSwap(r.id)} />)}</div>
        </>
      )}
      {rest.length > 0 && (
        <>
          <h4 className="muted">Less of a match</h4>
          <div className="grid small faded">{rest.map((r) => <ItemTile key={r.id} item={item(r.id)} onClick={() => onSwap(r.id)} />)}</div>
        </>
      )}
      <button className="btn small" onClick={onRemove}>Just remove it</button>
    </section>
  );
}

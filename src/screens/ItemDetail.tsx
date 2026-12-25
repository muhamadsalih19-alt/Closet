import { useMemo, useState } from 'react';
import { useStore } from '../state';
import { useNav } from '../nav';
import { tagItem, wearStats, friendlyError } from '../lib/ai';
import { fileToDataUrl } from '../lib/images';
import { dayKey, parseDay } from '../lib/storage';
import { addToLatestWear } from '../lib/actions';
import type { Item } from '../lib/types';
import { ItemPhoto, PhotoButton, Sheet, shopUrl } from '../components/ui';
import ItemForm from '../components/ItemForm';

export default function ItemDetail({ id }: { id: string }) {
  const { data, update, setImage, toast, images, ai } = useStore();
  const { close, open } = useNav();
  const item = data.items.find((i) => i.id === id);
  const [editing, setEditing] = useState(false);
  const [side, setSide] = useState<'front' | 'back'>('front');
  const [reading, setReading] = useState(false);
  const stats = useMemo(() => wearStats(data.wears)[id], [data.wears, id]);
  const inOutfits = data.outfits.filter((o) => o.itemIds.includes(id));

  if (!item) return null;
  const set = (p: Partial<Item>) => update((d) => ({ ...d, items: d.items.map((i) => (i.id === id ? { ...i, ...p } : i)) }));
  const cpw = item.price != null && stats?.count ? item.price / stats.count : null;

  const changeFront = async ([f]: File[]) => {
    await setImage(id, await fileToDataUrl(f));
    set({ hasPhoto: true });
    setSide('front');
  };

  const addBack = async ([f]: File[]) => {
    const back = await fileToDataUrl(f);
    await setImage(id + ':back', back);
    set({ hasBack: true });
    setSide('back');
    const front = images[id];
    if (!ai.apiKey || !front) return;
    // Only the design description is updated, so anything they edited by hand stays.
    setReading(true);
    try {
      const t = await tagItem(ai, front, back);
      if (t.design) {
        set({ design: t.design });
        toast('Got it — your stylist knows about the back design');
      }
    } catch (e) {
      toast(friendlyError(e));
    } finally {
      setReading(false);
    }
  };

  const wearToday = () => {
    update((d) => addToLatestWear(d, id, dayKey()));
    toast('Added to today’s outfit');
  };

  return (
    <Sheet title={item.name || 'Piece'} onClose={close}>
      <div className="stack">
        <div className="detail-photo">
          <ItemPhoto item={item} size="lg" side={item.hasBack ? side : 'front'} />
        </div>
        {item.hasBack && (
          <div className="segmented small-seg" role="tablist" aria-label="Photo side">
            <button role="tab" aria-selected={side === 'front'} className={side === 'front' ? 'on' : ''} onClick={() => setSide('front')}>Front</button>
            <button role="tab" aria-selected={side === 'back'} className={side === 'back' ? 'on' : ''} onClick={() => setSide('back')}>Back</button>
          </div>
        )}
        <div className="photo-controls">
          <div className="photo-row">
            <span className="small muted">{item.hasPhoto ? 'Change front photo' : 'Add a photo'}</span>
            <div className="row wrap">
              <PhotoButton className="btn small" camera label="📷 Camera" onFiles={changeFront} />
              <PhotoButton className="btn small" label="🖼️ Gallery" onFiles={changeFront} />
            </div>
          </div>
          <div className="photo-row">
            <span className="small muted">{item.hasBack ? 'Change back photo' : 'Add a back photo'}</span>
            <div className="row wrap">
              <PhotoButton className="btn small" camera label="📷 Camera" onFiles={addBack} />
              <PhotoButton className="btn small" label="🖼️ Gallery" onFiles={addBack} />
              {item.hasBack && <button className="link small" onClick={async () => { await setImage(id + ':back', null); set({ hasBack: false }); setSide('front'); }}>Remove back</button>}
            </div>
          </div>
        </div>
        {reading && <p className="muted small center">Reading the back design…</p>}
        <div className="row wrap center">
          <button className={'btn small' + (item.favorite ? ' on' : '')} onClick={() => set({ favorite: !item.favorite })}>{item.favorite ? '♥ Favourite' : '♡ Favourite'}</button>
          {item.status === 'owned' && (
            <button className={'btn small' + (item.inLaundry ? ' on' : '')} onClick={() => set({ inLaundry: !item.inLaundry })}>{item.inLaundry ? '🧺 In laundry' : '🧺 Laundry'}</button>
          )}
        </div>

        {item.status === 'owned' && (
          <div className="stats">
            <div><strong>{stats?.count ?? 0}</strong><span>times worn</span></div>
            <div><strong>{stats?.last ? parseDay(stats.last).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '—'}</strong><span>last worn</span></div>
            <div><strong>{cpw != null ? cpw.toFixed(2) : item.price != null ? item.price.toFixed(0) : '—'}</strong><span>{cpw != null ? 'cost per wear' : 'price'}</span></div>
          </div>
        )}

        {item.status === 'owned' && (
          <div className="row wrap">
            <button className="btn primary grow" onClick={() => open({ kind: 'styleItem', id })}>✦ Style this piece</button>
            <button className="btn grow" onClick={wearToday}>Wore it today</button>
          </div>
        )}
        {item.status === 'wishlist' && (
          <div className="row wrap">
            <a className="btn grow" href={shopUrl([item.brand, item.name].filter(Boolean).join(' '))} target="_blank" rel="noreferrer">Shop for it ↗</a>
            <button className="btn primary grow" onClick={() => { set({ status: 'owned', createdAt: Date.now() }); toast('Moved to your closet'); }}>I bought it</button>
          </div>
        )}

        {item.status === 'owned' && (
          <label className="card field">
            <span><strong>Tips for your stylist</strong></span>
            <textarea
              key={item.id}
              rows={2}
              defaultValue={item.stylingNote ?? ''}
              onBlur={(e) => { if (e.target.value !== (item.stylingNote ?? '')) { set({ stylingNote: e.target.value }); toast('Saved — your stylist will use this'); } }}
              placeholder="Other ways to wear it, or rules. e.g. Can be worn open over a t-shirt, like a light jacket."
            />
          </label>
        )}

        {editing ? (
          <>
            <ItemForm item={item} onChange={set} />
            <button className="btn" onClick={() => setEditing(false)}>Done</button>
          </>
        ) : (
          <div className="card">
            <dl className="facts">
              <dt>Type</dt><dd>{[item.subcategory, item.category].filter(Boolean).join(' · ')}</dd>
              {item.colors.length > 0 && (<><dt>Colours</dt><dd>{item.colors.join(', ')}</dd></>)}
              {item.pattern && (<><dt>Pattern</dt><dd>{item.pattern}</dd></>)}
              {item.design && (<><dt>Design</dt><dd>{item.design}</dd></>)}
              {item.material && (<><dt>Material</dt><dd>{item.material}</dd></>)}
              {item.brand && (<><dt>Brand</dt><dd>{item.brand}</dd></>)}
              <dt>Seasons</dt><dd>{item.seasons.length ? item.seasons.join(', ') : 'All year'}</dd>
              <dt>Formality</dt><dd>{item.formality} / 5</dd>
              {item.styleTags.length > 0 && (<><dt>Style</dt><dd>{item.styleTags.join(', ')}</dd></>)}
              {item.notes && (<><dt>Notes</dt><dd>{item.notes}</dd></>)}
            </dl>
            <button className="btn small" onClick={() => setEditing(true)}>Edit details</button>
          </div>
        )}

        {inOutfits.length > 0 && <p className="muted small">In {inOutfits.length} saved {inOutfits.length === 1 ? 'outfit' : 'outfits'}.</p>}

        <div className="row wrap">
          {item.status !== 'archived' ? (
            <button className="btn small" onClick={() => { set({ status: 'archived', inLaundry: false }); toast('Archived — find it under Closet → Archived'); close(); }}>Archive (donated / sold)</button>
          ) : (
            <button className="btn small" onClick={() => { set({ status: 'owned' }); toast('Back in your closet'); }}>Restore to closet</button>
          )}
          <button
            className="btn small danger"
            onClick={async () => {
              if (!confirm(`Delete “${item.name}” for good?`)) return;
              await setImage(id, null);
              if (item.hasBack) await setImage(id + ':back', null);
              update((d) => ({
                ...d,
                items: d.items.filter((i) => i.id !== id),
                outfits: d.outfits.map((o) => ({ ...o, itemIds: o.itemIds.filter((x) => x !== id) })).filter((o) => o.itemIds.length),
              }));
              close();
            }}
          >
            Delete
          </button>
        </div>
      </div>
    </Sheet>
  );
}

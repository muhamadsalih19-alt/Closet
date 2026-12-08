import { useEffect, useMemo, useState } from 'react';
import { useStore, useDayWeather, useLaundry } from '../state';
import { describe, fmtTemp, FEEL_LABEL } from '../lib/weather';
import { useNav } from '../nav';
import { suggestOutfits, friendlyError } from '../lib/ai';
import { localOutfits } from '../lib/local';
import { dayKey } from '../lib/storage';
import { logWear, removeWear, wearsOn } from '../lib/actions';
import { occasionLabel } from '../lib/types';
import { remember } from '../lib/memory';
import { OCCASION_INFO, OCCASION_ORDER, type Suggestion } from '../lib/types';
import { Empty, ErrorNote, OutfitBoard, Spinner } from '../components/ui';
import SuggestionCard from '../components/SuggestionCard';
import SongForFit from '../components/SongForFit';
import WornActions from '../components/WornActions';

const CACHE = 'drape-today';

function readCache(): { date: string; occasion: string; list: Suggestion[] } | null {
  try {
    const v = JSON.parse(localStorage.getItem(CACHE) ?? 'null');
    return v?.date === dayKey() ? v : null;
  } catch {
    return null;
  }
}

export default function Today() {
  const { data, update, ai, toast, weather, weatherError } = useStore();
  const { open, go } = useNav();
  const today = dayKey();
  const wx = useDayWeather(today);
  const lx = useLaundry(today);
  const unit = data.settings.tempUnit;
  const cached = useMemo(readCache, []);
  const [occasion, setOccasion] = useState(cached?.occasion ?? 'Everyday');
  const [extra, setExtra] = useState('');
  const [showAll, setShowAll] = useState(() => OCCASION_ORDER.indexOf(cached?.occasion ?? 'Everyday') >= 6);
  const [list, setList] = useState<Suggestion[]>(cached?.list ?? []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [missing, setMissing] = useState('');
  const [songFor, setSongFor] = useState<string[] | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(CACHE, JSON.stringify({ date: today, occasion, list }));
    } catch {
      /* storage unavailable */
    }
  }, [list, occasion, today]);

  const owned = data.items.filter((i) => i.status === 'owned');
  const plan = data.plans.find((p) => p.date === today);
  const wornToday = wearsOn(data, today);
  const worn = wornToday.at(-1);
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  const styleMe = async (more = false) => {
    setErr('');
    setMissing('');
    setBusy(true);
    try {
      if (!ai.apiKey) {
        const res = localOutfits(lx.items, data.wears, occasion, 3, undefined, wx.feel, wx.strongAC);
        if (!res.length) setErr('Add a few tops, bottoms and shoes to your closet first.');
        setList(more ? [...list, ...res] : res);
      } else {
        const res = await suggestOutfits(ai, {
          items: lx.items,
          laundry: lx.forAi,
          wears: data.wears,
          feedback: data.feedback,
          profile: data.profile,
          occasion,
          weather: wx.forAi,
          date: today,
          extra,
          avoid: more ? list.map((l) => l.itemIds) : undefined,
        });
        setMissing(res.missing);
        setList(more ? [...list, ...res.outfits] : res.outfits);
      }
    } catch (e) {
      setErr(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <header className="top">
        <p className="eyebrow">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <h1>{hello}{data.profile.name ? `, ${data.profile.name}` : ''}</h1>
      </header>

      {wx.day ? (
        <section className="card weather">
          <div className="weather-main">
            <span className="weather-icon" aria-hidden>{describe(wx.day.code).icon}</span>
            <div>
              <div className="weather-temp">{fmtTemp(weather?.now?.temp ?? wx.day.max, unit)}</div>
              <div className="muted small nowrap">High {fmtTemp(wx.day.max, unit)} · low {fmtTemp(wx.day.min, unit)}</div>
            </div>
          </div>
          {wx.feel && <div className={'feel ' + wx.feel}>{FEEL_LABEL[wx.feel]}</div>}
          <button className="link small" onClick={() => go('me')}>Change what counts as cool for you</button>
        </section>
      ) : (
        <button className="card hint" onClick={() => go('me')}>
          {weatherError || 'Optional: add your city in Me → Settings for weather-aware picks. You decide what counts as cool or hot for you.'}
        </button>
      )}


      {wornToday.map((w, i) => (
        <section key={w.id} className="card">
          <div className="row between">
            <h3>{wornToday.length > 1 ? `Today’s outfit ${i + 1}` : 'Today’s outfit'}</h3>
            <span className="row">
              <span className="pill good">{w.occasion ? occasionLabel(w.occasion) : 'Logged'}</span>
              <button className="icon-btn" aria-label="Remove this outfit from today" onClick={() => { if (confirm('Remove this outfit from today?')) update((d) => removeWear(d, w.id)); }}>✕</button>
            </span>
          </div>
          <OutfitBoard itemIds={w.itemIds} onItem={(id) => open({ kind: 'item', id })} />
          <WornActions wear={w} />
          {ai.apiKey && <button className="btn small" onClick={() => setSongFor(w.itemIds)}>🎵 Song for this fit (Instagram)</button>}
        </section>
      ))}
      {wornToday.length > 0 && <p className="muted small center">Changing later? Pick another outfit below and tap “Wear this today” — it’s added as another outfit for today.</p>}

      {plan && !worn && (
        <section className="card">
          <div className="row between"><h3>Planned for today</h3><span className="pill">{plan.title}</span></div>
          <OutfitBoard itemIds={plan.itemIds} onItem={(id) => open({ kind: 'item', id })} />
          {plan.note && <p className="muted small">{plan.note}</p>}
          <button className="btn primary" onClick={() => { update((d) => logWear(d, plan.itemIds)); toast('Added to today’s outfits'); }}>Wear this today</button>
        </section>
      )}

      {owned.length < 3 ? (
        <Empty icon="🧺" title="Let’s fill your closet">
          <p className="muted">Snap a few tops, bottoms and shoes. The AI tags each piece for you, then your stylist can get to work.</p>
          <button className="btn primary" onClick={() => open({ kind: 'add' })}>Add clothes</button>
        </Empty>
      ) : (
        <section className="stack-sm">
          {lx.cycle && (
            <button className="laundry-line" onClick={() => go('closet')}>
              🧺 {lx.cycle.daysLeft === 0 ? 'Laundry day today' : `Laundry in ${lx.cycle.daysLeft} day${lx.cycle.daysLeft === 1 ? '' : 's'}`}
              {lx.hamper.size > 0 && ` · ${lx.hamper.size} ${lx.hamper.size === 1 ? 'piece' : 'pieces'} in the wash`}
            </button>
          )}
          <h2>Where are you going today?</h2>
          <p className="muted small">Pick the one closest to your day.</p>
          <div className="occasions" role="radiogroup" aria-label="Where are you going today?">
            {OCCASION_ORDER.slice(0, showAll ? undefined : 6).map((o) => (
              <button key={o} type="button" role="radio" aria-checked={occasion === o} className={'occasion' + (occasion === o ? ' on' : '')} onClick={() => setOccasion(o)}>
                <span className="occasion-icon" aria-hidden>{OCCASION_INFO[o].icon}</span>
                <span className="occasion-text">
                  <strong>{OCCASION_INFO[o].label}</strong>
                  <span>{OCCASION_INFO[o].hint}</span>
                </span>
              </button>
            ))}
          </div>
          {!showAll && <button className="link small center" onClick={() => setShowAll(true)}>More options (gym, wedding, interview…)</button>}
          {ai.apiKey && (
            <div className="stack-sm">
              <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Anything else? (optional) e.g. “I’ll be walking a lot”" aria-label="Anything else your stylist should know" />
              {extra.trim().length > 3 && (
                <button type="button" className="link small" onClick={() => { update((d) => remember(d, [extra])); toast('Saved — your stylist will remember this'); }}>
                  📌 Remember this for next time
                </button>
              )}
            </div>
          )}
          <button className="btn primary big" disabled={busy} onClick={() => styleMe(false)}>
            {list.length ? '↻ New picks' : '✦ Style me'}
          </button>
          {!ai.apiKey && <p className="muted small center">Using the simple offline picker. Add a Claude API key in Me → Settings for real styling.</p>}
        </section>
      )}

      {busy && <Spinner label="Your stylist is pulling looks…" />}
      <ErrorNote msg={err} />
      {missing && <div className="note">{missing}</div>}

      {list.map((s, i) => <SuggestionCard key={i + s.itemIds.join()} s={s} occasion={occasion} />)}
      {list.length > 0 && !busy && <button className="btn" onClick={() => styleMe(true)}>Show me more</button>}
      {songFor && <SongForFit itemIds={songFor} onClose={() => setSongFor(null)} />}
    </div>
  );
}

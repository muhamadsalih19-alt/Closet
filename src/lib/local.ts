// A simple outfit picker that works with no API key, so the app is useful from day one.
// Weather is read as it feels to the person (see feelFor), never as generic rules.
import { wearStats } from './ai';
import { occasionLabel, type Item, type Suggestion, type WearLog } from './types';
import type { Feel } from './weather';

const NEUTRALS = ['black', 'white', 'grey', 'gray', 'cream', 'beige', 'navy', 'denim', 'tan', 'camel', 'brown', 'ivory', 'khaki', 'charcoal', 'olive'];
const isNeutral = (c: string) => NEUTRALS.some((n) => c.toLowerCase().includes(n));

const OCCASION_FORMALITY: Record<string, [number, number]> = {
  Everyday: [1, 3],
  Work: [3, 4],
  'Smart casual': [2, 4],
  'Date night': [3, 4],
  'Going out': [2, 4],
  'Formal event': [4, 5],
  Workout: [1, 1],
  Travel: [1, 3],
  'Lounging at home': [1, 2],
  Interview: [4, 5],
  'Wedding guest': [4, 5],
  Brunch: [2, 3],
  Outdoors: [1, 2],
};

function pick<T>(arr: T[], score: (t: T) => number): T | undefined {
  if (!arr.length) return undefined;
  const scored = arr.map((t) => ({ t, s: score(t) + Math.random() * 2 }));
  scored.sort((a, b) => b.s - a.s);
  return scored[0].t;
}

const isShorts = (i: Item) => /short/i.test(i.subcategory + ' ' + i.name);

export function localOutfits(items: Item[], wears: WearLog[], occasion: string, count = 3, anchorId?: string, feel?: Feel, strongAC = false): Suggestion[] {
  const stats = wearStats(wears);
  const today = new Date().toISOString().slice(0, 10);
  const [fmin, fmax] = OCCASION_FORMALITY[occasion] ?? [1, 5];
  const pool = items.filter((i) => i.status === 'owned' && !i.inLaundry);
  const baseScore = (i: Item) => {
    let s = 0;
    if (i.formality >= fmin && i.formality <= fmax) s += 4;
    else s -= Math.min(Math.abs(i.formality - fmin), Math.abs(i.formality - fmax)) * 2;
    const st = stats[i.id];
    if (!st) s += 1.5;
    else if ((Date.parse(today) - Date.parse(st.last)) / 86400000 < 3) s -= 4;
    if (i.favorite) s += 1;
    if (feel === 'cool' && isShorts(i)) s -= 3;
    if (feel === 'hot' && isShorts(i)) s += 1;
    return s;
  };
  const by = (cat: string) => pool.filter((i) => i.category === cat || (occasion === 'Workout' && cat !== 'shoes' && i.category === 'activewear'));
  const anchor = anchorId ? pool.find((i) => i.id === anchorId) : undefined;

  const out: Suggestion[] = [];
  const seen = new Set<string>();
  for (let n = 0; n < count * 4 && out.length < count; n++) {
    const chosen: Item[] = anchor ? [anchor] : [];
    const has = (cat: string) => chosen.some((c) => c.category === cat);
    const harmony = (i: Item) => {
      const accent = chosen.find((c) => c.colors.length && !c.colors.every(isNeutral));
      if (!accent || i.colors.every(isNeutral)) return 1;
      return i.colors.some((c) => accent.colors.includes(c)) ? 0.5 : -2;
    };
    const score = (i: Item) => baseScore(i) + harmony(i);
    const useDress = !has('top') && !has('bottom') && (has('dress') || (by('dress').length > 0 && Math.random() < 0.35));
    if (useDress && !has('dress')) {
      const d = pick(by('dress'), score);
      if (d) chosen.push(d);
    }
    if (!has('dress')) {
      if (!has('top')) {
        const t = pick(by('top'), score);
        if (t) chosen.push(t);
      }
      if (!has('bottom')) {
        const b = pick(by('bottom'), score);
        if (b) chosen.push(b);
      }
    }
    if (!has('shoes')) {
      const s = pick(by('shoes'), score);
      if (s) chosen.push(s);
    }
    // How often to add a layer depends on how the day feels to them.
    const layerOdds = feel === 'cool' ? 0.85 : feel === 'hot' ? (strongAC ? 0.25 : 0.05) : 0.5;
    if (!has('outerwear') && Math.random() < layerOdds) {
      const o = pick(by('outerwear'), score);
      if (o) chosen.push(o);
    }
    if (!has('bag') && Math.random() < 0.5) {
      const b = pick(by('bag'), score);
      if (b) chosen.push(b);
    }
    if (!chosen.length) break;
    const key = chosen.map((c) => c.id).sort().join('+');
    if (seen.has(key)) continue;
    seen.add(key);
    const main = chosen.find((c) => c.category !== 'shoes' && c.category !== 'bag') ?? chosen[0];
    out.push({
      title: `${occasionLabel(occasion)} outfit`,
      itemIds: chosen.map((c) => c.id),
      why: `Built around your ${main.name.toLowerCase()}.`,
      tip: 'Add your API key in Settings for a real stylist’s picks and styling tips.',
    });
  }
  return out;
}

/** Offline ranking of replacements for one piece: closest formality, colours that sit well with the rest, fresher picks first. */
export function localRankSwaps(items: Item[], wears: WearLog[], keepIds: string[], candidateIds: string[]): string[] {
  const stats = wearStats(wears);
  const kept = keepIds.map((id) => items.find((i) => i.id === id)).filter((i): i is Item => !!i);
  const avgFormality = kept.length ? kept.reduce((s, i) => s + i.formality, 0) / kept.length : 2;
  const accent = kept.find((c) => c.colors.length && !c.colors.every(isNeutral));
  const score = (i: Item) => {
    let s = -Math.abs(i.formality - avgFormality) * 2;
    if (i.colors.every(isNeutral)) s += 1;
    else if (accent) s += i.colors.some((c) => accent.colors.includes(c)) ? 0.5 : -2;
    if (!stats[i.id]) s += 0.5;
    if (i.favorite) s += 0.5;
    return s;
  };
  return candidateIds
    .map((id) => items.find((i) => i.id === id))
    .filter((i): i is Item => !!i)
    .sort((a, b) => score(b) - score(a))
    .map((i) => i.id);
}

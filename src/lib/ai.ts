import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import * as z from 'zod';
import { dataUrlParts } from './images';
import { CATEGORIES, SEASONS, occasionForAi, type ChatMsg, type Feedback, type Item, type StyleProfile, type Suggestion, type WearLog } from './types';

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 — best taste (default)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 — faster, about half the cost' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 — fastest and cheapest' },
];

let client: Anthropic | null = null;
let clientKey = '';

function getClient(apiKey: string): Anthropic {
  if (!client || clientKey !== apiKey) {
    // The key stays on this device and is sent only to Anthropic.
    client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
    clientKey = apiKey;
  }
  return client;
}

export function friendlyError(e: unknown): string {
  if (e instanceof Anthropic.AuthenticationError) return 'Your Claude API key was not accepted. Check it in Me → Settings.';
  if (e instanceof Anthropic.PermissionDeniedError) return 'This API key cannot use that model. Pick another model in Settings.';
  if (e instanceof Anthropic.RateLimitError) return 'Too many requests, or your API credit ran out. Check billing in the Claude Console and try again.';
  if (e instanceof Anthropic.APIConnectionError) return 'No connection. Check your internet and try again.';
  if (e instanceof Anthropic.BadRequestError) return 'The request was rejected: ' + e.message;
  if (e instanceof Anthropic.APIError) return `Claude had a problem (${e.status ?? '?'}). Try again in a moment.`;
  if (e instanceof Error) return e.message;
  return 'Something went wrong.';
}

export interface AiCtx {
  apiKey: string;
  model: string;
}

type Effort = 'low' | 'medium' | 'high';

async function ask<T extends z.ZodType>(
  ctx: AiCtx,
  system: string,
  messages: Anthropic.Beta.BetaMessageParam[],
  schema: T,
  effort: Effort = 'medium',
  maxTokens = 16000,
): Promise<z.infer<T>> {
  if (!ctx.apiKey) throw new Error('Add your Claude API key in Me → Settings to use the AI stylist.');
  // Opus and Sonnet can hand a declined request to another model server-side; Haiku has no fallback.
  const fallback = ctx.model.startsWith('claude-haiku') ? {} : { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const };
  const res = await getClient(ctx.apiKey).beta.messages.parse({
    model: ctx.model,
    max_tokens: maxTokens,
    system,
    messages,
    output_config: { effort, format: betaZodOutputFormat(schema) },
    ...fallback,
  });
  if (res.stop_reason === 'refusal') throw new Error('Claude declined that one. Try a different photo or wording.');
  if (res.stop_reason === 'max_tokens') throw new Error('The answer was cut off. Please try again.');
  if (!res.parsed_output) throw new Error('Could not read the stylist’s answer. Please try again.');
  return res.parsed_output as z.infer<T>;
}

function imageBlock(dataUrl: string): Anthropic.Beta.BetaImageBlockParam {
  const { mediaType, data } = dataUrlParts(dataUrl);
  return { type: 'image', source: { type: 'base64', media_type: mediaType, data } };
}

// ---------- Context the stylist reads ----------

export function profileBrief(p: StyleProfile): string {
  const lines = [
    p.name && `Name: ${p.name}`,
    `Wardrobe: ${p.wardrobe}`,
    p.styles.length && `Style they like: ${p.styles.join(', ')}`,
    p.colorsLove && `Colours they love: ${p.colorsLove}`,
    p.colorsAvoid && `Colours to avoid: ${p.colorsAvoid}`,
    p.fitNotes && `Fit and body notes: ${p.fitNotes}`,
    p.lifestyle && `Lifestyle: ${p.lifestyle}`,
    p.stylistNotes?.trim() && `Their notes for you (always follow): ${p.stylistNotes.trim()}`,
    p.memory?.length && `Things they have told you they like, dislike or want (always follow, especially when the occasion matches):\n${p.memory.map((m) => `  - ${m.text}`).join('\n')}`,
  ].filter(Boolean);
  return lines.join('\n');
}

export function closetCatalogue(items: Item[], wears: WearLog[]): string {
  const stats = wearStats(wears);
  return items
    .filter((i) => i.status === 'owned')
    .map((i) => {
      const s = stats[i.id];
      const bits = [
        i.id,
        i.name,
        `${i.category}${i.subcategory ? '/' + i.subcategory : ''}`,
        i.colors.join('+') || 'colour unknown',
        i.pattern && i.pattern !== 'solid' ? i.pattern : '',
        i.material,
        `formality ${i.formality}/5`,
        i.styleTags.join(', '),
        s ? `worn ${s.count}x, last ${s.last}` : 'never worn',
        i.favorite ? 'FAVOURITE' : '',
        i.inLaundry ? 'IN LAUNDRY (unavailable)' : '',
        i.design?.trim() ? `design: ${i.design.trim()}` : '',
        i.stylingNote?.trim() ? `their styling note: ${i.stylingNote.trim()}` : '',
      ].filter(Boolean);
      return '- ' + bits.join(' | ');
    })
    .join('\n');
}

export function wearStats(wears: WearLog[]): Record<string, { count: number; last: string }> {
  const out: Record<string, { count: number; last: string }> = {};
  for (const w of wears) {
    for (const id of w.itemIds) {
      const s = (out[id] ??= { count: 0, last: '' });
      s.count++;
      if (w.date > s.last) s.last = w.date;
    }
  }
  return out;
}

function feedbackBrief(feedback: Feedback[], items: Item[]): string {
  const name = (id: string) => items.find((i) => i.id === id)?.name ?? '?';
  const recent = feedback.slice(-20);
  if (!recent.length) return 'No feedback yet.';
  return recent.map((f) => `${f.liked ? 'LIKED' : 'DISLIKED'}: ${f.itemIds.map(name).join(' + ')}`).join('\n');
}

const STYLIST = `You are Drape, a warm, decisive personal stylist who dresses this person from their own closet.
Rules:
- Only use clothing from the closet catalogue, referring to items by their exact id. Never invent ids.
- A complete outfit covers the body: a dress or one-piece, or a top plus a bottom; plus shoes. Add outerwear when it is cool, windy or wet, and a bag or accessory when it lifts the look.
- Never pick items marked IN LAUNDRY. If they tell you how often they do laundry, plan around it so outfits are not repeated too much.
- Dress for the occasion. Match formality across pieces unless the contrast is deliberate.
- Dress for how the weather feels to THEM, as described with the weather below, not for general temperature rules: they may be used to heat, so 27°C can be cool for them. When no weather is given, every piece is available. Never rule out jackets, long sleeves or trousers just because a number looks warm.
- Some pieces have prints on the front and/or back (see design). Consider both sides: a big back print shows when nothing covers it, so mention it in the tip when it matters, and avoid hiding a favourite back print under a jacket unless the weather or occasion calls for it.
- Follow their notes. Their standing notes come with their profile, and some pieces carry a styling note (for example a short-sleeve shirt that can be worn open over a t-shirt like a light jacket). Use pieces that way when it suits the outfit, and say so in the styling tip.
- Respect their style profile and taste feedback. Prefer pieces they have not worn recently, and bring out neglected pieces when they fit.
- Be specific and confident, like a friend with great taste. No markdown, no emoji.
- They are not into fashion. Use everyday words a teenager would understand, and short sentences. Avoid fashion jargon (for example elevated, silhouette, capsule, statement piece, tonal, monochrome, proportions, smart casual). If a fashion word is truly needed, explain it in a few words. Outfit names should be simple and obvious, like "Easy weekend look" or "Clean office outfit".`;

// ---------- Tagging a new piece ----------

const TagSchema = z.object({
  name: z.string().describe('Short natural name, e.g. "Cream cable-knit jumper"'),
  category: z.enum(CATEGORIES),
  subcategory: z.string().describe('e.g. t-shirt, jeans, sneakers, blazer'),
  colors: z.array(z.string()).describe('Main colours, most dominant first, plain names'),
  pattern: z.string().describe('solid, striped, floral, plaid, graphic, etc.'),
  material: z.string().describe('Best guess, e.g. cotton, denim, wool, leather'),
  seasons: z.array(z.enum(SEASONS)),
  formality: z.number().int().describe('1 very casual, 2 casual, 3 smart casual, 4 business/dressy, 5 formal'),
  style_tags: z.array(z.string()).describe('2-4 style words, e.g. minimalist, streetwear, preppy, boho'),
  brand: z.string().describe('Brand if a label or logo is clearly visible, else empty'),
  design: z.string().describe('Prints or graphics in plain words, saying which side, e.g. "Front: small chest logo. Back: large city skyline print". Empty if plain.'),
  is_clothing: z.boolean(),
});
export type TagResult = z.infer<typeof TagSchema>;

export async function tagItem(ctx: AiCtx, photo: string, back?: string): Promise<TagResult> {
  const content: Anthropic.Beta.BetaContentBlockParam[] = back
    ? [{ type: 'text', text: 'Front:' }, imageBlock(photo), { type: 'text', text: 'Back of the same piece:' }, imageBlock(back), { type: 'text', text: 'Tag this piece. Describe the designs on both sides.' }]
    : [imageBlock(photo), { type: 'text', text: 'Tag this piece.' }];
  return ask(
    ctx,
    'You catalogue clothing for a digital closet app. Describe the single main garment, shoe or accessory in the photo. If several pieces are visible, describe the most prominent one. If there is no clothing, set is_clothing to false.',
    [{ role: 'user', content }],
    TagSchema,
    'low',
    2000,
  );
}

// ---------- Outfit suggestions ----------

const OutfitSchema = z.object({
  outfits: z.array(
    z.object({
      title: z.string().describe('Short, fun name for the look'),
      item_ids: z.array(z.string()),
      why: z.string().describe('One or two sentences on why it works today'),
      styling_tip: z.string().describe('One concrete tip: tuck, roll, layer, accessorise'),
    }),
  ),
  missing: z.string().describe('If the closet lacks something needed (e.g. no shoes logged), say so briefly, else empty'),
});

export interface OutfitRequest {
  items: Item[];
  wears: WearLog[];
  feedback: Feedback[];
  profile: StyleProfile;
  occasion: string;
  weather?: string;
  laundry?: string;
  date: string;
  extra?: string;
  anchorId?: string;
  avoid?: string[][];
  count?: number;
}

export async function suggestOutfits(ctx: AiCtx, r: OutfitRequest): Promise<{ outfits: Suggestion[]; missing: string }> {
  const recent = r.wears
    .filter((w) => w.date < r.date)
    .slice(-7)
    .map((w) => `${w.date}: ${w.itemIds.join(', ')}`)
    .join('\n');
  const anchor = r.anchorId ? `\nEvery outfit must include item ${r.anchorId}.` : '';
  const avoid = r.avoid?.length ? `\nDo not repeat these combinations: ${r.avoid.map((a) => a.join('+')).join('; ')}` : '';
  const content = `Date: ${r.date}
Occasion: ${occasionForAi(r.occasion)}
${r.weather ? `Weather: ${r.weather}\n` : ''}${r.laundry ? `Laundry: ${r.laundry}\n` : ''}${r.extra ? `Extra request: ${r.extra}\n` : ''}
Style profile:
${profileBrief(r.profile)}

Taste feedback:
${feedbackBrief(r.feedback, r.items)}

Recently worn:
${recent || 'nothing logged'}

Closet:
${closetCatalogue(r.items, r.wears)}

Suggest ${r.count ?? 3} different complete outfits, best first.${anchor}${avoid}`;
  const out = await ask(ctx, STYLIST, [{ role: 'user', content }], OutfitSchema, 'medium');
  const valid = new Set(r.items.filter((i) => i.status === 'owned').map((i) => i.id));
  return {
    outfits: out.outfits
      .map((o) => ({ title: o.title, itemIds: o.item_ids.filter((id) => valid.has(id)), why: o.why, tip: o.styling_tip }))
      .filter((o) => o.itemIds.length > 0),
    missing: out.missing,
  };
}

// ---------- Swap one piece in an outfit ----------

const SwapSchema = z.object({
  ranked: z.array(z.object({ item_id: z.string(), why: z.string().describe('For the top 3 only: one short plain reason it works with the rest of the outfit. Empty for the others.') })),
});

/** Ranks every candidate replacement for one piece, best match first. */
export async function rankSwaps(
  ctx: AiCtx,
  r: { items: Item[]; wears: WearLog[]; profile: StyleProfile; keepIds: string[]; removeId: string; candidateIds: string[]; occasion: string; weather?: string; laundry?: string },
): Promise<{ id: string; why: string }[]> {
  const name = (id: string) => r.items.find((i) => i.id === id)?.name ?? id;
  const content = `They are tweaking an outfit and want to replace one piece.
Occasion: ${occasionForAi(r.occasion)}
${r.weather ? `Weather: ${r.weather}\n` : ''}${r.laundry ? `Laundry: ${r.laundry}\n` : ''}Keeping: ${r.keepIds.map((id) => `${id} (${name(id)})`).join(', ') || 'nothing else'}
Replacing: ${r.removeId} (${name(r.removeId)}) — they did not like it, so do not rank pieces that are nearly the same higher just for being similar.

Candidates (rank ALL of these, best fit with the kept pieces first, worst last): ${r.candidateIds.join(', ')}

Style profile:
${profileBrief(r.profile)}

Closet:
${closetCatalogue(r.items, r.wears)}`;
  const out = await ask(ctx, STYLIST, [{ role: 'user', content }], SwapSchema, 'low', 6000);
  const valid = new Set(r.candidateIds);
  const seen = new Set<string>();
  const ranked: { id: string; why: string }[] = [];
  for (const x of out.ranked) if (valid.has(x.item_id) && !seen.has(x.item_id)) { seen.add(x.item_id); ranked.push({ id: x.item_id, why: x.why }); }
  // anything the model skipped goes at the end, so nothing disappears
  for (const id of r.candidateIds) if (!seen.has(id)) ranked.push({ id, why: '' });
  return ranked;
}

// ---------- Week planner ----------

const WeekSchema = z.object({
  days: z.array(z.object({ date: z.string(), title: z.string(), item_ids: z.array(z.string()), note: z.string() })),
});

export async function planWeek(
  ctx: AiCtx,
  r: Omit<OutfitRequest, 'occasion' | 'date' | 'weather'> & { days: { date: string; occasion: string; weather?: string }[]; laundryPlan?: string },
) {
  const content = `Plan one outfit per day. Avoid repeating the same main pieces on back-to-back days, but re-wearing jeans or shoes across the week is fine.

${r.laundryPlan ? `Laundry: ${r.laundryPlan}\n\n` : ''}Days:
${r.days.map((d) => `${d.date} — ${occasionForAi(d.occasion)}${d.weather ? ` — ${d.weather}` : ''}`).join('\n')}

Style profile:
${profileBrief(r.profile)}

Taste feedback:
${feedbackBrief(r.feedback, r.items)}

Closet:
${closetCatalogue(r.items, r.wears)}`;
  const out = await ask(ctx, STYLIST, [{ role: 'user', content }], WeekSchema, 'medium');
  const valid = new Set(r.items.map((i) => i.id));
  return out.days.map((d) => ({ ...d, item_ids: d.item_ids.filter((id) => valid.has(id)) }));
}

// ---------- Stylist chat ----------

const ChatSchema = z.object({
  reply: z.string().describe('Your answer, conversational, a few short paragraphs at most'),
  item_ids: z.array(z.string()).describe('Closet items you mention individually, to show as pictures'),
  outfits: z.array(z.object({ title: z.string(), item_ids: z.array(z.string()) })).describe('Complete outfits you propose, if any'),
  remember: z.array(z.string()).describe('Lasting likes, dislikes or rules they just told you, each as one short clear note, e.g. "For desert trips: avoid light colours and fabrics that show dirt easily". Empty if they did not state one, or if it is already in what they have told you.'),
});

export async function chat(ctx: AiCtx, history: ChatMsg[], items: Item[], wears: WearLog[], profile: StyleProfile, weather?: string, laundry?: string) {
  const system = `${STYLIST}

You are chatting with them about style. You can propose outfits from their closet, explain what goes with what, give shopping advice for gaps, help them pack, or talk about trends. When you propose an outfit, put it in outfits. When you mention individual pieces, list their ids in item_ids. When they tell you something lasting about what they like, dislike or want (for an occasion, a colour, a fit, a piece), put it in remember so you keep it for next time, and briefly confirm you will remember it.
${weather ? `\nToday's weather: ${weather}\n` : ''}${laundry ? `\nLaundry: ${laundry}\n` : ''}

Style profile:
${profileBrief(profile)}

Closet:
${closetCatalogue(items, wears) || '(empty so far)'}`;
  const msgs: Anthropic.Beta.BetaMessageParam[] = history.slice(-20).map((m) => {
    if (m.role === 'user' && m.image) return { role: 'user', content: [imageBlock(m.image), { type: 'text', text: m.text || 'What do you think?' }] };
    return { role: m.role, content: m.text || '…' };
  });
  const out = await ask(ctx, system, msgs, ChatSchema, 'medium');
  const valid = new Set(items.map((i) => i.id));
  return {
    reply: out.reply,
    remember: out.remember.map((t) => t.trim()).filter(Boolean),
    itemIds: out.item_ids.filter((id) => valid.has(id)),
    outfits: out.outfits.map((o) => ({ title: o.title, itemIds: o.item_ids.filter((id) => valid.has(id)) })).filter((o) => o.itemIds.length),
  };
}

// ---------- Glow Up: rate and improve an outfit photo ----------

const GlowSchema = z.object({
  score: z.number().int().describe('Overall 1-10, honest but kind'),
  verdict: z.string().describe('One-sentence first impression'),
  working: z.array(z.string()).describe('What already works'),
  improve: z.array(z.string()).describe('Specific, doable improvements'),
  swaps: z.array(z.object({ item_id: z.string(), why: z.string() })).describe('Pieces from their closet that would level it up'),
  finishing_touches: z.array(z.string()).describe('Small final touches: tuck, cuff, jewellery, bag'),
});
export type GlowResult = z.infer<typeof GlowSchema>;

export async function glowUp(ctx: AiCtx, photo: string, occasion: string, items: Item[], wears: WearLog[], profile: StyleProfile) {
  const content = `Occasion: ${occasion ? occasionForAi(occasion) : 'not specified'}

Style profile:
${profileBrief(profile)}

Their closet (for swaps):
${closetCatalogue(items, wears) || '(empty)'}

Rate this outfit and show how to make it better. Focus on the clothes and styling, never on the person's body.`;
  const out = await ask(ctx, STYLIST, [{ role: 'user', content: [imageBlock(photo), { type: 'text', text: content }] }], GlowSchema, 'medium');
  const valid = new Set(items.map((i) => i.id));
  return { ...out, swaps: out.swaps.filter((s) => valid.has(s.item_id)) };
}

// ---------- Outfit Finder: recreate a look from a photo ----------

const FinderSchema = z.object({
  summary: z.string().describe('The look in one sentence: vibe and key pieces'),
  pieces: z.array(
    z.object({
      description: z.string().describe('e.g. "Oversized camel wool coat"'),
      category: z.enum(CATEGORIES),
      closet_matches: z.array(z.string()).describe('Ids of their pieces that could stand in, best first; empty if none'),
      search_query: z.string().describe('A good shopping search query to find this piece'),
    }),
  ),
  how_to_recreate: z.string().describe('How to get this look with what they own, and what to buy first if anything'),
});
export type FinderResult = z.infer<typeof FinderSchema>;

export async function outfitFinder(ctx: AiCtx, photo: string, items: Item[], wears: WearLog[], profile: StyleProfile) {
  const content = `Identify each clothing piece in this inspiration photo, match it to pieces in their closet, and give a shopping search for each.

Style profile:
${profileBrief(profile)}

Their closet:
${closetCatalogue(items, wears) || '(empty)'}`;
  const out = await ask(ctx, STYLIST, [{ role: 'user', content: [imageBlock(photo), { type: 'text', text: content }] }], FinderSchema, 'medium');
  const valid = new Set(items.map((i) => i.id));
  return { ...out, pieces: out.pieces.map((p) => ({ ...p, closet_matches: p.closet_matches.filter((id) => valid.has(id)) })) };
}

// ---------- Song for a fit (Instagram posts) ----------

const SongSchema = z.object({
  vibe: z.string().describe('The outfit vibe in a few plain words, e.g. "clean, laid-back, summery"'),
  songs: z.array(
    z.object({
      title: z.string(),
      artist: z.string(),
      why: z.string().describe('One short line on why it fits the outfit'),
      best_part: z.string().describe('Which part to use in the post, e.g. "the chorus" or "from 0:45"'),
    }),
  ),
  captions: z.array(z.string()).describe('3 short Instagram captions, casual, no hashtag spam (at most 2 hashtags)'),
});
export type SongResult = z.infer<typeof SongSchema>;

export async function songsForFit(ctx: AiCtx, r: { photo?: string; outfit?: string; taste: string; profile: StyleProfile; avoid?: string[] }) {
  const system = `You pick music for Instagram outfit posts. Match the songs to the outfit's vibe (colours, how dressed-up it is, the feel) and to the person's music taste.
Rules:
- Only suggest real, well-known songs you are confident exist, with the exact title and main artist. Prefer popular tracks that are likely to be in Instagram's music library. Never invent songs.
- Give 5 songs, a mix of safe picks and one or two less obvious ones.
- Keep songs clean enough to post publicly.
- Use everyday words, no fashion jargon. No markdown, no emoji in titles.`;
  const text = `${r.outfit ? `The outfit: ${r.outfit}\n` : ''}Their music taste: ${r.taste.trim() || 'not specified — pick broadly popular songs'}
${r.profile.name ? `Name: ${r.profile.name}\n` : ''}${r.avoid?.length ? `Already suggested, pick different ones: ${r.avoid.join('; ')}\n` : ''}Suggest songs and captions for posting this outfit.`;
  const content: Anthropic.Beta.BetaContentBlockParam[] = r.photo ? [imageBlock(r.photo), { type: 'text', text }] : [{ type: 'text', text }];
  return ask(ctx, system, [{ role: 'user', content }], SongSchema, 'medium', 4000);
}

// ---------- What to buy next ----------

const BuySchema = z.object({
  summary: z.string().describe('One or two plain sentences on what their closet is missing most'),
  suggestions: z.array(
    z.object({
      piece: z.string().describe('What to buy, plainly, e.g. "Dark green overshirt"'),
      category: z.enum(CATEGORIES),
      style: z.string().describe('What it should look like in everyday words: colour, fit, fabric, details to look for'),
      why: z.string().describe('Why it is worth buying for them, in one or two short sentences'),
      pairs_with: z.array(z.string()).describe('Ids of 2-4 pieces they own that it goes with'),
      new_outfits: z.number().int().describe('Roughly how many new outfits it unlocks with what they own'),
      search_query: z.string().describe('A good shopping search for it'),
    }),
  ),
});
export type BuyResult = z.infer<typeof BuySchema>;

export async function whatToBuy(
  ctx: AiCtx,
  r: { items: Item[]; wears: WearLog[]; profile: StyleProfile; focus: string; budget: string; weather?: string; avoid?: string[] },
) {
  const wishlist = r.items.filter((i) => i.status === 'wishlist').map((i) => i.name);
  const content = `Suggest 6 pieces they should buy next, best first. Pick things that fill real gaps and work with lots of what they already own; never suggest something they basically already have.
Focus: ${r.focus.trim() || 'anything that would help most'}
Budget: ${r.budget.trim() || 'not given — suggest sensible everyday prices'}
${r.weather ? `Their climate today: ${r.weather}\n` : ''}${wishlist.length ? `Already on their wishlist (do not repeat): ${wishlist.join(', ')}\n` : ''}${r.avoid?.length ? `Already suggested, give different ideas: ${r.avoid.join(', ')}\n` : ''}
Style profile:
${profileBrief(r.profile)}

Closet:
${closetCatalogue(r.items, r.wears) || '(empty so far — suggest versatile basics)'}`;
  const out = await ask(ctx, STYLIST, [{ role: 'user', content }], BuySchema, 'medium');
  const valid = new Set(r.items.filter((i) => i.status === 'owned').map((i) => i.id));
  return { ...out, suggestions: out.suggestions.map((s) => ({ ...s, pairs_with: s.pairs_with.filter((id) => valid.has(id)) })) };
}

// ---------- Packing ----------

const PackSchema = z.object({
  item_ids: z.array(z.string()).describe('Every closet piece to pack'),
  outfits: z.array(z.object({ day: z.string(), title: z.string(), item_ids: z.array(z.string()) })),
  extras: z.array(z.string()).describe('Things to pack that are not in the closet: toiletries, chargers, documents, etc.'),
  tips: z.string(),
});
export type PackResult = z.infer<typeof PackSchema>;

export async function packTrip(ctx: AiCtx, trip: string, weather: string, items: Item[], wears: WearLog[], profile: StyleProfile) {
  const content = `Trip: ${trip}
Weather at the destination: ${weather || 'unknown, plan for typical weather there'}

For packing only, do dress for the destination's weather.
Pack a capsule: the fewest pieces that mix into an outfit for every day and plan. List the outfits day by day.

Style profile:
${profileBrief(profile)}

Closet:
${closetCatalogue(items, wears)}`;
  const out = await ask(ctx, STYLIST, [{ role: 'user', content }], PackSchema, 'medium');
  const valid = new Set(items.map((i) => i.id));
  return {
    ...out,
    item_ids: out.item_ids.filter((id) => valid.has(id)),
    outfits: out.outfits.map((o) => ({ ...o, item_ids: o.item_ids.filter((id) => valid.has(id)) })),
  };
}

// ---------- Closet audit ----------

const AuditSchema = z.object({
  overview: z.string().describe('Two or three sentences on the closet: its style, strengths and balance'),
  gaps: z.array(z.object({ piece: z.string(), why: z.string(), search_query: z.string() })).describe('Up to 5 versatile pieces that would unlock the most new outfits'),
  declutter: z.array(z.object({ item_id: z.string(), why: z.string() })).describe('Pieces worth donating or selling, if any'),
  underused: z.array(z.object({ item_id: z.string(), idea: z.string() })).describe('Neglected pieces and a way to wear each'),
});
export type AuditResult = z.infer<typeof AuditSchema>;

export async function auditCloset(ctx: AiCtx, items: Item[], wears: WearLog[], profile: StyleProfile) {
  const content = `Audit this closet.

Style profile:
${profileBrief(profile)}

Closet:
${closetCatalogue(items, wears)}`;
  const out = await ask(ctx, STYLIST, [{ role: 'user', content }], AuditSchema, 'medium');
  const valid = new Set(items.map((i) => i.id));
  return {
    ...out,
    declutter: out.declutter.filter((d) => valid.has(d.item_id)),
    underused: out.underused.filter((d) => valid.has(d.item_id)),
  };
}

export async function testKey(ctx: AiCtx): Promise<void> {
  await getClient(ctx.apiKey).messages.create({
    model: ctx.model,
    max_tokens: 16,
    output_config: { effort: 'low' },
    messages: [{ role: 'user', content: 'Say "ready".' }],
  });
}

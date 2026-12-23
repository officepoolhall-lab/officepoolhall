import { z } from "zod";

/** Confidence pools: commissioners choose 1 to 25 point tiers (values 25 down to 1). */
export const MAX_POINT_TIERS = 25;

// Everything that varies by pool lives in pools.settings (HANDOFF.md §5).
// The database trusts this shape, so every write goes through parsePoolSettings().

const tier = z.object({
  points: z.number().int().min(1).max(MAX_POINT_TIERS),
  count: z.number().int().min(1),
});

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour HH:MM");

// A bonus tier pays when the pool's majority side holds MORE than min_share of the
// points on a game (strictly greater, so exactly 80% falls in the lower bracket).
const upsetTier = z.object({
  min_share: z.number().gt(0.5, "Share must be above 50%").lt(1, "Share must be below 100%"),
  bonus: z.number().positive().max(100),
});

const segment = z.object({
  name: z.string().trim().min(1, "Segment needs a name"),
  first_week: z.number().int().min(1),
});

export const poolSettingsSchema = z
  .object({
    pick_type: z.enum(["straight_up", "ats"]),
    picks_per_slate: z.number().int().min(1).max(100),
    picks_mode: z.enum(["exact", "max"]),
    // A player's picks only save as a full card (picks_per_slate at once), never part-way.
    // Later edits are still per game: picks on locked games stay, open ones can be swapped.
    // The commissioner's on-behalf edits are exempt. Defaults keep older pools as they were.
    full_card: z.boolean().default(false),
    confidence: z
      .object({
        tiers: z.array(tier).min(1).max(MAX_POINT_TIERS),
        // "zero": a wrong pick scores nothing; "minus_points": it costs its confidence value.
        wrong_pick: z.enum(["zero", "minus_points"]).default("zero"),
      })
      .nullable(),
    // Points for correctly picking the side the pool was against (RULES.md "Upset bonus").
    // null = no bonus. Defaults keep pools saved before these keys existed working.
    upset_bonus: z.object({ tiers: z.array(upsetTier).min(1) }).nullable().default(null),
    // A member with no picks on a slate: "zero", or the week's lowest total among members who picked.
    missed_week: z.enum(["zero", "last_place"]).default("zero"),
    scoring: z.object({
      win: z.number().min(0),
      push: z.number().min(0),
      loss: z.number(),
    }),
    // What the standings lead with and rank by: the W–L record (points kept in the background,
    // as the NCAAF Supercontest has always done) or points (a Pts column first, e.g. a
    // Supercontest scored 1 per win and ½ per push). Confidence pools always rank by points.
    standings_by: z.enum(["record", "points"]).default("record"),
    lock: z.object({
      mode: z.enum(["per_game", "weekly"]),
      weekly: z
        .object({
          weekday: z.number().int().min(0).max(6), // 0 = Sunday
          time: hhmm,
          // Earlier deadline for the games on the window's first day (Pool A: Monday 5pm),
          // pulled earlier still by that day's first tip. Absent = one deadline for everything.
          first_day_time: hhmm.optional(),
        })
        .optional(),
    }),
    timezone: z.string().refine(isValidTimeZone, "Unknown time zone"),
    window: z.object({
      start_weekday: z.number().int().min(0).max(6),
      length_days: z.number().int().min(1).max(14),
    }),
    lines: z.object({
      bookmaker: z.string().min(1),
      freeze_at: z.literal("publish"),
      force_half_point: z.boolean(),
    }),
    visibility: z.object({ show_picks_after: z.enum(["game_start", "lock"]) }),
    // The season split into segments with their own standings (Supercontest: weeks 1–5, 6–10,
    // 11–end). Each runs from its first_week to the week before the next one's; the last is open-ended.
    // null = no segments. Not locked after open: commissioners may move the boundaries.
    segments: z.array(segment).min(1).nullable().default(null),
    // When the pool ends (football only; lib/seasonFinal.ts). "regular": after the regular season
    // (NFL Week 18; college football's conference championship weekend). "army_navy": college
    // football through the Army–Navy game. "postseason": through the playoffs and bowls. Pools
    // saved before this setting existed keep running through the postseason, as they always did.
    season_end: z.enum(["regular", "army_navy", "postseason"]).default("postseason"),
  })
  .superRefine((s, ctx) => {
    if (s.confidence) {
      const total = s.confidence.tiers.reduce((sum, t) => sum + t.count, 0);
      if (total !== s.picks_per_slate) {
        ctx.addIssue({
          code: "custom",
          path: ["confidence", "tiers"],
          message: `Tier counts add up to ${total} but picks per slate is ${s.picks_per_slate}`,
        });
      }
      const points = s.confidence.tiers.map((t) => t.points);
      if (new Set(points).size !== points.length) {
        ctx.addIssue({ code: "custom", path: ["confidence", "tiers"], message: "Each tier needs a different point value" });
      }
    }
    if (s.lock.mode === "weekly" && !s.lock.weekly) {
      ctx.addIssue({ code: "custom", path: ["lock", "weekly"], message: "Weekly lock needs a day and time" });
    }
    if (s.lock.mode !== "weekly" && s.lock.weekly?.first_day_time) {
      ctx.addIssue({
        code: "custom",
        path: ["lock", "weekly", "first_day_time"],
        message: "A first-day deadline only applies to a weekly lock",
      });
    }
    if (s.upset_bonus) {
      const shares = s.upset_bonus.tiers.map((t) => t.min_share);
      if (shares.some((share, i) => i > 0 && share <= shares[i - 1])) {
        ctx.addIssue({
          code: "custom",
          path: ["upset_bonus", "tiers"],
          message: "Upset bonus tiers need increasing shares",
        });
      }
    }
    if (s.segments) {
      const weeks = s.segments.map((x) => x.first_week);
      if (weeks.some((w, i) => i > 0 && w <= weeks[i - 1])) {
        ctx.addIssue({ code: "custom", path: ["segments"], message: "Segments need increasing start weeks" });
      }
    }
  });

/** Parsed settings: every defaulted key is present. */
export type PoolSettings = z.infer<typeof poolSettingsSchema>;
/** What may be stored or submitted: keys added after launch can be missing. */
export type PoolSettingsInput = z.input<typeof poolSettingsSchema>;

function isValidTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Point values for `n` tiers: n, n−1, … 1. */
export function tierValues(n: number) {
  return Array.from({ length: n }, (_, i) => n - i);
}

/**
 * Picks spread as evenly as possible over the point values: three each of 5/4/3/2/1 for 15 picks,
 * five each for 25. Picks that don't divide evenly go to the highest values first (17 picks over
 * 5 tiers: 4, 4, 3, 3, 3). With as many tiers as picks, each value is used once (15 down to 1).
 * More tiers than picks keeps only the top values that fit (every tier needs at least one pick).
 */
export function evenTiers(picksPerSlate: number, values = [5, 4, 3, 2, 1]) {
  const picks = Math.max(1, Math.floor(picksPerSlate));
  const vals = values.slice(0, Math.min(values.length, picks));
  const per = Math.floor(picks / vals.length);
  const extra = picks - per * vals.length;
  return vals.map((points, i) => ({ points, count: per + (i < extra ? 1 : 0) }));
}

/** The default point tiers for a confidence pool: NFL ranks every game (one value per pick); others 5 tiers. */
export function defaultTierCount(sport: string | null | undefined, picksPerSlate: number) {
  return Math.min(MAX_POINT_TIERS, sport === "nfl" ? picksPerSlate : 5, Math.max(1, picksPerSlate));
}

// Kept out of the `as const` preset object so the array stays mutable (PoolSettings expects one).
// TODO(brooks): exactly 80/90/95% gets the lower bracket (> 80% needed for +1), and shares are
// by confidence points, not by number of players — confirm both.
const POOL_A_UPSET_TIERS = [
  { min_share: 0.8, bonus: 1 },
  { min_share: 0.9, bonus: 2 },
  { min_share: 0.95, bonus: 3 },
];

/** A straight-up pick'em: up to `picks` games a week, one point a win, ranked by record. */
function pickemSettings(picks: number): PoolSettings {
  return {
    pick_type: "straight_up",
    picks_per_slate: picks,
    picks_mode: "max",
    full_card: false,
    confidence: null,
    upset_bonus: null,
    missed_week: "zero",
    scoring: { win: 1, push: 0, loss: 0 },
    standings_by: "record",
    lock: { mode: "per_game" },
    timezone: "America/Chicago",
    window: { start_weekday: 1, length_days: 7 },
    lines: { bookmaker: "draftkings", freeze_at: "publish", force_half_point: false },
    visibility: { show_picks_after: "game_start" },
    segments: null,
    season_end: "postseason",
  } as PoolSettings;
}

/**
 * A confidence pool: exactly `picks` games straight up, split evenly over 5/4/3/2/1 points, or
 * (`rankAll`) every pick ranked with its own value, `picks` down to 1.
 */
function confidenceSettings(picks: number, rankAll = false): PoolSettings {
  return {
    ...pickemSettings(picks),
    picks_mode: "exact",
    confidence: { tiers: evenTiers(picks, tierValues(rankAll ? picks : 5)), wrong_pick: "zero" },
    standings_by: "points",
  } as PoolSettings;
}

export const PRESETS = {
  // Pool A — NCAAB Confidence Pool
  // Brooks: 25 picks a week, five at each of 5/4/3/2/1, from a slate of 30–35 games.
  ncaab_confidence: {
    label: "NCAAB Confidence Pool",
    short: "Confidence",
    sport: "ncaab",
    settings: {
      pick_type: "straight_up",
      picks_per_slate: 25,
      picks_mode: "exact",
      // Correct pick = +its points, incorrect = −its points.
      confidence: { tiers: evenTiers(25), wrong_pick: "minus_points" },
      // Flat scoring is unused with confidence tiers but kept for the schema.
      scoring: { win: 1, push: 0, loss: 0 },
      standings_by: "points",
      upset_bonus: { tiers: POOL_A_UPSET_TIERS },
      missed_week: "last_place",
      full_card: false,
      segments: null,
      season_end: "postseason",
      // Brooks: every pick is due Wednesday at noon Central; games before then lock at tip-off.
      // (first_day_time can add an earlier deadline for the week's first day if that changes.)
      lock: { mode: "weekly", weekly: { weekday: 3, time: "12:00" } },
      timezone: "America/Chicago",
      // TODO(brooks): week window defaults to Monday 00:00 – Sunday 23:59 Central.
      window: { start_weekday: 1, length_days: 7 },
      lines: { bookmaker: "draftkings", freeze_at: "publish", force_half_point: false },
      // Everyone's picks on a game are shown once it locks, for auditing.
      visibility: { show_picks_after: "lock" },
    },
  },
  // Pool B — NCAAF Supercontest
  ncaaf_ats: {
    label: "NCAAF Supercontest (ATS)",
    short: "Supercontest",
    sport: "ncaaf",
    settings: {
      pick_type: "ats",
      picks_per_slate: 5,
      picks_mode: "exact",
      confidence: null,
      scoring: { win: 1, push: 0.5, loss: 0 },
      standings_by: "record",
      upset_bonus: null,
      missed_week: "zero",
      full_card: true,
      segments: null,
      season_end: "regular",
      lock: { mode: "per_game" },
      timezone: "America/Chicago",
      window: { start_weekday: 1, length_days: 7 },
      lines: { bookmaker: "draftkings", freeze_at: "publish", force_half_point: false },
      visibility: { show_picks_after: "game_start" },
    },
  },
  // NFL Supercontest: the same rules as the NCAAF one, for the NFL
  nfl_ats: {
    label: "NFL Supercontest (ATS)",
    short: "Supercontest",
    sport: "nfl",
    settings: {
      pick_type: "ats",
      picks_per_slate: 5,
      picks_mode: "exact",
      confidence: null,
      scoring: { win: 1, push: 0.5, loss: 0 },
      standings_by: "points",
      upset_bonus: null,
      missed_week: "zero",
      full_card: true,
      segments: null,
      season_end: "regular",
      lock: { mode: "per_game" },
      timezone: "America/Chicago",
      window: { start_weekday: 1, length_days: 7 },
      lines: { bookmaker: "draftkings", freeze_at: "publish", force_half_point: false },
      visibility: { show_picks_after: "game_start" },
    },
  },
  // Pick'em: every game on the week's slate, straight up (no spreads), one point a win.
  nfl_pickem: {
    label: "NFL Pick'em",
    short: "Pick'em",
    sport: "nfl",
    settings: { ...pickemSettings(16), season_end: "regular" },
  },
  ncaaf_pickem: {
    label: "NCAAF Pick'em",
    short: "Pick'em",
    sport: "ncaaf",
    settings: { ...pickemSettings(25), season_end: "regular" },
  },
  ncaab_pickem: {
    label: "NCAAB Pick'em",
    short: "Pick'em",
    sport: "ncaab",
    settings: pickemSettings(25),
  },
  // NFL Confidence: every game straight up, each ranked with its own value (15 down to 1).
  nfl_confidence: {
    label: "NFL Confidence Pool",
    short: "Confidence",
    sport: "nfl",
    settings: { ...confidenceSettings(15, true), season_end: "regular" },
  },
  ncaaf_confidence: {
    label: "NCAAF Confidence Pool",
    short: "Confidence",
    sport: "ncaaf",
    settings: { ...confidenceSettings(20), season_end: "regular" },
  },
} as const satisfies Record<string, { label: string; short: string; sport: "ncaab" | "ncaaf" | "nfl"; settings: PoolSettings }>;

export type PresetKey = keyof typeof PRESETS;

export function parsePoolSettings(input: unknown) {
  return poolSettingsSchema.safeParse(input);
}

/** First validation error as a sentence, for form feedback. */
export function settingsError(input: unknown): string | null {
  const r = parsePoolSettings(input);
  if (r.success) return null;
  const issue = r.error.issues[0];
  return issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message;
}

export type SegmentRange = { name: string; first_week: number; last_week: number | null };

/**
 * Each segment with the week range it covers. last_week is null for the final, open-ended segment,
 * unless maxWeek is given (e.g. the latest published week), which caps it.
 */
export function segmentRanges(settings: Pick<PoolSettings, "segments">, maxWeek?: number): SegmentRange[] {
  const segs = settings.segments ?? [];
  return segs.map((seg, i) => {
    const next = segs[i + 1];
    const last = next ? next.first_week - 1 : maxWeek !== undefined ? Math.max(maxWeek, seg.first_week) : null;
    return { name: seg.name, first_week: seg.first_week, last_week: last };
  });
}

/** The segment a week falls in, or null (no segments, or a week before the first one starts). */
export function segmentForWeek(settings: Pick<PoolSettings, "segments">, week: number): SegmentRange | null {
  return segmentRanges(settings).find((r) => week >= r.first_week && (r.last_week === null || week <= r.last_week)) ?? null;
}

/** "Wks 1–5", "Wk 11", "Wks 11+" */
export function segmentWeeksLabel(r: SegmentRange) {
  if (r.last_week === null) return `Wks ${r.first_week}+`;
  return r.last_week === r.first_week ? `Wk ${r.first_week}` : `Wks ${r.first_week}–${r.last_week}`;
}

/** "1, 6, 11" → Segment 1 from week 1, Segment 2 from week 6, … ; blank → no segments. */
export function parseSegmentWeeks(text: string): { segments: PoolSettings["segments"]; error: string | null } {
  const parts = text.split(/[\s,]+/).filter(Boolean);
  if (!parts.length) return { segments: null, error: null };
  const weeks = parts.map(Number);
  const segments = weeks.map((first_week, i) => ({ name: `Segment ${i + 1}`, first_week }));
  if (weeks.some((w) => !Number.isInteger(w) || w < 1)) return { segments, error: "Use whole week numbers, like 1, 6, 11" };
  if (weeks.some((w, i) => i > 0 && w <= weeks[i - 1])) return { segments, error: "List start weeks in increasing order" };
  return { segments, error: null };
}

/**
 * Settings fields that can't change once any slate has opened (also enforced by a DB trigger).
 * confidence covers wrong_pick; upset_bonus and missed_week change what past weeks would have
 * scored, so regrading a slate mid-season would rewrite the standings.
 */
export const LOCKED_AFTER_OPEN = ["pick_type", "picks_per_slate", "confidence", "upset_bonus", "missed_week"] as const;

import { classSlotFor, classSlotOn, DEFAULT_CLASS_SLOTS, defaultDay, isWeekend, resolveDay } from './availability.ts';
import { comebackLeft } from './comeback.ts';
import { addDays, DAY_SHORT, dayIndex, dayName, diffDays, weekStart } from './dates.ts';
import { decideDeload, type DeloadDecision } from './deload.ts';
import { chooseLight, LIGHT, type LightActivity } from './light.ts';
import {
  cardioLoad,
  eventFromSession,
  GROUP_LABEL,
  PLANNED_STRENGTH,
  recoveryAt,
  strengthFocus,
  type Group,
  type GroupRecovery,
  type LoadEvent,
  type StrengthFocus,
} from './recovery.ts';
import { walkAdvice, weatherIcon, weatherText, type DayWeather, type WalkAdvice } from './weather.ts';
import { RETURN_SESSIONS, type IllnessState } from './illness.ts';
import {
  clampTarget,
  DEFAULT_TARGET,
  MAX_CARDIO,
  MAX_STRENGTH,
  NORMAL_MIN,
  validateRolling,
  type RuleSession,
  type Split,
  type Violation,
} from './rules.ts';
import { templateTitle } from './session.ts';
import type {
  CoachAdjustments,
  DayAvailability,
  ISODate,
  Location,
  Minutes,
  Prefs,
  ReadinessLevel,
  SessionLog,
  Slot,
  Template,
} from './types.ts';

// Planner over een ROLLEND venster: de komende 7 dagen vanaf vandaag (geen vaste kalenderweek).
// Pure functie: zelfde input → zelfde plan, in de app, in de meldingen en in /coach.

export type DayType = 'strength' | 'cardio' | 'tennis' | 'light';
export type DayStatus = 'done' | 'planned' | 'moved' | 'free';

export interface PlannedDay {
  date: ISODate;
  type: DayType;
  sweat: boolean;
  status: DayStatus;
  title: string;
  template?: Template;
  location?: Location;
  minutes?: Minutes;
  slot?: Slot;
  /** Conditie als groepsles (bv. indoor cycling). */
  groupClass?: boolean;
  light?: LightActivity;
  /** Oranje dagvorm vandaag: lichtere versie. */
  lighter?: boolean;
  deload?: boolean;
  sessions?: SessionLog[];
  note?: string;
  /** Waarom de coach dit zo plant (één zin). */
  why?: string;
  /** Krachttraining: wat er vandaag anders is voor je herstel (en je werkpunt). */
  focus?: StrengthFocus;
  /** Valt deze dag op een lesmoment (bv. indoor cycling)? */
  classSlot?: boolean;
  /** Jouw keuze voor die dag (kracht of conditie), als je die maakte. */
  want?: 'strength' | 'cardio' | 'rest';
  /** Groepsles gereserveerd. */
  booked?: boolean;
  /** Dag 8–14: voorlopig (bouwt verder op de eerste 7 dagen). */
  provisional?: boolean;
  /** Rustiger zonder uitleg (net na ziekte). */
  gentle?: boolean;
  /** Terug na een pauze (10+ dagen geen kracht): ±10% lichter. */
  comeback?: boolean;
  /** Jouw keuze gaat tegen een regel of je herstel in: korte waarschuwing (de keuze blijft staan). */
  warnings?: string[];
  /** Droogste dag van de week, maar je traint: wandelen als extraatje. */
  walkExtra?: WalkAdvice;
  /** Krachttraining met tennis-extra (schouders en romp), ±1× per week. */
  tennisExtra?: boolean;
  /** Krachtcheck deze training (elke 6 weken, net voor je lichtere week). */
  check?: boolean;
  /** Krachttraining: full body, bovenlichaam of benen & romp. */
  split?: Split;
  /** Uur van de groepsles (bv. '10:00'). */
  time?: string;
  /** Conditie = haarwasdag. */
  hair?: boolean;
  /** Weer, als je iPhone het kon ophalen. */
  weather?: { icon: string; text: string; tMax: number; tMin: number; precipProb: number };
  /** Zweetvrije dag: wandelen of binnen? */
  walk?: WalkAdvice;
}

export interface WeekPlan {
  /** Eerste dag van het venster (meestal vandaag). */
  start: ISODate;
  days: PlannedDay[];
  /** Hoeveel trainingen de coach deze 7 dagen wil (opbouw, dagvorm). */
  target: number;
  /** Jouw maximum (voorkeuren of /coach). */
  cap: number;
  /** Mix in het venster (gepland + vandaag gedaan, tennis = conditie). */
  strength: number;
  cardio: number;
  /** Sessies vandaag al gedaan. */
  done: number;
  /** Geplande trainingen in het venster (incl. tennis). */
  planned: number;
  deload: DeloadDecision;
  messages: string[];
  violations: Violation[];
}

export interface PlanInput {
  today: ISODate;
  /** Eerste dag van het venster; standaard vandaag. */
  start?: ISODate;
  horizon?: number;
  /** Beschikbaarheid per dag (al opgelost: aangevinkt, patroon of standaard). */
  availability: (date: ISODate) => DayAvailability;
  /** Heb je die dag zelf aangevinkt? (voor de herinnering) */
  explicit?: (date: ISODate) => boolean;
  history: SessionLog[];
  prefs: Prefs;
  adjustments?: CoachAdjustments;
  readinessToday?: ReadinessLevel;
  readinessLog?: { date: ISODate; level: ReadinessLevel }[];
  /** Dagen die je zelf verplaatste ("vandaag niet"). */
  postponed?: ISODate[];
  /** Eerder geplande dagen (voor stabiliteit en "gemist"). */
  originalPlan?: ISODate[];
  /** Weerbericht per dag (enkel op je iPhone; zonder weer plant de coach gewoon). */
  weather?: (date: ISODate) => DayWeather | undefined;
  /** Weekdagen waarop je training vaak wegvalt (uit je sterke/zwakke punten). */
  avoidWeekdays?: number[];
  /** Groep die het traagst vooruitgaat: komt eerst in je krachttraining. */
  weakGroup?: Group;
  /** Spierpijn die je vandaag aangaf. */
  soreToday?: Group[];
  /** Een beetje stijf vandaag (in gradaties: lichter dan echte spierpijn). */
  soreLightToday?: Group[];
  /** Nog nieuw voor je spieren (eerste weken): iets meer hersteltijd. */
  novice?: boolean;
  /** Ziek: rust, of terug na ziekte (eerste trainingen rustiger). */
  illness?: IllnessState;
}

/** Korte waarschuwing per regel, als jouw keuze ertegenin gaat. */
const RULE_WARNING: Partial<Record<Violation['rule'], string>> = {
  consecutive_cardio: 'Conditie 2 dagen na elkaar',
  legs_next_to_cycling: 'Benen naast indoor cycling',
  same_muscles: 'Zelfde spieren 2 dagen na elkaar',
  max_cardio: 'Meer dan 4× conditie in 7 dagen',
  max_strength: 'Meer dan 4× kracht in 7 dagen',
};

/** Jouw keuze terwijl die spieren nog moe zijn (rood): waarschuwen, niet tegenhouden. */
function recoveryWarnings(rec: Record<Group, GroupRecovery>, groups: Group[]): { warnings?: string[] } {
  const tired = groups.filter((g) => rec[g].state === 'moe');
  if (!tired.length) return {};
  const names = tired.map((g, i) => (i === 0 ? GROUP_LABEL[g] : GROUP_LABEL[g].toLowerCase()));
  return { warnings: [`${names.join(' en ')} nog moe`] };
}

export const SWEAT_KINDS = new Set(['strength', 'cardio', 'class']);

export const DEFAULT_PREFS: Prefs = {
  targetPerWeek: DEFAULT_TARGET,
  strengthPerWeek: 3,
  deloadEvery: 6,
  experience: 'beginner',
  className: 'Indoor cycling',
  classSlots: DEFAULT_CLASS_SLOTS,
  tennisDays: [3],
  minutes: 45,
  trainAtHome: false,
  rulesVersion: 2,
  weekGoal: { sessions: 3, minutes: 30 },
};

/** Oude of onvolledige voorkeuren aanvullen (en naar de regels van nu brengen). */
export function normalizePrefs(p: (Partial<Prefs> & { thirdSession?: string }) | undefined): Prefs {
  const out = { ...DEFAULT_PREFS, ...(p ?? {}) } as Prefs & { thirdSession?: string };
  if (p && p.strengthPerWeek === undefined && p.thirdSession) out.strengthPerWeek = p.thirdSession === 'strength' ? 3 : 2;
  delete out.thirdSession;
  // Regels v2: kracht en conditie apart (samen max 6), lessen ook donderdagavond, weekend om 10u.
  if (p && (p.rulesVersion ?? 1) < 2) {
    if ((p.targetPerWeek ?? 4) >= 4) out.targetPerWeek = DEFAULT_TARGET;
    const slots = (p.classSlots ?? DEFAULT_CLASS_SLOTS).map((c) => (c.slot === 'day' && !c.time ? { ...c, time: '10:00' } : c));
    if (!slots.some((c) => c.day === 3 && c.slot === 'evening')) slots.push({ day: 3, slot: 'evening' });
    out.classSlots = slots.sort((a, b) => a.day - b.day);
  }
  out.rulesVersion = 2;
  out.targetPerWeek = clampTarget(out.targetPerWeek);
  out.strengthPerWeek = Math.max(1, Math.min(MAX_STRENGTH, Math.round(out.strengthPerWeek)));
  return out;
}

/** Geldt deze bijsturing al? */
export function activeAdjustments(adj: CoachAdjustments | undefined, date: ISODate): CoachAdjustments | undefined {
  if (!adj) return undefined;
  if (adj.validFrom && adj.validFrom > date) return undefined;
  return adj;
}

const LOC = { gym: 'Jims', home: 'Thuis' } as const;

/** '10:00' → '10u', '19:30' → '19u30'. */
export function hourText(t: string | undefined): string | undefined {
  if (!t) return undefined;
  const [h, m] = t.split(':');
  return m && m !== '00' ? `${Number(h)}u${m}` : `${Number(h)}u`;
}

/** Een groepsles duurt altijd 1 uur. */
export const CLASS_MINUTES = 60 as const;

export function cardioTitle(loc: Location, min: Minutes, lighter: boolean, groupClass?: string, time?: string): string {
  if (lighter) return `Rustige cardio (zone 2) · ${LOC[loc]} · ${min} min`;
  if (groupClass) return `${groupClass} (groepsles) · Jims${time ? ` · ${hourText(time)}` : ''}`;
  if (loc === 'home') return `Conditie thuis: kettlebell-circuit · ${min} min`;
  return `Conditie: fiets of roeier · Jims · ${min} min`;
}

function sessionTitle(s: SessionLog): string {
  if (s.title) return s.title;
  if (s.kind === 'strength') return templateTitle(s.template);
  if (s.kind === 'class') return s.workoutType ? `Groepsles: ${s.workoutType}` : 'Groepsles';
  return s.workoutType ? `Cardio: ${s.workoutType}` : 'Cardio';
}

const isTennis = (s: SessionLog) => `${s.title ?? ''} ${s.workoutType ?? ''}`.toLowerCase().includes('tennis');
export function splitOfTemplate(t: Template | undefined): Split {
  return t === 'U' ? 'upper' : t === 'L' ? 'lower' : 'full';
}
/** Een gedane sessie zoals de regels ze zien. */
export function ruleSession(s: SessionLog, planned = false): RuleSession {
  return s.kind === 'strength'
    ? { date: s.date, planned, kind: 'strength', split: splitOfTemplate(s.template) }
    : { date: s.date, planned, kind: 'cardio', legs: !isTennis(s) };
}

export interface CoachTarget {
  target: number;
  cap: number;
  note?: string;
}

/**
 * Hoeveel trainingen deze 7 dagen? Jouw maximum (standaard 6: 1 vaste rustdag), maar een goede coach bouwt op:
 * absolute beginner eerst 4, dan 5, dan 6. Vaak moe → 1 minder. /coach kan het vastzetten.
 */
export function coachTarget(input: {
  prefs: Prefs;
  history: SessionLog[];
  today: ISODate;
  adjustments?: CoachAdjustments;
  readinessLog?: { date: ISODate; level: ReadinessLevel }[];
}): CoachTarget {
  const cap = clampTarget(input.adjustments?.targetSessions ?? input.prefs.targetPerWeek);
  if (input.adjustments?.targetSessions) return { target: cap, cap };
  let target = cap;
  let note: string | undefined;
  if (input.prefs.experience === 'beginner') {
    const n = input.history.filter((s) => SWEAT_KINDS.has(s.kind) && s.date < input.today).length;
    if (n < 8 && target > 4) {
      target = 4;
      note = 'Opbouw: eerst 4 trainingen per 7 dagen.';
    } else if (n < 16 && target > 5) {
      target = 5;
      note = 'Opbouw: nu 5 trainingen per 7 dagen.';
    }
  }
  const recent = (input.readinessLog ?? []).filter((r) => r.date < input.today && r.date >= addDays(input.today, -7));
  if (recent.filter((r) => r.level !== 'green').length >= 3 && target > 2) {
    target -= 1;
    note = `Vaak moe: deze 7 dagen ${target} trainingen.`;
  }
  return { target, cap, note };
}

const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

type Choice = 'rest' | 'S' | 'C';
const opposite = (s: Split): Split => (s === 'upper' ? 'lower' : 'upper');

export function planWeek(input: PlanInput): WeekPlan {
  const { today } = input;
  const start = input.start && input.start > today ? input.start : today;
  const horizon = input.horizon ?? 7;
  const days = Array.from({ length: horizon }, (_, i) => addDays(start, i));
  const prefs = normalizePrefs(input.prefs);
  const adj = activeAdjustments(input.adjustments, start);
  const ct = coachTarget({ prefs, history: input.history, today: start, adjustments: adj, readinessLog: input.readinessLog });
  const T = ct.target;
  const postponed = new Set(input.postponed ?? []);
  const original = new Set(input.originalPlan ?? []);
  const avoid = new Set(input.avoidWeekdays ?? []);
  const av = new Map(days.map((d) => [d, input.availability(d)]));
  const wish = (d: ISODate) => av.get(d)?.want ?? (av.get(d)?.booked ? 'cardio' : undefined);
  const short = (d: ISODate) => DAY_SHORT[dayIndex(d)]!;
  const idx = (d: ISODate) => diffDays(d, start);

  // Gedane trainingen (ook vóór het venster: nodig voor de regels over 7 dagen en "na elkaar").
  const sweat = input.history.filter((s) => SWEAT_KINDS.has(s.kind));
  const doneOn = new Map<ISODate, SessionLog[]>();
  for (const s of sweat) doneOn.set(s.date, [...(doneOn.get(s.date) ?? []), s]);

  // Ziek: rust, geen enkele training (ook geen tennis).
  const sickRest = input.illness?.status === 'rest';
  // Tennis: jouw vaste afspraak (conditie, haarwasdag), zolang die dag nog niets gedaan is.
  const tennis = sickRest ? [] : days.filter((d) => (av.get(d)!.tennis ?? 0) > 0 && !doneOn.has(d) && !postponed.has(d));
  const tennisSet = new Set(tennis);

  // Vaste trainingen per dag (gedaan + tennis), zoals de regels ze zien.
  const fixed = new Map<ISODate, RuleSession[]>();
  for (const s of sweat) fixed.set(s.date, [...(fixed.get(s.date) ?? []), ruleSession(s)]);
  for (const d of tennis) fixed.set(d, [{ date: d, planned: false, kind: 'cardio', legs: false }]);

  const doneTodayCount = start === today ? (doneOn.get(today)?.length ?? 0) : 0;

  // Mix: minstens 1×, liefst 2× indoor cycling (je favoriete conditie), tennis telt mee als conditie,
  // en de andere trainingen zijn kracht. /coach kan het aantal krachttrainingen vastzetten.
  const WANT_CYCLING = 2;
  const wantS = adj?.strengthSessions;

  const novice = !!input.novice;

  // Welke keuzes per dag?
  const open = (d: ISODate) => !sickRest && resolveDay(av.get(d)!, prefs.trainAtHome).available && !fixed.has(d) && !postponed.has(d);
  const redToday = (d: ISODate) => d === today && input.readinessToday === 'red';
  // Jouw keuze in Week (kracht, les, gereserveerd) wint altijd, ook tegen de regels of een rode dagvorm in:
  // de coach plant de rest eromheen (enkel ziek is ziek).
  const candidate = (d: ISODate) => open(d) && (!redToday(d) || !!wish(d));
  const forced = (d: ISODate) => open(d) && !!wish(d) && wish(d) !== 'rest';
  const options: Choice[][] = days.map((d) => {
    if (!candidate(d)) return ['rest'];
    const w = wish(d);
    return w === 'rest' ? ['rest'] : w ? [w === 'strength' ? 'S' : 'C'] : ['S', 'C', 'rest'];
  });

  // Zoektocht per dag (rust, kracht of conditie) over getallenreeksen: snel genoeg voor elke tik.
  // Index k = dag start + (k - OFF); OFF dagen terug voor de regels over 7 dagen en "na elkaar".
  const OFF = 8;
  const LEN = horizon + 2 * OFF;
  const dateAt = Array.from({ length: LEN }, (_, k) => addDays(start, k - OFF));
  const fN = new Int8Array(LEN);
  const fC = new Int8Array(LEN);
  const fLegsC = new Uint8Array(LEN);
  /** Minuten tennis per dag (gedaan of gepland): de dag erna zijn je bilspieren wat stijf. */
  const fTennisMin = new Int16Array(LEN);
  const fSplit: (Split | undefined)[] = new Array(LEN).fill(undefined);
  for (let k = 0; k < LEN; k++) {
    const list = fixed.get(dateAt[k]!) ?? [];
    fN[k] = list.length;
    fC[k] = list.filter((x) => x.kind === 'cardio').length;
    fLegsC[k] = list.some((x) => x.kind === 'cardio' && x.legs) ? 1 : 0;
    const dk = dateAt[k]!;
    fTennisMin[k] = tennisSet.has(dk) ? (av.get(dk)?.tennis ?? 60) : (doneOn.get(dk) ?? []).filter(isTennis).reduce((n, s) => n + (s.durationMin ?? 60), 0);
    fSplit[k] = list.find((x) => x.kind === 'strength')?.split;
  }
  /** 0 = rust, 1 = kracht, 2 = conditie (enkel geplande dagen). */
  const A = new Int8Array(LEN);
  /** 1 = jouw keuze (vast, mag tegen de regels ingaan); de regels gelden voor wat de coach zelf plant. */
  const F = new Uint8Array(LEN);
  days.forEach((d, i) => {
    if (forced(d)) F[i + OFF] = 1;
  });
  const nAt = (k: number) => fN[k]! + (A[k]! ? 1 : 0);
  const cAt = (k: number) => fC[k]! + (A[k] === 2 ? 1 : 0);
  const legsCAt = (k: number) => fLegsC[k] === 1 || A[k] === 2;

  const sPlanned = (k: number) => A[k] === 1;

  // Te veel in 7 dagen telt enkel tegen de coach als hij er zelf iets van die soort bij plant (jouw keuzes mogen erover).
  const windowOk = (k: number) => {
    for (let j = k - 6; j <= k; j++) {
      if (j < 0) continue;
      let n = 0;
      let c = 0;
      let own = 0;
      let ownC = 0;
      for (let q = j; q < j + 7 && q < LEN; q++) {
        n += nAt(q);
        c += cAt(q);
        if (A[q] && !F[q]) {
          own++;
          if (A[q] === 2) ownC++;
        }
      }
      if ((n > T && own > 0) || (c > MAX_CARDIO && ownC > 0) || (n - c > MAX_STRENGTH && own - ownC > 0)) return false;
    }
    return true;
  };

  /** Spieren per krachttraining, uit de buren: naast cycling bovenlichaam, twee dagen na elkaar afwisselen. */
  const SP: (Split | undefined)[] = new Array(LEN).fill(undefined);
  const deriveSplits = (): boolean => {
    for (let k = OFF; k < OFF + horizon; k++) SP[k] = undefined;
    const splitAt = (k: number) => SP[k] ?? fSplit[k];
    // Nooit benen de dag vóór of ná indoor cycling.
    const blocked = (k: number) => legsCAt(k - 1) || legsCAt(k + 1);
    const legsRecent = (k: number) => {
      for (let q = k - 1; q >= k - 6; q--) {
        const sp = splitAt(q);
        if (sp) return sp !== 'upper';
      }
      return false;
    };
    const runOk = (k0: number, first: Split) => {
      let g = first;
      let k = k0;
      for (; sPlanned(k); k++) {
        if (g === 'lower' && blocked(k)) return false;
        g = opposite(g);
      }
      const fx = fSplit[k];
      return !(fx && (fx === 'full' || fx !== g));
    };
    for (let k = OFF; k < OFF + horizon; k++) {
      if (!sPlanned(k)) continue;
      const prev = splitAt(k - 1);
      const nextFixed = sPlanned(k + 1) ? undefined : fSplit[k + 1];
      let f: Split | undefined;
      if (prev) {
        f = prev === 'full' ? undefined : opposite(prev);
      } else if (nextFixed) {
        f = nextFixed === 'full' ? undefined : opposite(nextFixed);
      } else if (sPlanned(k + 1)) {
        // Beide volgordes proberen: de spieren die het langst rusten eerst.
        const order = (legsRecent(k) ? ['upper', 'lower'] : ['lower', 'upper']) as Split[];
        f = order.find((o) => runOk(k, o));
      } else f = blocked(k) ? 'upper' : 'full';
      if (!f || (f !== 'upper' && blocked(k))) {
        if (!F[k]) return false;
        // Jouw keuze: de minst slechte spieren, maar nooit in botsing met een dag die de coach zelf plant.
        f = blocked(k) || !prev || prev === 'full' ? 'upper' : opposite(prev);
        if (sPlanned(k - 1) && !F[k - 1] && (prev === 'full' || prev === f)) return false;
      }
      SP[k] = f;
    }
    return true;
  };

  // Vaste info per geplande dag (één keer berekend).
  const dayInfo = days.map((d, i) => {
    const a = av.get(d)!;
    return {
      base: 20 + a.minutes / 15 - 0.15 * i + (original.has(d) ? 3 : 0) + (a.want || a.booked ? 6 : 0) - (avoid.has(dayIndex(d)) ? 4 : 0),
      cls: classSlotOn(a, prefs.classSlots, prefs.trainAtHome) ? 3 : -4,
      isClass: !!classSlotOn(a, prefs.classSlots, prefs.trainAtHome),
      gym: resolveDay(a, prefs.trainAtHome).location === 'gym' ? 1 : 0,
    };
  });
  let doneS = 0;
  let doneCycling = 0;
  if (start === today)
    for (const s of doneOn.get(today) ?? []) {
      if (s.kind === 'strength') doneS++;
      else if (s.kind === 'class') doneCycling++;
    }

  let best = -Infinity;
  const bestA = new Int8Array(LEN);
  const bestSP: (Split | undefined)[] = new Array(LEN).fill(undefined);
  const evaluate = () => {
    if (!deriveSplits()) return;
    let sc = 0;
    let nS = doneS;
    let lowerN = 0;
    let upperN = 0;
    let cyc = doneCycling;
    for (let i = 0; i < horizon; i++) {
      const k = i + OFF;
      const c = A[k]!;
      if (!c) continue;
      const info = dayInfo[i]!;
      sc += info.base;
      if (c === 2) {
        sc += info.cls;
        if (info.isClass) cyc++;
      } else {
        nS++;
        const sp = SP[k]!;
        if (sp !== 'upper') {
          lowerN++;
          // Na tennis zijn je bilspieren wat stijf: liever geen benen de dag erna (zwaarder na 2u), maar het mag.
          const tm = fTennisMin[k - 1]!;
          if (tm > 0) sc -= tm >= 90 ? 3 : 1.5;
        }
        if (sp !== 'lower') upperN++;
        sc += info.gym;
      }
    }
    // Indoor cycling: minstens 1×, liefst 2×, en niet meer (de rest is kracht).
    sc -= cyc === 0 ? 15 : cyc === 1 ? 4 : 3 * (cyc - WANT_CYCLING);
    if (wantS !== undefined) sc -= 3.5 * Math.abs(nS - wantS);
    // Kracht is de motor van je recompositie: minstens 2× per 7 dagen (als er 3 of meer trainingen zijn).
    else if (T >= 3 && nS < 2) sc -= 8 * (2 - nS);
    // Een week zonder benen (of zonder bovenlichaam) vermijden: dat is geen evenwichtige week.
    if (nS >= 2 && lowerN === 0) sc -= 10;
    if (nS >= 2 && upperN === 0) sc -= 10;
    if (nS >= 3 && (lowerN < 2 || upperN < 2)) sc -= 1;
    let run = nAt(OFF - 1) > 0 ? 1 : 0;
    for (let k = OFF; k < OFF + horizon; k++) {
      if (nAt(k) > 0) {
        run++;
        // Nieuw voor je spieren: liefst een rustdag ertussen.
        if (run >= 2) sc -= novice ? 1.5 : 1;
        if (run >= 3) sc -= novice ? 3 : 2;
      } else run = 0;
    }
    if (sc > best + 1e-9) {
      best = sc;
      bestA.set(A);
      for (let k = 0; k < LEN; k++) bestSP[k] = SP[k];
    }
  };
  const CODE: Record<Choice, number> = { rest: 0, S: 1, C: 2 };
  const dfs = (i: number) => {
    if (i === horizon) return evaluate();
    const k = i + OFF;
    for (const c of options[i]!) {
      A[k] = CODE[c];
      const own = !F[k];
      if (c === 'C' && own && (cAt(k - 1) > 0 || cAt(k + 1) > 0)) continue;
      // Jouw conditiedag naast een conditiedag van de coach: dan wijkt de coach.
      if (c === 'C' && !own && A[k - 1] === 2 && !F[k - 1]) continue;
      // Geen indoor cycling naast een (gedane) benentraining (tenzij jij het koos).
      if (c === 'C' && own && fSplit[k + 1] && fSplit[k + 1] !== 'upper') continue;
      if (c === 'C' && own && fSplit[k - 1] && fSplit[k - 1] !== 'upper') continue;
      if (c === 'S' && own && fSplit[k - 1] === 'full') continue;
      if (c !== 'rest' && !windowOk(k)) continue;
      dfs(i + 1);
    }
    A[k] = 0;
  };
  dfs(0);
  A.set(bestA);
  const assign: Choice[] = days.map((_, i) => (A[i + OFF] === 1 ? 'S' : A[i + OFF] === 2 ? 'C' : 'rest'));
  const bestSplits = new Map<ISODate, Split>();
  days.forEach((d, i) => {
    const sp = bestSP[i + OFF];
    if (assign[i] === 'S' && sp) bestSplits.set(d, sp);
  });
  const legsCardio = (d: ISODate) => legsCAt(idx(d) + OFF);
  const chosen = days.filter((_, i) => assign[i] !== 'rest');
  const kindOf = (d: ISODate) => (assign[idx(d)] === 'S' ? 'strength' : 'cardio');

  const deload = decideDeload({
    monday: weekStart(start),
    history: input.history,
    readiness: input.readinessLog ?? [],
    prefs,
    adjustments: adj,
  });

  // Herstel: wat je spieren nog meedragen (voor de focus binnen een training en de uitleg).
  // Net na ziekte: de eerste trainingen rustiger (zonder extra uitleg).
  let returnLeft = input.illness?.status === 'return' ? RETURN_SESSIONS : 0;

  const timeline: LoadEvent[] = [
    ...sweat.filter((s) => s.date >= addDays(start, -4) && s.date <= addDays(start, horizon)).map((s) => eventFromSession(s, novice)),
    ...tennis.map((d) => {
      const min = av.get(d)!.tennis ?? 60;
      return { date: d, slot: 'evening' as Slot, label: `tennis${min >= 90 ? ' (2u)' : ''} ${short(d)}`, load: cardioLoad('tennis', min) };
    }),
  ];
  const soreOn = (d: ISODate) => (d === today ? (input.soreToday ?? []) : []);
  const soreLightOn = (d: ISODate) => (d === today ? (input.soreLightToday ?? []) : []);

  // A/B wisselen voor full body, op basis van de laatste full body.
  let lastFull: Template | undefined = input.history
    .filter((s) => s.kind === 'strength' && (s.template === 'A' || s.template === 'B') && s.date < start)
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .at(-1)?.template;

  // Labels per dag (gedaan, tennis of gepland), voor de uitleg.
  const labelOn = new Map<ISODate, string>();
  for (const s of sweat) labelOn.set(s.date, s.kind === 'strength' ? lowerFirst(templateTitle(s.template)) : (s.title ?? s.workoutType ?? 'conditie').toLowerCase());
  for (const t of tennis) labelOn.set(t, 'tennis');
  for (const d of chosen) {
    labelOn.set(
      d,
      kindOf(d) === 'strength'
        ? templateTitle(bestSplits.get(d) === 'upper' ? 'U' : bestSplits.get(d) === 'lower' ? 'L' : 'A').replace(' A', '').toLowerCase()
        : classSlotOn(av.get(d)!, prefs.classSlots, prefs.trainAtHome)
          ? prefs.className.toLowerCase()
          : 'cardio',
    );
  }
  const prevTraining = (d: ISODate) => {
    for (let k = 1; k <= 6; k++) {
      const x = addDays(d, -k);
      if (labelOn.has(x)) return { date: x, label: labelOn.get(x)!, gap: k };
    }
    return undefined;
  };
  const sinceText = (d: ISODate) => {
    const p = prevTraining(d);
    if (!p) return 'Uitgerust aan de start.';
    return p.gap === 1 ? `Gisteren ${p.label}: andere spieren vandaag.` : `${p.gap} dagen na ${p.label} (${short(p.date)}): je spieren zijn hersteld.`;
  };

  const result: PlannedDay[] = [];
  // Terug na een pauze: de eerste krachttrainingen zijn lichter.
  let comebackN = comebackLeft(input.history, start);
  for (const d of days) {
    const prev = result.at(-1);
    const prevStrength = prev?.type === 'strength' || (prev === undefined && sweat.some((s) => s.date === addDays(d, -1) && s.kind === 'strength'));
    const a = av.get(d)!;
    const wx = input.weather?.(d);
    const weather = wx ? { icon: weatherIcon(wx.code), text: weatherText(wx.code), tMax: wx.tMax, tMin: wx.tMin, precipProb: wx.precipProb } : undefined;
    const done = doneOn.get(d);
    if (done) {
      const strengthLog = done.find((s) => s.kind === 'strength');
      if (strengthLog?.template === 'A' || strengthLog?.template === 'B') lastFull = strengthLog.template;
      result.push({
        date: d, type: strengthLog ? 'strength' : 'cardio', sweat: true, status: 'done', title: done.map(sessionTitle).join(' + '),
        template: strengthLog?.template, location: strengthLog?.location, sessions: done, weather,
        split: strengthLog ? splitOfTemplate(strengthLog.template) : undefined, hair: done.some((s) => s.kind !== 'strength'),
      });
      continue;
    }
    if (tennisSet.has(d)) {
      const min = a.tennis!;
      result.push({
        date: d, type: 'tennis', sweat: true, status: 'planned', minutes: Math.min(60, min) as Minutes, note: 'Telt als conditiesessie.',
        why: 'Telt als conditie.',
        title: `Tennis · ${min >= 60 ? `${Math.round(min / 60)}u` : `${min} min`}`, weather, hair: true,
      });
      continue;
    }
    if (assign[idx(d)] !== 'rest') {
      const r = resolveDay(a, prefs.trainAtHome);
      const illLighter = returnLeft-- > 0;
      const lighter = (d === today && input.readinessToday === 'orange') || illLighter;
      const cls = classSlotFor(a, prefs.classSlots, prefs.trainAtHome);
      const k = kindOf(d);
      const slot = (k === 'cardio' ? cls?.slot : undefined) ?? r.slot;
      const rec = recoveryAt({ date: d, slot }, timeline, soreOn(d), soreLightOn(d));
      if (k === 'strength') {
        const split = bestSplits.get(d) ?? 'full';
        const t: Template = split === 'upper' ? 'U' : split === 'lower' ? 'L' : lastFull === 'A' ? 'B' : 'A';
        if (split === 'full') lastFull = t;
        timeline.push({
          date: d, slot, label: `${lowerFirst(templateTitle(t))} ${short(d)}`,
          load: split === 'upper' ? { duwen: 6, trekken: 6, core: 2 } : split === 'lower' ? { benen: 7, core: 3 } : PLANNED_STRENGTH,
        });
        const focus = strengthFocus(rec, input.weakGroup, split === 'upper' ? ['duwen', 'trekken'] : split === 'lower' ? ['benen'] : undefined);
        const yLegs = legsCardio(addDays(d, -1)) || labelOn.get(addDays(d, -1)) === 'tennis';
        const tLegs = legsCardio(addDays(d, 1));
        const prevSplit = result.at(-1)?.type === 'strength' ? result.at(-1)?.split : undefined;
        const nextS = assign[idx(d) + 1] === 'S';
        const splitWhy =
          split === 'upper' && yLegs
            ? `Bovenlichaam: gisteren ${labelOn.get(addDays(d, -1))}, je ${labelOn.get(addDays(d, -1)) === 'tennis' ? 'bilspieren mogen even bekomen' : 'benen krijgen een rustdag'}.`
            : split === 'upper' && tLegs
              ? `Bovenlichaam: morgen ${labelOn.get(addDays(d, 1))}, dan zijn je benen fris.`
              : split !== 'full' && prevSplit
                ? `${templateTitle(t)}: gisteren ${prevSplit === 'upper' ? 'bovenlichaam' : 'benen'}, vandaag de andere spieren.`
                : split !== 'full' && nextS
                  ? `${templateTitle(t)}: morgen ${split === 'upper' ? 'benen' : 'bovenlichaam'}.`
                  : '';
        const kindWhy = a.want === 'strength' ? 'Jouw keuze: kracht.' : '';
        const comeback = comebackN > 0;
        if (comeback) comebackN--;
        result.push({
          date: d, type: 'strength', sweat: true, status: 'planned', template: t, location: r.location, minutes: a.minutes, slot: r.slot,
          title: `${templateTitle(t)} · ${LOC[r.location]} · ${a.minutes} min${deload.deload ? ' · deload' : ''}`, lighter, deload: deload.deload,
          focus, split, classSlot: !!cls, want: a.want, weather, gentle: illLighter, ...(comeback ? { comeback } : {}),
          ...(forced(d) ? recoveryWarnings(rec, split === 'upper' ? ['duwen', 'trekken'] : split === 'lower' ? ['benen'] : ['benen', 'duwen', 'trekken']) : {}),
          why: [kindWhy, splitWhy, focus.why ?? (splitWhy ? '' : sinceText(d))].filter(Boolean).join(' '),
        });
      } else {
        const location: Location = cls ? 'gym' : r.location;
        timeline.push({ date: d, slot, label: `${cls ? prefs.className.toLowerCase() : 'cardio'} ${short(d)}`, load: cardioLoad(cls ? 'cycling' : 'fiets', cls ? CLASS_MINUTES : a.minutes) });
        const legs = rec.benen;
        const legWhy =
          legs.state === 'moe'
            ? `Benen nog moe${legs.cause ? ` (${legs.cause})` : ''}: draai rustig mee.`
            : legs.state === 'herstelt'
              ? 'Benen herstellen nog: neem de zware stukken rustig.'
              : '';
        const kindWhy = illLighter
          ? 'Rustig fietsen in zone 2.'
          : lighter
          ? 'Dagvorm oranje: rustig tempo.'
          : a.booked && cls
            ? `Gereserveerd: ${prefs.className.toLowerCase()}${cls.time ? ` om ${hourText(cls.time)}` : ''}.`
            : a.want === 'cardio'
              ? `Jouw keuze: ${cls ? prefs.className.toLowerCase() : 'conditie'}.`
            : cls
              ? `Lesmoment ${prefs.className.toLowerCase()}${cls.time ? ` om ${hourText(cls.time)}` : ''}.`
              : 'Conditie: geen les die dag, dus fiets of roeier.';
        result.push({
          date: d, type: 'cardio', sweat: true, status: 'planned', location, minutes: cls && !lighter ? CLASS_MINUTES : a.minutes, slot, groupClass: !!cls && !lighter,
          title: cardioTitle(location, a.minutes, lighter, cls ? prefs.className : undefined, cls?.time), lighter, classSlot: !!cls, want: a.want,
          booked: !!a.booked && !!cls,
          weather, hair: true, time: cls?.time, gentle: illLighter,
          ...(forced(d) ? recoveryWarnings(rec, ['benen']) : {}),
          why: `${kindWhy} ${legWhy}`.trim() || undefined,
        });
      }
      continue;
    }
    const moved = (postponed.has(d) || (d === today && input.readinessToday === 'red')) && original.has(d);
    const walk = wx ? walkAdvice(wx) : undefined;
    const picked = sickRest ? { light: LIGHT.rust } : moved ? { light: LIGHT.mobiliteit } : chooseLight(prevStrength, dayIndex(d), walk);
    const light = picked.light;
    const yesterday = labelOn.get(addDays(d, -1));
    const tomorrow = labelOn.get(addDays(d, 1));
    result.push({
      date: d, type: 'light', sweat: false, status: moved ? 'moved' : 'free', title: light.minutes ? `${light.title} (${light.minutes} min, zweetvrij)` : light.title, light,
      note: moved ? 'Verplaatst: vandaag herstel.' : undefined, weather, walk, want: wish(d),
      why: sickRest ? 'Ziek: rust tot je beter bent.' : moved ? undefined : yesterday ? `Rustdag na ${yesterday} gisteren.` : tomorrow ? `Morgen ${tomorrow}: vandaag rustig.` : 'Rustdag.',
    });
  }

  // Krachtcheck: elke 6 weken, de week net voor je lichtere week (op je hoofdoefeningen).
  const rhythm = Math.max(3, prefs.deloadEvery - 1);
  if (!deload.deload && deload.weeksSinceDeload === rhythm - 1) {
    const sameWeek = addDays(weekStart(start), 6);
    for (const r of result) {
      if (r.status === 'planned' && r.type === 'strength' && r.date <= sameWeek) {
        r.check = true;
        r.why = `💪 Krachtcheck. ${r.why ?? ''}`.trim();
      }
    }
  }
  const checkWeek = result.some((r) => r.check);

  // Tennis-extra: ±1× per 7 dagen, liefst in een bovenlichaamtraining (je speelt tennis op vaste dagen).
  if (prefs.tennisDays.length > 0) {
    const strengthDays = result.filter((r) => r.status === 'planned' && r.type === 'strength' && r.location === 'gym');
    const pick = strengthDays.find((r) => r.split === 'upper') ?? strengthDays.find((r) => r.split === 'full') ?? strengthDays[0];
    if (pick) {
      pick.tennisExtra = true;
      pick.why = `${pick.why ?? ''} + 🎾 tennis-extra.`.trim();
    }
  }

  // Rustdagen: hoogstens één wandeling per 7 dagen.
  if (!sickRest) {
    // Hoogstens één wandeling per 7 dagen.
    const toIndoor = (w: PlannedDay) => {
      const i = result.indexOf(w);
      const indoor = result[i - 1]?.type === 'strength' ? LIGHT.mobiliteit : dayIndex(w.date) % 2 ? LIGHT.stretching : LIGHT.core;
      w.light = indoor;
      w.title = `${indoor.title} (${indoor.minutes} min, zweetvrij)`;
    };
    const walkOf = (d: ISODate) => {
      const wx = input.weather?.(d);
      return wx ? walkAdvice(wx) : undefined;
    };
    if (result.some((r) => walkOf(r.date))) {
      // Weer bekend: de wandeling op de droogste dag van de week, ook als je die dag traint (dan als extraatje).
      const best = result
        .filter((r) => r.status !== 'done' && r.status !== 'moved')
        .map((r) => ({ r, w: walkOf(r.date) }))
        .filter((x): x is { r: PlannedDay; w: WalkAdvice } => !!x.w && x.w.verdict !== 'slecht')
        // Een rustdag die bijna even droog is (≤ 10 punten minder), krijgt voorrang: wandelen op een rustdag is fijner.
        .map((x) => ({ ...x, s: x.w.score + (x.r.type === 'light' ? 10 : 0) }))
        .sort((a, b) => b.s - a.s || (a.r.date < b.r.date ? -1 : 1))[0];
      for (const r of result) if (r.type === 'light' && r.light?.id === 'wandeling' && r !== best?.r) toIndoor(r);
      if (best?.r.type === 'light') {
        best.r.light = { ...LIGHT.wandeling, why: `${best.w.text} De droogste dag van de week om te wandelen.` };
        best.r.title = `${LIGHT.wandeling.title} (${LIGHT.wandeling.minutes} min, zweetvrij)`;
        best.r.walk = best.w;
      } else if (best) best.r.walkExtra = best.w;
    } else {
      // Geen weerbericht: hoogstens één wandeling uit de afwisseling.
      const walks = result.filter((r) => r.type === 'light' && r.light?.id === 'wandeling');
      for (const w of walks.slice(1)) toIndoor(w);
    }
  }

  // Mix in het venster.
  const inWindow = result.filter((r) => r.status === 'planned' || (r.status === 'done' && r.date === today && start === today));
  const nStrength = inWindow.filter((r) => r.type === 'strength').length;
  const nCardio = inWindow.length - nStrength;

  // Boodschappen: kort en eerlijk.
  const messages: string[] = [];
  const unticked = input.explicit ? days.filter((d) => d > today && !input.explicit!(d)).length : 0;
  if (unticked >= 3) messages.push(`${unticked} dagen nog niet aangevinkt in de Agenda.`);
  if (input.illness?.status === 'rest') {
    messages.push(input.illness.message);
    if (input.illness.refer) messages.push(input.illness.referMessage);
  }
  if (ct.note && !sickRest) messages.push(ct.note);
  if (checkWeek) messages.push('Krachtcheck deze week.');
  if (deload.deload) messages.push(deload.message);
  const missed = [...original].filter((d) => d < today && d >= addDays(today, -3) && !doneOn.has(d));
  if (missed.length) messages.push(`Je miste ${missed.length === 1 ? 'een training' : `${missed.length} trainingen`}. Het plan schuift op.`);
  if (redToday(today) && original.has(today) && !forced(today)) {
    const next = result.find((r) => r.status === 'planned' && r.date > today);
    messages.push(next ? `Rood vandaag: je training schuift naar ${dayName(next.date)}.` : 'Rood vandaag. Er is geen plek meer zonder de regels te breken: herstel gaat voor.');
  }
  for (const t of tennis) {
    if ((fixed.get(addDays(t, -1)) ?? []).some((x) => x.kind === 'cardio' && !tennisSet.has(x.date))) {
      messages.push(`Tennis op ${dayName(t)} komt meteen na een conditiedag: speel rustig.`);
    }
  }
  const total = chosen.length + tennis.length + doneTodayCount;
  if (total < T && !sickRest) {
    const why = `${total} van de ${T} trainingen passen deze 7 dagen.`;
    messages.push(total < NORMAL_MIN ? `${why} Kan je ergens een extra avond vrijmaken?` : why);
  }
  // Indoor cycling: minstens 1×, liefst 2×. Lukt dat niet, eerlijk zeggen hoe je ze toch krijgt.
  const cycling = result.filter((r) => r.groupClass || (r.status === 'done' && r.sessions?.some((x) => x.kind === 'class'))).length;
  if (prefs.className && cycling < WANT_CYCLING && !sickRest && !(cycling === 1 && tennis.length && nStrength <= 2)) {
    const swap = result.find((r) => r.status === 'planned' && r.type === 'strength' && r.classSlot && !r.want && r.date !== today);
    const how = swap ? `Tik op ${dayName(swap.date)} in Week voor een les` : 'Maak een lesmoment groen in de Agenda';
    messages.push(
      cycling === 0
        ? `Geen ${prefs.className.toLowerCase()} deze 7 dagen. ${how}.`
        : `1× ${prefs.className.toLowerCase()} deze 7 dagen. Zin in een tweede? ${how}.`,
    );
  }
  const plannedStrength = result.filter((r) => r.status === 'planned' && r.type === 'strength');
  if (plannedStrength.length > 0 && plannedStrength.every((r) => r.split === 'upper') && !sweat.some((x) => x.kind === 'strength' && x.date >= addDays(start, -3) && splitOfTemplate(x.template) !== 'upper')) {
    messages.push(
      `Geen benen deze 7 dagen. Zin in een benentraining? Maak in de Agenda een dag groen die niet naast een les ligt.`,
    );
  }
  if (result.some((r) => r.want === 'cardio') && nStrength < 2 && T >= 3) {
    messages.push(`Deze 7 dagen ${nStrength}× kracht. Prima af en toe.`);
  }
  for (const d of days) {
    const w = wish(d);
    const got = result.find((r) => r.date === d);
    if (!w || w === 'rest' || !candidate(d) || (w === 'strength' ? got?.type === 'strength' : got?.type === 'cardio')) continue;
    messages.push(
      `${av.get(d)?.booked && !av.get(d)?.want ? 'Je les' : w === 'strength' ? 'Kracht' : 'Conditie'} op ${dayName(d)} past niet binnen de regels.`,
    );
  }
  if (adj?.focus) messages.push(`Coach: ${adj.focus}`);

  // Jouw keuzes tellen als jouw beslissing (zoals tennis of een gedane training): de regels gelden voor wat de coach plant.
  const plannedRules: RuleSession[] = chosen.map((d) =>
    kindOf(d) === 'strength'
      ? { date: d, planned: !forced(d), kind: 'strength', split: bestSplits.get(d) ?? 'full', userChoice: forced(d) }
      : { date: d, planned: !forced(d), kind: 'cardio', legs: true, userChoice: !!wish(d) },
  );
  const violations = validateRolling({
    sessions: [...[...fixed.values()].flat(), ...plannedRules],
    available: (d) => resolveDay(av.get(d) ?? defaultDay(d, prefs.minutes), prefs.trainAtHome).available,
  });

  // Waarschuwingen bij jouw keuzes: welke regels ze breken (je keuze blijft staan).
  const mine = chosen.filter(forced);
  if (mine.length) {
    const asMine = plannedRules.map((r) => ({ ...r, planned: forced(r.date) }));
    const all = [...[...fixed.values()].flat(), ...asMine];
    const warn = (d: ISODate, text: string) => {
      const day = result.find((r) => r.date === d);
      if (day && !(day.warnings ?? []).includes(text)) day.warnings = [...(day.warnings ?? []), text];
    };
    for (const v of validateRolling({ sessions: all })) {
      const text = RULE_WARNING[v.rule];
      if (!text) continue;
      const window = v.rule === 'max_cardio' || v.rule === 'max_strength';
      for (const d of mine) {
        const hit = window ? d >= v.dates[0]! && d <= v.dates[1]! && (v.rule === 'max_cardio') === (kindOf(d) === 'cardio') : v.dates.includes(d);
        if (hit) warn(d, text);
      }
    }
    for (const d of mine) if (redToday(d)) warn(d, 'Je dagvorm is vandaag rood');
    // Meer dan je opbouw (bv. 4 per 7 dagen als beginner) of het maximum van 6.
    for (const d of mine) {
      for (let j = 0; j < 7; j++) {
        const from = addDays(d, -j);
        const to = addDays(from, 6);
        if (all.filter((x) => x.date >= from && x.date <= to).length > T) {
          warn(d, `Meer dan ${T} trainingen in 7 dagen`);
          break;
        }
      }
    }
  }

  return {
    start, days: result, target: T, cap: ct.cap, strength: nStrength, cardio: nCardio,
    done: doneTodayCount, planned: chosen.length + tennis.length, deload, messages, violations,
  };
}

/** Een geplande dag als "gedane" sessie, om verder te plannen (dag 8–14 bouwt op dag 1–7). */
function asSession(d: PlannedDay, className: string): SessionLog | undefined {
  if (d.status !== 'planned' || !d.sweat) return undefined;
  const base = { id: `plan-${d.date}`, date: d.date, source: 'app' as const, exercises: [], location: d.location ?? 'gym' };
  if (d.type === 'strength') return { ...base, kind: 'strength', template: d.template };
  if (d.type === 'tennis') return { ...base, kind: 'cardio', title: 'Tennis', durationMin: d.minutes };
  return d.groupClass ? { ...base, kind: 'class', title: className, durationMin: d.minutes } : { ...base, kind: 'cardio', title: 'Cardio', durationMin: d.minutes };
}

export interface TwoWeekPlan {
  first: WeekPlan;
  /** Dag 8–14: voorlopig, alsof je dag 1–7 volgt. Zo zie je op tijd welke lessen je moet reserveren. */
  second: WeekPlan;
}

/** 14 dagen vooruit: eerst de komende 7 dagen, daarna de 7 erna met dezelfde regels over de grens heen. */
export function planTwoWeeks(input: PlanInput): TwoWeekPlan {
  const first = planWeek(input);
  const prefs = normalizePrefs(input.prefs);
  const ahead = first.days.map((d) => asSession(d, prefs.className)).filter((s): s is SessionLog => !!s);
  const from = addDays(first.start, 7);
  const secondInput: PlanInput = {
    ...input,
    start: from,
    history: [...input.history, ...ahead],
    originalPlan: (input.originalPlan ?? []).filter((d) => d >= from),
  };
  // Ziek: ook de week erna voorlopig rust (tot je "Genezen" tikt). Net genezen: de week erna gewoon.
  if (input.illness?.status !== 'rest') delete secondInput.illness;
  delete secondInput.explicit;
  delete secondInput.readinessToday;
  delete secondInput.soreToday;
  delete secondInput.soreLightToday;
  const raw = planWeek(secondInput);
  const second: WeekPlan = {
    ...raw,
    days: raw.days.map((d) => ({ ...d, provisional: true })),
    messages: raw.messages.filter((m) => !first.messages.includes(m)),
  };
  return { first, second };
}

export { GROUP_LABEL };

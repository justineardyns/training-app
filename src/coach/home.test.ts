import { describe, expect, it } from 'vitest';
import { classSlotOn, DEFAULT_CLASS_SLOTS, defaultDay, resolveDay } from './availability.ts';
import { DEFAULT_PREFS, planWeek } from './planner.ts';
import { DEFAULT_HOME, HOME_SET_18KG, loadOptions } from './loads.ts';
import { getExercise } from './catalog.ts';
import { buildStrengthSession, warmupFor } from './session.ts';

describe('krachttraining thuis (keuze voor één dag)', () => {
  it('thuis kiezen werkt ook zonder "ook thuis trainen" aan te zetten; dan geen les die dag', () => {
    const mon = { ...defaultDay('2026-11-23', 45), home: true };
    expect(resolveDay(mon)).toMatchObject({ available: true, location: 'home' });
    expect(classSlotOn(mon, DEFAULT_CLASS_SLOTS)).toBeUndefined();
    expect(resolveDay(defaultDay('2026-11-23', 45))).toMatchObject({ location: 'gym' });
  });

  it('de planner houdt je krachttraining, maar dan thuis; de rest van je week blijft', () => {
    const plan = (home: boolean) =>
      planWeek({ today: '2026-11-23', availability: (d) => ({ ...defaultDay(d, 45), ...(home && d === '2026-11-23' ? { home: true } : {}) }), history: [], prefs: DEFAULT_PREFS });
    const gym = plan(false);
    const home = plan(true);
    expect(home.days[0]).toMatchObject({ type: 'strength', location: 'home', template: gym.days[0]!.template });
    expect(home.days.slice(1).map((d) => d.title)).toEqual(gym.days.slice(1).map((d) => d.title));
    expect(home.violations).toEqual([]);
  });

  it('thuis: oefeningen met je eigen materiaal en een opwarming zonder fiets of roeier', () => {
    const s = buildStrengthSession({ date: '2026-11-23', template: 'A', location: 'home', minutes: 45, history: [], equipment: DEFAULT_HOME });
    expect(s.exercises.length).toBeGreaterThan(3);
    expect(s.exercises.every((e) => e.exercise.locations.includes('home'))).toBe(true);
    expect(warmupFor('A', 'home')[0]!.title).toBe('Ter plaatse lopen');
    expect(warmupFor('A')[0]!.title).toMatch(/Fiets|roeier/);
  });

  it('3-in-1-set van 18 kg: stang tot 18 kg, 1 dumbbell tot 17 kg, 2 dumbbells 2× 4,5 kg, kettlebell 4–16 kg', () => {
    const opt = (id: string) => loadOptions(getExercise(id), 'home', HOME_SET_18KG);
    expect(opt('rdl-homebar').at(-1)).toBe(18);
    expect(opt('goblet-squat').at(-1)).toBe(17);
    expect(opt('rdl-db')).toEqual([0.5, 4.5]);
    expect(opt('kb-swing')).toEqual([4, 6, 8, 10, 12, 14, 16]);
    for (const t of ['A', 'B', 'U', 'L'] as const) {
      const s = buildStrengthSession({ date: '2026-11-23', template: t, location: 'home', minutes: 45, history: [], equipment: HOME_SET_18KG, beginner: true });
      expect(s.exercises.length, t).toBeGreaterThanOrEqual(5);
    }
  });
});

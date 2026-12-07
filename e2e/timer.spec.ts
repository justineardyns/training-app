import { expect, test } from '@playwright/test';
import { preferCardioToday, preferStrengthToday, quickSetup } from './helpers.ts';

const shots = process.env.SHOTS_DIR;
const snap = async (page: import('@playwright/test').Page, name: string) => {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
};

test('indoor cycling: geen timer (1 uur); liever buiten lopen met een stopwatch', async ({ page }) => {
  await quickSetup(page, '2026-11-23T08:00:00', { clock: 'install' });
  await preferCardioToday(page);
  await page.clock.pauseAt(new Date('2026-11-23T08:30:00'));
  await page.getByRole('link', { name: /Training/ }).click();
  await expect(page.getByRole('heading', { name: /Indoor cycling.*1 uur/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Start timer/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '✓ Gedaan' })).toBeVisible();

  // Mooi weer: buiten lopen. Stopwatch start, pauzeert en overleeft herladen.
  await page.getByRole('button', { name: /Lopen/ }).click();
  await page.getByRole('button', { name: '▶ Start lopen' }).click();
  const watch = page.locator('.itimer');
  await expect(watch.locator('.itimer-time')).toHaveText('0:00');
  await expect(page.getByRole('link', { name: 'Training: bezig' })).toBeVisible();
  await page.clock.runFor(65_300);
  await expect(watch.locator('.itimer-time')).toHaveText('1:05');
  await snap(page, '10-lopen');
  await watch.getByRole('button', { name: /Pauze/ }).click();
  await page.clock.runFor(60_000);
  await page.reload();
  await page.clock.resume(); // de app laden met een lopende klok
  await expect(page.locator('.itimer .itimer-time')).toHaveText('1:05');
  await page.clock.pauseAt(new Date('2026-11-23T09:00:00'));
  await page.locator('.itimer').getByRole('button', { name: /Verder/ }).click();
  await page.clock.runFor(20 * 60_000 + 300);
  await expect(page.locator('.itimer .itimer-time')).toHaveText('21:05');

  // Stop en bewaar: telt als conditie, de dag is gedaan.
  await page.getByRole('button', { name: '■ Stop en bewaar' }).click();
  await expect(page.locator('.card.done')).toBeVisible();
  await expect(page.locator('.itimer')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Training: bezig' })).toHaveCount(0);
  await page.getByRole('link', { name: /Agenda/ }).click();
  await expect(page.getByText(/Deze maand: 1 training/)).toBeVisible();
});

test('kracht: oplopende klok, afteltimer voor de zijplank en intervaltimer voor de afsluiter', async ({ page }) => {
  await quickSetup(page, '2026-11-23T08:00:00', { clock: 'install' });
  await preferStrengthToday(page);
  await page.clock.pauseAt(new Date('2026-11-23T08:30:00'));
  await page.getByRole('link', { name: /Vandaag/ }).click();
  await page.getByRole('button', { name: /Oké/ }).click();
  await page.getByRole('group', { name: 'Tijd' }).getByRole('button', { name: '60 min' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();

  // De klok loopt vanaf de start, ook tijdens de opwarming.
  const elapsed = page.locator('.workout-head .elapsed');
  await expect(elapsed).toHaveText('⏱ 0:00');
  await page.clock.runFor(65_300);
  await expect(elapsed).toHaveText('⏱ 1:05');
  await page.getByRole('button', { name: 'Overslaan' }).click();

  // Romp-oefening openen en (als het moet) wisselen naar de zijplank.
  const core = page.locator('.wgroup').filter({ hasText: /Pallof|Zijplank|Dead bug/ });
  await core.getByRole('button', { name: /starten$/ }).click();
  if (!(await page.locator('.item-name').filter({ hasText: 'Zijplank' }).count())) {
    await page.getByRole('button', { name: 'Toestel bezet' }).click();
    await page.getByRole('button', { name: /Zijplank/ }).click();
  }
  await expect(page.locator('.item-name')).toContainText('Zijplank');

  // ▶: 5 s klaarzetten, eerste kant, wisselen, andere kant → set vanzelf afgevinkt, rust start.
  const seconds = Number(await page.locator('.set').first().locator('.step-val').textContent());
  await page.getByRole('button', { name: 'Timer set 1 starten' }).click();
  const hold = page.locator('.hold');
  await expect(hold).toContainText('klaar zetten');
  await expect(hold.locator('.hold-time')).toHaveText('0:05');
  await page.clock.runFor(5_300);
  await expect(hold).toContainText('eerste kant');
  await snap(page, '11-zijplank-timer');
  await page.clock.runFor(seconds * 1000 + 5_000);
  await expect(hold).toContainText('andere kant');
  await page.clock.runFor(seconds * 1000);
  await expect(page.getByRole('button', { name: 'Set 1 ongedaan maken' })).toBeVisible();
  await expect(page.locator('.set').first()).toContainText(`${seconds} s`);
  await expect(page.locator('.restbar')).toBeVisible();
  await page.getByRole('button', { name: '■ Stop' }).click();
  await page.getByRole('button', { name: 'Goed', exact: true }).click();

  // Afsluiter (60 min): 6× 20 s stevig / 40 s rustig, loopt zelf door.
  const card = page.locator('.card').filter({ hasText: 'Afsluiter' });
  await card.getByRole('button', { name: /Start timer · 6 min/ }).click();
  const timer = card.locator('.itimer');
  await expect(timer.locator('.itimer-label')).toHaveText('Stevig (1/6)');
  await expect(timer.locator('.itimer-time')).toHaveText('0:20');
  await expect(timer).toHaveClass(/hard/);
  await page.clock.runFor(20_300);
  await expect(timer.locator('.itimer-label')).toHaveText('Rustig');
  await expect(timer).toHaveClass(/easy/);
  await page.clock.runFor(10_000);
  await expect(timer.locator('.itimer-time')).toHaveText('0:30');
  await snap(page, '12-afsluiter');
  await timer.getByRole('button', { name: /Pauze/ }).click();
  await page.clock.runFor(60_000);
  await expect(timer.locator('.itimer-time')).toHaveText('0:30');
  await timer.getByRole('button', { name: /Verder/ }).click();
  await timer.getByRole('button', { name: /Volgende/ }).click();
  await expect(timer.locator('.itimer-label')).toHaveText('Stevig (2/6)');
  await timer.getByRole('button', { name: 'Stop timer' }).click();
  await expect(card.getByRole('button', { name: /Start timer/ })).toBeVisible();
});

test('lesdag: gedaan of niet gedaan, of met één tik liever kracht (en terug)', async ({ page }) => {
  await quickSetup(page);
  await preferCardioToday(page);
  await page.getByRole('link', { name: /Vandaag/ }).click();
  const card = page.locator('.today-card');
  await expect(card).toContainText('Indoor cycling');
  await expect(card.getByRole('button', { name: '✓ Gedaan' })).toBeVisible();
  await expect(card.getByRole('button', { name: '✕ Niet gedaan' })).toBeVisible();
  await expect(card.getByRole('group', { name: 'Tijd' })).toHaveCount(0);
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/13-lesdag.png`, fullPage: true });

  // Les vol of liever kracht: één tik, vandaag wordt kracht (bovenlichaam of full body).
  await card.getByRole('button', { name: /Liever kracht/ }).click();
  await expect(page.locator('.today-card h2')).toContainText(/Full body|Bovenlichaam|Benen & romp/);
  await expect(page.locator('.today-card').getByRole('button', { name: 'Start', exact: true })).toBeVisible();
  // Toch de les.
  await page.locator('.today-card').getByRole('button', { name: /Toch de les/ }).click();
  await expect(page.locator('.today-card')).toContainText('Indoor cycling');

  // Niet gedaan: vandaag herstel, en met één tik toch trainen.
  await page.locator('.today-card').getByRole('button', { name: '✕ Niet gedaan' }).click();
  await expect(page.locator('.light-card')).toBeVisible();
  await page.getByRole('button', { name: 'Toch trainen' }).click();
  await expect(page.locator('.today-card')).toContainText('Indoor cycling');

  // Gedaan: telt als les van 1 uur.
  await page.locator('.today-card').getByRole('button', { name: '✓ Gedaan' }).click();
  await expect(page.locator('.card.done')).toContainText('Indoor cycling');
});

test('rustdag maar je voelt je goed: toch krachttraining', async ({ page }) => {
  await quickSetup(page);
  // Week: tik op een rustdag → toch kracht.
  const row = (i: number) => page.locator('.plan').first().locator('.plan-day').nth(i);
  const rest = page.locator('.plan').first().locator('.plan-day.light').first();
  const date = (await rest.locator('.plan-date').textContent())!.trim();
  await rest.getByRole('button').first().click();
  await page.locator('.plan-actions').getByRole('button', { name: '🏋️ Kracht' }).click();
  const same = page.locator('.plan').first().locator('.plan-day').filter({ hasText: date });
  await expect(same).toContainText(/Full body|Bovenlichaam|Benen & romp/);
  await expect(same).toContainText('jouw keuze');
  // Terug naar het voorstel.
  await same.getByRole('button').first().click();
  await page.getByRole('button', { name: /Terug naar het voorstel/ }).click();
  await expect(page.locator('.plan').first().locator('.plan-day').filter({ hasText: date })).not.toContainText('jouw keuze');
  await expect(row(0)).toBeVisible();
});

test('Week: alles zelf kiezen (tennis op elke dag, rust) en tennis loggen', async ({ page }) => {
  await quickSetup(page);
  const row = (i: number) => page.locator('.plan').first().locator('.plan-day').nth(i);
  // Dinsdag tennis (geen vaste tennisdag): telt mee.
  await row(1).getByRole('button').first().click();
  await page.locator('.plan-actions').getByRole('button', { name: '🎾 2u' }).click();
  await expect(row(1)).toContainText('Tennis · 2u');
  await expect(row(1)).toHaveClass(/sweat/);
  // Vandaag toch rust.
  await row(0).getByRole('button').first().click();
  await page.locator('.plan-actions').getByRole('button', { name: /Rust/ }).click();
  await expect(row(0)).toHaveClass(/light/);
  await expect(row(0)).toContainText('jouw keuze');
  // Tennis gespeeld zonder dat het gepland stond: met 2 tikken bewaren.
  await page.getByRole('link', { name: /Vandaag/ }).click();
  await page.getByRole('button', { name: /Les, cardio of tennis gedaan/ }).click();
  await page.getByRole('button', { name: '🎾 Tennis' }).click();
  await page.getByRole('button', { name: '1 uur' }).click();
  await page.getByRole('button', { name: 'Bewaar' }).click();
  await page.getByRole('link', { name: /Week/ }).click();
  await expect(row(0)).toContainText('Tennis');
  await expect(row(0)).toHaveClass(/done/);
});

test('pijn tijdens een oefening: 2 tikken, pijnvrij alternatief, en de klacht wordt opgevolgd', async ({ page }) => {
  await quickSetup(page);
  await preferStrengthToday(page);
  await page.getByRole('link', { name: /Vandaag/ }).click();
  await page.getByRole('button', { name: /Oké/ }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Overslaan' }).click();
  await page.getByRole('button', { name: 'Leg press starten' }).click();
  await page.getByRole('button', { name: 'Pijn', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Waar doet het pijn?' })).toBeVisible();
  // De zones die deze oefening belast staan aangeduid.
  await expect(page.locator('.sheet .chip.on')).toContainText(['Knie', 'Onderrug', 'Heup']);
  await page.locator('.sheet').getByRole('button', { name: 'Knie', exact: true }).click();
  await page.getByRole('button', { name: 'Een beetje' }).click();
  await expect(page.locator('.item-name')).not.toContainText('Leg press');
  // Het alternatief spaart je knie helemaal (geen squat of lunge).
  await expect(page.locator('.item-name')).not.toContainText(/squat|lunge|Leg press/i);
  await expect(page.locator('.note.warn').first()).toContainText('pijnvrij alternatief');
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/20-pijn.png`, fullPage: true });
  // Een set en dan hoe zwaar het voelde: één tik.
  await page.getByRole('button', { name: /^Set 1 gedaan$/ }).click();
  await page.getByRole('button', { name: 'Overslaan', exact: true }).click();
  await page.getByRole('button', { name: '■ Stop' }).click();
  await page.getByRole('button', { name: 'Makkelijk' }).click();
  await expect(page.locator('.wgroup.klaar')).toHaveCount(1);
  // Op Vandaag volgt de coach je knie op.
  await page.getByRole('link', { name: /Vandaag/ }).click();
  await expect(page.getByText(/Knie/).first()).toBeVisible();
});

test('toestelstand onthouden en 👎 een oefening (met ↺ terug in Meer)', async ({ page }) => {
  await quickSetup(page);
  await preferStrengthToday(page);
  await page.getByRole('link', { name: /Vandaag/ }).click();
  await page.getByRole('button', { name: /Oké/ }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Overslaan' }).click();
  await page.getByRole('button', { name: 'Leg press starten' }).click();

  // Stand: één keer intikken, daarna staat ze er.
  await page.getByRole('button', { name: /Stand van het toestel onthouden/ }).click();
  await page.getByPlaceholder('bv. stoel 4, rug 2').fill('rug 3, voeten midden');
  await page.getByRole('button', { name: 'Bewaar' }).click();
  await expect(page.locator('.stand')).toContainText('rug 3, voeten midden');

  // 👎: meteen een alternatief, en voortaan niet meer voorgesteld.
  await page.getByRole('button', { name: 'Toestel bezet' }).click();
  await page.getByRole('button', { name: /👎 Leg press niet meer voorstellen/ }).click();
  await expect(page.locator('.item-name')).not.toContainText('Leg press');
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.getByRole('button', { name: /Weggooien/ }).click();
  await expect(page.locator('.preview')).not.toContainText('Leg press');

  // Spijt? In Meer met één tik terug.
  await page.getByRole('link', { name: /Meer/ }).click();
  await page.getByRole('button', { name: 'Leg press weer voorstellen' }).click();
  await expect(page.getByRole('button', { name: 'Leg press weer voorstellen' })).toHaveCount(0);
});

test('krachttraining thuis: één tik voor vandaag, en terug naar Jims', async ({ page }) => {
  await quickSetup(page);
  await preferStrengthToday(page);
  await page.getByRole('link', { name: /Vandaag/ }).click();
  const card = page.locator('.today-card');
  await expect(card.locator('h2')).toContainText('Jims');
  await expect(card.locator('.preview')).toContainText('Leg press');

  await card.getByRole('button', { name: '🏠 Vandaag thuis' }).click();
  await expect(page.locator('.today-card h2')).toContainText('Thuis');
  await expect(page.locator('.today-card .preview')).not.toContainText('Leg press');
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/23-thuis.png`, fullPage: true });
  // Enkel vandaag: de rest van je week blijft in Jims.
  await page.getByRole('link', { name: /Week/ }).click();
  await expect(page.locator('.plan-day').first()).toContainText('Thuis');
  await expect(page.locator('.plan-day.sweat').nth(1)).not.toContainText('Thuis');

  // Thuis opwarmen zonder fiets of roeier.
  await page.getByRole('link', { name: /Vandaag/ }).click();
  await page.getByRole('button', { name: /Oké/ }).click();
  await page.getByRole('button', { name: '🏋️ Toch naar Jims' }).click();
  await expect(page.locator('.today-card h2')).toContainText('Jims');
  await page.getByRole('button', { name: '🏠 Vandaag thuis' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Start opwarming' }).click();
  await expect(page.getByRole('heading', { name: 'Ter plaatse lopen' })).toBeVisible();
});

test('thuismateriaal: je 3-in-1-set van 18 kg met één tik', async ({ page }) => {
  await quickSetup(page);
  await page.getByRole('link', { name: /Meer/ }).click();
  await page.getByRole('button', { name: /Thuismateriaal/ }).click();
  await page.getByRole('button', { name: '3-in-1-set van 18 kg' }).click();
  const summary = page.locator('.card.summary');
  await expect(summary).toContainText('Stang: 1,5–18 kg');
  await expect(summary).toContainText('Kettlebell: 4 kg, 6 kg');
  if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/24-thuismateriaal.png`, fullPage: true });
  await page.getByRole('button', { name: 'Bewaar' }).click();
  await page.getByRole('button', { name: /Thuismateriaal/ }).click();
  await expect(page.getByRole('button', { name: '✓ 3-in-1-set van 18 kg' })).toBeVisible();
});

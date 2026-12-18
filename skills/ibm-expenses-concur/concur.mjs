#!/usr/bin/env node
// Crée dans SAP Concur (IBM) la note de frais « Frais Dejeuner <Mois> <AAAA> » et y charge les PDF du mois.
// La note reste en brouillon : le script ne la soumet jamais.
// Usage : node concur.mjs AAAA-MM [dossier des PDF] [--wbs CODE]
import { chromium } from 'playwright-core';
import { mkdir, chmod, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const W3 = 'https://w3.ibm.com/#/apps/travel'; // Concur s'ouvre depuis ce portail (« Launch on web »)
const CONCUR = 'https://us2.concursolutions.com';
const PROFILE = process.env.CONCUR_PROFILE ?? join(homedir(), '.concur-profil');
const CATEGORIE = 'Déplacement lié au client';
const COMPTA = 'Élément WBS';
const WBS_DEFAUT = 'C.25VN4.005'; // affiché « (C.25VN4.005:Non-billable) C.25VN4.005:Non-billable OCR »
let WBS = WBS_DEFAUT; // remplacé par --wbs CODE si le collaborateur utilise un autre élément WBS
const LOGIN_TIMEOUT = 5 * 60_000;
const UPLOAD_TIMEOUT = 5 * 60_000;
const MOIS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août',
  'Septembre', 'Octobre', 'Novembre', 'Décembre'];
// Les bulles d'aide WalkMe recouvrent les boutons de Concur et du portail w3.
const HIDE = '[id^=walkme], .walkme-to-remove, [class*=walkme] {display:none !important}';

const wait = ms => new Promise(r => setTimeout(r, ms));
const euros = s => Number(String(s).replace(/[^\d,.-]/g, '').replace(/\./g, '').replace(',', '.'));
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function parseMonth(s) {
  const m = /^(20\d{2})-(0[1-9]|1[0-2])$/.exec(s ?? '');
  if (!m) throw new Error(`Mois invalide : « ${s ?? ''} » (format attendu AAAA-MM)`);
  if (new Date(+m[1], +m[2], 1) > new Date()) throw new Error(`Le mois ${s} n'est pas terminé : relancez après sa fin.`);
  return `Frais Dejeuner ${MOIS[+m[2] - 1]} ${m[1]}`;
}

async function concurPage(ctx) { // onglet Concur connecté, ou null
  for (const p of ctx.pages()) {
    const u = p.url();
    if (u.startsWith(CONCUR) && !u.includes('/signin') && !u.includes('/nui/signin')) {
      try { if (await p.getByRole('navigation', { name: 'Principal' }).count()) return p; } catch {}
    }
  }
  return null;
}

async function login(ctx) {
  const page = ctx.pages()[0] ?? await ctx.newPage();
  await page.goto(W3, { waitUntil: 'domcontentloaded' });
  console.log('Fenêtre Chrome ouverte. Si w3id demande une connexion, connectez-vous dedans (5 min max).');
  const limit = Date.now() + LOGIN_TIMEOUT;
  let launched = false;
  for (;;) {
    const p = await concurPage(ctx);
    if (p) return p;
    if (!ctx.pages().length) throw new Error('Fenêtre fermée avant la connexion.');
    if (Date.now() > limit) throw new Error('Concur non atteint au bout de 5 minutes.');
    if (!launched && !page.isClosed() && page.url().startsWith('https://w3.ibm.com/')) {
      // Le portail a deux boutons « Launch on web » ; celui de la barre fixe (tabindex -1) est masqué.
      const btn = page.locator('button#launch-app:not([tabindex="-1"])');
      if (await btn.isVisible().catch(() => false)) {
        await page.addStyleTag({ content: HIDE }).catch(() => {});
        await btn.click({ timeout: 10_000 }).then(() => {
          launched = true;
          console.log('« Launch on web » cliqué. Terminez la connexion dans le nouvel onglet si elle est demandée.');
        }).catch(() => {});
      }
    }
    await wait(1000);
  }
}

async function dismissWarning(p) { // « Avertissement de connexion » affiché à l'arrivée sur Concur
  const d = p.getByRole('alertdialog', { name: 'Avertissement de connexion' });
  if (await d.isVisible().catch(() => false)) await d.getByRole('button', { name: 'OK' }).click().catch(() => {});
}

async function existingReports(p, name) { // notes du même nom, actives ou de cette année / l'an dernier
  const found = new Set();
  await p.goto(`${CONCUR}/nui/expense`, { waitUntil: 'domcontentloaded' });
  await p.waitForLoadState('networkidle', { timeout: 30_000 }).catch(() => {});
  await dismissWarning(p);
  const main = p.getByRole('main').first();
  const re = new RegExp(`(^|\\n|\\s)${esc(name)}(?=$|\\s)`, 'i');
  for (const view of ['Notes de frais actives', 'Cette année', 'L’année dernière']) {
    const cb = main.getByRole('combobox', { name: 'Afficher :' }).first();
    await cb.click({ timeout: 30_000 });
    await p.getByRole('listbox', { name: 'Afficher :' }).getByRole('option', { name: view, exact: true }).click();
    await p.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {});
    // Les notes apparaissent en liens (vue active) ou dans le tableau « Notes de frais » (autres vues).
    const entries = main.locator('a[href*="/nui/expense/reports/"]')
      .or(p.getByRole('table', { name: 'Notes de frais', exact: true }).getByRole('row'));
    const empty = main.getByText(/^Aucune note de frais/);
    for (let t = 0; t < 20 && !await entries.count() && !await empty.count(); t++) await wait(1000);
    await wait(1500);
    const list = (await entries.allInnerTexts()).join('\n');
    if (re.test(list)) found.add(view);
  }
  return [...found];
}

async function pick(p, combobox, option) {
  await combobox.click();
  await wait(1000);
  await p.getByRole('option', { name: option, exact: true }).click();
  await wait(800);
}

async function createReport(p, name) {
  await p.goto(`${CONCUR}/goto/expense-report-new`, { waitUntil: 'domcontentloaded' });
  await dismissWarning(p);
  const d = p.getByRole('dialog', { name: 'Créer une note de frais' });
  await d.waitFor({ timeout: 60_000 });
  await p.addStyleTag({ content: HIDE }).catch(() => {});
  await d.getByRole('textbox', { name: 'Nom de la note de frais', exact: true }).fill(name);
  await d.getByRole('textbox', { name: 'Objet de la note de frais', exact: true }).fill(name);
  await pick(p, d.getByRole('combobox', { name: 'Catégorie du rapport', exact: true }), CATEGORIE);
  await pick(p, d.getByRole('combobox', { name: 'Compta facturation (Aucune sélectionnée : service par défaut)', exact: true }), COMPTA);

  // Élément WBS : liste de milliers d'entrées, avec une zone « Rechercher par texte » dans la liste déroulante.
  const wbs = d.getByRole('combobox', { name: 'Élément WBS', exact: true });
  await wbs.click();
  await wait(1000);
  const pop = p.locator(`[id="${await wbs.getAttribute('aria-controls')}"]`);
  await pop.getByRole('textbox', { name: 'Rechercher par texte' }).fill(WBS);
  const opt = pop.getByRole('option', { name: new RegExp(`\\b${esc(WBS)}:`) });
  await opt.first().waitFor({ timeout: 20_000 });
  if (await opt.count() !== 1) throw new Error(`Élément WBS ${WBS} : ${await opt.count()} résultats au lieu d'un.`);
  await opt.click();
  await wait(800);

  // Vérification avant création
  const check = [
    [d.getByRole('textbox', { name: 'Nom de la note de frais', exact: true }), name, true],
    [d.getByRole('textbox', { name: 'Objet de la note de frais', exact: true }), name, true],
    [d.getByRole('combobox', { name: 'Catégorie du rapport', exact: true }), CATEGORIE],
    [d.getByRole('combobox', { name: 'Compta facturation (Aucune sélectionnée : service par défaut)', exact: true }), COMPTA],
    [wbs, WBS],
  ];
  for (const [loc, want, input] of check) {
    const got = input ? await loc.inputValue() : await loc.innerText();
    if (!got.includes(want)) throw new Error(`Champ non rempli : « ${want} » attendu, « ${got.trim()} » trouvé.`);
  }
  await d.getByRole('button', { name: 'Créer une note de frais', exact: true }).click();
  await p.waitForURL(/\/nui\/expense\/reports\/[A-Z0-9]+/, { timeout: 60_000 });
  await p.getByRole('heading', { level: 1, name: new RegExp(`^${esc(name)}`) }).waitFor({ timeout: 60_000 });
  await p.addStyleTag({ content: HIDE }).catch(() => {});
}

async function expenseCount(p) {
  const h = p.getByRole('heading', { level: 2, name: /^Dépenses \(\d+\)$/ });
  if (!await h.count()) return 0;
  return +(/\((\d+)\)/.exec(await h.first().innerText())?.[1] ?? 0);
}

async function alerts(p) {
  const btn = p.getByRole('button', { name: 'Afficher les alertes' });
  if (!await btn.count()) return [];
  await btn.click();
  const d = p.getByRole('dialog', { name: 'Alertes' });
  await d.waitFor({ timeout: 15_000 }).catch(() => {});
  const items = (await d.getByRole('listitem').allInnerTexts().catch(() => []))
    .map(t => t.replace(/\s*Afficher\s*$/, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  await d.getByRole('button', { name: 'Fermer' }).click().catch(() => p.keyboard.press('Escape'));
  return items;
}

async function main() {
  const args = process.argv.slice(2);
  const i = args.findIndex(a => a === '--wbs' || a.startsWith('--wbs='));
  if (i >= 0) {
    const eq = args[i].startsWith('--wbs=');
    const value = (eq ? args[i].slice(6) : args[i + 1] ?? '').trim();
    args.splice(i, eq ? 1 : 2);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{2,39}$/.test(value)) throw new Error(`Code WBS invalide : « ${value} ».`);
    WBS = value;
  }
  const [month, dir] = args;
  console.log(`Élément WBS utilisé : ${WBS}${WBS === WBS_DEFAUT ? ' (par défaut)' : ''}`);
  const name = parseMonth(month);
  const src = resolve(dir ?? join(homedir(), 'ibm-expanses', 'expanse-reports', month));
  const pdfs = (await readdir(src).catch(() => [])).filter(f => /\.pdf$/i.test(f)).sort();
  if (!pdfs.length) throw new Error(`Aucun PDF dans ${src} : téléchargez d'abord les justificatifs du mois (skill ibm-expenses-lunch).`);
  // Montant attendu, d'après les noms des tickets de cantine (…_13.81EUR_…) ; les autres PDF n'en ont pas.
  let expected = 0, priced = 0;
  for (const f of pdfs) {
    const m = /_(\d+\.\d{2})EUR_/.exec(f);
    if (m) { expected += (f.includes('ANNULATION') ? -1 : 1) * +m[1]; priced++; }
  }
  console.log(`${pdfs.length} PDF à charger depuis ${src}`);

  await mkdir(PROFILE, { recursive: true });
  await chmod(PROFILE, 0o700); // contient la session
  const ctx = await chromium.launchPersistentContext(PROFILE, { channel: 'chrome', headless: false, viewport: null });
  const problems = [];
  let url, number, total, lines = [], alertList = [];
  try {
    const p = await login(ctx);
    await wait(2000);
    await dismissWarning(p);
    console.log('Connecté à Concur.');

    const dup = await existingReports(p, name);
    if (dup.length) {
      console.log(`\nUne note de frais « ${name} » existe déjà (${dup.join(', ')}). Aucune note créée.`);
      console.log('Supprimez-la ou complétez-la dans Concur avant de relancer.');
      process.exitCode = 2;
      return;
    }

    await createReport(p, name);
    url = p.url();
    number = (await p.getByRole('button', { name: /^Numéro de note de frais : / }).first().innerText().catch(() => '')).trim();
    console.log(`Note de frais créée : « ${name} » (n° ${number || '?'})`);

    // « Charger les justificatifs » : Concur (ExpenseIt) crée une dépense par PDF.
    const chooser = p.waitForEvent('filechooser', { timeout: 30_000 });
    await p.getByRole('button', { name: /^Charger les justificatifs/ }).click();
    await (await chooser).setFiles(pdfs.map(f => join(src, f)));
    console.log('PDF envoyés, Concur génère les lignes…');
    const limit = Date.now() + UPLOAD_TIMEOUT;
    let n = 0;
    while ((n = await expenseCount(p)) < pdfs.length && Date.now() < limit) await wait(3000);
    await wait(3000);
    n = await expenseCount(p);
    if (n < pdfs.length) problems.push(`${n} dépense(s) générée(s) pour ${pdfs.length} PDF (attente de 5 min dépassée) : vérifiez dans Concur.`);

    // Les colonnes varient d'une note à l'autre : on les repère par leur titre.
    const table = p.getByRole('table', { name: 'Une liste des dépenses' });
    const heads = (await table.getByRole('columnheader').allInnerTexts()).map(t => t.trim());
    const col = t => heads.findIndex(h => h === t);
    const [iDate, iType, iAmount] = [col('Date'), col('Type de frais'), col('Demandé')];
    const rows = table.getByRole('row');
    for (let i = 0; i < await rows.count(); i++) {
      const c = await rows.nth(i).getByRole('cell').allInnerTexts();
      if (c.length !== heads.length || !/^\d{2}\/\d{2}\/\d{4}$/.test(c[iDate]?.trim() ?? '')) continue;
      lines.push({ date: c[iDate].trim(), type: c[iType]?.trim() ?? '', amount: euros(c[iAmount]) });
    }
    if (lines.length !== n) problems.push(`${lines.length} ligne(s) lue(s) dans le tableau pour ${n} dépense(s) annoncée(s) : vérifiez dans Concur.`);
    const h1 = await p.getByRole('heading', { level: 1 }).first().innerText();
    total = euros(h1.slice(name.length));
    if (priced === pdfs.length && Math.abs(total - expected) > 0.005) {
      problems.push(`Total Concur ${total.toFixed(2)} € différent du total des tickets ${expected.toFixed(2)} € : un montant a été mal lu.`);
    }
    alertList = await alerts(p);
    for (const a of alertList) if (/^Erreur/i.test(a)) problems.push(`Concur : ${a}`);
  } finally {
    await ctx.close();
  }

  for (const l of lines) console.log(`  ${l.date}  ${l.amount.toFixed(2)} €  ${l.type}`);
  console.log(`\n${lines.length} dépense(s) dans « ${name} »${number ? ` (n° ${number})` : ''}, total ${total?.toFixed(2)} €`);
  console.log(`Note de frais : ${url}`);
  console.log('La note est en brouillon : elle n\'a PAS été soumise.');
  const warnings = alertList.filter(a => !/^Erreur/i.test(a));
  if (warnings.length) {
    console.log('\nAvertissements Concur :');
    for (const w of warnings) console.log(`  - ${w}`);
  }
  if (problems.length) {
    console.log(`\nPROBLÈMES (${problems.length}) :`);
    for (const pb of problems) console.log(`  - ${pb}`);
    process.exitCode = 2;
  }
}
main().catch(e => { console.error(`ERREUR : ${e.message}`); process.exitCode = 1; });

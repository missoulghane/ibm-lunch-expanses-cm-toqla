#!/usr/bin/env node
// Télécharge en PDF les justificatifs de repas Toqla d'un mois complet (lecture seule).
// Usage : node toqla.mjs AAAA-MM [dossier]
import { chromium } from 'playwright-core';
import ExcelJS from 'exceljs';
import { mkdir, writeFile, chmod } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

// Les variables d'environnement ne servent qu'aux tests sur un serveur local.
const APP = process.env.TOQLA_APP ?? 'https://app.toqla.fr';
const OSS = process.env.TOQLA_OSS ?? 'https://zeus.helium.sodexo.com'; // restaurant d'entreprise
const BRS = process.env.TOQLA_BRS ?? 'https://api.pluxee.app/fr/consumer_prd/consumer-bff'; // titres-restaurant
const PROFILE = process.env.TOQLA_PROFILE ?? join(homedir(), '.toqla-profil');
const HEADLESS = process.env.TOQLA_HEADLESS === '1';
const PLAFOND = 13; // remboursement maximum par repas, en euros
const LOGIN_TIMEOUT = 5 * 60_000;

const pad = (n, l = 2) => String(n).padStart(l, '0');
const day = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function iso(d) { // ISO avec décalage local, comme l'application
  const o = -d.getTimezoneOffset(), a = Math.abs(o);
  return `${day(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${o < 0 ? '-' : '+'}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}
function parseMonth(s) { // "2026-11" -> du 1er à 00:00:00 au dernier jour à 23:59:59
  const m = /^(20\d{2})-(0[1-9]|1[0-2])$/.exec(s ?? '');
  if (!m) throw new Error(`Mois invalide : « ${s ?? ''} » (format attendu AAAA-MM)`);
  const start = new Date(+m[1], +m[2] - 1, 1);
  if (start > new Date()) throw new Error(`Le mois ${s} n'a pas encore commencé.`);
  return [start, new Date(+m[1], +m[2], 0, 23, 59, 59)];
}
const MOIS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout',
  'septembre', 'octobre', 'novembre', 'decembre'];
function monthOf(...texts) { // "Novembre 2026", "2026-11", "202611", "11/2026" -> "2026-11"
  for (const raw of texts) {
    const t = String(raw ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const y = /(?<!\d)20\d{2}(?!\d)/.exec(t)?.[0];
    const i = MOIS.findIndex(m => new RegExp(`\\b${m}\\b`).test(t));
    if (y && i >= 0) return `${y}-${pad(i + 1)}`;
    let m = /(?<!\d)(20\d{2})[-_/]?(0[1-9]|1[0-2])(?!\d)/.exec(t);
    if (m) return `${m[1]}-${m[2]}`;
    m = /(?<!\d)(0[1-9]|1[0-2])[-_/](20\d{2})(?!\d)/.exec(t);
    if (m) return `${m[2]}-${m[1]}`;
  }
  return null;
}
const safe = s => String(s).replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 80);
const wait = ms => new Promise(r => setTimeout(r, ms));

async function writeExcel(path, meals) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Repas', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [{ width: 14 }, { width: 14 }, { width: 18 }, { width: 4 }, { width: 22 }, { width: 12 }];
  ws.addRow(['Date', 'Montant', 'Remboursement', null, 'Plafond par repas', PLAFOND]);
  const round = n => Math.round(n * 100) / 100;
  let sum = 0, refund = 0;
  meals.sort((x, y) => x.date - y.date).forEach(({ date, amount }, i) => {
    const n = i + 2;
    // Une annulation est négative : elle retire au plus le plafond.
    const r = amount < 0 ? Math.max(-PLAFOND, amount) : Math.min(PLAFOND, amount);
    ws.addRow([new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate())), amount,
      { formula: amount < 0 ? `MAX(-$F$1,B${n})` : `MIN($F$1,B${n})`, result: r }]);
    sum += amount; refund += r;
  });
  const end = meals.length + 1;
  const tot = ws.addRow(['Total', { formula: `SUM(B2:B${end})`, result: round(sum) },
    { formula: `SUM(C2:C${end})`, result: round(refund) }]);
  ws.getColumn(1).numFmt = 'dd/mm/yyyy';
  ws.getColumn(1).alignment = { horizontal: 'left' };
  for (const c of [2, 3]) ws.getColumn(c).numFmt = '#,##0.00 "€"';
  ws.getCell('F1').numFmt = '#,##0.00 "€"';
  for (const c of [1, 2, 3]) {
    const h = ws.getCell(1, c);
    h.font = { bold: true };
    h.alignment = { horizontal: c === 1 ? 'left' : 'right' };
    h.border = { bottom: { style: 'thin' } };
    const t = tot.getCell(c);
    t.font = { bold: true };
    t.border = { top: { style: 'thin' } };
  }
  await wb.xlsx.writeFile(path);
  return round(refund);
}

async function main() {
  const [month, dir] = process.argv.slice(2);
  const [start, end] = parseMonth(month);
  const out = resolve(dir ?? join(homedir(), 'ibm-expanses', 'expanse-reports', month));

  await mkdir(PROFILE, { recursive: true });
  await chmod(PROFILE, 0o700); // contient la session
  const ctx = await chromium.launchPersistentContext(PROFILE, { channel: 'chrome', headless: HEADLESS, viewport: null });
  let pdf;
  const problems = [], files = [], meals = [];
  let total = 0, ignored = 0;
  try {
    // On réutilise les en-têtes que l'application envoie elle-même. Jamais affichés ni écrits sur disque.
    const auth = {};
    ctx.on('request', r => {
      const h = r.headers();
      if (!h.authorization) return;
      for (const base of [OSS, BRS]) {
        if (r.url().startsWith(base + '/')) {
          auth[base] = Object.fromEntries(['authorization', 'x-api-key', 'ocp-apim-subscription-key']
            .filter(k => h[k]).map(k => [k, h[k]]));
        }
      }
    });
    const page = ctx.pages()[0] ?? await ctx.newPage();
    await page.goto(`${APP}/wallet`, { waitUntil: 'domcontentloaded' });
    console.log('Fenêtre Chrome ouverte. Si Toqla demande une connexion, connectez-vous dedans (5 min max).');
    const limit = Date.now() + LOGIN_TIMEOUT;
    while (!auth[OSS] && !auth[BRS]) {
      if (page.isClosed()) throw new Error('Fenêtre fermée avant la connexion.');
      if (Date.now() > limit) throw new Error('Connexion non détectée au bout de 5 minutes.');
      await wait(500);
    }
    await wait(4000); // laisse l'application appeler les deux API
    console.log('Connecté.');

    const get = async (base, path, params) => {
      const r = await ctx.request.get(base + path, { headers: auth[base], params, timeout: 60_000 });
      if (!r.ok()) throw new Error(`HTTP ${r.status()} sur ${path.split('/').slice(0, 5).join('/')}`);
      return r;
    };
    await mkdir(out, { recursive: true });

    // 1. Tickets du restaurant d'entreprise
    if (auth[OSS]) {
      let badges = [];
      try { badges = await (await get(OSS, '/api/2.0/users/badges')).json(); }
      catch (e) { problems.push(`Badges : ${e.message}`); }
      for (const raw of badges) {
        const badge = { ...raw, ...raw.data }, id = badge.checkout_system?.id;
        if (!id) { problems.push('Badge sans identifiant, ignoré.'); continue; }
        const site = badge.checkout_system.display_name ?? badge.available_sites?.[0]?.name ?? 'restaurant';
        const receipts = new Map();
        try {
          const list = await (await get(OSS, `/api/2.0/users/badges/${encodeURIComponent(id)}/receipts`,
            { 'start-date': iso(start), 'end-date': iso(end) })).json();
          if (!Array.isArray(list)) throw new Error('réponse inattendue');
          for (const r of list) receipts.set(r.id, r);
        } catch (err) { problems.push(`${site} : ${err.message}`); }
        for (const r of [...receipts.values()].sort((x, y) => new Date(x.date) - new Date(y.date))) {
          const d = new Date(r.date), type = String(r.type ?? '').toLowerCase();
          if (d < start || d > end) continue;
          if (type === 'credit') { ignored++; continue; } // rechargement du badge, pas un repas
          const amount = Math.abs(Number(String(r.amount).replace(',', '.'))) || 0;
          const label = `${day(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}, ${amount.toFixed(2)} €`;
          try {
            const t = await (await get(OSS,
              `/api/2.0/users/badges/${encodeURIComponent(id)}/receipts/${encodeURIComponent(r.id)}`)).json();
            if (!t?.html && !t?.photo_base64) throw new Error('pas de ticket disponible');
            pdf ??= await chromium.launch({ channel: 'chrome', headless: true });
            const pc = await pdf.newContext({ javaScriptEnabled: false, offline: true });
            const p = await pc.newPage();
            const photo = t.photo_base64
              ? `<img style="max-width:100%" src="data:image/jpeg;base64,${t.photo_base64}">` : '';
            await p.setContent(`<!doctype html><meta charset="utf-8"><body style="font:12px sans-serif">${t.html ?? ''}${photo}`);
            const name = safe(`${day(d)}_${pad(d.getHours())}h${pad(d.getMinutes())}_${type === 'cancellation' ? 'ANNULATION_' : ''}${amount.toFixed(2)}EUR_${r.id}`) + '.pdf';
            await p.pdf({ path: join(out, name), format: 'A5', printBackground: true,
              margin: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' } });
            await pc.close();
            files.push(name);
            meals.push({ date: d, amount: type === 'cancellation' ? -amount : amount });
            total += type === 'cancellation' ? -amount : amount;
            console.log(`  ${label} (${site})${type === 'cancellation' ? ' ANNULATION' : ''}`);
          } catch (err) { problems.push(`Ticket du ${label} : ${err.message}`); }
        }
      }
    }

    // 2. Page « Justificatifs » des titres-restaurant (PDF fournis par Toqla, 1 an d'historique)
    if (auth[BRS]) {
      let passes = [];
      try { passes = (await (await get(BRS, '/api/v1/identities/passes')).json()).data ?? []; }
      catch (e) {
        if (/HTTP 404/.test(e.message)) console.log('  Titres-restaurant : aucune carte trouvée sur ce compte (404).');
        else problems.push(`Titres-restaurant : ${e.message}`);
      }
      for (const pass of passes) {
        if (!pass.passId) continue;
        const base = `/api/v1/identities/reconciliation/passes/${encodeURIComponent(pass.passId)}/pdfs`;
        let docs = [];
        try { docs = (await (await get(BRS, base)).json()).data?.pdfs ?? []; }
        catch (e) {
          if (!/HTTP 404/.test(e.message)) problems.push(`Justificatifs titres-restaurant : ${e.message}`);
          continue;
        }
        for (const doc of docs) {
          const m = monthOf(doc.label, doc.code);
          if (!m) { problems.push(`Justificatif « ${doc.label} » : période non reconnue, non téléchargé.`); continue; }
          if (m !== month) continue;
          try {
            const body = await (await get(BRS, `${base}/${encodeURIComponent(doc.code)}`)).body();
            if (body.subarray(0, 5).toString() !== '%PDF-') throw new Error("le fichier reçu n'est pas un PDF");
            const name = safe(`${m}_titres-restaurant_${doc.label}_${doc.code}`) + '.pdf';
            await writeFile(join(out, name), body);
            files.push(name);
            console.log(`  Titres-restaurant : ${doc.label}`);
          } catch (err) { problems.push(`Justificatif « ${doc.label} » : ${err.message}`); }
        }
      }
    }
  } finally {
    await pdf?.close();
    await ctx.close();
  }
  console.log(`\n${files.length} PDF dans ${out}`);
  console.log(`Total des tickets de cantine : ${total.toFixed(2)} €${ignored ? ` (${ignored} rechargement(s) ignoré(s))` : ''}`);
  if (meals.length) {
    const xlsx = join(out, `repas_${month}.xlsx`);
    try {
      const refund = await writeExcel(xlsx, meals);
      console.log(`Total remboursement (max ${PLAFOND} € par repas) : ${refund.toFixed(2)} €`);
      console.log(`Excel : ${xlsx}`);
    } catch (e) { problems.push(`Fichier Excel non créé : ${e.message}`); }
  }
  if (end > new Date()) console.log('Mois en cours : les repas à venir ne sont pas encore inclus.');
  if (problems.length) {
    console.log(`\nPROBLÈMES (${problems.length}) :`);
    for (const p of problems) console.log(`  - ${p}`);
    process.exitCode = 2;
  }
}
main().catch(e => { console.error(`ERREUR : ${e.message}`); process.exitCode = 1; });

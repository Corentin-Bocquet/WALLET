/**
 * Personnalisation et mois de référence : ce qui conditionne ce que
 * l'utilisateur voit en ouvrant l'application.
 */

import { test, before } from 'node:test';
import assert from 'node:assert/strict';

globalThis.localStorage = {
  _d: {},
  getItem(k) { return this._d[k] ?? null; },
  setItem(k, v) { this._d[k] = String(v); },
  removeItem(k) { delete this._d[k]; },
};

const { titleCase } = await import('../app/js/lib/fmt.js');
const repo = await import('../app/js/data/repo.js');

before(async () => { await repo.initBackend(); });

test('titleCase garde les sigles et met les petits mots en minuscules', () => {
  assert.equal(titleCase('frais tenue de compte'), 'Frais Tenue de Compte');
  assert.equal(titleCase('le grand restaurant'), 'Le Grand Restaurant');
  assert.equal(titleCase('biere bar x'), 'Biere Bar X');
  assert.equal(titleCase(''), '');
});

test('le mois actif a toujours des opérations quand l’historique en a', async () => {
  const active = await repo.activeMonth();
  assert.match(active.month, /^\d{4}-\d{2}-01$/);
  const summary = await repo.monthlySummary(active.month);
  assert.ok(Number(summary.tx_count) > 0, 'le mois actif ne doit pas être vide');
});

test('la démonstration a un salaire chaque mois complet (aucun mois sauté)', async () => {
  const now = new Date();
  for (let back = 1; back <= 12; back += 1) {
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1))
      .toISOString().slice(0, 10);
    const summary = await repo.monthlySummary(month);
    assert.ok(Number(summary.income) > 2000, `pas de salaire en ${month}`);
  }
});

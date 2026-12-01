/**
 * WALLET · Façade d'accès aux données
 *
 * Un seul point d'entrée pour toute l'interface. Il choisit le backend
 * (Supabase si configuré, démonstration sinon) et ajoute par-dessus :
 *
 *   · un cache mémoire court, pour ne pas rappeler l'API à chaque rendu
 *     d'écran — ce qui compte pour rester dans les quotas gratuits (§50) ;
 *   · le calcul de la fraîcheur, pour que chaque écran puisse dire l'âge
 *     réel de la donnée au lieu de laisser croire au temps réel (§45) ;
 *   · la distinction entre « erreur », « inconnu » et « zéro » (§46).
 */

import { config, isConfigured } from '../config.js';

/**
 * Le backend est choisi au démarrage et chargé DYNAMIQUEMENT.
 *
 * Le jeu de démonstration et son générateur pèsent lourd et ne servent à rien
 * quand un vrai serveur est configuré ; inversement, la bibliothèque Supabase
 * ne sert à rien en démonstration. Les importer statiquement obligerait à
 * télécharger les deux dans tous les cas.
 */
let backend = null;
let ready = false;

export async function initBackend() {
  if (ready) return backend;

  if (isConfigured()) {
    const { supabaseBackend } = await import('./supabaseBackend.js');
    backend = supabaseBackend;
  } else {
    const { demoBackend } = await import('./demoStore.js');
    backend = demoBackend;
  }

  ready = true;
  return backend;
}

const requireBackend = () => {
  if (!backend) throw new Error('initBackend() doit être appelé avant toute requête.');
  return backend;
};

export const backendMode = () => backend?.mode ?? null;
export const isDemoMode = () => backend?.mode === 'demo';

/** Réinitialise le jeu de démonstration (sans effet en mode connecté). */
export async function resetDemo() {
  const module = await import('./demoStore.js');
  return module.resetDemo();
}

/* ================================================================== */
/* Cache mémoire à durée de vie courte                                 */
/* ================================================================== */

const cache = new Map();

function cached(key, ttlMs, producer) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.promise;

  const promise = Promise.resolve(producer()).catch((error) => {
    cache.delete(key);          // une erreur ne doit pas être mise en cache
    throw error;
  });
  cache.set(key, { at: Date.now(), promise });
  return promise;
}

export function invalidate(prefix) {
  if (!prefix) { cache.clear(); return; }
  for (const key of [...cache.keys()]) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}

const MIN = 60000;

/* ================================================================== */
/* Résultat enveloppé : on ne confond jamais vide, inconnu et erreur    */
/* ================================================================== */

/**
 * @returns {{status:'ok'|'empty'|'error', data:any, error:Error|null, at:number}}
 */
export async function safely(producer, fallback = null) {
  try {
    const data = await producer();
    const empty = data === null || data === undefined
      || (Array.isArray(data) && data.length === 0);
    return { status: empty ? 'empty' : 'ok', data: data ?? fallback, error: null, at: Date.now() };
  } catch (error) {
    console.warn('[wallet]', error);
    return { status: 'error', data: fallback, error, at: Date.now() };
  }
}

/* ================================================================== */
/* Session et profil                                                   */
/* ================================================================== */

export const getSession   = () => backend.getSession();
export const onAuthChange = (cb) => backend.onAuthChange?.(cb) ?? (() => {});
export const signIn       = (email, pwd) => backend.signIn?.(email, pwd);
export const signUp       = (email, pwd, name) => backend.signUp?.(email, pwd, name);
export const signInWithMagicLink = (email) => backend.signInWithMagicLink?.(email);
export const resetPassword = (email) => backend.resetPassword?.(email);
export const updatePassword = (pwd) => backend.updatePassword?.(pwd);
export const updateEmail  = (email) => backend.updateEmail?.(email);
export const signOut      = async () => { cache.clear(); return backend.signOut?.(); };

export const getProfile    = () => cached('profile', 5 * MIN, () => backend.getProfile());
export const updateProfile = async (patch) => {
  invalidate('profile');
  return backend.updateProfile(patch);
};
export const uploadAvatar  = async (file) => {
  invalidate('profile');
  return backend.uploadAvatar?.(file);
};
export const getAvatarUrl  = (path) => backend.getAvatarUrl?.(path) ?? null;

export const getSettings    = () => cached('settings', 5 * MIN, () => backend.getSettings());
export const updateSettings = async (patch) => {
  invalidate('settings');
  return backend.updateSettings(patch);
};
export const seedDefaults = () => backend.seedDefaults?.();
export const getFxRates = () => cached('fx', 30 * MIN, () => backend.getFxRates?.() ?? {});
export const lastTransactionDate = () => backend.lastTransactionDate?.() ?? Promise.resolve(null);
export const askAssistant = (question, extra = {}) => backend.askAssistant?.(question, extra);
export const categorizeWithAI = async () => {
  const result = await backend.categorizeWithAI?.();
  // Le classement change les catégories : sans purge du cache, l'écran
  // continuerait d'afficher « aucune dépense classée ».
  invalidate('transactions'); invalidate('month'); invalidate('categories');
  return result;
};

/* ================================================================== */
/* Marché                                                              */
/* ================================================================== */

export const listAssets = (opts) => cached('assets', 3 * MIN, () => backend.listAssets(opts));
export const getAsset   = (id) => cached(`asset:${id}`, 3 * MIN, () => backend.getAsset(id));
export const getPriceHistory = (id, days) =>
  cached(`history:${id}:${days}`, 15 * MIN, () => backend.getPriceHistory(id, days));
export const getWatchlist = () => cached('watchlist', MIN, () => backend.getWatchlist());
export const toggleWatchlist = async (id) => {
  invalidate('watchlist');
  return backend.toggleWatchlist(id);
};
export const getMarketIndicators = () =>
  cached('indicators', 10 * MIN, () => backend.getMarketIndicators());

/* ================================================================== */
/* Portefeuille                                                        */
/* ================================================================== */

export const getAccounts = () => cached('accounts', 2 * MIN, () => backend.getAccounts());
export const saveAccount = async (a) => { invalidate('accounts'); return backend.saveAccount?.(a); };
export const deleteAccount = async (id) => { invalidate('accounts'); return backend.deleteAccount?.(id); };

export const getHoldings = () => cached('holdings', MIN, () => backend.getHoldings());
export const saveHolding = async (h) => {
  invalidate('holdings'); invalidate('accounts');
  return backend.saveHolding?.(h);
};
export const deleteHolding = async (id) => { invalidate('holdings'); return backend.deleteHolding?.(id); };

export const getNetWorthSeries = (days) =>
  cached(`networth:${days}`, 5 * MIN, () => backend.getNetWorthSeries(days));
export const getInvestmentTrades = () =>
  cached('trades', 5 * MIN, () => backend.getInvestmentTrades());

/**
 * Patrimoine consolidé.
 *
 * Un compte dont le solde est inconnu n'est pas compté comme 0 : il met le
 * total en « partiel » et l'écran l'annonce (§46).
 */
/**
 * Stablecoins : des jetons adossés à une monnaie. Ils se détiennent sur un
 * exchange comme une crypto, mais valent un dollar ou un euro : dans la
 * répartition du patrimoine, ce sont des LIQUIDITÉS, pas de l'exposition crypto.
 */
export const STABLECOINS = new Set([
  'USDT', 'USDC', 'DAI', 'TUSD', 'USDG', 'PYUSD', 'FDUSD', 'USDE', 'EURC', 'EURT', 'EUROC', 'EURI',
]);
export const isStablecoin = (symbol) => STABLECOINS.has(String(symbol ?? '').toUpperCase());

export async function getNetWorth() {
  const [accounts, holdings] = await Promise.all([getAccounts(), getHoldings()]);

  let cash = 0;
  let crypto = 0;
  let equity = 0;
  const unknownAccounts = [];
  const stalePrices = [];

  for (const account of accounts) {
    if (!account.include_in_net_worth || account.is_active === false) continue;

    // Un compte d'exchange est valorisé par ses positions POUR LES CRYPTOS,
    // mais les euros et dollars laissés sur la plateforme ne sont pas des
    // positions. Sans cette ligne ils disparaissaient du total : c'est
    // exactement ce qui manquait aux dollars laissés sur Kraken.
    if (account.kind === 'exchange') {
      if (account.balance !== null && account.balance !== undefined) {
        cash += Number(account.balance);
      }
      continue;
    }

    if (account.balance === null || account.balance === undefined) {
      unknownAccounts.push(account);
      continue;
    }
    cash += Number(account.balance);
  }

  // Un compte exclu du patrimoine (ou désactivé) l'est aussi pour ses
  // positions : sans ce filtre, ses cryptos restaient comptées dans le total.
  const excluded = new Set(accounts
    .filter((a) => !a.include_in_net_worth || a.is_active === false)
    .map((a) => a.id));

  for (const holding of holdings) {
    if (excluded.has(holding.account_id ?? holding.account?.id)) continue;
    if (holding.value === null || holding.value === undefined) {
      unknownAccounts.push({ label: holding.symbol, kind: 'holding' });
      continue;
    }
    if (holding.quote_fetched_at) {
      const age = (Date.now() - new Date(holding.quote_fetched_at).getTime()) / 1000;
      if (age > config.freshness.quotesSeconds && !stalePrices.includes(holding.symbol)) {
        stalePrices.push(holding.symbol);
      }
    }
    if (holding.asset?.kind === 'stock' || holding.asset?.kind === 'etf') equity += holding.value;
    else if (isStablecoin(holding.symbol ?? holding.asset?.symbol)) cash += holding.value;
    else crypto += holding.value;
  }

  const total = cash + crypto + equity;
  const series = await getNetWorthSeries(365).catch(() => []);
  const previous = pickPrevious(series, 30);

  return {
    total,
    cash,
    crypto,
    equity,
    other: 0,
    is_partial: unknownAccounts.length > 0,
    unknown: unknownAccounts,
    stale_prices: stalePrices,
    previous_30d: previous,
    change_30d: previous ? total - previous : null,
    change_30d_pct: previous ? ((total / previous) - 1) * 100 : null,
    series,
  };
}

function pickPrevious(series, daysBack) {
  if (!series?.length) return null;
  const target = Date.now() - daysBack * 86400000;
  let best = null;
  for (const point of series) {
    const t = new Date(point.day).getTime();
    if (t <= target) best = point;
  }
  return best ? Number(best.total_value ?? best.total) : null;
}

/* ================================================================== */
/* Banking                                                             */
/* ================================================================== */

export const listCategories = () => cached('categories', 10 * MIN, () => backend.listCategories());
export const saveCategory = async (c) => { invalidate('categories'); return backend.saveCategory?.(c); };

export const listTransactions = (opts = {}) =>
  cached(`tx:${JSON.stringify(opts)}`, 30000, () => backend.listTransactions(opts));

/** Corriger une catégorie : le geste qui fait apprendre WALLET (§10). */
export async function applyCategoryCorrection(transactionId, categoryId, applySimilar = false) {
  const result = await backend.applyCategoryCorrection(transactionId, categoryId, applySimilar);
  invalidate('tx:');
  invalidate('summary');
  invalidate('breakdown');
  invalidate('memory');
  invalidate('insights');
  return result;
}

export async function setTransactionStatus(transactionId, status) {
  const result = await backend.setTransactionStatus(transactionId, status);
  invalidate('tx:');
  invalidate('summary');
  invalidate('breakdown');
  invalidate('insights');
  return result;
}

export const listRules = () => cached('rules', 2 * MIN, () => backend.listRules());
export const createRule = async (r) => { invalidate('rules'); invalidate('tx:'); return backend.createRule(r); };
export const updateRule = async (id, p) => { invalidate('rules'); invalidate('tx:'); return backend.updateRule(id, p); };
export const deleteRule = async (id) => { invalidate('rules'); invalidate('tx:'); return backend.deleteRule(id); };

export const listMemory = () => cached('memory', 2 * MIN, () => backend.listMemory());
export const forgetMemory = async (key, bucket) => {
  invalidate('memory'); invalidate('tx:');
  return backend.forgetMemory(key, bucket);
};

/**
 * Récurrences.
 *
 * Sur un vrai serveur, la table peut être vide au premier passage : rien ne
 * l'alimente automatiquement. On lance alors la détection une fois, sur
 * l'historique disponible, et on enregistre le résultat. Sans ce déclencheur,
 * l'écran « Paiements récurrents » resterait vide indéfiniment alors que les
 * données nécessaires sont là.
 */
export const listRecurring = () => cached('recurring', 5 * MIN, () => detectAndStoreRecurring(false));

/**
 * `force` relance la détection même si des récurrences existent déjà. Sans
 * lui, la première détection était définitive : un abonnement souscrit après
 * coup n'apparaissait jamais, et le bouton « Recalculer » ne recalculait rien.
 */
async function detectAndStoreRecurring(force) {
  const existing = await backend.listRecurring();
  if ((existing.length && !force) || !backend.refreshRecurring) return existing;

  const transactions = await backend.listTransactions({ status: 'active', limit: 2000 })
    .catch(() => []);
  if (transactions.length < 10) return existing;

  const { detectRecurring } = await import('../engine/recurring.js');
  const detected = detectRecurring(transactions);
  if (!detected.length) return existing;

  return backend.refreshRecurring(detected).catch(() => existing);
}

export const listAnomalies = () =>
  cached('anomalies', 5 * MIN, () => backend.listAnomalies?.() ?? []);

/** Force un nouveau calcul des récurrences, depuis l'écran dédié. */
export async function refreshRecurring() {
  invalidate('recurring');
  invalidate('anomalies');
  const promise = detectAndStoreRecurring(true);
  // Le résultat frais remplace le cache : l'écran qui se redessine juste
  // après ne relance pas une seconde détection.
  cache.set('recurring', { at: Date.now(), promise });
  return promise;
}
export const listImportBatches = () => backend.listImportBatches?.() ?? [];
export const importTransactions = async (rows, batch) => {
  invalidate('tx:'); invalidate('summary'); invalidate('recurring');
  const result = await backend.importTransactions?.(rows, batch);
  // Un nouveau relevé peut révéler un nouvel abonnement : on relance la
  // détection en arrière-plan, sans faire attendre l'écran d'import.
  refreshRecurring().catch(() => {});
  return result;
};

/**
 * Synthèse mensuelle. En mode démonstration, elle est calculée localement à
 * partir des mêmes règles que la fonction SQL monthly_summary().
 */
export async function monthlySummary(month) {
  if (backend.monthlySummary) return backend.monthlySummary(month);

  return summarizeRange(monthStart(month), monthEnd(month));
}

/**
 * Le mois « actif » : le mois en cours s'il compte au moins une opération,
 * sinon le mois précédent s'il en a. Le 1er du mois, ou tant que le relevé
 * suivant n'est pas importé, les écrans montrent ainsi le dernier mois réel
 * plutôt qu'un mois vide à « 0 € ».
 * Renvoie { month: 'AAAA-MM-01', isCurrent }.
 */
export async function activeMonth() {
  const now = new Date();
  const key = (back) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1))
    .toISOString().slice(0, 10);
  const has = (sm) => Boolean(sm) && (Number(sm.tx_count ?? 0) > 0
    || Number(sm.expense || 0) !== 0 || Number(sm.income || 0) !== 0);

  const current = await monthlySummary(key(0)).catch(() => null);
  if (has(current)) return { month: key(0), isCurrent: true };
  const previous = await monthlySummary(key(1)).catch(() => null);
  if (has(previous)) return { month: key(1), isCurrent: false };
  return { month: key(0), isCurrent: true };
}

/**
 * Revenu habituel : moyenne des revenus des trois derniers mois complets qui
 * en ont eu. Sert d'ESTIMATION quand le salaire du mois n'est pas encore
 * importé ; l'écran l'affiche toujours comme estimé, jamais comme un fait.
 * null si aucun mois récent n'a de revenu connu.
 */
export async function expectedMonthlyIncome() {
  const now = new Date();
  const months = [1, 2, 3].map((back) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 10));
  const summaries = await Promise.all(months.map((m) => monthlySummary(m).catch(() => null)));
  const incomes = summaries.map((sm) => Number(sm?.income)).filter((v) => Number.isFinite(v) && v > 0);
  if (!incomes.length) return null;
  return round2(incomes.reduce((a, b) => a + b, 0) / incomes.length);
}

/**
 * Même synthèse, sur une période quelconque. Sert à comparer le mois en cours
 * au MÊME nombre de jours du mois précédent : comparer 24 jours de septembre à
 * 31 jours d'août affichait une baisse de dépenses qui n'existait pas.
 */
export async function summarizeRange(start, end) {
  const [rows, categories] = await Promise.all([
    listTransactions({ from: start, to: end, limit: 2000 }),
    listCategories(),
  ]);
  const kindById = new Map(categories.map((c) => [c.id, c.kind]));

  let income = 0;
  let expense = 0;
  let invested = 0;
  let count = 0;
  for (const tx of rows) {
    if (tx.status !== 'active') continue;
    const kind = kindById.get(tx.category_id) ?? 'expense';
    // Un virement interne n'est ni un revenu ni une dépense.
    if (kind === 'transfer') continue;
    // Acheter un actif n'est pas consommer : c'est déplacer de l'épargne.
    if (kind === 'investment') {
      if (tx.amount < 0) invested += -tx.amount;
      count += 1;
      continue;
    }
    if (tx.amount > 0) income += tx.amount; else expense += -tx.amount;
    count += 1;
  }

  return {
    month: start,
    income: round2(income),
    expense: round2(expense),
    invested: round2(invested),
    net_savings: round2(income - expense),
    // null, pas 0 : sans revenu connu, le taux n'est pas mesurable (§46)
    savings_rate: income > 0 ? round2(((income - expense) / income) * 100) : null,
    tx_count: count,
  };
}

export async function categoryBreakdown(month, kind = 'expense') {
  if (backend.categoryBreakdown) return backend.categoryBreakdown(month, kind);

  const [rows, categories] = await Promise.all([
    listTransactions({ from: monthStart(month), to: monthEnd(month), limit: 2000 }),
    listCategories(),
  ]);
  const byId = new Map(categories.map((c) => [c.id, c]));
  const totals = new Map();

  for (const tx of rows) {
    if (tx.status !== 'active') continue;
    const category = byId.get(tx.category_id);
    if (category?.kind === 'transfer' || category?.kind === 'investment') continue;
    if (kind === 'expense' ? tx.amount >= 0 : tx.amount <= 0) continue;

    const key = tx.category_id || 'uncategorized';
    const entry = totals.get(key) || {
      category_id: tx.category_id ?? null,
      slug: category?.slug ?? 'uncategorized',
      label: category?.label ?? 'Non classé',
      emoji: category?.emoji ?? '❓',
      color: category?.color ?? '#8E8E93',
      total: 0, tx_count: 0,
    };
    entry.total += Math.abs(tx.amount);
    entry.tx_count += 1;
    totals.set(key, entry);
  }

  const list = [...totals.values()];
  const grand = list.reduce((a, e) => a + e.total, 0);
  return list
    .map((e) => ({ ...e, total: round2(e.total), share: grand ? round2((e.total / grand) * 100) : null }))
    .sort((a, b) => b.total - a.total);
}

const monthStart = (month) => {
  const d = month ? new Date(month) : new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString().slice(0, 10);
};
const monthEnd = (month) => {
  const d = month ? new Date(month) : new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
};
const round2 = (n) => Math.round(n * 100) / 100;

/* ================================================================== */
/* Moteur, alertes, objectifs                                          */
/* ================================================================== */

export const getScoreModel = () => cached('scoreModel', 5 * MIN, () => backend.getScoreModel());
export const saveScoreModel = async (m) => { invalidate('scoreModel'); invalidate('score'); return backend.saveScoreModel(m); };
/**
 * Scénarios par défaut : un compte neuf n'en a aucun en base, et l'écran
 * affichait « aucun scénario défini ». Ceux-ci servent tant que l'utilisateur
 * n'a pas enregistré les siens (Opportunités → Scénarios → Modifier).
 */
export const DEFAULT_SCENARIOS = [
  { name: 'Bear', kind: 'bear', probability: 0.25, horizon_month: 12,
    assumptions: { multiple_of_200w_ma: 1.0, note: 'Récession, liquidité en repli' } },
  { name: 'Base', kind: 'base', probability: 0.5, horizon_month: 12,
    assumptions: { multiple_of_200w_ma: 2.4, note: 'Cycle historique moyen' } },
  { name: 'Bull', kind: 'bull', probability: 0.25, horizon_month: 12,
    assumptions: { multiple_of_200w_ma: 4.0, note: 'Adoption et liquidité fortes' } },
];

export const listScenarios = (assetId) => cached(`scenarios:${assetId}`, 5 * MIN, async () => {
  const rows = await backend.listScenarios(assetId).catch(() => []);
  const usable = (rows || []).filter((s) => Number.isFinite(Number(s.assumptions?.multiple_of_200w_ma)));
  return usable.length ? usable : DEFAULT_SCENARIOS.map((s) => ({ ...s, asset_id: assetId, is_default: true }));
});
export const saveScenarios = async (assetId, s) => { invalidate(`scenarios:${assetId}`); return backend.saveScenarios(assetId, s); };
/**
 * Ratios ALT/BTC. Sans ratio saisi, ils sont CALCULÉS à partir de
 * l'historique des deux actifs : plus haut, médiane et ratio actuel. Avant,
 * un compte sans ratio enregistré n'affichait aucune projection.
 */
export const listAltRatios = (assetId, btcId) => cached(`ratios:${assetId}`, 5 * MIN, async () => {
  const saved = await backend.listAltRatios(assetId).catch(() => []);
  if (saved?.length) return saved;
  if (!btcId || assetId === btcId) return [];
  const [alt, btc] = await Promise.all([getPriceHistory(assetId, 1500), getPriceHistory(btcId, 1500)]);
  const btcByDay = new Map((btc || []).map((p) => [String(p.day).slice(0, 10), Number(p.close)]));
  const ratios = (alt || [])
    .map((p) => {
      const b = btcByDay.get(String(p.day).slice(0, 10));
      return b > 0 && Number(p.close) > 0 ? Number(p.close) / b : null;
    })
    .filter((r) => Number.isFinite(r));
  if (!ratios.length) return [];
  const sorted = ratios.slice().sort((a, b) => a - b);
  return [
    { asset_id: assetId, label: 'Plus haut historique', ratio: sorted[sorted.length - 1], source: 'historical_high' },
    { asset_id: assetId, label: 'Médiane historique', ratio: sorted[Math.floor(sorted.length / 2)], source: 'historical_median' },
    { asset_id: assetId, label: 'Ratio actuel', ratio: ratios[ratios.length - 1], source: 'current' },
  ];
});
export const saveAltRatios = async (assetId, r) => { invalidate(`ratios:${assetId}`); return backend.saveAltRatios(assetId, r); };

export const listAlerts = () => cached('alerts', MIN, () => backend.listAlerts());
export const saveAlert = async (a) => { invalidate('alerts'); return backend.saveAlert(a); };
export const deleteAlert = async (id) => { invalidate('alerts'); return backend.deleteAlert(id); };
export const listAlertEvents = () => cached('alertEvents', MIN, () => backend.listAlertEvents());
export const markAlertsRead = async () => { invalidate('alertEvents'); return backend.markAlertsRead(); };

export const listGoals = () => cached('goals', 2 * MIN, () => backend.listGoals());
export const saveGoal = async (g) => { invalidate('goals'); return backend.saveGoal(g); };
export const deleteGoal = async (id) => { invalidate('goals'); return backend.deleteGoal(id); };

export const listInsights = () => cached('insights', 2 * MIN, () => backend.listInsights());
export const dismissInsight = async (id) => { invalidate('insights'); return backend.dismissInsight(id); };

export const listCredentials = () => cached('credentials', MIN, () => backend.listCredentials());
export const saveCredential = async (c) => { invalidate('credentials'); return backend.saveCredential?.(c); };
export const deleteCredential = async (id) => { invalidate('credentials'); return backend.deleteCredential?.(id); };

export const triggerSync = async (scope) => {
  const result = await backend.triggerSync?.(scope);
  invalidate('');
  return result;
};
/**
 * Synchronise TOUS les exchanges connectés, puis recalcule le patrimoine.
 *
 * Le bouton du portefeuille ne relançait que Kraken : un utilisateur OKX
 * touchait « synchroniser » et rien ne bougeait. Chaque exchange est traité
 * indépendamment : une clé refusée chez l'un n'empêche pas l'autre.
 *
 * @returns {Promise<Array<{provider:string, ok:boolean, message?:string}>>}
 */
export async function syncExchanges() {
  const credentials = await backend.listCredentials?.().catch(() => []) ?? [];
  const providers = [...new Set(credentials.map((c) => c.provider))]
    .filter((p) => p === 'kraken' || p === 'okx');

  const settled = await Promise.allSettled(providers.map((p) => backend.triggerSync(p)));
  if (providers.length) await backend.triggerSync?.('portfolio').catch(() => {});
  invalidate('');

  return providers.map((provider, i) => ({
    provider,
    ok: settled[i].status === 'fulfilled',
    message: settled[i].reason?.message,
  }));
}

export const getSyncState = () => cached('sync', 20000, () => backend.getSyncState());

export const logAssistant = (entry) => backend.logAssistant?.(entry);
export const listAssistantHistory = () => backend.listAssistantHistory?.() ?? [];

/* ================================================================== */
/* Glossaire                                                           */
/* ================================================================== */


/**
 * Les explications sont d'abord cherchées en base (elles peuvent y être
 * enrichies), avec repli sur la copie embarquée : une explication doit
 * s'ouvrir même hors connexion et même en mode démonstration.
 */
export async function getGlossary(code) {
  // Le glossaire embarqué contient une douzaine d'explications longues : il
  // n'est chargé qu'à la première ouverture d'une explication.
  const { GLOSSARY_FALLBACK } = await import('./glossary.js');
  const local = GLOSSARY_FALLBACK[code] ?? null;

  if (!backend?.getGlossary) return local;
  try {
    const remote = await cached(`glossary:${code}`, 60 * MIN, () => backend.getGlossary(code));
    return remote ?? local;
  } catch {
    return local;
  }
}

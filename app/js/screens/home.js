/**
 * WALLET · Accueil — « Comment va mon patrimoine ? » (§41)
 *
 * Règle des 3 secondes (§40) : en arrivant, on doit voir un seul grand
 * chiffre, savoir s'il monte ou descend, et rien d'autre. Tout le reste est
 * accessible d'un tap, jamais affiché d'office.
 */

import { h, mount } from '../lib/dom.js';
import { glyph } from '../components/icons.js';
import { navigate } from '../lib/router.js';
import { openSheet } from '../lib/sheet.js';
import {
  screenHead, section, bigAmount, freshness, partialNotice, loadingBlock, currencyToggle,
  loadingRows, emptyState, asyncBlock, seeAll, demoBanner, badge,
} from '../components/ui.js';
import { explainChip, labelWithInfo } from '../components/explain.js';
import { areaChart, barList } from '../components/chart.js';
import { money, pct, day as fmtDay, trendClass } from '../lib/fmt.js';
import { cycleCurrency } from '../lib/currency.js';
import * as repo from '../data/repo.js';
import { openAssistant } from './assistant.js';
import { homeLayout, openHomeCustomizer } from './homeLayout.js';

/** Change le titre d'une section une fois sa donnée connue. */
const retitle = (node, text) => {
  const title = node.querySelector('.section__title');
  if (title?.firstChild) title.firstChild.textContent = text;
};

const RANGES = [
  { key: 30, label: '1 mois' },
  { key: 90, label: '3 mois' },
  { key: 365, label: '1 an' },
];

export async function homeScreen() {
  const screen = h('main.screen', { id: 'ecran-accueil' });

  screen.append(
    screenHead('Accueil', {
      right: h('div.head__tools',
        currencyToggle(),
        h('button.icon-btn', {
        type: 'button', 'aria-label': 'Demander à mon patrimoine',
        'data-sound': 'sheetOpen', onclick: () => openAssistant(),
      }, glyph('chat'))),
    }),
  );

  if (repo.isDemoMode()) screen.append(demoBanner());

  /* — 1. Le chiffre —————————————————————————————————— */
  const hero = h('div');
  screen.append(hero);
  mount(hero, loadingBlock(190));
  renderHero(hero);

  /* — La suite : blocs choisis et ordonnés dans Profil → Personnaliser —— */
  // Le mois de référence est résolu une fois pour tous les blocs : le 1er du
  // mois, « Le mois » et « Où part l'argent » montrent le mois dernier plutôt
  // qu'un mois vide.
  const monthPromise = repo.activeMonth().catch(() => ({ month: undefined, isCurrent: true }));

  const BUILDERS = {
    ask: () => h('button.ask-bar', {
      type: 'button', 'data-sound': 'sheetOpen', onclick: () => openAssistant(),
    }, glyph('chat', 18), h('span', 'Pose une question à ton patrimoine…')),

    goals: () => { const host = h('div'); renderGoals(host); return host; },

    month: () => {
      const node = section('Ce mois-ci', {
        action: seeAll('Détail', () => navigate('/banque')),
      }, asyncBlock(monthPromise.then((active) => loadMonth(active)), {
        loading: () => loadingBlock(120),
        render: (data) => {
          if (!data.active.isCurrent) retitle(node, 'Le mois dernier');
          return renderMonth(data);
        },
        what: 'votre mois',
      }));
      return node;
    },

    spending: () => {
      const node = section('Où part l’argent', {
        action: seeAll('Tout voir', () => navigate('/banque')),
      }, asyncBlock(monthPromise.then(async (active) => {
        const rows = await repo.categoryBreakdown(active.month);
        if (!active.isCurrent && rows.length) retitle(node, 'Où est parti l’argent');
        return rows;
      }), {
        loading: () => loadingRows(4),
        // Les trois premiers postes suffisent ici ; le détail vit dans Budget.
        render: (rows) => barList(rows.slice(0, 3), {
          onSelect: (item) => navigate(`/banque?categorie=${item.category_id ?? ''}`),
        }),
        empty: () => emptyState({
          emoji: glyph('receipt'),
          title: 'Aucune dépense ce mois-ci',
          body: 'Importez un relevé depuis Profil → Comptes pour commencer.',
        }),
        what: 'la répartition',
      }));
      return node;
    },

    upcoming: () => {
      const host = h('div');
      repo.listRecurring().then(async (recurring) => {
        const { weekAheadCard } = await import('./banking.js');
        const card = weekAheadCard(recurring);
        if (card.childElementCount) { card.style.marginTop = '0'; mount(host, section('À venir', {}, card)); }
      }).catch(() => mount(host));
      return host;
    },

    insights: () => {
      const insights = h('div');
      mount(insights, loadingRows(2));
      renderInsights(insights);
      return section('Ce que WALLET a remarqué', {}, insights);
    },
  };

  for (const block of homeLayout()) {
    if (block.visible && BUILDERS[block.key]) screen.append(BUILDERS[block.key]());
  }

  screen.append(h('button.btn.btn--ghost.btn--sm.home-customize', {
    type: 'button', 'data-sound': 'sheetOpen', onclick: () => openHomeCustomizer(),
  }, glyph('settings', 16), 'Personnaliser l’accueil'));

  return screen;
}

/* ------------------------------------------------------------------ */
/* Le grand montant et sa courbe                                       */
/* ------------------------------------------------------------------ */

async function renderHero(host) {
  const [netWorth, sync] = await Promise.all([
    repo.getNetWorth().catch((e) => ({ error: e })),
    repo.getSyncState().catch(() => ({})),
  ]);

  if (netWorth.error) {
    mount(host, h('div.notice.notice--danger',
      h('span', glyph('alert')),
      h('div', h('strong', 'Patrimoine indisponible'),
        'Impossible de calculer votre patrimoine pour le moment.')));
    return;
  }

  const container = h('div');
  let days = 30;

  const paint = () => {
    const series = (netWorth.series || []).slice(-days);
    const first = series.length ? Number(series[0].total_value ?? series[0].total) : null;
    const change = first !== null ? netWorth.total - first : null;
    const changePct = first ? ((netWorth.total / first) - 1) * 100 : null;

    mount(container,
      h('div', {
        // Balayage horizontal sur le montant : le geste que l'on fait
        // naturellement pour « voir l'autre côté ».
        ontouchstart: (event) => { swipeFrom = event.changedTouches[0].clientX; },
        ontouchend: (event) => {
          if (swipeFrom === null) return;
          const delta = event.changedTouches[0].clientX - swipeFrom;
          swipeFrom = null;
          if (Math.abs(delta) > 45) cycleCurrency(delta < 0 ? 1 : -1);
        },
      },
        bigAmount(netWorth.total, {
          label: 'Patrimoine total',
          explain: 'net_worth',
          change,
          changePct,
          changeLabel: `sur ${RANGES.find((r) => r.key === days)?.label}`,
        }),
      ),

      h('div', { style: { marginTop: '10px' } },
        freshness(sync.market?.last_success, {
          status: sync.market?.status,
          message: sync.market?.message,
          thresholdSeconds: 3600,
        }),
      ),

      netWorth.is_partial ? h('div', { style: { marginTop: '14px' } },
        partialNotice(netWorth.unknown, { onFix: () => navigate('/profil/comptes') })) : null,

      h('div', { style: { marginTop: '20px' } },
        series.length > 2
          ? areaChart(series.map((s) => ({ day: s.day, value: Number(s.total_value ?? s.total) })),
              { height: 150 })
          : h('p.muted-2', { style: { fontSize: 'var(--fs-sm)' } },
              'La courbe apparaîtra après quelques jours de suivi.'),
      ),

      h('div.segmented', { style: { marginTop: '14px' } },
        RANGES.map((range) => h('button', {
          type: 'button',
          'aria-selected': String(range.key === days),
          'data-sound': 'select',
          onclick: () => { days = range.key; paint(); },
        }, range.label)),
      ),

      // Décomposition : trois tuiles, pas un tableau (§5)
      // Tuiles sur toute la largeur : deux tuiles de 132 px laissaient un
      // tiers de l'écran vide à droite.
      h('div.split-grid', { style: { marginTop: '20px' } },
        splitTile('Crypto', netWorth.crypto, glyph('coin'), netWorth.total),
        splitTile('Liquidités', netWorth.cash, glyph('cash'), netWorth.total),
        netWorth.equity > 0 ? splitTile('Actions', netWorth.equity, glyph('trendUp'), netWorth.total) : null,
      ),
    );
  };

  paint();
  mount(host, container);
}


/**
 * Bascule euro / dollar.
 *
 * Une devise dont le taux est inconnu est affichée désactivée plutôt que
 * masquée : l'utilisateur voit qu'elle existe et qu'elle est indisponible,
 * au lieu de se demander où est passé le bouton.
 */
let swipeFrom = null;


function splitTile(label, value, emoji, total) {
  const share = Number(total) > 0 && Number.isFinite(Number(value))
    ? Math.round((Number(value) / Number(total)) * 100) : null;
  return h('button.tile.card--tap', {
    type: 'button', 'data-sound': 'select', onclick: () => navigate('/portefeuille'),
  },
    h('div.tile__label', emoji, label),
    h('div.tile__value.sensitive', money(value, { compact: true, decimals: 0 })),
    share !== null ? h('div.muted-2', { style: { fontSize: 'var(--fs-xs)' } }, `${share} % du total`) : null,
  );
}

/* ------------------------------------------------------------------ */
/* Le mois                                                             */
/* ------------------------------------------------------------------ */

async function loadMonth(active = { isCurrent: true }) {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const iso = (d) => d.toISOString().slice(0, 10);

  // Mois en cours : on le compare à la même période du mois précédent.
  // Mois dernier (affiché faute de mieux) : on le compare au mois d'avant, entier.
  let previousStart; let previousEnd;
  if (active.isCurrent) {
    previousStart = new Date(Date.UTC(y, m - 1, 1));
    // Même nombre de jours que le mois en cours, borné à la fin du mois
    // précédent (le 31 mars se compare au 28 février, pas au 3 mars).
    previousEnd = new Date(Date.UTC(y, m - 1,
      Math.min(now.getUTCDate(), new Date(Date.UTC(y, m, 0)).getUTCDate())));
  } else {
    previousStart = new Date(Date.UTC(y, m - 2, 1));
    previousEnd = new Date(Date.UTC(y, m - 1, 0));
  }

  const [current, previous, lastKnown, expectedIncome] = await Promise.all([
    repo.monthlySummary(active.month),
    repo.summarizeRange(iso(previousStart), iso(previousEnd)).catch(() => null),
    repo.lastTransactionDate?.().catch(() => null) ?? null,
    active.isCurrent ? repo.expectedMonthlyIncome().catch(() => null) : null,
  ]);
  return { current, previous, lastKnown, expectedIncome, active };
}

function renderMonth({ current, previous, lastKnown, expectedIncome, active = { isCurrent: true } }) {
  if (!current) return emptyState({ emoji: glyph('receipt'), title: 'Aucune donnée bancaire' });

  // Un mois sans AUCUNE opération n'est pas un mois à zéro euro : c'est un
  // mois qu'on ne connaît pas. Afficher « 0 € » et « -100 % » donnerait un
  // chiffre faux avec assurance (§46).
  const operations = Number(current.tx_count ?? current.count ?? current.operations ?? 0);
  const hasData = operations > 0 || Number(current.expense) !== 0 || Number(current.income) !== 0;

  if (!hasData) {
    const monthName = new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    return h('div.card',
      h('div', { style: { fontSize: '20px', fontWeight: '600' } },
        `Aucune opération en ${monthName}`),
      h('p.muted', { style: { marginTop: '6px', fontSize: 'var(--fs-sm)' } },
        lastKnown
          ? `Votre dernier relevé s’arrête au ${fmtDay(lastKnown, { long: true })}. `
            + 'Importez le suivant pour retrouver vos dépenses du mois.'
          : 'Importez un relevé depuis Profil → Comptes pour commencer.'),
      h('button.btn.btn--primary', {
        type: 'button', style: { marginTop: '16px' },
        onclick: () => navigate('/profil/comptes'),
      }, 'Importer un relevé'),
    );
  }

  const expense = Number(current.expense);
  const income = Number(current.income);
  const invested = Number(current.invested ?? 0);
  const rate = current.savings_rate === null ? null : Number(current.savings_rate);
  const previousExpense = previous ? Number(previous.expense) : null;
  const expenseChange = previousExpense ? ((expense / previousExpense) - 1) * 100 : null;
  // Salaire du mois pas encore importé : plutôt qu'un « — », une estimation
  // sur le revenu habituel, affichée comme telle (≈ et « estimé »).
  const estimatedRate = rate === null && Number(expectedIncome) > 0
    ? ((Number(expectedIncome) + income - expense) / (Number(expectedIncome) + income)) * 100
    : null;

  const monthLabel = (iso) => new Date(iso).toLocaleDateString('fr-FR', { month: 'long', timeZone: 'UTC' });
  return h('div.card',
    active.isCurrent ? null : h('div.muted', {
      style: { fontSize: 'var(--fs-xs)', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '6px' },
    }, glyph('clock', 14), `Pas encore d’opération en ${monthLabel(new Date().toISOString())} : voici ${monthLabel(active.month)}.`),
    h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '16px' } },
      h('div',
        h('div.eyebrow', glyph('card', 16), ' Dépenses'),
        h('div.num.sensitive', { style: { fontSize: '28px', fontWeight: '700', marginTop: '4px' } },
          money(expense, { decimals: 0 })),
        Number.isFinite(expenseChange)
          ? h('div.num', { class: trendClass(-expenseChange), style: { fontSize: 'var(--fs-sm)', fontWeight: '600' } },
              `${pct(expenseChange, { decimals: 0 })} vs ${active.isCurrent ? 'même période' : 'mois d’avant'}`)
          : h('div.muted-2', { style: { fontSize: 'var(--fs-sm)' } }, 'Pas de mois précédent à comparer'),
      ),
      h('div', { style: { textAlign: 'right' } },
        h('div.eyebrow', { style: { justifyContent: 'flex-end' } },
          'Épargne', explainChip('savings_rate', { label: "taux d'épargne" })),
        h('div.num.sensitive', { style: { fontSize: '28px', fontWeight: '700', marginTop: '4px' } },
          rate !== null
            ? `${Math.round(rate)} %`
            : estimatedRate !== null
              ? h('span', { style: { color: 'var(--text-2)' } }, `≈ ${Math.round(estimatedRate)} %`)
              : h('span.unknown', '—')),
        h('div.muted', { style: { fontSize: 'var(--fs-sm)' } },
          rate !== null
            ? money(Number(current.net_savings), { decimals: 0 })
            : estimatedRate !== null
              ? `estimé · revenu ≈ ${money(expectedIncome, { decimals: 0 })}`
              : 'revenus inconnus'),
      ),
    ),

    invested > 0 ? h('div', {
      style: { marginTop: '14px', paddingTop: '14px', borderTop: '1px solid var(--hairline)',
        display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
    },
      h('span.muted', { style: { fontSize: 'var(--fs-sm)', display: 'inline-flex', alignItems: 'center', gap: '6px' } }, glyph('chart', 16), active.isCurrent ? 'Investi ce mois-ci' : 'Investi ce mois-là'),
      h('span.num.sensitive', { style: { fontWeight: '600' } }, money(invested, { decimals: 0 })),
    ) : null,

    // Barre revenus / dépenses : une seule image vaut mieux que deux chiffres.
    income > 0 ? h('div', { style: { marginTop: '18px' } },
      h('div.meter', { style: { height: '8px' } },
        h('div.meter__fill', {
          style: {
            width: `${Math.min(100, (expense / income) * 100)}%`,
            background: expense > income ? 'var(--down)' : 'var(--accent)',
          },
        })),
      h('div', { style: { display: 'flex', justifyContent: 'space-between', marginTop: '8px' } },
        h('span.muted', { style: { fontSize: 'var(--fs-xs)' } },
          `Dépensé ${money(expense, { decimals: 0 })}`),
        h('span.muted', { style: { fontSize: 'var(--fs-xs)' } },
          `Reçu ${money(income, { decimals: 0 })}`),
      ),
    ) : null,
  );
}

/* ------------------------------------------------------------------ */
/* Objectifs                                                           */
/* ------------------------------------------------------------------ */

async function renderGoals(host) {
  try {
    const goals = (await repo.listGoals()).filter((g) => g.is_active !== false);
    if (!goals.length) {
      mount(host, section('Mes objectifs', {},
        h('button.card.card--tap', {
          type: 'button', 'data-sound': 'select',
          style: { width: '100%', textAlign: 'left', display: 'flex', gap: '12px', alignItems: 'center' },
          onclick: () => navigate('/profil/objectifs'),
        },
          h('span.lead-icon', { style: { color: 'var(--accent)' } }, glyph('target')),
          h('div', { style: { flex: '1' } },
            h('div', { style: { fontWeight: '600' } }, 'Fixe-toi un objectif'),
            h('div.muted', { style: { fontSize: 'var(--fs-sm)' } },
              'Patrimoine, épargne de précaution, quantité de BTC…')),
          h('span', { style: { color: 'var(--text-3)' } }, '›'))));
      return;
    }

    const [{ currentValue, formatGoal, GOAL_KINDS, readableEmoji }, netWorth, summary, holdings] =
      await Promise.all([
        import('./alerts.js'),
        repo.getNetWorth().catch(() => null),
        repo.monthlySummary().catch(() => null),
        repo.getHoldings().catch(() => []),
      ]);

    mount(host, section('Mes objectifs', {
      action: seeAll('Gérer', () => navigate('/profil/objectifs')),
    }, h('div', { style: { display: 'grid', gap: '12px' } },
      goals.slice(0, 3).map((goal) => {
        const current = currentValue(goal, { netWorth, summary, holdings });
        const target = Number(goal.target_value);
        const known = Number.isFinite(current) && target > 0;
        const progress = known ? Math.max(0, Math.min(100, (current / target) * 100)) : null;
        const kind = GOAL_KINDS.find((k) => k.key === goal.kind);
        return h('button.card.card--tap', {
          type: 'button', 'data-sound': 'select',
          style: { width: '100%', textAlign: 'left' },
          onclick: () => navigate('/profil/objectifs'),
        },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'baseline' } },
            h('div.eyebrow', readableEmoji(goal.emoji) ?? glyph(kind?.icon ?? 'target', 16), ' ', goal.label),
            h('div.num', { style: { fontWeight: '700', color: progress >= 100 ? 'var(--accent)' : 'var(--text)' } },
              progress === null ? '—' : `${Math.round(progress)} %`),
          ),
          h('div.meter', { style: { marginTop: '10px', height: '8px' } },
            h('div.meter__fill', { style: { width: `${progress ?? 0}%`, background: 'var(--accent)' } })),
          h('div.muted.num.sensitive', { style: { fontSize: 'var(--fs-sm)', marginTop: '8px' } },
            `${formatGoal(current, goal.kind)} sur ${formatGoal(target, goal.kind)}`),
        );
      }))));
  } catch {
    mount(host, h('div'));   // un objectif illisible ne doit pas bloquer l'accueil
  }
}

/* ------------------------------------------------------------------ */
/* Observations                                                        */
/* ------------------------------------------------------------------ */

async function renderInsights(host) {
  const [insights, anomalies, recurring] = await Promise.all([
    repo.listInsights().catch(() => []),
    repo.listAnomalies().catch(() => []),
    repo.listRecurring().catch(() => []),
  ]);

  const cards = [];

  for (const insight of insights.slice(0, 3)) {
    cards.push(insightCard(insight));
  }

  if (!insights.some((i) => i.code === 'anomaly') && anomalies.length) {
    cards.push(insightCard({
      id: 'anomaly-derived', code: 'anomaly', severity: 'warning',
      title: 'Dépense inhabituelle', body: anomalies[0].explanation,
      evidence: anomalies[0],
    }));
  }

  const activeSubs = recurring.filter((r) => r.is_active && r.direction === 'debit');
  if (activeSubs.length) {
    // Même calcul que l'écran Récurrents : deux formules recopiées finissent
    // toujours par afficher deux montants différents.
    const { monthlyRecurringCost } = await import('../engine/recurring.js');
    const monthlyCost = monthlyRecurringCost(activeSubs);

    cards.push(h('button.card.card--tap', {
      type: 'button', 'data-sound': 'select',
      style: { textAlign: 'left', width: '100%' },
      onclick: () => navigate('/banque/recurrent'),
    },
      h('div.eyebrow', glyph('refresh', 16), ' Sorties régulières'),
      h('div', { style: { marginTop: '6px' } },
        h('span.num.sensitive', { style: { fontSize: '22px', fontWeight: '700' } },
          money(monthlyCost, { decimals: 0 })),
        h('span.muted', ' par mois'),
      ),
      h('div.muted', { style: { fontSize: 'var(--fs-sm)', marginTop: '4px' } },
        `${activeSubs.length} ${activeSubs.length > 1 ? 'sorties régulières détectées' : 'sortie régulière détectée'} · voir ce qui arrive`),
    ));
  }

  if (!cards.length) {
    mount(host, emptyState({
      emoji: glyph('checkCircle'),
      title: 'Rien à signaler',
      body: 'Aucune dépense inhabituelle ni dérive détectée sur la période.',
    }));
    return;
  }

  mount(host, h('div', { style: { display: 'grid', gap: '12px' } }, cards));
}

const TONE_COLOR = {
  warning: 'var(--warn)', danger: 'var(--down)', success: 'var(--up)', info: 'var(--info)',
};

function insightCard(insight) {
  const tone = { warning: glyph('alert'), danger: glyph('dot'), success: glyph('checkCircle'), info: glyph('bulb') }[insight.severity] || glyph('bulb');

  return h('button.card.card--tap', {
    type: 'button', 'data-sound': 'sheetOpen',
    style: { textAlign: 'left', width: '100%' },
    onclick: () => showInsight(insight),
  },
    h('div', { style: { display: 'flex', gap: '12px', alignItems: 'flex-start' } },
      h('span.lead-icon', { style: { color: TONE_COLOR[insight.severity] ?? 'var(--text-2)' } }, tone),
      h('div', { style: { minWidth: 0 } },
        h('div', { style: { fontWeight: '600' } }, insight.title),
        h('div.muted', { style: { fontSize: 'var(--fs-sm)', marginTop: '2px' } }, insight.body),
      ),
    ),
  );
}

function showInsight(insight) {
  openSheet({
    title: insight.title,
    build: ({ close }) => h('div',
      h('p', insight.body),

      insight.code === 'anomaly' && insight.evidence
        ? h('div', { style: { marginTop: '20px' } },
            labelWithInfo('Comment WALLET a décidé', 'anomaly', 'div'),
            h('div.rows', { style: { marginTop: '12px' } },
              evidenceRow('Montant', money(insight.evidence.amount)),
              evidenceRow('Habitude', money(insight.evidence.median)),
              evidenceRow('Rapport', `${insight.evidence.ratio}×`),
              evidenceRow('Comparé à',
                insight.evidence.basis === 'merchant'
                  ? 'vos autres passages chez ce marchand'
                  : 'votre habitude dans cette catégorie'),
              evidenceRow('Observations', `${insight.evidence.sample_size}`),
            ),
          )
        : null,

      insight.code === 'to_classify'
        ? h('button.btn.btn--primary.btn--block', {
            type: 'button', 'data-sound': 'select',
            style: { marginTop: '24px' },
            onclick: () => { close(); navigate('/banque/a-classer'); },
          }, 'Classer maintenant')
        : null,

      h('button.btn.btn--ghost.btn--block', {
        type: 'button', style: { marginTop: '12px' },
        onclick: async () => { await repo.dismissInsight(insight.id).catch(() => {}); close(); },
      }, 'Ne plus afficher'),
    ),
  });
}

function evidenceRow(label, value) {
  return h('div.row', { style: { gridTemplateColumns: '1fr auto' } },
    h('div.row__main', h('div.row__title', { style: { fontWeight: '500' } }, label)),
    h('div.row__end', h('div.row__value', value)),
  );
}

/**
 * WALLET · Disposition de l'accueil
 *
 * L'accueil garde toujours son grand chiffre : c'est la réponse à la question
 * de l'écran. Tout ce qui suit est au choix de l'utilisateur, qui peut
 * masquer un bloc ou le remonter, comme on range les widgets sur iPhone.
 *
 * La disposition est propre à l'appareil (localStorage) : elle s'applique
 * avant le réseau et n'a rien de sensible.
 */

import { h, mount } from '../lib/dom.js';
import { glyph } from '../components/icons.js';
import { openSheet } from '../lib/sheet.js';
import { currentRoute, refresh } from '../lib/router.js';

const KEY = 'wallet.home.layout';

export const HOME_BLOCKS = [
  { key: 'ask', label: 'Barre de question', hint: 'Interroger son patrimoine', icon: 'chat' },
  { key: 'goals', label: 'Objectifs', hint: 'Progression vers vos cibles', icon: 'target' },
  { key: 'month', label: 'Le mois', hint: 'Dépenses et épargne', icon: 'card' },
  { key: 'spending', label: 'Où part l’argent', hint: 'Les trois premiers postes', icon: 'pie' },
  { key: 'upcoming', label: 'À venir', hint: 'Sorties des 7 prochains jours', icon: 'clock' },
  { key: 'insights', label: 'Ce que WALLET a remarqué', hint: 'Anomalies, à classer, récurrents', icon: 'bulb' },
];

/** Blocs masqués par défaut : nouveaux venus qu'on ne veut pas imposer. */
const HIDDEN_BY_DEFAULT = new Set(['upcoming']);

const DEFAULT = () => HOME_BLOCKS.map((b) => ({ key: b.key, visible: !HIDDEN_BY_DEFAULT.has(b.key) }));

/**
 * Lit la disposition mémorisée et la répare : un bloc ajouté dans une
 * version récente apparaît à sa place par défaut, un bloc disparu est oublié.
 */
export function homeLayout() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { saved = null; }
  if (!Array.isArray(saved)) return DEFAULT();

  const known = new Set(HOME_BLOCKS.map((b) => b.key));
  const layout = saved
    .filter((item) => item && known.has(item.key))
    .map((item) => ({ key: item.key, visible: item.visible !== false }));

  for (const [index, block] of HOME_BLOCKS.entries()) {
    if (!layout.some((item) => item.key === block.key)) {
      layout.splice(Math.min(index, layout.length), 0,
        { key: block.key, visible: !HIDDEN_BY_DEFAULT.has(block.key) });
    }
  }
  return layout;
}

function saveLayout(layout) {
  try { localStorage.setItem(KEY, JSON.stringify(layout)); } catch { /* ignoré */ }
}

export function resetHomeLayout() {
  try { localStorage.removeItem(KEY); } catch { /* ignoré */ }
}

/** Feuille de personnalisation : interrupteur et flèches pour chaque bloc. */
export function openHomeCustomizer() {
  let layout = homeLayout();
  let dirty = false;

  openSheet({
    title: 'Personnaliser l’accueil',
    onClose: () => { if (dirty && currentRoute()?.pattern === '/') refresh(); },
    build: () => {
      const list = h('div.rows.layout-list');
      const paint = () => mount(list, layout.map((item, index) => {
        const block = HOME_BLOCKS.find((b) => b.key === item.key);
        const move = (delta) => {
          const target = index + delta;
          if (target < 0 || target >= layout.length) return;
          const next = layout.slice();
          [next[index], next[target]] = [next[target], next[index]];
          layout = next; dirty = true; saveLayout(layout); paint();
        };
        return h('div.row.layout-row', { dataset: { hidden: String(!item.visible) } },
          h('div.avatar', { style: { background: 'var(--surface-2)' } }, glyph(block.icon, 18)),
          h('div.row__main',
            h('div.row__title', block.label),
            h('div.row__sub', block.hint)),
          h('div.layout-row__tools',
            h('button.icon-btn.icon-btn--sm', {
              type: 'button', 'aria-label': `Monter ${block.label}`, disabled: index === 0,
              'data-sound': 'select', onclick: () => move(-1),
            }, '↑'),
            h('button.icon-btn.icon-btn--sm', {
              type: 'button', 'aria-label': `Descendre ${block.label}`, disabled: index === layout.length - 1,
              'data-sound': 'select', onclick: () => move(1),
            }, '↓'),
            h('button.switch', {
              type: 'button', role: 'switch', 'data-sound': 'toggle',
              'aria-label': `Afficher ${block.label}`,
              'aria-checked': String(item.visible),
              onclick: () => {
                layout = layout.map((x, i) => (i === index ? { ...x, visible: !x.visible } : x));
                dirty = true; saveLayout(layout); paint();
              },
            }),
          ),
        );
      }));
      paint();

      return h('div',
        h('p.muted', { style: { fontSize: 'var(--fs-sm)', marginBottom: '12px' } },
          'Le patrimoine reste toujours en haut. Le reste s’affiche dans l’ordre choisi ici.'),
        list,
        h('button.btn.btn--ghost', {
          type: 'button', style: { marginTop: '16px', width: '100%' },
          onclick: () => { resetHomeLayout(); layout = homeLayout(); dirty = true; paint(); },
        }, 'Rétablir la disposition d’origine'),
      );
    },
  });
}

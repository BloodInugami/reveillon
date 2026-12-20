'use strict';
// Classement du jeu : chaque personne y figure avec le total de calzones de sa meilleure partie.
(() => {
  const note = (text) => { $('ranking-note').textContent = text; };
  const personId = (() => { try { return JSON.parse(localStorage.getItem('personId')); } catch { return null; } })();
  if (!window.supabase) return note('Classement indisponible pour l’instant. Ta partie, elle, continue.');
  const db = supabase.createClient(CONFIG.url, CONFIG.key);
  let people = null;

  function show(rows) {
    const line = (row, i) => {
      const li = document.createElement('li');
      if (row.person_id === personId) li.className = 'me';
      const cell = (text, cls) => { const s = document.createElement('span'); s.textContent = text; if (cls) s.className = cls; return s; };
      const folds = row.folds ? ` · ${row.folds} repli${row.folds > 1 ? 's' : ''}` : '';
      li.append(cell(['🥇', '🥈', '🥉'][i] ?? `${i + 1}.`), cell(`${people.get(row.person_id) ?? '?'}${folds} · 🏆 ${row.trophies}`), cell(fmt(row.score), 'score-text'));
      return li;
    };
    $('ranking').replaceChildren(...rows.sort((a, b) => b.score - a.score).map(line));
  }

  let busy = false;
  async function update() {
    if (busy || document.hidden) return;
    busy = true;
    try {
      const { data: { session } } = await db.auth.getSession();
      if (!session || !personId) return note('Entre d’abord le code et choisis ton prénom dans les courses pour apparaître ici.');
      if (!people) {
        const { data, error } = await db.from('people').select('*');
        if (error) throw error;
        people = new Map(data.map((p) => [p.id, p.name]));
      }
      const read = await db.from('calzone_scores').select('*');
      if (read.error) throw read.error;
      let rows = read.data;
      const mine = rows.find((r) => r.person_id === personId);
      // Un second téléphone moins avancé ne fait pas baisser le score, sauf si on vient de tout recommencer.
      const restarted = localStorage.getItem('rankingReset') === '1';
      if (people.has(personId) && ((restarted && mine) || (game.ever >= 1 && game.ever > (mine?.score ?? 0)))) {
        const row = { person_id: personId, score: game.ever, folds: game.folds, trophies: game.trophies.length, updated_at: new Date().toISOString() };
        const { error } = await db.from('calzone_scores').upsert(row);
        if (error) throw error;
        rows = [...rows.filter((r) => r !== mine), row];
      }
      if (restarted) localStorage.removeItem('rankingReset');
      rows = rows.filter((r) => r.score >= 1);
      show(rows);
      note(rows.length ? 'Total de calzones produits. Mis à jour toutes les 30 secondes.' : 'Personne pour l’instant. Plie le premier calzone !');
    } catch (error) {
      console.warn(error);
      note(['42P01', 'PGRST205'].includes(error.code) ? 'Le classement arrive bientôt.' : 'Classement indisponible pour l’instant. Ta partie, elle, continue.');
    } finally { busy = false; }
  }
  // Appelé par « Tout recommencer à zéro » : le score repart de zéro au classement aussi.
  window.restartRanking = () => { localStorage.setItem('rankingReset', '1'); update(); };
  update();
  setInterval(update, 30000);
  document.addEventListener('visibilitychange', update);
})();

'use strict';
// Classement du jeu : chaque personne y figure avec le total de calzones de sa meilleure partie,
// puis chaque équipe avec la somme de ses membres (x 1,5 pour qui joue seul dans son équipe).
(() => {
  const SOLO_BONUS = 1.5;
  const TOTEM_EMOJI = { renard: '🦊', ours: '🐻', hibou: '🦉', loup: '🐺', loutre: '🦦', herisson: '🦔', poulpe: '🐙',
    tortue: '🐢', manchot: '🐧', cerf: '🦌', lama: '🦙' };
  const note = (text) => { $('ranking-note').textContent = text; };
  const personId = (() => { try { return JSON.parse(localStorage.getItem('personId')); } catch { return null; } })();
  if (!window.supabase) return note('Classement indisponible pour l’instant. Ta partie, elle, continue.');
  const db = supabase.createClient(CONFIG.url, CONFIG.key);
  let people = null;
  let adults = null; // id -> { name, family_id }
  let families = null;

  const cell = (text, cls) => { const s = document.createElement('span'); s.textContent = text; if (cls) s.className = cls; return s; };
  const medal = (i) => ['🥇', '🥈', '🥉'][i] ?? `${i + 1}.`;

  function showTeams(rows) {
    const myTeam = adults.get(personId)?.family_id;
    const teams = families.map((f) => {
      const members = [...adults].filter(([, p]) => p.family_id === f.id).map(([id]) => id);
      const solo = members.length === 1;
      const sum = rows.filter((r) => members.includes(r.person_id)).reduce((t, r) => t + r.score, 0);
      return { f, solo, score: solo ? sum * SOLO_BONUS : sum };
    }).filter((t) => t.score >= 1).sort((a, b) => b.score - a.score);
    $('team-ranking').replaceChildren(...teams.map((t, i) => {
      const li = document.createElement('li');
      if (t.f.id === myTeam) li.className = 'me';
      const icon = TOTEM_EMOJI[t.f.totem] ? `${TOTEM_EMOJI[t.f.totem]} ` : '';
      li.append(cell(medal(i)), cell(`${icon}${t.f.name}${t.solo ? ' · bonus solo x1,5' : ''}`), cell(fmt(t.score), 'score-text'));
      return li;
    }));
    $('team-ranking-note').textContent = teams.length
      ? 'Les scores des membres s’additionnent. Qui joue en solo voit son score multiplié par 1,5.'
      : 'Aucune équipe n’a encore marqué. À vous de lancer les hostilités !';
  }

  function show(rows) {
    const line = (row, i) => {
      const li = document.createElement('li');
      if (row.person_id === personId) li.className = 'me';
      const folds = row.folds ? ` · ${row.folds} repli${row.folds > 1 ? 's' : ''}` : '';
      li.append(cell(medal(i)), cell(`${people.get(row.person_id) ?? '?'}${folds} · 🏆 ${row.trophies}`), cell(fmt(row.score), 'score-text'));
      return li;
    };
    $('ranking').replaceChildren(...rows.sort((a, b) => b.score - a.score).map(line));
  }

  let busy = false;
  let sent = null; // état de la partie au dernier envoi, pour ne pas renvoyer une partie inchangée
  const snapshot = () => JSON.stringify({ ...game, at: 0 });
  // leaving : l'onglet vient d'être quitté, on envoie la partie une dernière fois.
  async function update(leaving = false) {
    if (busy || (document.hidden && !leaving)) return;
    busy = true;
    try {
      const { data: { session } } = await db.auth.getSession();
      if (!session || !personId) return note('Entre d’abord le code et choisis ton prénom dans les courses pour apparaître ici.');
      if (!people) {
        const { data, error } = await db.from('people').select('*');
        if (error) throw error;
        people = new Map(data.map((p) => [p.id, p.name]));
        adults = new Map(data.filter((p) => !p.is_child).map((p) => [p.id, p]));
      }
      if (!families) {
        const { data, error } = await db.from('families').select('*').order('sort_order');
        if (error) throw error;
        families = data;
      }
      const given = await db.from('calzone_awards').select('trophy').eq('person_id', personId);
      if (!given.error) awards = new Set(given.data.map((a) => a.trophy));
      const read = await db.from('calzone_scores').select('*');
      if (read.error) throw read.error;
      let rows = read.data;
      const mine = rows.find((r) => r.person_id === personId);
      const online = mine?.save;
      // Chaque envoi porte un numéro (rev) qui augmente. Si la version en ligne est plus récente que celle
      // dont part cet appareil, un autre appareil a joué entre-temps : on la reprend, même si cet appareil
      // affiche plus de calzones (gagnés pendant son absence, sur une partie dépassée).
      // Une remise à zéro plus récente l'emporte toujours. Les anciennes sauvegardes, sans numéro,
      // se départagent au nombre de calzones produits.
      let take = false;
      // Pause de Noël (voir PAUSE dans calzone.js) : une partie jouée pendant la pause par un ancien onglet
      // est remplacée par celle en ligne, et rien de joué pendant la pause n'est envoyé.
      if (online && playedDuringPause(game)) take = true;
      else if (online) {
        const onlineReset = online.restartedAt ?? 0;
        const localReset = game.restartedAt ?? 0;
        if (onlineReset !== localReset) take = onlineReset > localReset;
        else if (online.rev || game.rev) take = (online.rev ?? 0) > (game.rev ?? 0);
        else take = online.ever > game.ever;
      }
      if (take) {
        adopt(online);
        sent = snapshot();
      } else if (!playedDuringPause(game) && people.has(personId) && (game.ever >= 1 || mine) && snapshot() !== sent
        // Un score sans sauvegarde (ancienne version du site) ne doit jamais baisser.
        && (online || !mine || game.ever >= mine.score || game.restartedAt)) {
        game.rev = Math.max(online?.rev ?? 0, game.rev ?? 0) + 1;
        save();
        const row = { person_id: personId, score: game.ever, folds: game.folds, trophies: game.trophies.length, save: game, updated_at: new Date().toISOString() };
        const { error } = await db.from('calzone_scores').upsert(row);
        if (error) throw error;
        sent = snapshot();
        rows = [...rows.filter((r) => r !== mine), row];
      }
      localStorage.removeItem('rankingReset'); // reste de l'ancienne version
      rows = rows.filter((r) => r.score >= 1);
      show(rows);
      showTeams(rows);
      note(rows.length ? 'Total de calzones produits. Mis à jour toutes les 30 secondes.' : 'Personne pour l’instant. Plie le premier calzone !');
    } catch (error) {
      console.warn(error);
      note(['42P01', 'PGRST205'].includes(error.code) ? 'Le classement arrive bientôt.' : 'Classement indisponible pour l’instant. Ta partie, elle, continue.');
    } finally { busy = false; }
  }
  // Appelé par « Tout recommencer à zéro » : la partie et le score repartent de zéro en ligne aussi,
  // grâce à la date de remise à zéro qui l'emporte sur les autres appareils.
  window.restartRanking = () => update();
  window.updateRanking = () => update();
  update();
  setInterval(update, 30000);
  document.addEventListener('visibilitychange', () => update(document.hidden));
})();

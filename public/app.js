const app = document.querySelector("#app");
const homeButton = document.querySelector("#homeButton");
const toastElement = document.querySelector("#toast");
const state = { tournament: null, tab: "groups", editingMatch: null };
const id = () => crypto.randomUUID();
const playerName = (tournament, playerId) => tournament.players.find((player) => player.id === playerId)?.name || "Por decidir";

async function api(url, options = {}) {
  const response = await fetch(url, { headers: { "Content-Type": "application/json" }, ...options });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "No se pudo completar la operación.");
  return payload;
}

function toast(message) {
  toastElement.textContent = message;
  toastElement.classList.add("show");
  setTimeout(() => toastElement.classList.remove("show"), 2800);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}

function playerById(tournament, playerId) {
  return tournament.players.find((player) => player.id === playerId);
}

function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function groupLabel(index) {
  let value = index + 1;
  let label = "";
  while (value > 0) {
    value--;
    label = String.fromCharCode(65 + value % 26) + label;
    value = Math.floor(value / 26);
  }
  return label;
}

function getGroupPlayers(tournament, groupId) {
  return tournament.groups.find((group) => group.id === groupId)?.playerIds || [];
}

function standings(tournament, group) {
  const players = group.playerIds;
  const stats = new Map(players.map((playerId) => [playerId, {
    playerId, played: 0, wins: 0, losses: 0, points: 0, setsFor: 0, setsAgainst: 0, pointsFor: 0, pointsAgainst: 0,
  }]));
  const matches = tournament.matches.filter((match) => match.stage === "group" && match.groupId === group.id && match.winnerId);
  for (const match of matches) {
    const one = stats.get(match.player1Id);
    const two = stats.get(match.player2Id);
    const setsOne = match.sets.filter((set) => set[0] > set[1]).length;
    const setsTwo = match.sets.filter((set) => set[1] > set[0]).length;
    const pointsOne = match.sets.reduce((sum, set) => sum + set[0], 0);
    const pointsTwo = match.sets.reduce((sum, set) => sum + set[1], 0);
    one.played++; two.played++;
    one.setsFor += setsOne; one.setsAgainst += setsTwo; two.setsFor += setsTwo; two.setsAgainst += setsOne;
    one.pointsFor += pointsOne; one.pointsAgainst += pointsTwo; two.pointsFor += pointsTwo; two.pointsAgainst += pointsOne;
    const winner = stats.get(match.winnerId);
    const loser = stats.get(match.loserId);
    winner.wins++; winner.points += 2; loser.losses++; loser.points += 1;
  }
  const overallBuckets = new Map();
  for (const row of stats.values()) {
    if (!overallBuckets.has(row.points)) overallBuckets.set(row.points, []);
    overallBuckets.get(row.points).push(row);
  }
  function rankTied(bucket) {
    if (bucket.length < 2) return bucket;
    const headStats = new Map(bucket.map((row) => [row.playerId, { wins: 0, setDiff: 0, pointDiff: 0 }]));
    for (const match of matches) {
      if (!headStats.has(match.player1Id) || !headStats.has(match.player2Id)) continue;
      const a = match.sets.reduce((sum, set) => sum + set[0], 0);
      const b = match.sets.reduce((sum, set) => sum + set[1], 0);
      const setsA = match.sets.filter((set) => set[0] > set[1]).length;
      const setsB = match.sets.filter((set) => set[1] > set[0]).length;
      headStats.get(match.player1Id).setDiff += setsA - setsB;
      headStats.get(match.player2Id).setDiff += setsB - setsA;
      headStats.get(match.player1Id).pointDiff += a - b;
      headStats.get(match.player2Id).pointDiff += b - a;
      if (match.winnerId === match.player1Id) headStats.get(match.player1Id).wins++;
      else headStats.get(match.player2Id).wins++;
    }
    for (const metric of ["wins", "setDiff", "pointDiff"]) {
      const groups = new Map();
      for (const row of bucket) {
        const value = headStats.get(row.playerId)[metric];
        if (!groups.has(value)) groups.set(value, []);
        groups.get(value).push(row);
      }
      if (groups.size > 1) {
        return [...groups.entries()].sort((a, b) => b[0] - a[0])
          .flatMap(([, tied]) => rankTied(tied));
      }
    }
    return [...bucket].sort((a, b) =>
      (playerById(tournament, a.playerId).seed || Infinity) - (playerById(tournament, b.playerId).seed || Infinity) ||
      playerName(tournament, a.playerId).localeCompare(playerName(tournament, b.playerId)));
  }
  return [...overallBuckets.entries()].sort((a, b) => b[0] - a[0]).flatMap(([, bucket]) => rankTied(bucket));
}

function makeRoundMatches(entries, stage, round, previousLosers = []) {
  const size = 2 ** Math.ceil(Math.log2(Math.max(2, entries.length)));
  const seedOrder = [1, 2];
  while (seedOrder.length < size) {
    const total = seedOrder.length * 2 + 1;
    const next = [];
    for (const seed of seedOrder) next.push(seed, total - seed);
    seedOrder.splice(0, seedOrder.length, ...next);
  }
  const ordered = [...entries];
  const slots = Array(size).fill(null);
  ordered.forEach((entry, index) => {
    if (index < size) slots[seedOrder[index] - 1] = entry.playerId;
  });
  const matches = [];
  for (let i = 0; i < size; i += 2) {
    const one = slots[i]; const two = slots[i + 1];
    if (!one && !two) continue;
    const match = {
      id: id(), stage, round, slot: i / 2 + 1, player1Id: one, player2Id: two,
      sets: [], winnerId: one || two, loserId: null, status: one && two ? "pending" : "bye", bye: !one || !two, umpireId: null,
    };
    if (match.status === "bye") match.status = "completed";
    if (stage !== "group" && match.player1Id && match.player2Id) {
      const candidates = round === 1
        ? entries.map((entry) => entry.playerId).filter((playerId) => playerId !== one && playerId !== two)
        : previousLosers.filter((playerId) => playerId !== one && playerId !== two);
      const fallback = entries.map((entry) => entry.playerId).filter((playerId) => playerId !== one && playerId !== two);
      const eligible = candidates.length ? candidates : fallback.length ? fallback : entries.map((entry) => entry.playerId);
      match.umpireId = eligible.length ? eligible[Math.floor(Math.random() * eligible.length)] : null;
    }
    matches.push(match);
  }
  return matches;
}

function seedSort(tournament, playerIds) {
  const seeded = playerIds.filter((playerId) => playerById(tournament, playerId).seed)
    .sort((a, b) => playerById(tournament, a).seed - playerById(tournament, b).seed);
  return [...seeded, ...shuffle(playerIds.filter((playerId) => !playerById(tournament, playerId).seed))];
}

function bracketOrder(tournament, entries) {
  const seeded = entries.filter((entry) => playerById(tournament, entry.playerId).seed)
    .sort((a, b) => playerById(tournament, a.playerId).seed - playerById(tournament, b.playerId).seed);
  return [...seeded, ...entries.filter((entry) => !playerById(tournament, entry.playerId).seed)];
}

function createTournament(data) {
  const players = data.players.map((player) => ({
    id: player.id || id(), name: player.name.trim(), seed: player.seed ? Number(player.seed) : null,
  }));
  const settings = { ...data.settings, bestOf: Number(data.settings.bestOf), groupCount: Number(data.settings.groupCount || 0),
    mainQualifiers: Number(data.settings.mainQualifiers || 0), consolationQualifiers: Number(data.settings.consolationQualifiers || 0) };
  const tournament = { name: data.name.trim(), players, settings, groups: [], matches: [], createdAt: new Date().toISOString() };
  if (settings.mode === "groups") {
    const groups = Array.from({ length: settings.groupCount }, (_, index) => ({ id: id(), name: `Grupo ${groupLabel(index)}`, playerIds: [] }));
    let remaining = [...players];
    if (settings.groupMethod === "manual") {
      for (const player of players) {
        const selected = data.manualGroups?.[player.id];
        const group = groups[Number(selected)];
        if (!group) throw new Error(`Asigna un grupo a ${player.name}.`);
        group.playerIds.push(player.id);
      }
    } else {
      if (settings.groupMethod === "seed") {
        const seeded = remaining.filter((player) => player.seed).sort((a, b) => a.seed - b.seed);
        seeded.forEach((player, index) => groups[index % groups.length].playerIds.push(player.id));
        const placed = new Set(seeded.map((player) => player.id));
        remaining = remaining.filter((player) => !placed.has(player.id));
      }
      const order = settings.groupMethod === "random" ? shuffle(remaining) : shuffle(remaining);
      for (const player of order) {
        const smallest = Math.min(...groups.map((group) => group.playerIds.length));
        const candidates = groups.filter((group) => group.playerIds.length === smallest);
        candidates[Math.floor(Math.random() * candidates.length)].playerIds.push(player.id);
      }
    }
    tournament.groups = groups;
    for (const group of groups) {
      for (let i = 0; i < group.playerIds.length; i++) {
        for (let j = i + 1; j < group.playerIds.length; j++) {
          const candidates = group.playerIds.filter((playerId) => playerId !== group.playerIds[i] && playerId !== group.playerIds[j]);
          tournament.matches.push({
            id: id(), stage: "group", groupId: group.id, round: 1, slot: tournament.matches.length + 1,
            player1Id: group.playerIds[i], player2Id: group.playerIds[j], sets: [], winnerId: null, loserId: null,
            umpireId: (candidates.length ? candidates : group.playerIds)[Math.floor(Math.random() * (candidates.length ? candidates.length : group.playerIds.length))] || null, status: "pending",
          });
        }
      }
    }
  } else {
    const entries = [...players.filter((player) => player.seed).sort((a,b)=>a.seed-b.seed), ...shuffle(players.filter((player) => !player.seed))]
      .map((player) => ({ playerId: player.id }));
    tournament.matches.push(...makeRoundMatches(entries, "main", 1));
  }
  addKnockoutFromGroups(tournament);
  return tournament;
}

function allGroupMatchesComplete(tournament) {
  return tournament.matches.filter((match) => match.stage === "group").every((match) => match.status === "completed");
}

function addKnockoutFromGroups(tournament) {
  if (tournament.settings.mode !== "groups" || tournament.mainGenerated || !allGroupMatchesComplete(tournament)) return;
  const mainEntries = [];
  const consolationEntries = [];
  for (let place = 0; place < tournament.settings.mainQualifiers; place++) {
    for (const group of tournament.groups) {
      const row = standings(tournament, group)[place];
      if (row) mainEntries.push({ playerId: row.playerId });
    }
  }
  for (let place = tournament.settings.mainQualifiers; place < tournament.settings.mainQualifiers + tournament.settings.consolationQualifiers; place++) {
    for (const group of tournament.groups) {
      const row = standings(tournament, group)[place];
      if (row) consolationEntries.push({ playerId: row.playerId });
    }
  }
  if (mainEntries.length) tournament.matches.push(...makeRoundMatches(bracketOrder(tournament, mainEntries), "main", 1));
  if (tournament.settings.consolation && consolationEntries.length) tournament.matches.push(...makeRoundMatches(bracketOrder(tournament, consolationEntries), "consolation", 1));
  tournament.mainGenerated = true;
}

function advanceBracket(tournament, stage, completedRound) {
  const currentRound = tournament.matches.filter((match) => match.stage === stage && match.round === completedRound);
  if (!currentRound.length || !currentRound.every((match) => match.status === "completed")) return;
  const later = tournament.matches.filter((match) => match.stage === stage && match.round > completedRound);
  if (later.length) return;
  const winners = currentRound.map((match) => match.winnerId).filter(Boolean);
  if (winners.length <= 1) {
    if (stage === "main" && winners.length === 1) tournament.winnerId = winners[0];
    return;
  }
  const losers = currentRound.map((match) => match.loserId).filter(Boolean);
  const entries = winners.map((playerId) => ({ playerId })).sort((a, b) =>
    (playerById(tournament, a.playerId).seed || Infinity) - (playerById(tournament, b.playerId).seed || Infinity));
  tournament.matches.push(...makeRoundMatches(entries, stage, completedRound + 1, losers));
}

function maybeCreateNoGroupsConsolation(tournament) {
  if (tournament.settings.mode !== "knockout" || !tournament.settings.consolation || tournament.consolationGenerated) return;
  const mainMatches = tournament.matches.filter((match) => match.stage === "main");
  if (!tournament.players.every((player) => tournament.mainPlayedPlayerIds?.includes(player.id))) return;
  const losers = tournament.mainFirstLosers || [];
  if (losers.length > 1) {
    const entries = seedSort(tournament, losers).map((playerId) => ({ playerId }));
    tournament.matches.push(...makeRoundMatches(entries, "consolation", 1, losers));
  }
  tournament.consolationGenerated = true;
}

function setWinner(match, sets) {
  let winsOne = 0; let winsTwo = 0;
  for (const [one, two] of sets) {
    if (!Number.isInteger(one) || !Number.isInteger(two) || one < 0 || two < 0 || one === two) throw new Error("Cada set debe tener un ganador y puntos válidos.");
    const high = Math.max(one, two); const low = Math.min(one, two);
    if (high < 11 || high - low < 2 || (high !== 11 && high - low !== 2)) {
      throw new Error("Cada set termina al llegar a 11 puntos con 2 de diferencia.");
    }
    if (one > two) winsOne++; else winsTwo++;
  }
  const needed = Math.ceil(match.bestOf / 2);
  if (Math.max(winsOne, winsTwo) !== needed || Math.min(winsOne, winsTwo) >= needed) {
    throw new Error(`El partido al mejor de ${match.bestOf} requiere un resultado final válido.`);
  }
  match.sets = sets;
  match.winnerId = winsOne > winsTwo ? match.player1Id : match.player2Id;
  match.loserId = winsOne > winsTwo ? match.player2Id : match.player1Id;
  match.status = "completed";
}

async function saveCurrent() {
  state.tournament = await api(`/api/tournaments/${state.tournament.id}`, {
    method: "PUT", body: JSON.stringify(state.tournament),
  });
  renderTournament();
}

function renderHome(tournaments) {
  homeButton.classList.add("hidden");
  app.innerHTML = `<section class="hero"><div><div class="eyebrow">La competición, bien organizada</div><h1>Tu torneo. Cada punto cuenta.</h1><p>Grupos, cuadros y resultados en un solo sitio.</p></div><div class="hero-art" aria-hidden="true">🏓</div></section>
    <div class="section-head"><h2>Torneos</h2><button class="button button-lime" id="newTournament">＋ Crear torneo</button></div>
    ${tournaments.length ? `<div class="tournament-list">${tournaments.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map((item)=>`<article class="tournament-row"><div><h3>${escapeHtml(item.name)}</h3><div class="subtle">${item.playerCount} jugadores · ${item.settings.bestOf===1?"1 set":`Al mejor de ${item.settings.bestOf}`} · ${new Date(item.updatedAt||item.createdAt).toLocaleDateString("es-ES")}</div></div><div class="row-actions"><button class="button button-outline" data-open="${item.id}">Gestionar →</button></div></article>`).join("")}</div>` : `<div class="empty">Todavía no hay torneos. Crea uno para empezar.</div>`}`;
  document.querySelector("#newTournament").addEventListener("click", renderSetup);
  document.querySelectorAll("[data-open]").forEach((button)=>button.addEventListener("click",()=>openTournament(button.dataset.open)));
}

function renderSetup() {
  state.tournament = null;
  homeButton.classList.remove("hidden");
  app.innerHTML = `<div class="form-wrap"><h1>Crear torneo</h1><p class="form-intro">Configura el torneo y añade a sus jugadores.</p>
    <form id="setupForm">
      <section class="form-section"><h2>Datos del torneo</h2>
        <div class="field"><label for="tournamentName">Nombre del torneo</label><input id="tournamentName" required maxlength="70" placeholder="Ej. Minitorneo de verano"></div>
        <div class="grid"><div class="field"><label for="playerCount">Número de jugadores</label><input id="playerCount" type="number" min="2" max="128" value="8" required></div>
        <div class="field"><label for="bestOf">Formato de partido</label><select id="bestOf"><option value="1">1 set</option><option value="3" selected>Al mejor de 3 sets</option><option value="5">Al mejor de 5 sets</option></select></div></div>
      </section>
      <section class="form-section"><h2>Formato del torneo</h2><div class="radio-row">
        <label class="choice"><input type="radio" name="mode" value="groups" checked> Grupos y eliminatorias</label>
        <label class="choice"><input type="radio" name="mode" value="knockout"> Solo eliminatorias</label></div>
        <div id="groupOptions"><div class="grid"><div class="field"><label for="groupCount">Número de grupos</label><input id="groupCount" type="number" min="1" value="2"></div>
        <div class="field"><label for="groupMethod">Cómo formar los grupos</label><select id="groupMethod"><option value="seed">Por seed</option><option value="random">Sorteo puro</option><option value="manual">Manual</option></select></div>
        <div class="field"><label for="mainQualifiers">Clasificados al cuadro principal (por grupo)</label><input id="mainQualifiers" type="number" min="1" value="2"></div>
        <div class="field"><label for="consolationQualifiers">Clasificados a consolación (por grupo)</label><input id="consolationQualifiers" type="number" min="0" value="0"></div></div>
        <label class="checkline"><input id="groupConsolation" type="checkbox"> Crear también cuadro de consolación</label>
      </div>
      <div id="knockoutOptions" class="hidden"><label class="checkline"><input id="knockoutConsolation" type="checkbox"> Crear cuadro de consolación (perdedores de su primer partido)</label></div>
      <label class="checkline"><input id="singleTable" type="checkbox"> Jugar en una sola mesa (evitar partidos seguidos del mismo jugador)</label>
      <p class="hint">Cada set se juega a 11 puntos y hay que ganar por una diferencia mínima de 2.</p>
      </section>
      <section class="form-section"><h2>Jugadores y seeds</h2><div id="playersEditor" class="player-editor"></div>
      <p class="hint">El seed es opcional; úsalo para ordenar cabezas de serie y distribuirlos en grupos y cuadros.</p></section>
      <div id="manualGroupAssignments"></div>
      <div class="form-actions"><button type="button" class="button button-outline" id="cancelSetup">Cancelar</button><button class="button button-lime" type="submit">Crear torneo →</button></div>
    </form></div>`;
  const countInput = document.querySelector("#playerCount");
  const groupCountInput = document.querySelector("#groupCount");
  const methodSelect = document.querySelector("#groupMethod");
  const groupCountChanged = () => {
    groupCountInput.max = countInput.value;
    if (Number(groupCountInput.value) > Number(countInput.value)) groupCountInput.value = countInput.value;
    renderManualAssignments();
  };
  const renderPlayers = () => {
    const count = Math.max(2, Math.min(128, Number(countInput.value) || 2));
    document.querySelector("#playersEditor").innerHTML = Array.from({length:count},(_,index)=>`<div class="player-input"><span class="player-index">${String(index+1).padStart(2,"0")}</span><input required maxlength="50" aria-label="Nombre del jugador ${index+1}" placeholder="Jugador ${index+1}"><input class="seed-input" type="number" min="1" aria-label="Seed del jugador ${index+1}" placeholder="Seed"></div>`).join("");
    renderManualAssignments();
  };
  function renderManualAssignments() {
    const wrapper = document.querySelector("#manualGroupAssignments");
    if (!wrapper || methodSelect.value !== "manual" || document.querySelector('input[name="mode"]:checked').value !== "groups") { wrapper.innerHTML = ""; return; }
    const count = Math.max(1, Number(groupCountInput.value) || 1);
    const options = Array.from({length:count},(_,index)=>`<option value="${index}">Grupo ${groupLabel(index)}</option>`).join("");
    wrapper.innerHTML = `<section class="form-section"><h2>Asignación manual</h2>${Array.from({length:Math.max(2,Math.min(128,Number(countInput.value)||2))},(_,index)=>`<div class="grid"><div class="field"><label>Jugador ${index+1}</label><select data-manual-group="${index}">${options}</select></div></div>`).join("")}</section>`;
  }
  countInput.addEventListener("change",()=>{groupCountChanged();renderPlayers();});
  groupCountInput.addEventListener("change",renderManualAssignments);
  methodSelect.addEventListener("change",renderManualAssignments);
  document.querySelectorAll('input[name="mode"]').forEach((radio)=>radio.addEventListener("change",()=>{
    const isGroups = radio.value === "groups" && radio.checked;
    document.querySelector("#groupOptions").classList.toggle("hidden",!isGroups);
    document.querySelector("#knockoutOptions").classList.toggle("hidden",isGroups);
    renderManualAssignments();
  }));
  const consolationInput=document.querySelector("#consolationQualifiers");
  consolationInput.disabled=true;
  document.querySelector("#groupConsolation").addEventListener("change",(event)=>{
    consolationInput.disabled=!event.target.checked;
    consolationInput.value=event.target.checked?"1":"0";
  });
  document.querySelector("#cancelSetup").addEventListener("click",loadHome);
  renderPlayers();
  document.querySelector("#setupForm").addEventListener("submit",async(event)=>{
    event.preventDefault();
    const inputs=[...document.querySelectorAll("#playersEditor .player-input")];
    const players=inputs.map((item)=>({name:item.querySelector('input[type="text"], input:not([type])').value,seed:item.querySelector(".seed-input").value}));
    if(players.some((player)=>!player.name.trim())) return toast("Escribe el nombre de todos los jugadores.");
    const seeds=players.map((player)=>player.seed).filter(Boolean);
    if(new Set(seeds).size!==seeds.length) return toast("No puede haber dos jugadores con el mismo seed.");
    const mode=document.querySelector('input[name="mode"]:checked').value;
    const settings={bestOf:Number(document.querySelector("#bestOf").value),mode,
      consolation:mode==="groups"?document.querySelector("#groupConsolation").checked:document.querySelector("#knockoutConsolation").checked,
      singleTable:document.querySelector("#singleTable").checked,groupCount:Number(groupCountInput.value),
      groupMethod:methodSelect.value,mainQualifiers:Number(document.querySelector("#mainQualifiers").value),
      consolationQualifiers:Number(document.querySelector("#consolationQualifiers").value)};
    const manualGroups={};
    if(mode==="groups"&&settings.groupMethod==="manual") {
      players.forEach((player,index)=>{player.id=`manual-${index}`;manualGroups[player.id]=document.querySelector(`[data-manual-group="${index}"]`).value;});
    }
    try {
      const tournament=createTournament({name:document.querySelector("#tournamentName").value,players,settings,manualGroups});
      const response=await api("/api/tournaments",{method:"POST",body:JSON.stringify(tournament)});
      state.tournament=response;
      await openTournament(response.id);
    } catch(error) { toast(error.message); }
  });
}

function isMatchPlayable(match) {
  return match.status === "pending" && match.player1Id && match.player2Id;
}

function orderedMatches(tournament, matches) {
  const sorted=[...matches].sort((a,b)=>a.round-b.round||a.slot-b.slot);
  if(!tournament.settings.singleTable) return sorted;
  const ordered=[];
  let lastPlayers=new Set();
  const rounds=[...new Set(sorted.map((match)=>match.round))];
  for(const round of rounds) {
    const pending=sorted.filter((match)=>match.round===round);
    while(pending.length) {
      let index=pending.findIndex((match)=>!match.player1Id||!lastPlayers.has(match.player1Id)&&!lastPlayers.has(match.player2Id));
      if(index<0) index=0;
      const [match]=pending.splice(index,1);
      ordered.push(match);
      if(match.player1Id&&match.player2Id)lastPlayers=new Set([match.player1Id,match.player2Id]);
    }
  }
  return ordered;
}

function matchCard(tournament, match, scheduleIndex) {
  const p1=match.player1Id?playerName(tournament,match.player1Id):match.bye?"BYE":"Por decidir";
  const p2=match.player2Id?playerName(tournament,match.player2Id):match.bye?"BYE":"Por decidir";
  const stageLabel=match.stage==="group"?`Grupo ${tournament.groups.find((group)=>group.id===match.groupId)?.name.replace("Grupo ","")}`:`${match.stage==="main"?"Principal":"Consolación"} · Ronda ${match.round}`;
  const score=match.sets.map((set)=>`${set[0]}-${set[1]}`).join(", ");
  const umpire=match.umpireId?playerName(tournament,match.umpireId):"Por asignar";
  return `<article class="match-card"><div class="match-top"><span class="badge ${match.status==="completed"?"done":"pending"}">${escapeHtml(stageLabel)}</span><span class="subtle">${scheduleIndex?`Partido ${scheduleIndex} · `:""}${match.bye?"BYE":match.status==="completed"?"Finalizado":"Pendiente"}</span></div>
    <div class="match-versus"><span class="match-player">${escapeHtml(p1)}${match.status==="completed"&&match.winnerId===match.player1Id?" ✓":""}</span><span class="vs">VS</span><span class="match-player">${escapeHtml(p2)}${match.status==="completed"&&match.winnerId===match.player2Id?" ✓":""}</span></div>
    <div class="match-result"><span class="scoreline">${match.status==="completed"?(score||"Pasa por BYE"):`Árbitro: ${escapeHtml(umpire)}`}</span>
    ${match.status==="pending"?`<button class="button button-outline" data-result="${match.id}">${match.sets.length?"Editar resultado":"Anotar resultado"}</button>`:""}</div>
    ${state.editingMatch===match.id?scoreForm(tournament,match):""}</article>`;
}

function renderMatchList(tournament,matches) {
  let scheduleNumber=0;
  return orderedMatches(tournament,matches).map((match)=>{
    const number=tournament.settings.singleTable&&match.player1Id&&match.player2Id?++scheduleNumber:null;
    return matchCard(tournament,match,number);
  }).join("");
}

function scoreForm(tournament,match) {
  const need=Math.ceil(tournament.settings.bestOf/2);
  const count=tournament.settings.bestOf;
  return `<form class="score-form" data-score-form="${match.id}"><div class="helper-line">Introduce los puntos de cada set. El partido acaba al alcanzar ${need} sets ganados.</div>${Array.from({length:count},(_,index)=>{
    const previous=match.sets[index]||["",""];
    return `<div class="set-row"><span>Set ${index+1}</span><input class="score-input" type="number" min="0" inputmode="numeric" value="${previous[0]}" aria-label="Puntos de ${escapeHtml(playerName(tournament,match.player1Id))}, set ${index+1}"><span>–</span><input class="score-input" type="number" min="0" inputmode="numeric" value="${previous[1]}" aria-label="Puntos de ${escapeHtml(playerName(tournament,match.player2Id))}, set ${index+1}"></div>`;
  }).join("")}<div class="form-actions"><button type="button" class="button button-quiet" data-cancel-result>Cancelar</button><button class="button button-lime">Guardar resultado</button></div></form>`;
}

function renderGroups(tournament) {
  return `<div>${tournament.groups.map((group)=>{
    const rows=standings(tournament,group);
    return `<section class="group-card"><h3>${escapeHtml(group.name)}</h3><div class="table-scroll"><table><thead><tr><th>#</th><th>Jugador</th><th>J</th><th>G</th><th>P</th><th>Pts</th><th>Sets</th><th>Puntos</th></tr></thead><tbody>${rows.map((row,index)=>`<tr><td class="rank">${index+1}</td><td>${escapeHtml(playerName(tournament,row.playerId))}</td><td>${row.played}</td><td>${row.wins}</td><td>${row.losses}</td><td><strong>${row.points}</strong></td><td>${row.setsFor-row.setsAgainst}</td><td>${row.pointsFor-row.pointsAgainst}</td></tr>`).join("")}</tbody></table></div></section>`;
  }).join("")}<p class="standings-note">Desempates: enfrentamientos directos entre empatados, diferencia de sets y diferencia de puntos.</p>
    <div class="section-head"><h2>Partidos de grupo</h2><span class="status-filter">${tournament.matches.filter((match)=>match.stage==="group"&&match.status==="completed").length}/${tournament.matches.filter((match)=>match.stage==="group").length} completados</span></div>
    ${renderMatchList(tournament,tournament.matches.filter((match)=>match.stage==="group"))}</div>`;
}

function renderKnockout(tournament,stage) {
  const matches=tournament.matches.filter((match)=>match.stage===stage);
  if(!matches.length) return `<div class="empty">${stage==="main"?"El cuadro principal se generará cuando estén completos todos los grupos.":"El cuadro de consolación aún no está disponible."}</div>`;
  const rounds=[...new Set(matches.map((match)=>match.round))].sort((a,b)=>a-b);
  const champion=stage==="main"&&tournament.winnerId?`<div class="winner-banner">🏆 Ganador del torneo: ${escapeHtml(playerName(tournament,tournament.winnerId))}</div>`:"";
  return `${champion}${rounds.map((round)=>{
    const matchesInRound=matches.filter((match)=>match.round===round);
    const isFinal=matchesInRound.length===1&&matchesInRound[0].player1Id&&matchesInRound[0].player2Id&&
      (round>1||matches.filter((match)=>match.round===1).length===1);
    return `<h3 class="round-title">${isFinal?"Final":`Ronda ${round}`}</h3>${renderMatchList(tournament,matchesInRound)}`;
  }).join("")}`;
}

function renderTournament() {
  const tournament=state.tournament;
  if(!tournament)return;
  homeButton.classList.remove("hidden");
  const hasGroups=tournament.settings.mode==="groups";
  const tabs=hasGroups?[["groups","Grupos"],["main","Cuadro principal"],...(tournament.settings.consolation?[["consolation","Consolación"]]:[])]:[["main","Cuadro principal"],...(tournament.settings.consolation?[["consolation","Consolación"]]:[])];
  if(!tabs.some(([key])=>key===state.tab))state.tab=tabs[0][0];
  app.innerHTML=`<div class="page-head"><div><div class="eyebrow">${tournament.players.length} jugadores · ${tournament.settings.bestOf===1?"1 set":`Al mejor de ${tournament.settings.bestOf}`}</div><h1>${escapeHtml(tournament.name)}</h1><div class="subtle">${hasGroups?`${tournament.groups.length} grupos · ${tournament.settings.groupMethod==="manual"?"Grupos manuales":tournament.settings.groupMethod==="seed"?"Sorteo por seed":"Sorteo puro"}`:"Eliminatorias"}${tournament.settings.singleTable?" · Una mesa":""}</div></div><button id="refreshButton" class="button button-outline">Actualizar</button></div>
  ${tournament.status==="completed"&&tournament.winnerId?`<div class="winner-banner">🏆 Torneo finalizado · ${escapeHtml(playerName(tournament,tournament.winnerId))}</div>`:""}
  <nav class="tabs">${tabs.map(([key,label])=>`<button class="tab ${state.tab===key?"active":""}" data-tab="${key}">${label}</button>`).join("")}</nav>
  ${state.tab==="groups"?renderGroups(tournament):renderKnockout(tournament,state.tab)}`;
  document.querySelector("#refreshButton").addEventListener("click",()=>openTournament(tournament.id));
  document.querySelectorAll("[data-tab]").forEach((button)=>button.addEventListener("click",()=>{state.tab=button.dataset.tab;state.editingMatch=null;renderTournament();}));
  document.querySelectorAll("[data-result]").forEach((button)=>button.addEventListener("click",()=>{state.editingMatch=state.editingMatch===button.dataset.result?null:button.dataset.result;renderTournament();}));
  document.querySelectorAll("[data-cancel-result]").forEach((button)=>button.addEventListener("click",()=>{state.editingMatch=null;renderTournament();}));
  document.querySelectorAll("[data-score-form]").forEach((form)=>form.addEventListener("submit",(event)=>saveScore(event,form)));
}

async function saveScore(event,form) {
  event.preventDefault();
  const match=state.tournament.matches.find((item)=>item.id===form.dataset.scoreForm);
  const fields=[...form.querySelectorAll(".score-input")];
  const sets=[];
  for(let index=0;index<fields.length;index+=2) {
    const one=fields[index].value,two=fields[index+1].value;
    if(one===""&&two==="")break;
    if(one===""||two==="")return toast("Completa los dos marcadores del set.");
    sets.push([Number(one),Number(two)]);
    const oneWins=sets.filter((set)=>set[0]>set[1]).length,twoWins=sets.filter((set)=>set[1]>set[0]).length;
    if(Math.max(oneWins,twoWins)>=Math.ceil(state.tournament.settings.bestOf/2))break;
  }
  try {
    const updated={...match,bestOf:state.tournament.settings.bestOf};
    setWinner(updated,sets);
    const savedMatch=state.tournament.matches.find((item)=>item.id===match.id);
    Object.assign(savedMatch,{sets:updated.sets,winnerId:updated.winnerId,loserId:updated.loserId,status:"completed"});
    if(match.stage==="group") addKnockoutFromGroups(state.tournament);
    else {
      if(match.stage==="main") {
        state.tournament.mainPlayedPlayerIds??=[];
        state.tournament.mainFirstLosers??=[];
        for(const playerId of [match.player1Id,match.player2Id]) {
          if(!state.tournament.mainPlayedPlayerIds.includes(playerId)) {
            state.tournament.mainPlayedPlayerIds.push(playerId);
            if(playerId===updated.loserId)state.tournament.mainFirstLosers.push(playerId);
          }
        }
      }
      advanceBracket(state.tournament,match.stage,match.round);
      maybeCreateNoGroupsConsolation(state.tournament);
    }
    state.editingMatch=null;
    const groupMatches=state.tournament.matches.filter((item)=>item.stage==="group");
    const mainMatches=state.tournament.matches.filter((item)=>item.stage==="main");
    if(mainMatches.length&&mainMatches.every((item)=>item.status==="completed")&&(!state.tournament.settings.consolation||state.tournament.matches.filter((item)=>item.stage==="consolation").every((item)=>item.status==="completed"))) state.tournament.status="completed";
    await saveCurrent();
    toast("Resultado guardado.");
  }catch(error){toast(error.message);}
}

async function openTournament(tournamentId) {
  try {
    state.tournament=await api(`/api/tournaments/${tournamentId}`);
    state.tab=state.tournament.settings.mode==="groups"?"groups":"main";
    state.editingMatch=null;
    renderTournament();
  }catch(error){toast(error.message);}
}

async function loadHome() {
  state.tournament=null;
  try {renderHome(await api("/api/tournaments"));}
  catch(error){app.innerHTML=`<div class="empty">${escapeHtml(error.message)}</div>`;}
}

homeButton.addEventListener("click",loadHome);
loadHome();

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
const functions = source.slice(source.indexOf("function playerById"), source.indexOf("function renderHome"));
const context = {
  crypto: { randomUUID: () => `test-${Math.random()}` }, id: () => `test-${Math.random()}`,
  playerName: (tournament, playerId) => tournament.players.find((player) => player.id === playerId)?.name || "Por decidir",
  escapeHtml: (value) => String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]),
  Math, Set, Map, Date, state: { editingMatch: null },
};
vm.createContext(context);
vm.runInContext(`${functions}; this.createTournament=createTournament; this.standings=standings; this.selectMainQualifiers=selectMainQualifiers; this.setWinner=setWinner; this.addKnockoutFromGroups=addKnockoutFromGroups; this.advanceBracket=advanceBracket; this.maybeCreateNoGroupsConsolation=maybeCreateNoGroupsConsolation; this.canEditMatchResult=canEditMatchResult; this.updateTournamentStatus=updateTournamentStatus; this.makeRoundMatches=makeRoundMatches; this.assignUmpires=assignUmpires; this.groupAwareBracketSlots=groupAwareBracketSlots; this.canEditBracketPlayers=canEditBracketPlayers; this.swapBracketPlayers=swapBracketPlayers; this.deleteMatchResult=deleteMatchResult; this.planResultDeletion=planResultDeletion; this.rebuildMainFirstMatchHistory=rebuildMainFirstMatchHistory; this.resetGeneratedBrackets=resetGeneratedBrackets;`, context);
const groupScheduler = source.slice(source.indexOf("function orderedGroupMatches"), source.indexOf("function orderedMatches"));
vm.runInContext(`${groupScheduler}; this.orderedGroupMatches=orderedGroupMatches;`, context);
const matchRendering = source.slice(source.indexOf("function orderedMatches"), source.indexOf("function renderGroups"));
vm.runInContext(`${matchRendering}; this.matchCard=matchCard; this.renderMatchList=renderMatchList; this.orderedMatches=orderedMatches; this.moveMatch=moveMatch; this.setMatchUmpire=setMatchUmpire;`, context);
const roundLabels = source.slice(source.indexOf("function eliminationRoundLabel"), source.indexOf("function renderKnockout"));
vm.runInContext(`${roundLabels}; this.eliminationRoundLabel=eliminationRoundLabel;`, context);
const bracketTree = source.slice(source.indexOf("function renderBracketTree"), source.indexOf("function enableBracketDrag"));
vm.runInContext(`${bracketTree}; this.renderBracketTree=renderBracketTree; this.renderPrintMatches=renderPrintMatches; this.bracketPrintLayout=bracketPrintLayout; this.printTournament=printTournament;`, context);
const placementRendering = source.slice(source.indexOf("function renderPlacementMatches"), source.indexOf("function finalStageRanking"));
vm.runInContext(`${placementRendering}; this.renderPlacementMatches=renderPlacementMatches;`, context);
const classificationFunctions = source.slice(source.indexOf("function finalStageRanking"), source.indexOf("function renderBracketTree"));
vm.runInContext(`${classificationFunctions}; this.finalStageRanking=finalStageRanking; this.renderFinalClassification=renderFinalClassification;`, context);
const groupRendering = source.slice(source.indexOf("function renderGroups"), source.indexOf("function eliminationRoundLabel"));
const drawWarnings = source.slice(source.indexOf("function renderDrawWarnings"), source.indexOf("function renderPlacementMatches"));
const saveScoreFunction = source.slice(source.indexOf("async function saveScore"), source.indexOf("async function openTournament"));
vm.runInContext(`${groupRendering}; ${drawWarnings}; ${saveScoreFunction}; this.renderGroups=renderGroups; this.saveScore=saveScore;`, context);

test("permite recuperar una copia desde la pantalla inicial y muestra errores", async () => {
  const elements = Object.fromEntries(["#newTournament", "#restoreTournament", "#backupFile"].map((selector) => [selector, {
    listeners: {}, addEventListener(event, callback) { this.listeners[event] = callback; },
  }]));
  const input = elements["#backupFile"];
  let clicked = false, saved = null, opened = null, message = "";
  input.click = () => { clicked = true; };
  const homeContext = {
    app: {}, homeButton: { classList: { add() {} } },
    document: { querySelector: (selector) => elements[selector], querySelectorAll: () => [] },
    renderSetup() {}, api: async (url, options) => {
      assert.equal(url, "/api/tournaments");
      assert.equal(options.method, "POST");
      saved = JSON.parse(options.body);
      return { id: "nueva-copia" };
    }, openTournament: async (id) => { opened = id; }, toast: (text) => { message = text; },
  };
  vm.createContext(homeContext);
  const validation = source.slice(source.indexOf("function validateBackup"), source.indexOf("async function saveTournamentBackup"));
  const restore = source.slice(source.indexOf("async function restoreTournamentBackup"), source.indexOf("function shuffle"));
  const homeFunctions = source.slice(source.indexOf("function bindRestoreTournament"), source.indexOf("function renderSetup"));
  vm.runInContext(`${validation}; ${restore}; ${homeFunctions}; this.renderHome=renderHome;`, homeContext);
  homeContext.renderHome([]);
  assert.match(homeContext.app.innerHTML, /Recuperar torneo/);
  assert.match(homeContext.app.innerHTML, /Crear torneo/);
  elements["#restoreTournament"].listeners.click();
  assert.equal(clicked, true);
  const tournament = { id: "original", name: "Copia", players: [
    { id: "a", name: "Ana" }, { id: "b", name: "Bea" },
  ], groups: [], matches: [{ id: "m", stage: "main", player1Id: "a", player2Id: "b",
    status: "completed", winnerId: "a", loserId: "b", sets: [[11, 5]] }],
  settings: { mode: "knockout", bestOf: 1 } };
  const backup = JSON.stringify({ format: "tt-minitorneo-backup", version: 2, tournament });
  input.files = [{ name: "torneo.json", size: backup.length, text: async () => backup }]; input.value = "torneo.json";
  await input.listeners.change();
  assert.deepEqual(saved, tournament);
  assert.equal(opened, "nueva-copia");
  assert.equal(input.value, "");
  input.files = [{ size: 3, text: async () => "bad" }]; input.value = "invalido.json";
  await input.listeners.change();
  assert.equal(message, "El archivo no contiene un JSON válido.");
  assert.equal(input.value, "");
  homeContext.openTournament = async () => false;
  input.files = [{ name: "torneo.json", size: backup.length, text: async () => backup }];
  await input.listeners.change();
  assert.match(message, /se recuperó, pero no se pudo abrir/);
});

function createInMemoryTournamentServer() {
  const files = new Map();
  let handler, nextId = 0;
  const filesystem = {
    async readFile(file) {
      if (!files.has(file)) throw Object.assign(new Error("No existe"), { code: "ENOENT" });
      return files.get(file);
    },
    async mkdir() {},
    async writeFile(file, contents) { files.set(file, contents); },
    async rename(from, to) { files.set(to, files.get(from)); files.delete(from); },
  };
  const serverContext = {
    require: (name) => {
      if (name === "node:http") return { createServer: (callback) => {
        handler = callback;
        return { listen() {} };
      } };
      if (name === "node:fs/promises") return filesystem;
      if (name === "node:crypto") return { randomUUID: () => `00000000-0000-4000-8000-${String(++nextId).padStart(12, "0")}` };
      return require(name);
    },
    process: { env: { DATA_DIR: path.join(__dirname, "virtual-data") }, pid: 123 },
    __dirname: path.join(__dirname, ".."), Buffer, URL, console,
  };
  vm.createContext(serverContext);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8"), serverContext);
  return async (url, options = {}) => {
    const request = {
      url, method: options.method || "GET", headers: { host: "localhost" },
      async *[Symbol.asyncIterator]() { if (options.body) yield options.body; },
    };
    let status, body;
    const response = {
      headersSent: false,
      writeHead(code) { status = code; this.headersSent = true; },
      end(value) { body = value; },
    };
    await handler(request, response);
    assert.ok(status, `La API no respondió a ${request.method} ${url}`);
    return { status, ok: status >= 200 && status < 300, json: async () => JSON.parse(body) };
  };
}

test("guarda y recupera íntegramente torneos en curso y finalizados sin modificar el original", async () => {
  const fetch = createInMemoryTournamentServer();
  let written = "", download;
  const handle = { createWritable: async () => ({
    write: async (contents) => { written = contents; }, close: async () => {},
  }) };
  const client = {
    fetch, state: { tournament: null }, renderTournament() {},
    window: { showSaveFilePicker: async () => handle },
    toastElement: { textContent: "", classList: { add() {}, remove() {} } },
    setTimeout() {}, Blob,
    URL: { createObjectURL(blob) { download = blob; return "blob:test"; }, revokeObjectURL() {} },
    document: { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } },
  };
  vm.createContext(client);
  const backupFunctions = source.slice(source.indexOf("async function api"), source.indexOf("function shuffle"));
  const openFunction = source.slice(source.indexOf("async function openTournament"), source.indexOf("async function loadHome"));
  vm.runInContext(`${backupFunctions}; ${openFunction}; this.saveTournamentBackup=saveTournamentBackup; this.restoreTournamentBackup=restoreTournamentBackup;`, client);

  const progress = rankedGroupTournament(3, 9);
  progress.settings.bestOf = 3;
  progress.settings.placementMatches = true;
  progress.createdAt = "2024-03-01T10:00:00.000Z";
  progress.updatedAt = "2024-03-02T11:00:00.000Z";
  progress.extraData = { notas: "Conservar también datos adicionales", valores: [1, null, "á"] };
  for (const match of progress.matches.filter((item) => item.stage === "group")) match.sets = [[11, 5], [11, 7]];
  const groups = context.orderedMatches(progress, progress.matches.filter((match) => match.stage === "group"));
  const opening = context.orderedMatches(progress, progress.matches.filter((match) => match.stage === "main"));
  const consolationOpening = context.orderedMatches(progress, progress.matches.filter((match) => match.stage === "consolation"));
  context.moveMatch(progress, groups[0].id, groups[2].id, true);
  context.moveMatch(progress, opening[0].id, opening[2].id, true);
  context.moveMatch(progress, consolationOpening[0].id, consolationOpening[1].id, true);
  const playable = opening.find((match) => !match.bye);
  const umpire = progress.players.find((player) => ![playable.player1Id, playable.player2Id].includes(player.id));
  context.setMatchUmpire(progress, playable.id, umpire.id);
  const finish = (tournament, match) => {
    const updated = { ...match, bestOf: tournament.settings.bestOf };
    context.setWinner(updated, [[11, 5], [11, 7]]);
    Object.assign(match, { sets: updated.sets, winnerId: updated.winnerId, loserId: updated.loserId, status: updated.status });
  };
  for (let round = 1; round <= 4; round++) {
    for (const match of progress.matches.filter((item) => item.stage === "main" && item.round === round && item.status === "pending")) finish(progress, match);
    context.advanceBracket(progress, "main", round);
  }
  const placement = progress.matches.find((match) => match.stage === "placement");
  assert.ok(placement);
  finish(progress, placement);
  const pool = progress.placementPools.find((item) => progress.matches.filter((match) => match.placementPoolId === item.id).length > 1);
  assert.ok(pool);
  const placementMatches = context.orderedMatches(progress, progress.matches.filter((match) => match.placementPoolId === pool.id));
  context.moveMatch(progress, placementMatches[0].id, placementMatches[1].id, true);
  const consolation = progress.matches.find((match) => match.stage === "consolation" && match.status === "pending");
  finish(progress, consolation);
  context.advanceBracket(progress, "consolation", 1);
  context.updateTournamentStatus(progress);
  assert.equal(progress.status, "in_progress");

  const completed = JSON.parse(JSON.stringify(progress));
  for (let round = 1; round <= 2; round++) {
    for (const match of completed.matches.filter((item) => item.stage === "consolation" && item.round === round && item.status === "pending")) finish(completed, match);
    context.advanceBracket(completed, "consolation", round);
  }
  for (const match of completed.matches.filter((item) => item.stage === "placement" && item.status === "pending")) finish(completed, match);
  context.updateTournamentStatus(completed);
  assert.equal(completed.status, "completed");

  for (const original of [progress, completed]) {
    const createdResponse = await fetch("/api/tournaments", { method: "POST", body: JSON.stringify(original) });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.equal(created.createdAt, original.createdAt);
    assert.equal(created.updatedAt, original.updatedAt);
    written = "";
    assert.equal(await client.saveTournamentBackup(created), true);
    const backup = JSON.parse(written);
    assert.deepEqual(backup.tournament, created);

    delete client.window.showSaveFilePicker;
    client.window.showDirectoryPicker = async () => ({ getFileHandle: async (_name, options) => {
      if (!options?.create) throw Object.assign(new Error("No existe"), { name: "NotFoundError" });
      return handle;
    } });
    written = "";
    assert.equal(await client.saveTournamentBackup(created), true);
    assert.deepEqual(JSON.parse(written).tournament, created);
    delete client.window.showDirectoryPicker;
    download = null;
    assert.equal(await client.saveTournamentBackup(created), true);
    assert.deepEqual(JSON.parse(await download.text()).tournament, created);
    client.window.showSaveFilePicker = async () => handle;

    const contents = JSON.stringify(backup);
    await client.restoreTournamentBackup({ size: Buffer.byteLength(contents), text: async () => contents });
    const restored = JSON.parse(JSON.stringify(client.state.tournament));
    assert.notEqual(restored.id, created.id);
    assert.deepEqual({ ...restored, id: created.id }, created);
    assert.deepEqual(await (await fetch(`/api/tournaments/${restored.id}`)).json(), restored);
    assert.deepEqual(await (await fetch(`/api/tournaments/${created.id}`)).json(), created);
    const changed = { ...restored, name: "Copia modificada" };
    await fetch(`/api/tournaments/${restored.id}`, { method: "PUT", body: JSON.stringify(changed) });
    assert.deepEqual(await (await fetch(`/api/tournaments/${created.id}`)).json(), created);
  }
});

test("mantiene los datos de las copias antiguas al migrar la configuración por grupo", () => {
  const tournament = rankedGroupTournament(3, 8);
  tournament.settings.mainQualifiers = 2;
  tournament.settings.consolationQualifiers = 1;
  tournament.matchOrders = { group: [tournament.matches[1].id, tournament.matches[0].id] };
  const expected = JSON.parse(JSON.stringify(tournament));
  expected.settings.mainQualifiers = 8;
  delete expected.settings.consolationQualifiers;
  const restored = context.validateBackup(JSON.parse(JSON.stringify({
    format: "tt-minitorneo-backup", version: 1, tournament,
  })));
  assert.deepEqual(restored, expected);
});

test("la API rechaza fechas no válidas al recuperar un torneo", async () => {
  const fetch = createInMemoryTournamentServer();
  const tournament = { name: "Prueba", players: [{ name: "A" }, { name: "B" }],
    settings: { bestOf: 1, mode: "knockout" }, createdAt: "fecha incorrecta" };
  const response = await fetch("/api/tournaments", { method: "POST", body: JSON.stringify(tournament) });
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /fecha/);
  assert.deepEqual(await (await fetch("/api/tournaments")).json(), []);
});

test("elimina un torneo existente y responde 404 al intentar borrarlo otra vez", async () => {
  const fetch = createInMemoryTournamentServer();
  const tournament = { name: "Prueba", players: [{ name: "A" }, { name: "B" }],
    settings: { bestOf: 1, mode: "knockout" } };
  const created = await fetch("/api/tournaments", { method: "POST", body: JSON.stringify(tournament) });
  const { id } = await created.json();

  const deleted = await fetch(`/api/tournaments/${id}`, { method: "DELETE" });
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), { ok: true });
  assert.deepEqual(await (await fetch("/api/tournaments")).json(), []);
  assert.equal((await fetch(`/api/tournaments/${id}`, { method: "DELETE" })).status, 404);
});

test("renombra torneos y exige las dos confirmaciones antes de borrarlos", async () => {
  const events = [];
  let confirmationAnswers = [true, true];
  const client = {
    state: { tournament: { id: "torneo-1", name: "Nombre anterior" } },
    window: {
      prompt: () => "  Nombre nuevo  ",
      confirm: () => { events.push("confirm"); return confirmationAnswers.shift(); },
    },
    api: async (url, options) => {
      events.push({ url, options });
      return options.method === "PUT" ? JSON.parse(options.body) : { ok: true };
    },
    renderTournament() {},
    loadHome: async () => { events.push("home"); },
    toast: (message) => events.push(message),
  };
  vm.createContext(client);
  const actions = source.slice(source.indexOf("async function saveCurrent"), source.indexOf("function bindRestoreTournament"));
  vm.runInContext(`${actions}; this.renameTournament=renameTournament; this.deleteTournament=deleteTournament;`, client);

  await client.renameTournament();
  assert.equal(client.state.tournament.name, "Nombre nuevo");
  assert.equal(events.find((event) => typeof event === "object").options.method, "PUT");
  assert.ok(events.includes("Nombre del torneo actualizado."));

  events.length = 0;
  await client.deleteTournament();
  assert.equal(events.filter((event) => event === "confirm").length, 2);
  assert.equal(events.find((event) => typeof event === "object").options.method, "DELETE");
  assert.ok(events.includes("home"));

  events.length = 0;
  confirmationAnswers = [true, false];
  await client.deleteTournament();
  assert.equal(events.filter((event) => event === "confirm").length, 2);
  assert.equal(events.some((event) => typeof event === "object"), false);
});

test("distribuye seeds consecutivos en grupos diferentes", () => {
  const players = Array.from({ length: 8 }, (_, index) => ({ name: `Jugador ${index + 1}`, seed: index + 1 }));
  const tournament = context.createTournament({ name: "Prueba", players, settings: {
    bestOf: 3, mode: "groups", groupCount: 4, groupMethod: "seed", mainQualifiers: 1,
  } });
  const groups = tournament.groups.map((group) => group.playerIds.map((playerId) => tournament.players.find((player) => player.id === playerId).seed));
  assert.equal(JSON.stringify(groups), JSON.stringify([[1, 5], [2, 6], [3, 7], [4, 8]]));
});

test("calcula standings con dos puntos por victoria y uno por derrota", () => {
  const tournament = context.createTournament({ name: "Prueba", players: [{ name: "A" }, { name: "B" }, { name: "C" }], settings: {
    bestOf: 1, mode: "groups", groupCount: 1, groupMethod: "seed", mainQualifiers: 1,
  } });
  const [a, b, c] = tournament.groups[0].playerIds;
  for (const match of tournament.matches) {
    match.status = "completed";
    match.sets = [[11, 5]];
    match.winnerId = match.player1Id;
    match.loserId = match.player2Id;
  }
  const result = context.standings(tournament, tournament.groups[0]);
  assert.equal(result[0].playerId, tournament.matches[0].player1Id);
  assert.equal(result.find((row) => row.playerId === a).points, 4);
  assert.equal(result.find((row) => row.playerId === b).points, 3);
  assert.equal(result.find((row) => row.playerId === c).points, 2);
});

test("reaplica el enfrentamiento directo cuando persiste un empate parcial", () => {
  const tournament = context.createTournament({ name: "Prueba", players: [
    { name: "A" }, { name: "B" }, { name: "C" },
  ], settings: { bestOf: 1, mode: "groups", groupCount: 1, groupMethod: "seed", mainQualifiers: 1 } });
  const ids = Object.fromEntries(tournament.players.map((player) => [player.name, player.id]));
  const results = [["A", "B", "A", 11, 5], ["A", "C", "C", 11, 7], ["B", "C", "B", 11, 9]];
  for (const [left, right, winner, winnerPoints, loserPoints] of results) {
    const match = tournament.matches.find((item) =>
      [item.player1Id, item.player2Id].includes(ids[left]) && [item.player1Id, item.player2Id].includes(ids[right]));
    const loser = winner === left ? right : left;
    const winnerIsFirst = match.player1Id === ids[winner];
    match.sets = [winnerIsFirst ? [winnerPoints, loserPoints] : [loserPoints, winnerPoints]];
    match.winnerId = ids[winner];
    match.loserId = ids[loser];
    match.status = "completed";
  }
  assert.equal(JSON.stringify(context.standings(tournament, tournament.groups[0]).map((row) => row.playerId)),
    JSON.stringify([ids.C, ids.A, ids.B]));
});

test("valida el formato de sets a 11 con diferencia de dos y ganador de partido", () => {
  const match = { player1Id: "a", player2Id: "b", bestOf: 3 };
  assert.throws(() => context.setWinner(match, [[11, 10], [11, 7], [11, 5]]), /2 de diferencia/);
  context.setWinner(match, [[11, 9], [9, 11], [12, 10]]);
  assert.equal(match.winnerId, "a");
  assert.equal(match.loserId, "b");
});

test("asigna manualmente los jugadores a los grupos elegidos", () => {
  const tournament = context.createTournament({ name: "Prueba", players: [
    { id: "p1", name: "A" }, { id: "p2", name: "B" }, { id: "p3", name: "C" }, { id: "p4", name: "D" },
  ], settings: { bestOf: 1, mode: "groups", groupCount: 2, groupMethod: "manual", mainQualifiers: 1 },
  manualGroups: { p1: "0", p2: "1", p3: "1", p4: "0" } });
  assert.equal(JSON.stringify(tournament.groups.map((group) => group.playerIds)), JSON.stringify([["p1", "p4"], ["p2", "p3"]]));
});

test("genera cuadros principal y de consolación al acabar los grupos", () => {
  const tournament = context.createTournament({ name: "Prueba", players: [
    { name: "A" }, { name: "B" }, { name: "C" }, { name: "D" },
  ], settings: { bestOf: 1, mode: "groups", groupCount: 2, groupMethod: "seed", mainQualifiers: 2, consolation: true } });
  for (const match of tournament.matches) {
    match.status = "completed";
    match.sets = [[11, 5]];
    match.winnerId = match.player1Id;
    match.loserId = match.player2Id;
  }
  context.addKnockoutFromGroups(tournament);
  assert.equal(tournament.matches.filter((match) => match.stage === "main").length, 1);
  assert.equal(tournament.matches.filter((match) => match.stage === "consolation").length, 1);
  assert.equal(tournament.mainGenerated, true);
});

test("reparte exactamente 6 de 10 jugadores a Open A en 3 grupos y los otros 4 a Open B", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 10 }, (_, index) => ({
    name: `Jugador ${index + 1}`, seed: index + 1,
  })), settings: {
    bestOf: 1, mode: "groups", groupCount: 3, groupMethod: "seed", mainQualifiers: 6,
    consolation: true, placementMatches: true,
  } });
  assert.deepEqual(Array.from(tournament.groups, (group) => group.playerIds.length).sort(), [3, 3, 4]);
  for (const match of tournament.matches) {
    match.status = "completed";
    match.sets = [[11, 5]];
    match.winnerId = match.player1Id;
    match.loserId = match.player2Id;
  }
  context.addKnockoutFromGroups(tournament);
  const entrants = (stage) => new Set(tournament.matches
    .filter((match) => match.stage === stage && match.round === 1)
    .flatMap((match) => [match.player1Id, match.player2Id]).filter(Boolean));
  const mainIds = entrants("main");
  const consolationIds = entrants("consolation");
  assert.equal(mainIds.size, 6);
  assert.equal(consolationIds.size, 4);
  const firstOpenRound=tournament.matches.filter((match)=>match.stage==="main"&&match.round===1);
  assert.equal(firstOpenRound.length,4);
  assert.equal(firstOpenRound.filter((match)=>match.bye).length,2);
  assert.equal([...mainIds, ...consolationIds].length, 10);
  assert.equal([...mainIds].some((playerId) => consolationIds.has(playerId)), false);
  const groupOf = (playerId) => tournament.groups.find((group) => group.playerIds.includes(playerId)).id;
  for (const stage of ["main", "consolation"]) {
    for (const match of tournament.matches.filter((item) => item.stage === stage && item.round === 1)) {
      if (match.player1Id && match.player2Id) assert.notEqual(groupOf(match.player1Id), groupOf(match.player2Id));
    }
    for (let round = 1; ; round++) {
      const current = tournament.matches.filter((match) => match.stage === stage && match.round === round);
      if (!current.length) break;
      for (const match of current) {
        if (match.status !== "pending") continue;
        match.status = "completed";
        match.sets = [[11, 5]];
        match.winnerId = match.player1Id;
        match.loserId = match.player2Id;
      }
      context.advanceBracket(tournament, stage, round);
    }
  }
  const placementMatches = tournament.matches.filter((match) => match.stage === "placement");
  assert.ok(placementMatches.length > 0);
  for (const match of placementMatches) {
    match.status = "completed";
    match.sets = [[11, 5]];
    match.winnerId = match.player1Id;
    match.loserId = match.player2Id;
  }
  context.updateTournamentStatus(tournament);
  assert.equal(tournament.status, "completed");
  const classification = context.renderFinalClassification(tournament);
  assert.match(classification, /Clasificación final/);
  assert.equal((classification.match(/<li>/g) || []).length, 10);
});

test("evita enfrentamientos de primera ronda entre jugadores del mismo grupo en ambos Opens", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 8 }, (_, index) => ({
    id: `p${index + 1}`, name: `Jugador ${index + 1}`, seed: index + 1,
  })), settings: {
    bestOf: 1, mode: "groups", groupCount: 2, groupMethod: "manual", mainQualifiers: 4, consolation: true,
  }, manualGroups: {
    p1: "0", p2: "1", p3: "0", p4: "1", p5: "0", p6: "1", p7: "0", p8: "1",
  } });
  for (const match of tournament.matches) {
    match.status = "completed";
    match.sets = [[11, 5]];
    match.winnerId = match.player1Id;
    match.loserId = match.player2Id;
  }
  context.addKnockoutFromGroups(tournament);
  const groupOf = (playerId) => tournament.groups.find((group) => group.playerIds.includes(playerId)).id;
  for (const stage of ["main", "consolation"]) {
    const opening = tournament.matches.filter((match) => match.stage === stage && match.round === 1);
    for (const match of opening) {
      if (match.player1Id && match.player2Id) assert.notEqual(groupOf(match.player1Id), groupOf(match.player2Id));
    }
    if(stage==="main") {
      const topSeeds=tournament.players.filter((player)=>player.seed<=2).map((player)=>player.id);
      assert.equal(opening.some((match)=>topSeeds.includes(match.player1Id)&&topSeeds.includes(match.player2Id)),false);
    }
  }
});

function rankedGroupTournament(groupSize, mainQualifiers) {
  const players = [], manualGroups = {};
  for (let group = 0; group < 4; group++) {
    for (let place = 1; place <= groupSize; place++) {
      const id = `${group}-${place}`;
      players.push({ id, name: id, seed: (groupSize - place) * 4 + group + 1 });
      manualGroups[id] = String(group);
    }
  }
  const tournament = context.createTournament({ name: "Prueba", players, manualGroups, settings: {
    bestOf: 1, mode: "groups", groupCount: 4, groupMethod: "manual", mainQualifiers, consolation: true,
  } });
  for (const match of tournament.matches) {
    match.status = "completed";
    match.sets = [[11, 5]];
    match.winnerId = match.player1Id;
    match.loserId = match.player2Id;
  }
  context.addKnockoutFromGroups(tournament);
  return tournament;
}

test("al guardar los sets vacíos se borra el resultado y se vuelve a permitir deshacer los cuadros", async () => {
  const tournament = rankedGroupTournament(3, 8);
  const main = tournament.matches.find((match) => match.stage === "main" && !match.bye);
  const consolation = tournament.matches.find((match) => match.stage === "consolation" && !match.bye);
  for (const match of [main, consolation]) Object.assign(match, {
    status: "completed", sets: [[11, 5]], winnerId: match.player1Id, loserId: match.player2Id,
  });
  let saved = 0, message = "";
  context.state.tournament = tournament;
  context.state.editingMatch = main.id;
  context.api = async (_url, options) => { saved++; return JSON.parse(options.body); };
  context.renderTournament = () => {};
  context.toast = (text) => { message = text; };
  context.window = { confirm: () => true };
  const form = (match) => ({ dataset: { scoreForm: match.id }, querySelectorAll: () => [{ value: "" }, { value: "" }] });
  const event = { preventDefault() {} };
  assert.match(context.matchCard(tournament, main, null, true), /deja todos los sets vacíos y guarda/);
  await context.saveScore(event, { dataset: { scoreForm: main.id }, querySelectorAll: () => [{ value: "11" }, { value: "" }] });
  assert.equal(saved, 0);
  assert.equal(message, "Completa los dos marcadores del set.");
  assert.doesNotMatch(context.renderGroups(tournament), /id="undoBrackets"/);
  await context.saveScore(event, form(main));
  assert.equal(saved, 1);
  assert.equal(message, "Resultado borrado.");
  assert.equal(context.state.tournament.matches.find((match) => match.id === main.id).status, "pending");
  assert.doesNotMatch(context.renderGroups(context.state.tournament), /id="undoBrackets"/);
  const currentConsolation = context.state.tournament.matches.find((match) => match.id === consolation.id);
  await context.saveScore(event, form(currentConsolation));
  const result = context.state.tournament;
  assert.equal(saved, 2);
  assert.match(context.renderGroups(result), /id="undoBrackets"/);
  assert.equal(result.matches.filter((match) => match.stage === "group" && match.sets.length).length, 12);
  assert.equal(result.matches.filter((match) => match.bye).every((match) => match.status === "completed" && match.winnerId), true);
  context.resetGeneratedBrackets(result);
  assert.match(context.renderGroups(result), /id="generateBrackets"/);
});

test("borrar un resultado anterior avisa de las rondas dependientes y conserva el otro Open de grupos", async () => {
  const tournament = rankedGroupTournament(4, 8);
  const main = tournament.matches.filter((match) => match.stage === "main" && match.round === 1);
  for (const match of main) Object.assign(match, {
    status: "completed", sets: [[11, 5]], winnerId: match.player1Id, loserId: match.player2Id,
  });
  context.advanceBracket(tournament, "main", 1);
  const later = tournament.matches.find((match) => match.stage === "main" && match.round === 2);
  Object.assign(later, { status: "completed", sets: [[11, 6]], winnerId: later.player1Id, loserId: later.player2Id });
  const other = tournament.matches.find((match) => match.stage === "consolation");
  Object.assign(other, { status: "completed", sets: [[11, 7]], winnerId: other.player1Id, loserId: other.player2Id });
  assert.equal(context.canEditMatchResult(tournament, main[0]), false);
  assert.match(context.matchCard(tournament, main[0], null, false), /Editar resultado/);
  let warning = "", calls = 0;
  context.state.tournament = tournament;
  context.api = async (_url, options) => { calls++; return JSON.parse(options.body); };
  context.renderTournament = () => {};
  context.toast = () => {};
  context.window = { confirm: (text) => { warning = text; return false; } };
  const form = { dataset: { scoreForm: main[0].id }, querySelectorAll: () => [{ value: "" }, { value: "" }] };
  await context.saveScore({ preventDefault() {} }, form);
  assert.match(warning, /incluido 1 resultado/);
  assert.equal(calls, 0);
  assert.equal(main[0].status, "completed");
  context.window.confirm = () => true;
  await context.saveScore({ preventDefault() {} }, form);
  assert.equal(calls, 1);
  assert.equal(context.state.tournament.matches.some((match) => match.id === later.id), false);
  assert.deepEqual(context.state.tournament.matches.find((match) => match.id === other.id).sets, [[11, 7]]);
});

test("borrar un resultado de grupos elimina los cuadros dependientes y recalcula la clasificación", () => {
  const tournament = rankedGroupTournament(3, 8);
  const match = tournament.matches.find((item) => item.stage === "group");
  const group = tournament.groups.find((item) => item.id === match.groupId);
  const before = context.standings(tournament, group).find((row) => row.playerId === match.player1Id).played;
  const opening = tournament.matches.find((item) => item.stage === "main" && !item.bye);
  Object.assign(opening, { status: "completed", sets: [[11, 4]], winnerId: opening.player1Id, loserId: opening.player2Id });
  assert.equal(context.planResultDeletion(tournament, match).removedMatches.some((item) => item.id === opening.id), true);
  context.deleteMatchResult(tournament, match);
  assert.equal(tournament.mainGenerated, false);
  assert.equal(tournament.matches.every((item) => item.stage === "group"), true);
  assert.equal(match.status, "pending");
  assert.equal(context.standings(tournament, group).find((row) => row.playerId === match.player1Id).played, before - 1);
});

test("borrar un resultado por puestos conserva su liguilla y reabre el torneo", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 8 }, (_, index) => ({
    id: `p${index}`, name: `Jugador ${index}`, seed: index + 1,
  })), settings: { bestOf: 1, mode: "knockout", consolation: false, placementMatches: true } });
  for (let round = 1; round <= 3; round++) {
    for (const match of tournament.matches.filter((item) => item.stage === "main" && item.round === round)) {
      Object.assign(match, { status: "completed", sets: [[11, 5]], winnerId: match.player1Id, loserId: match.player2Id });
    }
    context.advanceBracket(tournament, "main", round);
  }
  const placements = tournament.matches.filter((match) => match.stage === "placement");
  for (const match of placements) Object.assign(match, {
    status: "completed", sets: [[11, 5]], winnerId: match.player1Id, loserId: match.player2Id,
  });
  context.updateTournamentStatus(tournament);
  assert.equal(tournament.status, "completed");
  const pools = tournament.placementPools.length;
  context.deleteMatchResult(tournament, placements[0]);
  assert.equal(tournament.status, "in_progress");
  assert.equal(placements[0].status, "pending");
  assert.equal(tournament.placementPools.length, pools);
  assert.equal(tournament.matches.filter((match) => match.stage === "placement").length, placements.length);
  assert.equal(placements[1].status, "completed");
});

test("un fallo al guardar no borra el resultado en el estado local", async () => {
  const tournament = rankedGroupTournament(3, 8);
  const match = tournament.matches.find((item) => item.stage === "main" && !item.bye);
  Object.assign(match, { status: "completed", sets: [[11, 5]], winnerId: match.player1Id, loserId: match.player2Id });
  let message = "";
  context.state.tournament = tournament;
  context.api = async () => { throw new Error("Error de guardado"); };
  context.toast = (text) => { message = text; };
  context.window = { confirm: () => true };
  await context.saveScore({ preventDefault() {} }, {
    dataset: { scoreForm: match.id }, querySelectorAll: () => [{ value: "" }, { value: "" }],
  });
  assert.equal(match.status, "completed");
  assert.deepEqual(match.sets, [[11, 5]]);
  assert.equal(message, "Error de guardado");
});

test("al borrar en eliminatorias directas solo se reinicia Open B cuando cambian sus participantes", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 4 }, (_, index) => ({
    id: `p${index}`, name: `Jugador ${index}`, seed: index + 1,
  })), settings: { bestOf: 1, mode: "knockout", consolation: true, placementMatches: true } });
  const opening = tournament.matches.filter((match) => match.stage === "main");
  for (const match of opening) Object.assign(match, {
    status: "completed", sets: [[11, 5]], winnerId: match.player1Id, loserId: match.player2Id,
  });
  context.rebuildMainFirstMatchHistory(tournament);
  context.advanceBracket(tournament, "main", 1);
  context.maybeCreateNoGroupsConsolation(tournament);
  const consolation = tournament.matches.find((match) => match.stage === "consolation");
  Object.assign(consolation, { status: "completed", sets: [[11, 8]], winnerId: consolation.player1Id, loserId: consolation.player2Id });
  context.advanceBracket(tournament, "consolation", 1);
  const final = tournament.matches.find((match) => match.stage === "main" && match.round === 2);
  Object.assign(final, { status: "completed", sets: [[11, 9]], winnerId: final.player1Id, loserId: final.player2Id });
  context.advanceBracket(tournament, "main", 2);
  const earlier = JSON.parse(JSON.stringify(tournament));
  context.deleteMatchResult(tournament, final);
  assert.equal(tournament.winnerId, null);
  assert.equal(tournament.consolationGenerated, true);
  assert.deepEqual(consolation.sets, [[11, 8]]);
  const earlierMatch = earlier.matches.find((match) => match.id === opening[0].id);
  assert.equal(context.planResultDeletion(earlier, earlierMatch).removedMatches.some((match) => match.id === consolation.id), true);
  context.deleteMatchResult(earlier, earlierMatch);
  assert.equal(earlier.consolationGenerated, false);
  assert.equal(earlier.matches.some((match) => match.stage === "consolation"), false);
  assert.equal(earlier.matches.some((match) => match.stage === "main" && match.round > 1), false);
});

test("asigna los BYEs a los mejores clasificados de cada Open, no a los mejores seeds", () => {
  const tournament = rankedGroupTournament(6, 12);
  for (const [stage, bestPlace, otherPlaces] of [["main", 1, [2, 3]], ["consolation", 4, [5, 6]]]) {
    const matches = tournament.matches.filter((match) => match.stage === stage);
    assert.deepEqual(Array.from(matches.filter((match) => match.bye), (match) => Number(match.winnerId.split("-")[1])).sort(), [bestPlace, bestPlace, bestPlace, bestPlace]);
    for (const match of matches.filter((item) => !item.bye)) {
      const [one, two] = [match.player1Id, match.player2Id].map((id) => id.split("-").map(Number));
      assert.notEqual(one[0], two[0]);
      assert.deepEqual([one[1], two[1]].sort(), otherPlaces);
    }
  }
});

test("enfrenta posiciones extremas en ambos Opens cuando es posible", () => {
  const tournament = rankedGroupTournament(8, 16);
  for (const [stage, sum] of [["main", 5], ["consolation", 13]]) {
    for (const match of tournament.matches.filter((item) => item.stage === stage)) {
      const [one, two] = [match.player1Id, match.player2Id].map((id) => id.split("-").map(Number));
      assert.notEqual(one[0], two[0]);
      assert.equal(one[1] + two[1], sum);
    }
  }
});

test("un nuevo sorteo puede cambiar cruces equivalentes sin alterar las reglas de clasificación", () => {
  const players = [], groups = [], entries = [];
  for (let group = 0; group < 4; group++) {
    const playerIds = [1, 2].map((place) => `${group}-${place}`);
    groups.push({ id: String(group), name: `Grupo ${group}`, playerIds });
    for (const id of playerIds) players.push({ id, name: id, seed: null });
  }
  for (let place = 1; place <= 2; place++) {
    for (let group = 0; group < 4; group++) entries.push({ playerId: `${group}-${place}`, place });
  }
  const tournament = { players, groups };
  const originalMath = context.Math;
  const draw = (random) => {
    context.Math = Object.create(Math);
    context.Math.random = () => random;
    const slots = context.groupAwareBracketSlots(tournament, entries, "Open A");
    const pairs = [];
    for (let index = 0; index < slots.length; index += 2) {
      const pair = [slots[index], slots[index + 1]].sort();
      assert.notEqual(pair[0].split("-")[0], pair[1].split("-")[0]);
      assert.equal(Number(pair[0].split("-")[1]) + Number(pair[1].split("-")[1]), 3);
      pairs.push(pair.join(":"));
    }
    return pairs.sort().join(",");
  };
  try { assert.ok(new Set([0, 0.26, 0.51, 0.76, 0.999].map(draw)).size > 1); }
  finally { context.Math = originalMath; }
});

test("intercambia jugadores y BYEs sin perder participantes y bloquea cambios tras cualquier resultado", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 6 }, (_, index) => ({
    id: `p${index}`, name: `Jugador ${index}`, seed: index + 1,
  })), settings: { bestOf: 1, mode: "knockout", consolation: false } });
  const matches = tournament.matches.filter((match) => match.stage === "main").sort((a, b) => a.slot - b.slot);
  const slots = () => matches.flatMap((match) => [match.player1Id, match.player2Id]);
  const before = slots();
  const byeIndex = before.findIndex((playerId) => !playerId);
  const playerIndex = before.findIndex((playerId, index) => playerId && Math.floor(index / 2) !== Math.floor(byeIndex / 2) && !matches[Math.floor(index / 2)].bye);
  context.swapBracketPlayers(tournament, "main", byeIndex, playerIndex);
  assert.equal(slots()[byeIndex], before[playerIndex]);
  assert.equal(slots()[playerIndex], null);
  for (const match of matches) {
    assert.equal(match.bye, !match.player1Id || !match.player2Id);
    assert.equal(match.winnerId, match.bye ? match.player1Id || match.player2Id : null);
    assert.ok(!match.umpireId || ![match.player1Id, match.player2Id].includes(match.umpireId));
  }
  assert.deepEqual(slots().filter(Boolean).sort(), before.filter(Boolean).sort());
  const restored = JSON.parse(JSON.stringify(tournament));
  assert.deepEqual(restored.matches.map((match) => [match.player1Id, match.player2Id]), Array.from(matches, (match) => [match.player1Id, match.player2Id]));
  tournament.matches.push({ stage: "consolation", sets: [[11, 4]] });
  assert.equal(context.canEditBracketPlayers(tournament, "main"), false);
  assert.throws(() => context.swapBracketPlayers(tournament, "main", 0, 1), /Ya no se pueden/);
});

test("encuentra sorteo Open B viable con dos jugadores de un grupo y uno de cada otro", () => {
  const players = Array.from({ length: 4 }, (_, index) => ({ id: `p${index}`, name: `Jugador ${index}`, seed: index + 7 }));
  const tournament = { players, groups: [
    { id: "A", name: "Grupo A", playerIds: ["p0", "p3"] },
    { id: "B", name: "Grupo B", playerIds: ["p1"] },
    { id: "C", name: "Grupo C", playerIds: ["p2"] },
  ] };
  const entries = ["p0", "p1", "p2", "p3"].map((playerId) => ({ playerId }));
  const slots = context.groupAwareBracketSlots(tournament, entries, "Open B");
  for (let index = 0; index < slots.length; index += 2) {
    if (slots[index] && slots[index + 1]) {
      const firstGroup = tournament.groups.find((group) => group.playerIds.includes(slots[index]));
      const secondGroup = tournament.groups.find((group) => group.playerIds.includes(slots[index + 1]));
      assert.notEqual(firstGroup.id, secondGroup.id);
    }
  }
});

test("genera el cuadro e informa cuando es imposible evitar cruces de grupo iniciales", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 8 }, (_, index) => ({
    id: `p${index + 1}`, name: `Jugador ${index + 1}`,
  })), settings: {
    bestOf: 1, mode: "groups", groupCount: 2, groupMethod: "manual", mainQualifiers: 8, consolation: false,
  }, manualGroups: {
    p1: "0", p2: "0", p3: "0", p4: "0", p5: "0", p6: "1", p7: "1", p8: "1",
  } });
  for (const match of tournament.matches) {
    match.status = "completed";
    match.sets = [[11, 5]];
    match.winnerId = match.player1Id;
    match.loserId = match.player2Id;
  }
  context.addKnockoutFromGroups(tournament);
  assert.equal(tournament.matches.some((match) => match.stage === "main"), true);
  assert.equal(tournament.mainGenerated, true);
  assert.match(tournament.drawWarnings[0], /Open A: no fue posible evitar un cruce/);
  const groupOf = (playerId) => tournament.groups.find((group) => group.playerIds.includes(playerId)).id;
  assert.equal(tournament.matches.filter((match) => match.stage === "main" &&
    groupOf(match.player1Id) === groupOf(match.player2Id)).length, 1);
});

test("el esquema muestra todas las rondas futuras, vacías y conectadas", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 8 }, (_, index) => ({
    name: `Jugador ${index + 1}`, seed: index + 1,
  })), settings: { bestOf: 1, mode: "knockout", consolation: false } });
  const firstRound = tournament.matches.filter((match) => match.stage === "main" && match.round === 1);
  firstRound[0].winnerId = firstRound[0].player1Id;
  firstRound[0].status = "completed";
  const tree = context.renderBracketTree(tournament, "main", firstRound, 3);
  assert.equal((tree.match(/class="bracket-node(?: |")/g) || []).length, 7);
  assert.equal((tree.match(/<path d=/g) || []).length, 3);
  assert.ok((tree.match(/Jugador 1/g) || []).length >= 2);
  assert.match(tree, /class="score-player "><\/span>/);
  assert.doesNotMatch(tree, /Por decidir/);
});

test("las conexiones llegan al centro de todos los recuadros compactos", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 16 }, (_, index) => ({
    name: `Jugador ${index + 1}`, seed: index + 1,
  })), settings: { bestOf: 1, mode: "knockout", consolation: false } });
  const tree = context.renderBracketTree(tournament, "main", tournament.matches, 4);
  const columns = tree.split('<section class="bracket-round"').slice(1).map((column) =>
    [...column.matchAll(/style="top:([\d.]+)px;height:([\d.]+)px;/g)]
      .map((match) => ({ top: Number(match[1]), height: Number(match[2]) })));
  const paths = [...tree.matchAll(/<path d="M [\d.]+ ([\d.]+) H [\d.]+ M [\d.]+ ([\d.]+) H [\d.]+ M [\d.]+ [\d.]+ V [\d.]+ M [\d.]+ ([\d.]+) H [\d.]+"/g)];
  let pathIndex = 0;
  for (let round = 1; round < columns.length; round++) {
    for (let index = 0; index < columns[round].length; index++) {
      const path = paths[pathIndex++];
      assert.ok(path);
      const center = (node) => node.top + node.height / 2 - 42;
      assert.ok(columns[round][index].height <= 85);
      assert.equal(Number(path[1]), center(columns[round - 1][index * 2]));
      assert.equal(Number(path[2]), center(columns[round - 1][index * 2 + 1]));
      assert.equal(Number(path[3]), center(columns[round][index]));
    }
  }
  assert.equal(pathIndex, paths.length);
});

test("el esquema solo muestra ganadores confirmados junto a jugadores clasificados por BYE", () => {
  const players = ["Libre", "Pendiente A", "Pendiente B"].map((name, index) => ({ id: `p${index}`, name }));
  const tournament = { players };
  for (const stage of ["main", "consolation"]) {
    for (const slots of [["p0", null, "p1", "p2"], ["p1", "p2", "p0", null]]) {
      const entries = players.map((player) => ({ playerId: player.id }));
      const matches = context.makeRoundMatches(entries, stage, 1, slots);
      const pending = matches.find((match) => !match.bye);
      assert.equal(pending.winnerId, null);
      const finalNames = () => {
        const finalColumn = context.renderBracketTree(tournament, stage, matches, 2)
          .split('<section class="bracket-round"')[2];
        return [...finalColumn.matchAll(/<span class="score-player [^"]*">([^<]*)<\/span>/g)]
          .map((match) => match[1]);
      };
      assert.deepEqual(finalNames().sort(), ["", "Libre"]);
      pending.winnerId = pending.player1Id;
      assert.deepEqual(finalNames().sort(), ["", "Libre"]);
      pending.status = "completed";
      pending.sets = [[5, 11]];
      pending.winnerId = pending.player2Id;
      assert.deepEqual(finalNames().sort(), ["Libre", "Pendiente B"]);
    }
  }
});

test("muestra los puntos de cada set junto al jugador correspondiente en listas y cuadros", () => {
  const tournament = context.createTournament({ name: "Prueba", players: [
    { name: "Jugador A", seed: 1 }, { name: "Jugador B", seed: 2 },
  ], settings: { bestOf: 3, mode: "knockout", consolation: false } });
  const match = tournament.matches[0];
  match.sets = [[11, 6], [8, 11], [12, 10]];
  match.winnerId = match.player1Id;
  match.status = "completed";
  const list = context.matchCard(tournament, match, null, false);
  const tree = context.renderBracketTree(tournament, "main", [match], 1);
  for (const html of [list, tree]) {
    const rows = [...html.matchAll(/<div class="score-row">([\s\S]*?)<\/div>/g)].map((item) => item[1]);
    assert.equal(rows.length, 2);
    assert.match(rows[0], /Jugador A.*>11<\/span>.*>8<\/span>.*>12<\/span>/);
    assert.match(rows[1], /Jugador B.*>6<\/span>.*>11<\/span>.*>10<\/span>/);
  }
});

test("imprime casillas vacías para todos los sets posibles solo en partidos pendientes", () => {
  const players = [{ id: "a", name: "Ana & Alba" }, { id: "b", name: "Bea" },
    { id: "c", name: "Celia" }, { id: "d", name: "Dani" }];
  const group = context.createTournament({ name: "Grupos", players, settings: {
    bestOf: 1, mode: "groups", groupCount: 1, groupMethod: "seed", mainQualifiers: 2,
  } });
  const playedGroup = group.matches[0];
  Object.assign(playedGroup, { status: "completed", sets: [[11, 5]], winnerId: playedGroup.player1Id, loserId: playedGroup.player2Id });
  const knockout = context.createTournament({ name: "Open", players, settings: {
    bestOf: 1, mode: "knockout", consolation: true,
  } });
  const [played, pending] = knockout.matches;
  Object.assign(played, { status: "completed", sets: [[11, 5]], winnerId: played.player1Id, loserId: played.player2Id });
  knockout.matches.push(
    { ...pending, id: "consolation", stage: "consolation" },
    { ...pending, id: "placement-a", stage: "placement", placementFor: "main", placementPoolId: "a", placementStart: 3, placementEnd: 4 },
    { ...pending, id: "placement-b", stage: "placement", placementFor: "consolation", placementPoolId: "b", placementStart: 3, placementEnd: 4 },
    { ...pending, id: "bye", player2Id: null, status: "completed", bye: true, winnerId: pending.player1Id },
  );
  for (const bestOf of [1, 3, 5]) {
    group.settings.bestOf = knockout.settings.bestOf = bestOf;
    for (const [tournament, stage] of [[group, "group"], [knockout, "main"], [knockout, "consolation"]]) {
      const expected = tournament.matches.filter((match) =>
        (match.stage === stage || match.stage === "placement" && match.placementFor === stage) &&
        match.status === "pending" && !match.bye && match.player1Id && match.player2Id);
      const html = context.renderPrintMatches(tournament, stage);
      const grids = [...html.matchAll(/<table class="print-score-grid">([\s\S]*?)<\/table>/g)].map((match) => match[1]);
      assert.equal(grids.length, expected.length);
      for (const grid of grids) {
        assert.equal((grid.match(/<th scope="col">Set \d+<\/th>/g) || []).length, bestOf);
        assert.equal((grid.match(/<th scope="row">/g) || []).length, 2);
        assert.equal((grid.match(/<td class="print-score-cell"[^>]*><\/td>/g) || []).length, bestOf * 2);
      }
      assert.doesNotMatch(context.renderPrintMatches(tournament, stage, true), /print-score-grid/);
      assert.doesNotMatch(context.renderMatchList(tournament, expected), /print-score-grid/);
    }
    assert.match(context.renderPrintMatches(group, "group"), /Ana &amp; Alba/);
  }
});

test("aplica la orientación elegida a las listas y limpia los elementos de impresión", () => {
  const players = Array.from({ length: 4 }, (_, index) => ({ name: `Jugador ${index + 1}` }));
  const group = context.createTournament({ name: "Grupos", players, settings: {
    bestOf: 1, mode: "groups", groupCount: 2, groupMethod: "seed", mainQualifiers: 2,
  } });
  const knockout = context.createTournament({ name: "Open", players, settings: {
    bestOf: 1, mode: "knockout", consolation: false,
  } });
  const knockoutRendering = source.slice(source.indexOf("function renderKnockout"), source.indexOf("function finalStageRanking"));
  vm.runInContext(`${knockoutRendering}; this.renderKnockout=renderKnockout;`, context);
  context.state.bracketViews = { main: "list" };
  let style, output, afterPrint;
  context.document = {
    createElement: () => ({
      innerHTML: "", textContent: "", removed: false,
      insertAdjacentHTML(position, html) { this.innerHTML += html; },
      remove() { this.removed = true; },
    }),
    head: { append(element) { style = element; } },
    body: { append(element) { output = element; } },
  };
  context.window = {
    addEventListener(event, callback) { assert.equal(event, "afterprint"); afterPrint = callback; },
    removeEventListener() {},
    print() { assert.ok(style && output); },
  };
  try {
    for (const orientation of ["landscape", "portrait"]) {
      context.state.printOrientation = orientation;
      for (const [tournament, stage] of [[group, "group"], [knockout, "main"]]) {
        const controls = stage === "group" ? context.renderGroups(tournament) : context.renderKnockout(tournament, stage);
        assert.match(controls, new RegExp(`<option value="${orientation}" selected>`));
        for (const mode of ["pending", "all"]) {
          context.printTournament(tournament, stage, mode);
          assert.equal(style.textContent, `@page{size:A4 ${orientation}}`);
          assert.match(output.innerHTML, mode === "pending" ? /Partidos pendientes/ : /Todos los partidos/);
          afterPrint();
          assert.equal(style.removed, true);
          assert.equal(output.removed, true);
        }
      }
    }
  } finally {
    delete context.document;
    delete context.window;
    delete context.state.printOrientation;
    delete context.state.bracketViews;
  }
});

test("divide cuadros en ambas orientaciones sin cortar ningún partido", () => {
  for (const size of [2, 4, 16, 128]) {
    const tournament = context.createTournament({ name: "Cuadro", players: Array.from({ length: size }, (_, index) => ({
      name: `Jugador ${index + 1}`, seed: index + 1,
    })), settings: { bestOf: 1, mode: "knockout", consolation: false } });
    const html = context.renderBracketTree(tournament, "main", tournament.matches, Math.log2(size));
    const [, width, height] = html.match(/class="bracket-canvas" style="width:(\d+)px;height:(\d+)px"/).map(Number);
    for (const orientation of ["landscape", "portrait"]) {
      const layout = context.bracketPrintLayout(width, height, 78, orientation);
      assert.equal(layout.limitWidth, orientation === "portrait" ? 680 : 980);
      assert.equal(layout.limitHeight, orientation === "portrait" ? 920 : 600);
      for (const [positions, limit, extent] of [
        [layout.xOffsets, layout.limitWidth, layout.scaledWidth],
        [layout.yOffsets, layout.limitHeight, layout.scaledHeight],
      ]) {
        assert.equal(positions[0], 0);
        assert.ok(positions[positions.length - 1] + limit >= extent - 1e-8);
        positions.slice(1).forEach((position, index) => assert.ok(position <= positions[index] + limit));
      }
      for (const column of html.split('<section class="bracket-round"').slice(1)) {
        const left = Number(column.match(/style="left:(\d+)px"/)[1]) * layout.scale;
        const nodes = [...column.matchAll(/class="bracket-node [^"]*" style="top:([\d.]+)px;height:78px/g)];
        assert.ok(layout.xOffsets.some((x) => x <= left && x + layout.limitWidth >= left + 248 * layout.scale - 1e-8));
        for (const node of nodes) {
          const top = Number(node[1]) * layout.scale;
          assert.ok(layout.yOffsets.some((y) => y <= top && y + layout.limitHeight >= top + 78 * layout.scale - 1e-8));
        }
      }
    }
  }
});

test("la lista para imprimir incluye solo partidos pendientes de la fase y puestos del Open", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 4 }, (_, index) => ({
    name: `Jugador ${index + 1}`, seed: index + 1,
  })), settings: { bestOf: 1, mode: "knockout", consolation: false } });
  const [completed, pending] = tournament.matches;
  completed.status = "completed";
  completed.sets = [[11, 5]];
  completed.winnerId = completed.player1Id;
  const placement = { ...pending, id: "placement", stage: "placement", placementFor: "main", placementStart: 3, placementEnd: 4 };
  tournament.matches.push(placement, { ...pending, id: "other-open", stage: "consolation" });
  const html = context.renderPrintMatches(tournament, "main");
  assert.match(html, new RegExp(`data-result="${pending.id}"`));
  assert.match(html, /data-result="placement"/);
  assert.doesNotMatch(html, new RegExp(`data-result="${completed.id}"`));
  assert.doesNotMatch(html, /data-result="other-open"/);
  const all = context.renderPrintMatches(tournament, "main", true);
  assert.equal((all.match(/class="match-card"/g) || []).length, 3);
  assert.match(all, />11<\/span>/);
  assert.match(all, />5<\/span>/);
  assert.match(all, /data-result="placement"/);
  assert.doesNotMatch(all, /data-result="other-open"/);
  assert.doesNotMatch(all, /Clasificaciones de grupos/);
  pending.status = "completed";
  placement.status = "completed";
  assert.match(context.renderPrintMatches(tournament, "main"), /No hay partidos pendientes/);
});

test("la lista para imprimir grupos excluye los partidos ya jugados", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 4 }, (_, index) => ({
    name: `Jugador ${index + 1}`,
  })), settings: { bestOf: 1, mode: "groups", groupCount: 2, groupMethod: "seed", mainQualifiers: 2 } });
  const [completed, pending] = tournament.matches;
  completed.status = "completed";
  completed.sets = [[11, 5]];
  completed.winnerId = completed.player1Id;
  completed.loserId = completed.player2Id;
  const html = context.renderPrintMatches(tournament, "group");
  assert.match(html, new RegExp(`data-result="${pending.id}"`));
  assert.doesNotMatch(html, new RegExp(`data-result="${completed.id}"`));
  const all = context.renderPrintMatches(tournament, "group", true);
  const winner = tournament.players.find((player) => player.id === completed.winnerId).name;
  assert.match(all, /Clasificaciones de grupos/);
  assert.equal((all.match(/<table>/g) || []).length, 2);
  assert.equal((all.match(/class="match-card"/g) || []).length, 2);
  assert.ok(all.includes(`<td>${winner}</td><td>1</td><td>1</td><td>0</td><td><strong>2</strong></td>`));
  assert.match(all, />11<\/span>/);
  assert.match(all, />5<\/span>/);
});

test("la impresión completa agrupa cada clasificación con sus partidos, incluso en una mesa", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 7 }, (_, index) => ({
    id: `p${index + 1}`, name: `Jugador ${index + 1}`,
  })), settings: {
    bestOf: 1, mode: "groups", groupCount: 3, groupMethod: "manual", mainQualifiers: 3, singleTable: true,
  }, manualGroups: { p1: "0", p2: "0", p3: "0", p4: "1", p5: "1", p6: "1", p7: "2" } });
  const completed = tournament.matches[0];
  completed.status = "completed";
  completed.sets = [[11, 5]];
  completed.winnerId = completed.player1Id;
  completed.loserId = completed.player2Id;
  const html = context.renderPrintMatches(tournament, "group", true);
  const sections = html.split('<section class="group-card">').slice(1);
  assert.equal(sections.length, 3);
  tournament.groups.forEach((group, index) => {
    const section = sections[index];
    const groupMatches = tournament.matches.filter((match) => match.groupId === group.id);
    assert.ok(section.startsWith(`<h3>${group.name}</h3>`));
    assert.match(section, new RegExp(`<h3>Partidos de ${group.name}</h3>`));
    assert.equal((section.match(/class="match-card"/g) || []).length, groupMatches.length);
    for (const match of groupMatches) assert.ok(section.includes(`data-result="${match.id}"`));
    if (!groupMatches.length) assert.match(section, /No hay partidos en este grupo/);
  });
  assert.doesNotMatch(html, /Partido \d+ ·/);
  assert.match(sections[0], />11<\/span>/);
  assert.match(sections[0], />5<\/span>/);
});

test("genera partidos por puestos y clasificación completa al terminar", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 8 }, (_, index) => ({
    name: `Jugador ${index + 1}`, seed: index + 1,
  })), settings: { bestOf: 1, mode: "knockout", consolation: false, placementMatches: true } });
  for (let round = 1; round <= 3; round++) {
    const matches = tournament.matches.filter((match) => match.stage === "main" && match.round === round);
    for (const match of matches) {
      match.status = "completed";
      match.sets = [[11, 5]];
      match.winnerId = match.slot % 2 ? match.player1Id : match.player2Id;
      match.loserId = match.winnerId === match.player1Id ? match.player2Id : match.player1Id;
    }
    context.advanceBracket(tournament, "main", round);
    if (round === 1) {
      const pool = tournament.placementPools.find((item) => item.eliminationRound === 1);
      assert.deepEqual([pool.firstPlace, pool.lastPlace], [5, 8]);
      assert.equal(tournament.matches.filter((match) => match.stage === "placement" && match.placementPoolId === pool.id).length, 6);
      const placementMarkup = context.renderPlacementMatches(tournament, "main");
      assert.match(placementMarkup, /Puestos 5–8/);
      assert.equal((placementMarkup.match(/class="match-card"/g) || []).length, 6);
    }
    if (round === 2) {
      const pool = tournament.placementPools.find((item) => item.eliminationRound === 2);
      assert.deepEqual([pool.firstPlace, pool.lastPlace], [3, 4]);
      assert.equal(tournament.matches.filter((match) => match.stage === "placement" && match.placementPoolId === pool.id).length, 1);
    }
  }
  const ranges = Array.from(tournament.placementPools)
    .filter((pool) => pool.stage === "main")
    .sort((a, b) => a.firstPlace - b.firstPlace)
    .map((pool) => [pool.firstPlace, pool.lastPlace]);
  assert.deepEqual(ranges, [[1, 1], [2, 2], [3, 4], [5, 8]]);
  const placementMatches = tournament.matches.filter((match) => match.stage === "placement");
  assert.equal(placementMatches.length, 7);
  context.updateTournamentStatus(tournament);
  assert.equal(tournament.status, "in_progress");
  for (const match of placementMatches) {
    match.status = "completed";
    match.sets = [[11, 5]];
    match.winnerId = match.player1Id;
    match.loserId = match.player2Id;
  }
  context.updateTournamentStatus(tournament);
  assert.equal(tournament.status, "completed");
  const finalOrder = context.finalStageRanking(tournament, "main");
  assert.equal(finalOrder.length, 8);
  assert.equal(new Set(finalOrder).size, 8);
});

test("usa la clasificación de Open B para ordenar puestos de eliminados de Open A", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 8 }, (_, index) => ({
    name: `Jugador ${index + 1}`, seed: index + 1,
  })), settings: { bestOf: 1, mode: "knockout", consolation: true, placementMatches: true } });
  const opening = tournament.matches.filter((match) => match.stage === "main" && match.round === 1);
  tournament.mainFirstLosers = [];
  for (const match of opening) {
    match.status = "completed";
    match.sets = [[11, 5]];
    match.winnerId = match.player1Id;
    match.loserId = match.player2Id;
    tournament.mainFirstLosers.push(match.loserId);
  }
  tournament.mainPlayedPlayerIds = tournament.players.map((player) => player.id);
  context.maybeCreateNoGroupsConsolation(tournament);
  const finishBracket = (stage) => {
    for (let round = 1; ; round++) {
      const current = tournament.matches.filter((match) => match.stage === stage && match.round === round);
      if (!current.length) break;
      for (const match of current) {
        if (match.status !== "pending") continue;
        match.status = "completed";
        match.sets = [[11, 5]];
        match.winnerId = match.player1Id;
        match.loserId = match.player2Id;
      }
      context.advanceBracket(tournament, stage, round);
    }
  };
  finishBracket("main");
  finishBracket("consolation");
  assert.equal(tournament.placementPools.some((pool) => pool.stage === "main" && pool.firstPlace === 5), false);
  for (const match of tournament.matches.filter((item) => item.stage === "placement")) {
    match.status = "completed";
    match.sets = [[11, 5]];
    match.winnerId = match.player1Id;
    match.loserId = match.player2Id;
  }
  context.updateTournamentStatus(tournament);
  const finalOrder = context.finalStageRanking(tournament, "main");
  assert.equal(finalOrder.length, 8);
  assert.equal(new Set(finalOrder).size, 8);
  assert.equal(finalOrder.slice(4).every((playerId) => tournament.mainFirstLosers.includes(playerId)), true);
  assert.equal((context.renderFinalClassification(tournament).match(/<li>/g) || []).length, 8);
});

test("declara ganador si solo pasa un jugador al cuadro principal", () => {
  const tournament = context.createTournament({ name: "Prueba", players: [
    { name: "A" }, { name: "B" }, { name: "C" }, { name: "D" },
  ], settings: { bestOf: 1, mode: "groups", groupCount: 2, groupMethod: "seed", mainQualifiers: 1 } });
  for (const match of tournament.matches) {
    match.status = "completed";
    match.sets = [[11, 5]];
    match.winnerId = match.player1Id;
    match.loserId = match.player2Id;
  }
  context.addKnockoutFromGroups(tournament);
  context.updateTournamentStatus(tournament);
  assert.equal(tournament.matches.filter((match) => match.stage === "main").length, 0);
  assert.ok(tournament.winnerId);
  assert.equal(tournament.status, "completed");
});

test("reparte las plazas sobrantes por promedio de sets ganados por partido", () => {
  const ids = ["A1", "A2", "B1", "B2", "C1", "C2"];
  const tournament = { players: ids.map((name) => ({ id: name, name, seed: null })) };
  const row = (playerId, played, setsFor) => ({
    playerId, played, setsFor, setsAgainst: 0, pointsFor: 0, pointsAgainst: 0,
  });
  const selected = context.selectMainQualifiers(tournament, [
    [row("A1", 3, 5), row("A2", 3, 4)],
    [row("B1", 2, 4), row("B2", 2, 3)],
    [row("C1", 2, 3), row("C2", 2, 2)],
  ], 4).map((player) => player.playerId);
  assert.ok(selected.includes("B2"));
  assert.ok(!selected.includes("A2"));
});

test("coloca los seeds 1 y 2 en mitades opuestas del cuadro", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 8 }, (_, index) => ({
    name: `Jugador ${index + 1}`, seed: index + 1,
  })), settings: { bestOf: 1, mode: "knockout", consolation: false } });
  const firstRound = tournament.matches.filter((match) => match.stage === "main" && match.round === 1);
  const firstSeedMatch = firstRound.find((match) => [match.player1Id, match.player2Id].includes(tournament.players[0].id));
  const secondSeedMatch = firstRound.find((match) => [match.player1Id, match.player2Id].includes(tournament.players[1].id));
  assert.notEqual(firstRound.indexOf(firstSeedMatch) < 2, firstRound.indexOf(secondSeedMatch) < 2);
});

test("avanza ganadores al siguiente cuadro y registra al campeón", () => {
  const tournament = context.createTournament({ name: "Prueba", players: [
    { name: "A" }, { name: "B" }, { name: "C" }, { name: "D" },
  ], settings: { bestOf: 1, mode: "knockout", consolation: false } });
  const firstRound = tournament.matches.filter((match) => match.stage === "main" && match.round === 1);
  const firstRoundLosers = [];
  for (const match of firstRound) {
    match.status = "completed";
    match.sets = [[11, 5]];
    match.winnerId = match.slot === 1 ? match.player2Id : match.player1Id;
    match.loserId = match.slot === 1 ? match.player1Id : match.player2Id;
    firstRoundLosers.push(match.loserId);
  }
  context.advanceBracket(tournament, "main", 1);
  const final = tournament.matches.find((match) => match.stage === "main" && match.round === 2);
  assert.ok(final);
  assert.equal(final.player1Id, firstRound[0].winnerId);
  assert.equal(final.player2Id, firstRound[1].winnerId);
  assert.ok(firstRoundLosers.includes(final.umpireId));
  final.status = "completed";
  final.sets = [[11, 8]];
  final.winnerId = final.player1Id;
  final.loserId = final.player2Id;
  context.advanceBracket(tournament, "main", 2);
  assert.equal(tournament.winnerId, final.player1Id);
});

test("solo permite editar el nivel de eliminatoria más reciente", () => {
  const tournament = { settings: { mode: "knockout" }, matches: [
    { stage: "main", round: 1, status: "completed", sets: [[11, 8]] },
    { stage: "main", round: 2, status: "pending", sets: [] },
  ] };
  assert.equal(context.canEditMatchResult(tournament, tournament.matches[0]), true);
  tournament.matches[1].status = "completed";
  tournament.matches[1].sets = [[11, 7]];
  assert.equal(context.canEditMatchResult(tournament, tournament.matches[0]), false);
  assert.equal(context.canEditMatchResult(tournament, tournament.matches[1]), true);
});

test("nombra las rondas según el tamaño del cuadro", () => {
  assert.equal(context.eliminationRoundLabel(1, 3), "Cuartos");
  assert.equal(context.eliminationRoundLabel(2, 3), "Semifinal");
  assert.equal(context.eliminationRoundLabel(3, 3), "Final");
  assert.equal(context.eliminationRoundLabel(1, 5), "1/16");
  assert.equal(context.eliminationRoundLabel(1, 6), "1/32");
});

test("crea consolación con quienes pierden su primer partido, aunque cambie la ronda", () => {
  const tournament = context.createTournament({ name: "Prueba", players: [
    { name: "A" }, { name: "B" }, { name: "C" }, { name: "D" },
  ], settings: { bestOf: 1, mode: "knockout", consolation: true } });
  const firstRound = tournament.matches.filter((match) => match.stage === "main" && match.round === 1);
  const firstLosers = [];
  tournament.mainPlayedPlayerIds = [];
  tournament.mainFirstLosers = [];
  for (const match of firstRound) {
    match.status = "completed";
    match.sets = [[11, 5]];
    match.winnerId = match.player1Id;
    match.loserId = match.player2Id;
    for (const playerId of [match.player1Id, match.player2Id]) {
      if (!tournament.mainPlayedPlayerIds.includes(playerId)) {
        tournament.mainPlayedPlayerIds.push(playerId);
        if (playerId === match.loserId) tournament.mainFirstLosers.push(playerId);
      }
    }
    context.advanceBracket(tournament, "main", 1);
    context.maybeCreateNoGroupsConsolation(tournament);
    firstLosers.push(match.loserId);
  }
  const consolation = tournament.matches.filter((match) => match.stage === "consolation");
  assert.equal(consolation.length, 1);
  assert.deepEqual(new Set([consolation[0].player1Id, consolation[0].player2Id]), new Set(firstLosers));
});

test("mantiene separados los seeds consecutivos al pasar de grupos a eliminatorias", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 8 }, (_, index) => ({
    name: `Jugador ${index + 1}`, seed: index + 1,
  })), settings: {
    bestOf: 1, mode: "groups", groupCount: 4, groupMethod: "seed", mainQualifiers: 8, consolation: false,
  } });
  for (const match of tournament.matches) {
    match.status = "completed";
    match.sets = [[11, 5]];
    match.winnerId = match.player1Id;
    match.loserId = match.player2Id;
  }
  context.addKnockoutFromGroups(tournament);
  const firstRound = tournament.matches.filter((match) => match.stage === "main" && match.round === 1);
  for (const match of firstRound) {
    const seedOne = tournament.players.find((player) => player.id === match.player1Id)?.seed;
    const seedTwo = tournament.players.find((player) => player.id === match.player2Id)?.seed;
    assert.ok(!seedOne || !seedTwo || Math.abs(seedOne - seedTwo) > 1);
  }
});

test("intercala grupos en rotación al programar una sola mesa", () => {
  const groups = [{ id: "A" }, { id: "B" }, { id: "C" }];
  const tournament = { groups, settings: { singleTable: true } };
  const matches = groups.flatMap((group, groupIndex) =>
    Array.from({ length: groupIndex === 1 ? 1 : groupIndex === 2 ? 2 : 3 }, (_, slot) => ({
      id: `${group.id}-${slot}`, groupId: group.id, slot, player1Id: `${group.id}-p1-${slot}`, player2Id: `${group.id}-p2-${slot}`,
    })));
  const order = context.orderedGroupMatches(tournament, matches).map((match) => match.groupId);
  assert.equal(JSON.stringify(order), JSON.stringify(["A", "B", "C", "A", "C", "A"]));
  assert.ok(order.every((groupId, index) => index === 0 || groupId !== order[index - 1]));
});

test("evita partidos consecutivos de un jugador dentro de cada grupo cuando es posible", () => {
  for (const size of [2, 3, 4, 5, 6, 7, 8, 9]) {
    for (const singleTable of [false, true]) {
      const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: size }, (_, index) => ({
        id: `p${index}`, name: `Jugador ${index}`,
      })), settings: { bestOf: 1, mode: "groups", groupCount: 1, groupMethod: "seed", mainQualifiers: 2, singleTable } });
      const ordered = context.orderedMatches(tournament, tournament.matches);
      const repeats = ordered.slice(1).filter((match, index) =>
        [match.player1Id, match.player2Id].some((id) => [ordered[index].player1Id, ordered[index].player2Id].includes(id)));
      const unavoidable = size === 3 || size === 4 ? 2 : 0;
      assert.equal(repeats.length, unavoidable, `${size} jugadores, una mesa: ${singleTable}`);
      assert.equal(new Set(ordered.map((match) => match.id)).size, size * (size - 1) / 2);
    }
  }
});

test("al intercalar grupos conserva el descanso dentro de cada grupo y el orden al imprimir", () => {
  const players = Array.from({ length: 10 }, (_, index) => ({ id: `p${index}`, name: `Jugador ${index}` }));
  const tournament = context.createTournament({ name: "Prueba", players, settings: {
    bestOf: 1, mode: "groups", groupCount: 2, groupMethod: "manual", mainQualifiers: 4, singleTable: true,
  }, manualGroups: Object.fromEntries(players.map((player, index) => [player.id, index < 5 ? "0" : "1"])) });
  const ordered = Array.from(context.orderedMatches(tournament, tournament.matches));
  assert.ok(ordered.every((match, index) => index === 0 || match.groupId !== ordered[index - 1].groupId));
  for (const group of tournament.groups) {
    const matches = ordered.filter((match) => match.groupId === group.id);
    assert.ok(matches.slice(1).every((match, index) =>
      ![match.player1Id, match.player2Id].some((id) => [matches[index].player1Id, matches[index].player2Id].includes(id))));
  }
  ordered[2].status = "completed";
  const pending = ordered.filter((match) => match.status === "pending").map((match) => match.id);
  const printed = context.renderPrintMatches(tournament, "group");
  assert.deepEqual([...printed.matchAll(/data-match-id="([^"]+)"/g)].map((match) => match[1]), pending);
});

test("guarda el orden manual de grupos también con una mesa y lo respeta al imprimir y recuperar", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 8 }, (_, index) => ({
    id: `p${index}`, name: `Jugador ${index}`,
  })), settings: { bestOf: 1, mode: "groups", groupCount: 2, groupMethod: "manual", mainQualifiers: 4, singleTable: true },
  manualGroups: { p0: "0", p1: "0", p2: "0", p3: "0", p4: "1", p5: "1", p6: "1", p7: "1" } });
  const original = Array.from(context.orderedMatches(tournament, tournament.matches), (match) => match.id);
  const slots = Array.from(tournament.matches, (match) => match.slot);
  assert.equal(context.moveMatch(tournament, original[0], original[2], true), true);
  const expected = [...original.slice(1, 3), original[0], ...original.slice(3)];
  const restored = JSON.parse(JSON.stringify(tournament));
  assert.deepEqual(Array.from(context.orderedMatches(restored, restored.matches), (match) => match.id), expected);
  assert.deepEqual(Array.from(tournament.matches, (match) => match.slot), slots);
  const printed = context.renderPrintMatches(restored, "group");
  assert.deepEqual([...printed.matchAll(/data-match-id="([^"]+)"/g)].map((match) => match[1]), expected);
  assert.equal(context.moveMatch(tournament, original[0], original[2], true), false);
});

test("el orden manual también prevalece sobre el descanso automático con varias mesas", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 5 }, (_, index) => ({
    id: `p${index}`, name: `Jugador ${index}`,
  })), settings: { bestOf: 1, mode: "groups", groupCount: 1, groupMethod: "seed", mainQualifiers: 2, singleTable: false } });
  const original = Array.from(context.orderedMatches(tournament, tournament.matches), (match) => match.id);
  context.moveMatch(tournament, original[0], original[2], true);
  const restored = JSON.parse(JSON.stringify(tournament));
  assert.deepEqual(Array.from(context.orderedMatches(restored, restored.matches), (match) => match.id),
    [...original.slice(1, 3), original[0], ...original.slice(3)]);
});

test("ordena cada ronda y cada liguilla por separado sin cambiar las posiciones del árbol", () => {
  const matches = [
    { id: "a", stage: "main", round: 1, slot: 1 },
    { id: "b", stage: "main", round: 1, slot: 2 },
    { id: "c", stage: "main", round: 2, slot: 1 },
    { id: "d", stage: "consolation", round: 1, slot: 1 },
    { id: "e", stage: "placement", placementPoolId: "pool1", round: 1, slot: 1 },
    { id: "f", stage: "placement", placementPoolId: "pool1", round: 1, slot: 2 },
    { id: "g", stage: "placement", placementPoolId: "pool2", round: 1, slot: 1 },
  ];
  const tournament = { settings: { singleTable: false }, matches };
  assert.equal(context.moveMatch(tournament, "a", "b", true), true);
  assert.equal(context.moveMatch(tournament, "f", "e", false), true);
  assert.deepEqual(Array.from(context.orderedMatches(tournament, matches.slice(0, 3)), (match) => match.id), ["b", "a", "c"]);
  assert.deepEqual(Array.from(context.orderedMatches(tournament, matches.slice(4, 6)), (match) => match.id), ["f", "e"]);
  for (const other of ["c", "d", "g"]) assert.throws(() => context.moveMatch(tournament, "a", other, false), /misma lista/);
  assert.equal(matches[0].slot, 1);
  assert.equal(matches[1].slot, 2);
});

test("al deshacer los cuadros conserva el orden de grupos y descarta el de los partidos eliminados", () => {
  const tournament = rankedGroupTournament(3, 8);
  const groups = context.orderedMatches(tournament, tournament.matches.filter((match) => match.stage === "group"));
  const main = context.orderedMatches(tournament, tournament.matches.filter((match) => match.stage === "main"));
  context.moveMatch(tournament, groups[0].id, groups[1].id, true);
  context.moveMatch(tournament, main[0].id, main[1].id, true);
  const groupOrder = Array.from(tournament.matchOrders.group);
  context.resetGeneratedBrackets(tournament);
  assert.deepEqual(Array.from(tournament.matchOrders.group), groupOrder);
  assert.equal(tournament.matchOrders["main:1"], undefined);
  assert.deepEqual(Array.from(context.orderedMatches(tournament, tournament.matches), (match) => match.id), groupOrder);
});

test("permite elegir solo árbitros que no juegan y conserva la elección en la copia", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 4 }, (_, index) => ({
    id: `p${index}`, name: `Jugador ${index}`, seed: index + 1,
  })), settings: { bestOf: 1, mode: "knockout", consolation: false } });
  const match = tournament.matches[0];
  const eligible = tournament.players.filter((player) => ![match.player1Id, match.player2Id].includes(player.id));
  assert.throws(() => context.setMatchUmpire(tournament, match.id, match.player1Id), /no dispute/);
  assert.throws(() => context.setMatchUmpire(tournament, match.id, "desconocido"), /no dispute/);
  context.setMatchUmpire(tournament, match.id, eligible[0].id);
  assert.equal(JSON.parse(JSON.stringify(tournament)).matches[0].umpireId, eligible[0].id);
  context.state.editingUmpire = match.id;
  const html = context.matchCard(tournament, match, null, false);
  assert.match(html, /Guardar árbitro/);
  assert.ok(html.includes(`value="${eligible[0].id}" selected`));
  assert.ok(!html.includes(`value="${match.player1Id}"`));
  assert.ok(!html.includes(`value="${match.player2Id}"`));
  context.state.editingUmpire = null;
});

test("equilibra árbitros en grupos de distintos tamaños sin asignarlos a sus propios partidos", () => {
  for (const sizes of [[3], [4], [5], [6], [3, 6], [2, 5]]) {
    const players = Array.from({ length: sizes.reduce((sum, size) => sum + size, 0) }, (_, index) => ({
      id: `p${index}`, name: `Jugador ${index}`,
    }));
    let index = 0;
    const manualGroups = {};
    sizes.forEach((size, group) => {
      for (let count = 0; count < size; count++) manualGroups[players[index++].id] = String(group);
    });
    const tournament = context.createTournament({ name: "Prueba", players, settings: {
      bestOf: 1, mode: "groups", groupCount: sizes.length, groupMethod: "manual", mainQualifiers: 2,
    }, manualGroups });
    const counts = new Map(players.map((player) => [player.id, 0]));
    for (const match of tournament.matches) {
      assert.ok(counts.has(match.umpireId));
      assert.ok(![match.player1Id, match.player2Id].includes(match.umpireId));
      counts.set(match.umpireId, counts.get(match.umpireId) + 1);
    }
    assert.ok(Math.max(...counts.values()) - Math.min(...counts.values()) <= 1, `grupos: ${sizes}`);
  }
});

test("reequilibra asignaciones nuevas cuando una elección previa impide un reparto justo", () => {
  const players = ["a", "b", "c", "d"].map((id) => ({ id }));
  const matches = [
    { player1Id: "b", player2Id: "d" },
    { player1Id: "c", player2Id: "d" },
    { player1Id: "c", player2Id: "d" },
  ];
  context.assignUmpires({ players, matches: [] }, matches, () => ["a", "b", "c", "d"]);
  assert.equal(matches[0].umpireId, "c");
  assert.equal(new Set(matches.map((match) => match.umpireId)).size, 3);
});

test("tiene en cuenta los árbitros guardados al generar una nueva ronda sin modificarlos", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 8 }, (_, index) => ({
    id: `p${index}`, name: `Jugador ${index}`, seed: index + 1,
  })), settings: { bestOf: 1, mode: "knockout", consolation: false } });
  const firstRound = tournament.matches.slice();
  for (const match of firstRound) {
    if (![match.player1Id, match.player2Id].includes("p0")) context.setMatchUmpire(tournament, match.id, "p0");
    Object.assign(match, { status: "completed", sets: [[11, 5]], winnerId: match.player1Id, loserId: match.player2Id });
  }
  const saved = firstRound.map((match) => match.umpireId);
  context.advanceBracket(tournament, "main", 1);
  const next = tournament.matches.filter((match) => match.round === 2);
  assert.deepEqual(firstRound.map((match) => match.umpireId), saved);
  assert.equal(next.length, 2);
  for (const match of next) {
    assert.ok(![match.player1Id, match.player2Id].includes(match.umpireId));
    assert.notEqual(match.umpireId, "p0");
  }
});

test("al intercambiar jugadores conserva el árbitro elegido salvo que pase a jugar el partido", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 8 }, (_, index) => ({
    id: `p${index}`, name: `Jugador ${index}`, seed: index + 1,
  })), settings: { bestOf: 1, mode: "knockout", consolation: false } });
  const matches = tournament.matches.filter((match) => match.stage === "main").sort((a, b) => a.slot - b.slot);
  const umpire = matches[2].player1Id;
  context.setMatchUmpire(tournament, matches[0].id, umpire);
  context.swapBracketPlayers(tournament, "main", 0, 2);
  assert.equal(matches[0].umpireId, umpire);
  context.swapBracketPlayers(tournament, "main", 0, 4);
  assert.ok([matches[0].player1Id, matches[0].player2Id].includes(umpire));
  assert.ok(![matches[0].player1Id, matches[0].player2Id].includes(matches[0].umpireId));
});

test("no asigna como árbitro a un jugador del partido cuando faltan candidatos en su grupo", () => {
  const tournament = context.createTournament({ name: "Prueba", players: Array.from({ length: 4 }, (_, index) => ({
    id: `p${index}`, name: `Jugador ${index}`,
  })), settings: { bestOf: 1, mode: "groups", groupCount: 2, groupMethod: "manual", mainQualifiers: 2 },
  manualGroups: { p0: "0", p1: "0", p2: "1", p3: "1" } });
  for (const match of tournament.matches) {
    assert.ok(match.umpireId);
    assert.ok(![match.player1Id, match.player2Id].includes(match.umpireId));
  }
  const knockout = context.createTournament({ name: "Dos jugadores", players: [{ name: "A" }, { name: "B" }],
    settings: { bestOf: 1, mode: "knockout", consolation: false } });
  assert.equal(knockout.matches[0].umpireId, null);
  assert.match(context.matchCard(knockout, knockout.matches[0], null, false), /disabled title="No hay jugadores disponibles"/);
});

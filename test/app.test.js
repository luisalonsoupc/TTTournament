const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
const functions = source.slice(source.indexOf("function playerById"), source.indexOf("function renderHome"));
const context = { crypto: { randomUUID: () => `test-${Math.random()}` }, id: () => `test-${Math.random()}`, Math, Set, Map, Date };
vm.createContext(context);
vm.runInContext(`${functions}; this.createTournament=createTournament; this.standings=standings; this.setWinner=setWinner; this.addKnockoutFromGroups=addKnockoutFromGroups; this.advanceBracket=advanceBracket; this.maybeCreateNoGroupsConsolation=maybeCreateNoGroupsConsolation; this.makeRoundMatches=makeRoundMatches;`, context);

test("distribuye seeds consecutivos en grupos diferentes", () => {
  const players = Array.from({ length: 8 }, (_, index) => ({ name: `Jugador ${index + 1}`, seed: index + 1 }));
  const tournament = context.createTournament({ name: "Prueba", players, settings: {
    bestOf: 3, mode: "groups", groupCount: 4, groupMethod: "seed", mainQualifiers: 1, consolationQualifiers: 0,
  } });
  const groups = tournament.groups.map((group) => group.playerIds.map((playerId) => tournament.players.find((player) => player.id === playerId).seed));
  assert.equal(JSON.stringify(groups), JSON.stringify([[1, 5], [2, 6], [3, 7], [4, 8]]));
});

test("calcula standings con dos puntos por victoria y uno por derrota", () => {
  const tournament = context.createTournament({ name: "Prueba", players: [{ name: "A" }, { name: "B" }, { name: "C" }], settings: {
    bestOf: 1, mode: "groups", groupCount: 1, groupMethod: "seed", mainQualifiers: 1, consolationQualifiers: 0,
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
  ], settings: { bestOf: 1, mode: "groups", groupCount: 2, groupMethod: "manual", mainQualifiers: 1, consolationQualifiers: 0 },
  manualGroups: { p1: "0", p2: "1", p3: "1", p4: "0" } });
  assert.equal(JSON.stringify(tournament.groups.map((group) => group.playerIds)), JSON.stringify([["p1", "p4"], ["p2", "p3"]]));
});

test("genera cuadros principal y de consolación al acabar los grupos", () => {
  const tournament = context.createTournament({ name: "Prueba", players: [
    { name: "A" }, { name: "B" }, { name: "C" }, { name: "D" },
  ], settings: { bestOf: 1, mode: "groups", groupCount: 2, groupMethod: "seed", mainQualifiers: 1, consolation: true, consolationQualifiers: 1 } });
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
    match.winnerId = match.player1Id;
    match.loserId = match.player2Id;
    firstRoundLosers.push(match.loserId);
  }
  context.advanceBracket(tournament, "main", 1);
  const final = tournament.matches.find((match) => match.stage === "main" && match.round === 2);
  assert.ok(final);
  assert.ok(firstRoundLosers.includes(final.umpireId));
  final.status = "completed";
  final.sets = [[11, 8]];
  final.winnerId = final.player1Id;
  final.loserId = final.player2Id;
  context.advanceBracket(tournament, "main", 2);
  assert.equal(tournament.winnerId, final.player1Id);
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
    bestOf: 1, mode: "groups", groupCount: 4, groupMethod: "seed", mainQualifiers: 2, consolation: false, consolationQualifiers: 0,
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

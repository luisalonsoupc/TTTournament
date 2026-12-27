const app = document.querySelector("#app");
const homeButton = document.querySelector("#homeButton");
const toastElement = document.querySelector("#toast");
const state = { tournament: null, tab: "groups", editingMatch: null, editingUmpire: null, printOrientation: "landscape", bracketViews: { main: "list", consolation: "list" } };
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

function validateBackup(backup) {
  if (!backup || backup.format !== "tt-minitorneo-backup" || ![1, 2].includes(backup.version) || !backup.tournament) {
    throw new Error("El archivo no es una copia de seguridad compatible de Minitorneo.");
  }
  const tournament = backup.tournament;
  if (typeof tournament.name !== "string" || !tournament.name.trim() ||
    !Array.isArray(tournament.players) || tournament.players.length < 2 || tournament.players.length > 128 ||
    !Array.isArray(tournament.groups) || !Array.isArray(tournament.matches) ||
    !tournament.settings || ![1, 3, 5].includes(Number(tournament.settings.bestOf)) ||
    !["groups", "knockout"].includes(tournament.settings.mode)) {
    throw new Error("La copia no contiene la estructura de un torneo válido.");
  }
  if (tournament.players.some((player) => !player || typeof player !== "object") ||
    tournament.groups.some((group) => !group || typeof group !== "object") ||
    tournament.matches.some((match) => !match || typeof match !== "object")) {
    throw new Error("La copia contiene datos incompletos.");
  }
  const playerIds = new Set(tournament.players.map((player) => player.id));
  if (playerIds.size !== tournament.players.length || tournament.players.some((player) =>
    typeof player.id !== "string" || !player.id || typeof player.name !== "string" || !player.name.trim())) {
    throw new Error("La copia contiene jugadores no válidos.");
  }
  const groupIds = new Set(tournament.groups.map((group) => group.id));
  if (groupIds.size !== tournament.groups.length || tournament.groups.some((group) =>
    typeof group.id !== "string" || !Array.isArray(group.playerIds) ||
    group.playerIds.some((playerId) => !playerIds.has(playerId)))) {
    throw new Error("La copia contiene grupos no válidos.");
  }
  const matchIds = new Set();
  for (const match of tournament.matches) {
    if (typeof match.id !== "string" || matchIds.has(match.id) ||
      !["group", "main", "consolation", "placement"].includes(match.stage) ||
      !["pending", "completed"].includes(match.status) ||
      (match.player1Id && !playerIds.has(match.player1Id)) || (match.player2Id && !playerIds.has(match.player2Id)) ||
      (match.winnerId && !playerIds.has(match.winnerId)) || (match.loserId && !playerIds.has(match.loserId)) ||
      (match.stage === "group" && !groupIds.has(match.groupId)) ||
      (match.stage === "placement" && !["main", "consolation"].includes(match.placementFor)) ||
      !Array.isArray(match.sets) || match.sets.some((set) => !Array.isArray(set) || set.length !== 2 ||
        set.some((points) => !Number.isInteger(points) || points < 0))) {
      throw new Error("La copia contiene partidos no válidos.");
    }
    matchIds.add(match.id);
  }
  if (tournament.settings.mode === "groups" && !tournament.groups.length) {
    throw new Error("La copia no contiene los grupos del torneo.");
  }
  return migrateLegacyTournament(tournament);
}

function migrateLegacyTournament(tournament) {
  if (tournament.settings.mode === "groups"&&Object.prototype.hasOwnProperty.call(tournament.settings,"consolationQualifiers")) {
    const perGroup=Number(tournament.settings.mainQualifiers)||1;
    tournament.settings.mainQualifiers=Math.min(tournament.players.length,perGroup*tournament.groups.length);
    delete tournament.settings.consolationQualifiers;
  }
  return tournament;
}

async function saveTournamentBackup(tournament) {
  const backup = {
    format: "tt-minitorneo-backup",
    version: 2,
    savedAt: new Date().toISOString(),
    tournament,
  };
  const safeName = tournament.name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-|-$/g, "") || "minitorneo";
  const fileName = `${safeName}.ttminitorneo.json`;
  const contents = JSON.stringify(backup, null, 2);
  if (typeof window.showSaveFilePicker === "function") {
    const handle = await window.showSaveFilePicker({
      suggestedName: fileName,
      types: [{ description: "Copia de torneo", accept: { "application/json": [".json"] } }],
    });
    await writeBackupFile(handle, contents);
    return true;
  }
  if (typeof window.showDirectoryPicker === "function") {
    const directory = await window.showDirectoryPicker({ mode: "readwrite" });
    let handle;
    let existing=true;
    try { handle = await directory.getFileHandle(fileName); }
    catch(error) {
      if(error.name!=="NotFoundError")throw error;
      existing=false;
      handle = await directory.getFileHandle(fileName, { create: true });
    }
    if(existing&&!window.confirm(`Ya existe ${fileName} en esa carpeta. ¿Quieres reemplazarlo?`))return false;
    await writeBackupFile(handle, contents);
    return true;
  }
  const blob = new Blob([contents], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

async function writeBackupFile(handle, contents) {
  const writable = await handle.createWritable();
  await writable.write(contents);
  await writable.close();
}

async function restoreTournamentBackup(file) {
  if (file.size > 10_000_000) throw new Error("El archivo supera el tamaño máximo de 10 MB.");
  let backup;
  try { backup = JSON.parse(await file.text()); }
  catch { throw new Error("El archivo no contiene un JSON válido."); }
  const tournament = validateBackup(backup);
  const restored = await api("/api/tournaments", {
    method: "POST",
    body: JSON.stringify(tournament),
  });
  if (await openTournament(restored.id) === false) {
    throw new Error("La copia se recuperó, pero no se pudo abrir. Actualiza la lista de torneos.");
  }
  toast("Torneo recuperado desde la copia de seguridad.");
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
  const matches = tournament.matches.filter((match) =>
    (group.placementPoolId
      ? match.stage === "placement" && match.placementPoolId === group.placementPoolId
      : match.stage === "group" && match.groupId === group.id) && match.winnerId);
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

function assignUmpires(tournament, matches, preferredPlayers = () => []) {
  const players = tournament.players.map((player) => player.id);
  const counts = new Map(players.map((playerId) => [playerId, 0]));
  const batch = new Set(matches);
  for (const match of tournament.matches) {
    if (!batch.has(match) && counts.has(match.umpireId)) counts.set(match.umpireId, counts.get(match.umpireId) + 1);
  }
  const assigned = new Map(players.map((playerId) => [playerId, new Set()]));
  const choices = matches.map((match) => {
    if (match.bye || !match.player1Id || !match.player2Id) return [];
    const available = players.filter((playerId) => playerId !== match.player1Id && playerId !== match.player2Id);
    const availableSet = new Set(available);
    const preferred = [...new Set(preferredPlayers(match))].filter((playerId) => availableSet.has(playerId));
    const preferredSet = new Set(preferred);
    return [...preferred, ...available.filter((playerId) => !preferredSet.has(playerId))];
  });
  matches.forEach((match, index) => {
    const eligible = choices[index];
    if (!eligible.length) {
      match.umpireId = null;
      return;
    }
    let best = eligible.reduce((one, two) => counts.get(two) < counts.get(one) ? two : one);
    const minimum = Math.min(...counts.values());
    // Reassign only matches in this batch along a path to a less-used umpire.
    const parents = new Map(eligible.map((playerId) => [playerId, null]));
    const queue = [...eligible];
    for (let head = 0; head < queue.length && counts.get(best) > minimum; head++) {
      const current = queue[head];
      for (const previousIndex of assigned.get(current)) {
        for (const alternative of choices[previousIndex]) {
          if (parents.has(alternative)) continue;
          parents.set(alternative, { playerId: current, matchIndex: previousIndex });
          queue.push(alternative);
          if (counts.get(alternative) < counts.get(best)) best = alternative;
          if (counts.get(best) === minimum) break;
        }
        if (counts.get(best) === minimum) break;
      }
    }
    const endpoint = best;
    while (parents.get(best)) {
      const previous = parents.get(best);
      matches[previous.matchIndex].umpireId = best;
      assigned.get(previous.playerId).delete(previous.matchIndex);
      assigned.get(best).add(previous.matchIndex);
      best = previous.playerId;
    }
    match.umpireId = best;
    assigned.get(best).add(index);
    counts.set(endpoint, counts.get(endpoint) + 1);
  });
}

function makeRoundMatches(entries, stage, round, playerSlots = null) {
  const size = 2 ** Math.ceil(Math.log2(Math.max(2, entries.length)));
  const seedOrder = seedSlotOrder(size);
  const ordered = [...entries];
  const slots = Array(size).fill(null);
  if (playerSlots) playerSlots.slice(0, size).forEach((playerId, index) => { slots[index] = playerId; });
  else ordered.forEach((entry, index) => {
    if (index < size) slots[seedOrder[index] - 1] = entry.playerId;
  });
  const matches = [];
  for (let i = 0; i < size; i += 2) {
    const one = slots[i]; const two = slots[i + 1];
    if (!one && !two) continue;
    const match = {
      id: id(), stage, round, slot: i / 2 + 1, player1Id: one, player2Id: two,
      sets: [], winnerId: one && two ? null : one || two, loserId: null, status: one && two ? "pending" : "bye", bye: !one || !two, umpireId: null,
    };
    if (match.status === "bye") match.status = "completed";
    matches.push(match);
  }
  return matches;
}

function seedSlotOrder(size) {
  const order=[1,2];
  while(order.length<size) {
    const total=order.length*2+1;
    const next=[];
    for(const seed of order)next.push(seed,total-seed);
    order.splice(0,order.length,...next);
  }
  return order;
}

function groupAwareBracketSlots(tournament, entries, stage) {
  if (entries.every((entry) => Number.isInteger(entry.place))) {
    return rankedGroupBracketSlots(tournament, entries);
  }
  const size = 2 ** Math.ceil(Math.log2(Math.max(2, entries.length)));
  const sourceGroups = new Map();
  for (const group of tournament.groups) {
    for (const playerId of group.playerIds) sourceGroups.set(playerId, group);
  }
  const groups = new Map();
  let completeGroupData=true;
  entries.forEach((entry, index) => {
    const group = sourceGroups.get(entry.playerId);
    if (!group) {
      completeGroupData=false;
      return;
    }
    if (!groups.has(group.id)) groups.set(group.id, { group, entries: [] });
    groups.get(group.id).entries.push({ ...entry, originalIndex: index });
  });
  const groupCountsFeasible=completeGroupData&&[...groups.values()].every(({entries:groupEntries})=>groupEntries.length<=size/2);
  const compareSeed = (one, two) => {
    const seedOne = playerById(tournament, one.playerId).seed || Infinity;
    const seedTwo = playerById(tournament, two.playerId).seed || Infinity;
    return seedOne - seedTwo || one.originalIndex - two.originalIndex;
  };
  const seedOrder=seedSlotOrder(size);
  const preferredSlots=new Map([...entries].sort(compareSeed).map((entry,index)=>
    [entry.playerId,seedOrder[index]-1]));
  function distribute(items, capacity, start) {
    if (capacity === 1) {
      if (items.length > 1) return null;
      return [items[0]?.playerId || null];
    }
    const left=[];
    const right=[];
    const splitGroups = new Map();
    for (const item of items) {
      const group = sourceGroups.get(item.playerId);
      if (!splitGroups.has(group.id)) splitGroups.set(group.id, { group, entries: [] });
      splitGroups.get(group.id).entries.push(item);
    }
    const orderedGroups = [...splitGroups.values()].sort((one, two) =>
      compareSeed(one.entries[0], two.entries[0]) || one.group.name.localeCompare(two.group.name));
    for (const { entries: groupEntries } of orderedGroups) {
      groupEntries.sort(compareSeed);
      const alternating = [[], []];
      groupEntries.forEach((entry, index) => alternating[index % 2].push(entry));
      const half = capacity / 2;
      const candidates = [
        { left: alternating[0], right: alternating[1] },
        { left: alternating[1], right: alternating[0] },
      ].filter((candidate)=>left.length+candidate.left.length<=half&&right.length+candidate.right.length<=half)
        .map((candidate)=>{
          const matchesPreference=(candidate.left.filter((entry)=>{
            const slot=preferredSlots.get(entry.playerId);
            return slot>=start&&slot<start+half;
          }).length+candidate.right.filter((entry)=>{
            const slot=preferredSlots.get(entry.playerId);
            return slot<start||slot>=start+half;
          }).length);
          return {...candidate,score:matchesPreference*100-Math.abs(
            left.length+candidate.left.length-right.length-candidate.right.length)};
        }).sort((one,two)=>two.score-one.score);
      if(!candidates.length)return null;
      left.push(...candidates[0].left);
      right.push(...candidates[0].right);
    }
    const half = capacity / 2;
    if (left.length > half || right.length > half) return null;
    const leftSlots=distribute(left,half,start);
    const rightSlots=distribute(right,half,start+half);
    return leftSlots&&rightSlots?[...leftSlots,...rightSlots]:null;
  }
  const groupOf=(playerId)=>sourceGroups.get(playerId)?.id;
  const groupConflictCount=(slots)=>Array.from({length:size/2},(_,index)=>{
    const one=slots[index*2],two=slots[index*2+1];
    return one&&two&&groupOf(one)&&groupOf(one)===groupOf(two)?1:0;
  }).reduce((sum,value)=>sum+value,0);
  const slotsForOrder=(ordered)=>{
    const result=Array(size).fill(null);
    ordered.forEach((entry,index)=>{result[seedOrder[index]-1]=entry.playerId;});
    return result;
  };
  let slots=groupCountsFeasible?distribute([...entries].sort(compareSeed),size,0):null;
  if(!slots||groupConflictCount(slots)>0) {
    let best=slots||slotsForOrder([...entries].sort(compareSeed));
    let bestConflictCount=groupConflictCount(best);
    const attempts=groupCountsFeasible?512:64;
    for(let attempt=0;attempt<attempts&&bestConflictCount>0;attempt++) {
      const candidate=slotsForOrder(shuffle(entries));
      const conflicts=groupConflictCount(candidate);
      if(conflicts<bestConflictCount) {
        best=candidate;
        bestConflictCount=conflicts;
      }
      if(conflicts===0) {
        best=candidate;
        break;
      }
    }
    slots=best;
  }
  const adjacentSeeds=(one,two)=>{
    if(!one||!two)return false;
    const seedOne=playerById(tournament,one).seed,seedTwo=playerById(tournament,two).seed;
    return seedOne&&seedTwo&&Math.abs(seedOne-seedTwo)===1;
  };
  const matchConflict=(index)=>adjacentSeeds(slots[index],slots[index^1]);
  const groupSpreadChange=(one,two)=>{
    const playerOne=slots[one],playerTwo=slots[two];
    if(!playerOne||!playerTwo||groupOf(playerOne)===groupOf(playerTwo))return 0;
    let change=0;
    for(let index=0;index<slots.length;index++) {
      if(index===one||index===two||!slots[index])continue;
      const levelOne=Math.ceil(Math.log2((one^index)+1));
      const levelTwo=Math.ceil(Math.log2((two^index)+1));
      if(groupOf(playerOne)===groupOf(slots[index]))change-=levelOne*2;
      if(groupOf(playerTwo)===groupOf(slots[index]))change-=levelTwo*2;
      if(groupOf(playerTwo)===groupOf(slots[index]))change+=levelOne*2;
      if(groupOf(playerOne)===groupOf(slots[index]))change+=levelTwo*2;
    }
    return change;
  };
  const seedCostChange=(one,two)=>{
    const playerOne=slots[one],playerTwo=slots[two];
    if(!playerOne||!playerTwo)return 0;
    return Math.abs(one-preferredSlots.get(playerTwo))+Math.abs(two-preferredSlots.get(playerOne))-
      Math.abs(one-preferredSlots.get(playerOne))-Math.abs(two-preferredSlots.get(playerTwo));
  };
  const conflictCount=()=>Array.from({length:size/2},(_,match)=>matchConflict(match*2)?1:0).reduce((sum,value)=>sum+value,0);
  let conflicts=conflictCount();
  while(conflicts) {
    let best=null;
    for(let one=0;one<size;one++) {
      for(let two=one+1;two<size;two++) {
        if(Math.floor(one/2)===Math.floor(two/2)||!slots[one]||!slots[two])continue;
        const firstMatch=one&~1,secondMatch=two&~1;
        const oldConflicts=Number(matchConflict(firstMatch))+Number(matchConflict(secondMatch));
        if(!oldConflicts)continue;
        const spreadChange=groupSpreadChange(one,two);
        const seedChange=seedCostChange(one,two);
        [slots[one],slots[two]]=[slots[two],slots[one]];
        const sameGroup=groupOf(slots[firstMatch])&&groupOf(slots[firstMatch])===groupOf(slots[firstMatch+1])||
          groupOf(slots[secondMatch])&&groupOf(slots[secondMatch])===groupOf(slots[secondMatch+1]);
        const newConflicts=Number(matchConflict(firstMatch))+Number(matchConflict(secondMatch));
        [slots[one],slots[two]]=[slots[two],slots[one]];
        const totalAfter=conflicts-oldConflicts+newConflicts;
        if(sameGroup||totalAfter>=conflicts)continue;
        if(!best||totalAfter<best.totalAfter||
          totalAfter===best.totalAfter&&(spreadChange>best.spreadChange||
            spreadChange===best.spreadChange&&seedChange<best.seedChange)) {
          best={one,two,totalAfter,spreadChange,seedChange};
        }
      }
    }
    if(!best)break;
    [slots[best.one],slots[best.two]]=[slots[best.two],slots[best.one]];
    conflicts=best.totalAfter;
  }
  return slots;
}

function rankedGroupBracketSlots(tournament, entries) {
  const size = 2 ** Math.ceil(Math.log2(Math.max(2, entries.length)));
  const byeCount = size - entries.length;
  const byes = entries.slice(0, byeCount);
  const playing = entries.slice(byeCount);
  const half = playing.length / 2;
  const stronger = playing.slice(0, half);
  const weaker = shuffle(playing.slice(half));
  const groupOf = new Map(tournament.groups.flatMap((group) => group.playerIds.map((playerId) => [playerId, group.id])));
  const maxPlace = Math.max(...entries.map((entry) => entry.place));
  const minPlace = Math.min(...entries.map((entry) => entry.place));
  const conflictCost = (maxPlace - minPlace + 1) * 1000 * half + half + 1;
  const cost = stronger.map((one) => weaker.map((two) => {
    const sameGroup = groupOf.get(one.playerId) === groupOf.get(two.playerId);
    const seedOne = playerById(tournament, one.playerId).seed;
    const seedTwo = playerById(tournament, two.playerId).seed;
    return (sameGroup ? conflictCost : 0) +
      Math.abs(one.place + two.place - minPlace - maxPlace) * 1000 +
      (seedOne && seedTwo && Math.abs(seedOne - seedTwo) === 1 ? 1 : 0);
  }));
  // Minimum-cost bipartite assignment: rank halves maximize total ranking distance.
  const u = Array(half + 1).fill(0), v = Array(half + 1).fill(0);
  const assigned = Array(half + 1).fill(0), previous = Array(half + 1).fill(0);
  for (let row = 1; row <= half; row++) {
    assigned[0] = row;
    let column = 0;
    const min = Array(half + 1).fill(Infinity), used = Array(half + 1).fill(false);
    do {
      used[column] = true;
      const current = assigned[column];
      let delta = Infinity, next = 0;
      for (let candidate = 1; candidate <= half; candidate++) {
        if (used[candidate]) continue;
        const value = cost[current - 1][candidate - 1] - u[current] - v[candidate];
        if (value < min[candidate]) { min[candidate] = value; previous[candidate] = column; }
        if (min[candidate] < delta) { delta = min[candidate]; next = candidate; }
      }
      for (let candidate = 0; candidate <= half; candidate++) {
        if (used[candidate]) { u[assigned[candidate]] += delta; v[candidate] -= delta; }
        else min[candidate] -= delta;
      }
      column = next;
    } while (assigned[column]);
    do {
      const next = previous[column];
      assigned[column] = assigned[next];
      column = next;
    } while (column);
  }
  const opponents = Array(half);
  for (let column = 1; column <= half; column++) opponents[assigned[column] - 1] = weaker[column - 1].playerId;
  const slots = Array(size).fill(null);
  const order = seedSlotOrder(size);
  [...byes, ...stronger].forEach((entry, index) => {
    const slot = order[index] - 1;
    slots[slot] = entry.playerId;
    if (index >= byeCount) slots[slot ^ 1] = opponents[index - byeCount];
  });
  const protectedMatches = new Set(order.slice(0, 2).map((slot) => Math.floor((slot - 1) / 2)));
  for (;;) {
    let best = null, bestChange = 0;
    for (let one = 0; one < size / 2; one++) {
      if (protectedMatches.has(one)) continue;
      for (let two = one + 1; two < size / 2; two++) {
        if (protectedMatches.has(two)) continue;
        let change = 0;
        for (const [from, to] of [[one * 2, two * 2], [one * 2 + 1, two * 2 + 1], [two * 2, one * 2], [two * 2 + 1, one * 2 + 1]]) {
          if (!slots[from]) continue;
          for (let index = 0; index < size; index++) {
            if (Math.floor(index / 2) === one || Math.floor(index / 2) === two || !slots[index] ||
              groupOf.get(slots[from]) !== groupOf.get(slots[index])) continue;
            change += Math.ceil(Math.log2((to ^ index) + 1)) - Math.ceil(Math.log2((from ^ index) + 1));
          }
        }
        if (change > bestChange) { best = [one, two]; bestChange = change; }
      }
    }
    if (!best) break;
    for (let side = 0; side < 2; side++) [slots[best[0] * 2 + side], slots[best[1] * 2 + side]] = [slots[best[1] * 2 + side], slots[best[0] * 2 + side]];
  }
  return slots;
}

function seedSort(tournament, playerIds) {
  const seeded = playerIds.filter((playerId) => playerById(tournament, playerId).seed)
    .sort((a, b) => playerById(tournament, a).seed - playerById(tournament, b).seed);
  return [...seeded, ...shuffle(playerIds.filter((playerId) => !playerById(tournament, playerId).seed))];
}

function createTournament(data) {
  const players = data.players.map((player) => ({
    id: player.id || id(), name: player.name.trim(), seed: player.seed ? Number(player.seed) : null,
  }));
  const settings = { ...data.settings, bestOf: Number(data.settings.bestOf), groupCount: Number(data.settings.groupCount || 0),
    mainQualifiers: Number(data.settings.mainQualifiers || 0) };
  const tournament = { name: data.name.trim(), players, settings, groups: [], matches: [], placementPools: [], placementGeneratedFor: [], createdAt: new Date().toISOString() };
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
          tournament.matches.push({
            id: id(), stage: "group", groupId: group.id, round: 1, slot: tournament.matches.length + 1,
            player1Id: group.playerIds[i], player2Id: group.playerIds[j], sets: [], winnerId: null, loserId: null,
            umpireId: null, status: "pending",
          });
        }
      }
    }
    const groupPlayers = new Map(groups.map((group) => [group.id, group.playerIds]));
    assignUmpires(tournament, tournament.matches, (match) => groupPlayers.get(match.groupId));
  } else {
    const entries = [...players.filter((player) => player.seed).sort((a,b)=>a.seed-b.seed), ...shuffle(players.filter((player) => !player.seed))]
      .map((player) => ({ playerId: player.id }));
    const matches = makeRoundMatches(entries, "main", 1);
    assignUmpires(tournament, matches, () => entries.map((entry) => entry.playerId));
    tournament.matches.push(...matches);
  }
  return tournament;
}

function allGroupMatchesComplete(tournament) {
  return tournament.matches.filter((match) => match.stage === "group").every((match) => match.status === "completed");
}

function selectMainQualifiers(tournament, groupRankings, count) {
  const selected = [];
  const selectedIds = new Set();
  const availableCount = new Set(groupRankings.flat().map((row) => row.playerId)).size;
  const targetCount = Math.min(Math.max(0, Math.floor(Number(count) || 0)), availableCount);
  for (let place = 0; selected.length < targetCount; place++) {
    const candidates = groupRankings.map((rows) => rows[place]).filter((row) => row && !selectedIds.has(row.playerId));
    if (!candidates.length) break;
    candidates.sort((a, b) => {
      const average = (row, value) => row[value] / Math.max(1, row.played);
      return average(b, "setsFor") - average(a, "setsFor") ||
        average(b, "setsFor") - average(b, "setsAgainst") - average(a, "setsFor") + average(a, "setsAgainst") ||
        average(b, "pointsFor") - average(b, "pointsAgainst") - average(a, "pointsFor") + average(a, "pointsAgainst") ||
        (playerById(tournament, a.playerId).seed || Infinity) - (playerById(tournament, b.playerId).seed || Infinity) ||
        playerName(tournament, a.playerId).localeCompare(playerName(tournament, b.playerId));
    });
    for (const candidate of candidates.slice(0, targetCount - selected.length)) {
      selected.push(candidate);
      selectedIds.add(candidate.playerId);
    }
  }
  return selected;
}

function addKnockoutFromGroups(tournament) {
  if (tournament.settings.mode !== "groups" || tournament.mainGenerated || !allGroupMatchesComplete(tournament)) return;
  const groupRankings = tournament.groups.map((group) => standings(tournament, group));
  const mainRows = selectMainQualifiers(tournament, groupRankings, tournament.settings.mainQualifiers);
  const mainIds = new Set(mainRows.map((row) => row.playerId));
  const places = new Map(groupRankings.flatMap((rows) => rows.map((row, index) => [row.playerId, index + 1])));
  const rankedRows = selectMainQualifiers(tournament, groupRankings, tournament.players.length);
  const toEntry = (row) => ({ playerId: row.playerId, place: places.get(row.playerId) });
  const mainEntries = mainRows.map(toEntry);
  const consolationEntries = rankedRows.filter((row) => !mainIds.has(row.playerId)).map(toEntry);
  const mainSlots = mainEntries.length > 1 ? groupAwareBracketSlots(tournament, mainEntries, "Open A") : null;
  const consolationSlots = tournament.settings.consolation && consolationEntries.length
    ? groupAwareBracketSlots(tournament, consolationEntries, "Open B") : null;
  const mainMatches = mainEntries.length > 1 ? makeRoundMatches(mainEntries, "main", 1, mainSlots) : [];
  const consolationMatches = consolationSlots
    ? makeRoundMatches(consolationEntries, "consolation", 1, consolationSlots) : [];
  assignUmpires(tournament, [...mainMatches, ...consolationMatches], (match) =>
    (match.stage === "main" ? mainEntries : consolationEntries).map((entry) => entry.playerId));
  if (mainEntries.length === 1) tournament.winnerId=mainEntries[0].playerId;
  tournament.matches.push(...mainMatches, ...consolationMatches);
  updateDrawWarnings(tournament);
  tournament.consolationGenerated=true;
  tournament.mainGenerated = true;
  generatePlacementMatches(tournament, "main");
  if(tournament.settings.consolation)generatePlacementMatches(tournament, "consolation");
  return tournament.drawWarnings;
}

function updateDrawWarnings(tournament, manuallyEdited=false) {
  const drawWarnings=[];
  for(const stage of ["main","consolation"]) {
    const matches=tournament.matches.filter((match)=>match.stage===stage&&match.round===1);
    const conflictingGroups=new Set(matches.filter((match)=>match.player1Id&&match.player2Id)
      .map((match)=>{
        const one=tournament.groups.find((group)=>group.playerIds.includes(match.player1Id));
        const two=tournament.groups.find((group)=>group.playerIds.includes(match.player2Id));
        return one&&two&&one.id===two.id?one.name:null;
      }).filter(Boolean));
    if(conflictingGroups.size) {
      const label=stage==="main"?"Open A":"Open B";
      const groups=[...conflictingGroups].join(", ");
      drawWarnings.push(manuallyEdited
        ?`${label}: hay un cruce en primera eliminatoria entre jugadores de ${groups}.`
        :`${label}: no fue posible evitar un cruce en primera eliminatoria entre jugadores de ${groups}; el cuadro se generó igualmente.`);
    }
  }
  tournament.drawWarnings=drawWarnings;
}

function canEditBracketPlayers(tournament, stage) {
  return ["main","consolation"].includes(stage) &&
    !tournament.matches.some((match)=>match.stage!=="group"&&match.sets.length) &&
    tournament.matches.filter((match)=>match.stage===stage&&match.round===1).length > 1;
}

function swapBracketPlayers(tournament, stage, firstIndex, secondIndex) {
  if(!canEditBracketPlayers(tournament,stage)) throw new Error("Ya no se pueden modificar los enfrentamientos.");
  const matches=tournament.matches.filter((match)=>match.stage===stage&&match.round===1).sort((a,b)=>a.slot-b.slot);
  const slots=matches.flatMap((match)=>[{match,key:"player1Id"},{match,key:"player2Id"}]);
  if(!Number.isInteger(firstIndex)||!Number.isInteger(secondIndex)||!slots[firstIndex]||!slots[secondIndex]||firstIndex===secondIndex) {
    throw new Error("Selecciona dos plazas diferentes del cuadro.");
  }
  const first=slots[firstIndex],second=slots[secondIndex];
  const one=first.match[first.key],two=second.match[second.key];
  if(first.match!==second.match&&(!one||!two)) {
    const losing=one?first:second;
    const otherKey=losing.key==="player1Id"?"player2Id":"player1Id";
    if(!losing.match[otherKey]) throw new Error("No se pueden dejar dos BYEs en el mismo partido.");
  }
  first.match[first.key]=two;
  second.match[second.key]=one;
  const entrants=slots.map(({match,key})=>match[key]).filter(Boolean);
  const needsUmpire=[];
  for(const match of new Set([first.match,second.match])) {
    match.bye=!match.player1Id||!match.player2Id;
    match.status=match.bye?"completed":"pending";
    match.winnerId=match.bye?match.player1Id||match.player2Id:null;
    match.loserId=null;
    if(match.bye)match.umpireId=null;
    else if(!match.umpireId||match.umpireId===match.player1Id||match.umpireId===match.player2Id) {
      match.umpireId=null;
      needsUmpire.push(match);
    }
  }
  assignUmpires(tournament,needsUmpire,()=>entrants);
  if(tournament.settings.mode==="groups") updateDrawWarnings(tournament,true);
}

function generatePlacementMatches(tournament, stage, completedRound = null, completedMatches = null) {
  if(!tournament.settings.placementMatches)return;
  tournament.placementPools ||= [];
  tournament.placementGeneratedFor ||= [];
  const stageMatches=tournament.matches.filter((match)=>match.stage===stage);
  if(completedRound===null) {
    if(stageMatches.length||tournament.placementGeneratedFor.includes(stage))return;
    if(stage==="main"&&tournament.winnerId) {
      tournament.placementPools.push({id:id(),stage,firstPlace:1,lastPlace:1,playerIds:[tournament.winnerId]});
    }
    tournament.placementGeneratedFor.push(stage);
    return;
  }

  if(!Array.isArray(tournament.placementGeneratedRounds)) {
    tournament.placementGeneratedRounds=[];
    if(tournament.placementGeneratedFor.includes(stage)) {
      for(const round of new Set(stageMatches.map((match)=>match.round))) {
        tournament.placementGeneratedRounds.push(`${stage}:${round}`);
      }
    }
  }
  const roundKey=`${stage}:${completedRound}`;
  if(tournament.placementGeneratedRounds.includes(roundKey))return;
  const roundMatches=completedMatches||stageMatches.filter((match)=>match.round===completedRound);
  if(!roundMatches.length||!roundMatches.every((match)=>match.status==="completed"))return;
  const winners=roundMatches.map((match)=>match.winnerId).filter(Boolean);
  const losers=roundMatches.map((match)=>match.loserId).filter(Boolean);
  const isFinal=winners.length<=1;
  if(isFinal&&!winners.length&&stageMatches.length)return;

  const pools=[];
  if(isFinal) {
    const champion=stage==="main"?tournament.winnerId||winners[0]:winners[0];
    if(champion)pools.push({id:id(),stage,firstPlace:1,lastPlace:1,playerIds:[champion]});
    if(losers[0])pools.push({id:id(),stage,firstPlace:2,lastPlace:2,playerIds:[losers[0]]});
  } else if(losers.length&&!(stage==="main"&&tournament.settings.mode==="knockout"&&tournament.settings.consolation&&completedRound===1)) {
    const firstPlace=winners.length+1;
    pools.push({
      id:id(),stage,eliminationRound:completedRound,firstPlace,
      lastPlace:firstPlace+losers.length-1,playerIds:losers,
    });
  }

  const matches=[];
  for(const pool of pools) {
    if(pool.playerIds.length<2)continue;
    let slot=0;
    for(let i=0;i<pool.playerIds.length;i++) {
      for(let j=i+1;j<pool.playerIds.length;j++) {
        const player1Id=pool.playerIds[i],player2Id=pool.playerIds[j];
        matches.push({
          id:id(),stage:"placement",placementFor:stage,placementPoolId:pool.id,
          placementStart:pool.firstPlace,placementEnd:pool.lastPlace,
          round:1,slot:++slot,player1Id,player2Id,sets:[],winnerId:null,loserId:null,
          umpireId:null,status:"pending",
        });
      }
    }
  }
  const entrants=new Set(stageMatches.filter((match)=>match.round===1).flatMap((match)=>[match.player1Id,match.player2Id]).filter(Boolean));
  assignUmpires(tournament,matches,()=>[...entrants]);
  tournament.placementPools.push(...pools);
  tournament.matches.push(...matches);
  tournament.placementGeneratedRounds.push(roundKey);
  if(isFinal&&!tournament.placementGeneratedFor.includes(stage))tournament.placementGeneratedFor.push(stage);
}

function advanceBracket(tournament, stage, completedRound) {
  const currentRound = tournament.matches.filter((match) => match.stage === stage && match.round === completedRound)
    .sort((a, b) => a.slot - b.slot);
  if (!currentRound.length || !currentRound.every((match) => match.status === "completed")) return;
  const later = tournament.matches.filter((match) => match.stage === stage && match.round > completedRound);
  if (later.length) return;
  const winners = currentRound.map((match) => match.winnerId).filter(Boolean);
  if (winners.length <= 1) {
    if (stage === "main" && winners.length === 1) tournament.winnerId = winners[0];
    generatePlacementMatches(tournament, stage, completedRound, currentRound);
    return;
  }
  const losers = currentRound.map((match) => match.loserId).filter(Boolean);
  const entries = winners.map((playerId) => ({ playerId }));
  const matches = makeRoundMatches(entries, stage, completedRound + 1, winners);
  assignUmpires(tournament, matches, () => losers);
  tournament.matches.push(...matches);
  generatePlacementMatches(tournament, stage, completedRound, currentRound);
}

function maybeCreateNoGroupsConsolation(tournament) {
  if (tournament.settings.mode !== "knockout" || !tournament.settings.consolation || tournament.consolationGenerated) return;
  const mainMatches = tournament.matches.filter((match) => match.stage === "main");
  if (!tournament.players.every((player) => tournament.mainPlayedPlayerIds?.includes(player.id))) return;
  const losers = tournament.mainFirstLosers || [];
  if (losers.length > 1) {
    const entries = seedSort(tournament, losers).map((playerId) => ({ playerId }));
    const matches = makeRoundMatches(entries, "consolation", 1);
    assignUmpires(tournament, matches, () => losers);
    tournament.matches.push(...matches);
  } else {
    generatePlacementMatches(tournament, "consolation");
  }
  tournament.consolationGenerated = true;
}

function rebuildMainFirstMatchHistory(tournament) {
  const played = new Set();
  const firstLosers = [];
  const results = tournament.matches
    .filter((match) => match.stage === "main" && match.sets.length)
    .sort((a, b) => a.round - b.round || a.slot - b.slot);
  for (const match of results) {
    for (const playerId of [match.player1Id, match.player2Id]) {
      if (!playerId || played.has(playerId)) continue;
      played.add(playerId);
      if (playerId === match.loserId) firstLosers.push(playerId);
    }
  }
  tournament.mainPlayedPlayerIds = [...played];
  tournament.mainFirstLosers = firstLosers;
}

function canEditMatchResult(tournament, match) {
  if (match.status !== "completed" || !match.sets.length) return false;
  if (match.stage === "group") return tournament.settings.mode === "groups" && !tournament.mainGenerated;
  const relevantMatches=match.stage==="placement"
    ?tournament.matches.filter((candidate)=>candidate.stage==="placement"&&candidate.placementPoolId===match.placementPoolId)
    :tournament.matches.filter((candidate)=>candidate.stage===match.stage);
  const lastPlayedRound = Math.max(...tournament.matches
    .filter((candidate) => relevantMatches.includes(candidate) && candidate.sets.length)
    .map((candidate) => candidate.round));
  return match.round === lastPlayedRound;
}

function resetGeneratedBrackets(tournament) {
  tournament.matches=tournament.matches.filter((match)=>match.stage==="group");
  pruneMatchOrders(tournament);
  tournament.mainGenerated=false;
  tournament.consolationGenerated=false;
  tournament.placementPools=[];
  tournament.placementGeneratedFor=[];
  tournament.placementGeneratedRounds=[];
  tournament.winnerId=null;
  delete tournament.drawWarnings;
  delete tournament.mainPlayedPlayerIds;
  delete tournament.mainFirstLosers;
}

function planResultDeletion(tournament, match) {
  if (!tournament.matches.includes(match) || match.status!=="completed" || !match.sets.length || match.bye) {
    throw new Error("Este resultado no se puede borrar.");
  }
  if (match.stage==="group") {
    const resetBrackets=Boolean(tournament.mainGenerated);
    return { resetBrackets, removedMatches:resetBrackets?tournament.matches.filter((item)=>item.stage!=="group"):[] };
  }
  if (match.stage==="placement") return { removedMatches:[] };
  const later=tournament.matches.filter((item)=>item.stage===match.stage&&item.round>match.round);
  let resetConsolation=false;
  if (match.stage==="main"&&tournament.settings.mode==="knockout"&&tournament.consolationGenerated) {
    const before={...tournament};
    const after={...tournament,matches:tournament.matches.filter((item)=>item!==match&&!later.includes(item))};
    rebuildMainFirstMatchHistory(before);
    rebuildMainFirstMatchHistory(after);
    const previousLosers=new Set(before.mainFirstLosers);
    resetConsolation=after.mainPlayedPlayerIds.length!==tournament.players.length ||
      after.mainFirstLosers.length!==previousLosers.size ||
      after.mainFirstLosers.some((playerId)=>!previousLosers.has(playerId));
  }
  const placementStages=resetConsolation?["main","consolation"]:[match.stage];
  const removedMatches=tournament.matches.filter((item)=>later.includes(item)||
    resetConsolation&&item.stage==="consolation"||
    item.stage==="placement"&&placementStages.includes(item.placementFor));
  return { removedMatches, resetConsolation, placementStages };
}

function deleteMatchResult(tournament, match) {
  const plan=planResultDeletion(tournament,match);
  if (plan.resetBrackets) resetGeneratedBrackets(tournament);
  else {
    const removed=new Set(plan.removedMatches);
    tournament.matches=tournament.matches.filter((item)=>!removed.has(item));
    if (plan.placementStages) {
      tournament.placementPools=(tournament.placementPools||[]).filter((pool)=>!plan.placementStages.includes(pool.stage));
      tournament.placementGeneratedFor=(tournament.placementGeneratedFor||[]).filter((stage)=>!plan.placementStages.includes(stage));
      tournament.placementGeneratedRounds=(tournament.placementGeneratedRounds||[])
        .filter((key)=>!plan.placementStages.some((stage)=>key.startsWith(`${stage}:`)));
    }
    if (match.stage==="main") tournament.winnerId=null;
    if (plan.resetConsolation) tournament.consolationGenerated=false;
    pruneMatchOrders(tournament);
  }
  Object.assign(match,{sets:[],winnerId:null,loserId:null,status:"pending"});
  if (match.stage==="main"&&tournament.settings.mode==="knockout") rebuildMainFirstMatchHistory(tournament);
  updateTournamentStatus(tournament);
}

function updateTournamentStatus(tournament) {
  const mainMatches=tournament.matches.filter((match)=>match.stage==="main");
  const consolationMatches=tournament.matches.filter((match)=>match.stage==="consolation");
  const mainComplete=Boolean(tournament.winnerId)&&
    (!mainMatches.length||mainMatches.every((match)=>match.status==="completed"));
  const consolationComplete=!tournament.settings.consolation||
    tournament.consolationGenerated&&consolationMatches.every((match)=>match.status==="completed");
  const placementStages=["main",...(tournament.settings.consolation&&
    (tournament.settings.mode==="groups"||tournament.consolationGenerated)?["consolation"]:[])];
  const placementsComplete=!tournament.settings.placementMatches||placementStages.every((stage)=>
    tournament.placementGeneratedFor?.includes(stage)&&tournament.matches
      .filter((match)=>match.stage==="placement"&&match.placementFor===stage)
      .every((match)=>match.status==="completed"));
  tournament.status=mainComplete&&consolationComplete&&placementsComplete?"completed":"in_progress";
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

async function saveCurrent(tournament=state.tournament) {
  state.tournament = await api(`/api/tournaments/${tournament.id}`, {
    method: "PUT", body: JSON.stringify(tournament),
  });
  renderTournament();
}

async function renameTournament() {
  const tournament = state.tournament;
  const name = window.prompt("Nuevo nombre del torneo:", tournament.name);
  if (name === null) return;
  const trimmedName = name.trim();
  if (!trimmedName) {
    toast("Indica el nombre del torneo.");
    return;
  }
  if (trimmedName.length > 70) {
    toast("El nombre del torneo no puede superar los 70 caracteres.");
    return;
  }
  try {
    await saveCurrent({ ...tournament, name: trimmedName });
    toast("Nombre del torneo actualizado.");
  } catch (error) {
    toast(error.message);
  }
}

async function deleteTournament() {
  const tournament = state.tournament;
  if (!window.confirm(`¿Eliminar el torneo «${tournament.name}»? Esta acción no se puede deshacer.`)) return;
  if (!window.confirm(`Confirma de nuevo que quieres eliminar «${tournament.name}» y todos sus datos.`)) return;
  try {
    await api(`/api/tournaments/${tournament.id}`, { method: "DELETE" });
    await loadHome();
    toast("Torneo eliminado.");
  } catch (error) {
    toast(error.message);
  }
}

function bindRestoreTournament() {
  const backupFileInput=document.querySelector("#backupFile");
  document.querySelector("#restoreTournament").addEventListener("click",()=>backupFileInput.click());
  backupFileInput.addEventListener("change",async()=>{
    const file=backupFileInput.files?.[0];
    if(!file)return;
    try { await restoreTournamentBackup(file); }
    catch(error) { toast(error.message); }
    finally { backupFileInput.value=""; }
  });
}

function renderHome(tournaments) {
  homeButton.classList.add("hidden");
  app.innerHTML = `<section class="hero"><div><div class="eyebrow">La competición, bien organizada</div><h1>Tu torneo. Cada punto cuenta.</h1><p>Grupos, cuadros y resultados en un solo sitio.</p></div><div class="hero-art" aria-hidden="true">🏓</div></section>
    <div class="section-head home-heading"><h2>Torneos</h2><div class="home-actions"><button class="button button-outline" id="restoreTournament">Recuperar torneo</button><button class="button button-lime" id="newTournament">＋ Crear torneo</button></div></div>
    <input id="backupFile" class="hidden" type="file" accept=".json,application/json">
    ${tournaments.length ? `<div class="tournament-list">${tournaments.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map((item)=>`<article class="tournament-row"><div><h3>${escapeHtml(item.name)}</h3><div class="subtle">${item.playerCount} jugadores · ${item.settings.bestOf===1?"1 set":`Al mejor de ${item.settings.bestOf}`} · ${new Date(item.updatedAt||item.createdAt).toLocaleDateString("es-ES")}</div></div><div class="row-actions"><button class="button button-outline" data-open="${item.id}">Gestionar →</button></div></article>`).join("")}</div>` : `<div class="empty">Todavía no hay torneos. Crea uno para empezar.</div>`}`;
  document.querySelector("#newTournament").addEventListener("click", renderSetup);
  bindRestoreTournament();
  document.querySelectorAll("[data-open]").forEach((button)=>button.addEventListener("click",()=>openTournament(button.dataset.open)));
}

function renderSetup() {
  state.tournament = null;
  homeButton.classList.remove("hidden");
  app.innerHTML = `<div class="form-wrap"><div class="setup-heading"><div><h1>Crear torneo</h1><p class="form-intro">Configura el torneo y añade a sus jugadores.</p></div><button type="button" class="button button-outline" id="restoreTournament">Recuperar torneo</button></div>
    <input id="backupFile" class="hidden" type="file" accept=".json,application/json">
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
        <div class="field"><label for="mainQualifiers">Total de jugadores para Open A</label><input id="mainQualifiers" type="number" min="1" value="4"></div></div>
        <p class="hint">Las plazas de Open A se reparten por posición entre grupos. Las plazas sobrantes se asignan por promedio de sets ganados por partido. Si se activa Open B, participan allí todos los demás jugadores.</p>
        <label class="checkline"><input id="groupConsolation" type="checkbox"> Crear también Open B</label>
      </div>
      <div id="knockoutOptions" class="hidden"><label class="checkline"><input id="knockoutConsolation" type="checkbox"> Crear Open B (perdedores de su primer partido)</label></div>
      <label class="checkline"><input id="positionMatches" type="checkbox"> Jugar partidos por puestos y mostrar la clasificación final completa</label>
      <p class="hint">Los puestos se disputan dentro de cada Open. En la clasificación general, primero aparecen los de Open A y después los de Open B.</p>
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
  const mainQualifiersInput = document.querySelector("#mainQualifiers");
  const methodSelect = document.querySelector("#groupMethod");
  const groupCountChanged = () => {
    groupCountInput.max = countInput.value;
    mainQualifiersInput.max = countInput.value;
    if (Number(groupCountInput.value) > Number(countInput.value)) groupCountInput.value = countInput.value;
    if (Number(mainQualifiersInput.value) > Number(countInput.value)) mainQualifiersInput.value = countInput.value;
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
  document.querySelector("#cancelSetup").addEventListener("click",loadHome);
  bindRestoreTournament();
  groupCountChanged();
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
      placementMatches:document.querySelector("#positionMatches").checked,
      singleTable:document.querySelector("#singleTable").checked,groupCount:Number(groupCountInput.value),
      groupMethod:methodSelect.value,mainQualifiers:Number(document.querySelector("#mainQualifiers").value),
    };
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

function orderedGroupMatches(tournament,matches) {
  const queues=tournament.groups.map((group)=>({
    groupId:group.id,
    matches:orderGroupRoundRobin(group,matches.filter((match)=>match.groupId===group.id).sort((a,b)=>a.slot-b.slot)),
  }));
  if(!tournament.settings.singleTable)return queues.flatMap((queue)=>queue.matches);
  const ordered=[];
  let remaining=queues.reduce((sum,queue)=>sum+queue.matches.length,0);
  let pointer=0;
  let lastGroupId=null;
  while(remaining>0) {
    const activeCount=queues.filter((queue)=>queue.matches.length>0).length;
    let groupIndex=-1;
    for(let offset=0;offset<queues.length;offset++) {
      const candidate=(pointer+offset)%queues.length;
      if(queues[candidate].matches.length&&(activeCount===1||queues[candidate].groupId!==lastGroupId)) {
        groupIndex=candidate;
        break;
      }
    }
    if(groupIndex<0) groupIndex=queues.findIndex((queue)=>queue.matches.length>0);
    const queue=queues[groupIndex];
    const match=queue.matches.shift();
    ordered.push(match);
    remaining--;
    lastGroupId=queue.groupId;
    pointer=(groupIndex+1)%queues.length;
  }
  return ordered;
}

function orderGroupRoundRobin(group,matches) {
  if(!matches.length)return [];
  const players=group.playerIds||[];
  const pairs=new Map(players.map((playerId)=>[playerId,new Map()]));
  for(const match of matches) {
    if(!pairs.has(match.player1Id)||!pairs.has(match.player2Id)||pairs.get(match.player1Id).has(match.player2Id))break;
    pairs.get(match.player1Id).set(match.player2Id,match);
    pairs.get(match.player2Id).set(match.player1Id,match);
  }
  const complete=matches.length===players.length*(players.length-1)/2&&
    players.every((playerId)=>pairs.get(playerId).size===players.length-1);
  if(!complete) {
    const remaining=[...matches],ordered=[];
    let last=null;
    while(remaining.length) {
      let index=remaining.findIndex((match)=>!last||!matchesSharePlayer(last,match));
      if(index<0)index=0;
      last=remaining.splice(index,1)[0];
      ordered.push(last);
    }
    return ordered;
  }
  const rotation=[...players];
  if(rotation.length%2)rotation.push(null);
  const rounds=[];
  for(let round=0;round<rotation.length-1;round++) {
    const scheduled=[];
    for(let i=0;i<rotation.length/2;i++) {
      const one=rotation[i],two=rotation[rotation.length-1-i];
      if(one!==null&&two!==null)scheduled.push(pairs.get(one).get(two));
    }
    if(scheduled.length)rounds.push(scheduled);
    rotation.splice(1,0,rotation.pop());
  }
  let states=rounds[0].map((last)=>({
    round:0,last,first:rounds[0].find((match)=>match!==last)||last,cost:0,previous:null,
  }));
  // Matches within a round are disjoint, so only round boundaries can repeat a player.
  for(let round=1;round<rounds.length;round++) {
    states=rounds[round].map((last)=>{
      const others=rounds[round].filter((match)=>match!==last);
      let best=null;
      for(const previous of states) {
        const first=others.find((match)=>!matchesSharePlayer(previous.last,match))||others[0]||last;
        const cost=previous.cost+Number(matchesSharePlayer(previous.last,first));
        if(!best||cost<best.cost)best={round,last,first,cost,previous};
      }
      return best;
    });
  }
  let current=states.reduce((best,state)=>state.cost<best.cost?state:best);
  const orderedRounds=[];
  while(current) {
    const middle=rounds[current.round].filter((match)=>match!==current.first&&match!==current.last);
    orderedRounds.unshift([current.first,...middle,...(current.last===current.first?[]:[current.last])]);
    current=current.previous;
  }
  return orderedRounds.flat();
}

function matchesSharePlayer(one,two) {
  return one.player1Id===two.player1Id||one.player1Id===two.player2Id||
    one.player2Id===two.player1Id||one.player2Id===two.player2Id;
}

function orderedMatches(tournament, matches) {
  const sorted=[...matches].sort((a,b)=>a.round-b.round||a.slot-b.slot);
  let ordered=sorted;
  if(sorted.length&&sorted.every((match)=>match.stage==="group")) {
    const groupMatches=(tournament.matches||[]).filter((match)=>match.stage==="group");
    const allIds=new Set(groupMatches.map((match)=>match.id));
    const source=sorted.every((match)=>allIds.has(match.id))?groupMatches:sorted;
    const selected=new Set(sorted.map((match)=>match.id));
    ordered=orderedGroupMatches(tournament,source).filter((match)=>selected.has(match.id));
  } else if(tournament.settings.singleTable) {
    ordered=[];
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
  }
  const positions=new Map();
  ordered.forEach((match,index)=>{
    const key=matchOrderKey(match);
    if(!positions.has(key))positions.set(key,[]);
    positions.get(key).push(index);
  });
  for(const [key,indexes] of positions) {
    const custom=tournament.matchOrders?.[key];
    if(!Array.isArray(custom))continue;
    const rank=new Map(custom.map((matchId,index)=>[matchId,index]));
    const scoped=indexes.map((index)=>ordered[index]).sort((a,b)=>
      (rank.get(a.id)??Infinity)-(rank.get(b.id)??Infinity));
    indexes.forEach((index,position)=>{ordered[index]=scoped[position];});
  }
  return ordered;
}

function matchOrderKey(match) {
  if(match.stage==="group")return "group";
  if(match.stage==="placement")return `placement:${match.placementPoolId}`;
  return `${match.stage}:${match.round}`;
}

function pruneMatchOrders(tournament) {
  if(!tournament.matchOrders)return;
  for(const [key,order] of Object.entries(tournament.matchOrders)) {
    const active=new Set(tournament.matches.filter((match)=>matchOrderKey(match)===key).map((match)=>match.id));
    const remaining=Array.isArray(order)?order.filter((matchId)=>active.has(matchId)):[];
    if(remaining.length)tournament.matchOrders[key]=remaining;
    else delete tournament.matchOrders[key];
  }
}

function moveMatch(tournament,matchId,targetId,after) {
  const match=tournament.matches.find((item)=>item.id===matchId);
  const target=tournament.matches.find((item)=>item.id===targetId);
  if(!match||!target||matchOrderKey(match)!==matchOrderKey(target))throw new Error("Los partidos deben pertenecer a la misma lista.");
  if(match===target)return false;
  const key=matchOrderKey(match);
  const ordered=orderedMatches(tournament,tournament.matches.filter((item)=>matchOrderKey(item)===key));
  const original=ordered.map((item)=>item.id);
  ordered.splice(ordered.indexOf(match),1);
  ordered.splice(ordered.indexOf(target)+(after?1:0),0,match);
  if(ordered.every((item,index)=>item.id===original[index]))return false;
  tournament.matchOrders ||= {};
  tournament.matchOrders[key]=ordered.map((item)=>item.id);
  return true;
}

function setMatchUmpire(tournament,matchId,umpireId) {
  const match=tournament.matches.find((item)=>item.id===matchId);
  if(!match||match.bye||!match.player1Id||!match.player2Id)throw new Error("Este partido no necesita árbitro.");
  if(!tournament.players.some((player)=>player.id===umpireId)||umpireId===match.player1Id||umpireId===match.player2Id) {
    throw new Error("Elige como árbitro a un jugador que no dispute el partido.");
  }
  match.umpireId=umpireId;
}

function renderScoreRows(match, first, second) {
  const rows=[first,second].map((name,index)=>{
    const playerId=index===0?match.player1Id:match.player2Id;
    const winner=playerId&&match.status==="completed"&&match.winnerId===playerId;
    return `<div class="score-row"><span class="score-player ${winner?"winner":""}">${escapeHtml(name)}</span>${match.sets.map((set)=>`<span class="score-point">${escapeHtml(set[index])}</span>`).join("")}</div>`;
  });
  return `<div class="score-rows" style="--set-count:${match.sets.length}">${rows.join("")}</div>`;
}

function renderPrintScoreGrid(first,second,setCount) {
  const sets=Array.from({length:setCount},(_,index)=>index+1);
  const headings=sets.map((set)=>`<th scope="col">Set ${set}</th>`).join("");
  const rows=[first,second].map((name)=>`<tr><th scope="row">${escapeHtml(name)}</th>${sets.map((set)=>
    `<td class="print-score-cell" aria-label="Set ${set} de ${escapeHtml(name)}"></td>`).join("")}</tr>`).join("");
  return `<table class="print-score-grid"><colgroup><col><col span="${setCount}" class="print-set-columns"></colgroup><thead><tr><th scope="col">Jugador</th>${headings}</tr></thead><tbody>${rows}</tbody></table>`;
}

function matchCard(tournament, match, scheduleIndex, editable, reorderable=false, printScoreGrid=false) {
  const p1=match.player1Id?playerName(tournament,match.player1Id):match.bye?"BYE":"Por decidir";
  const p2=match.player2Id?playerName(tournament,match.player2Id):match.bye?"BYE":"Por decidir";
  const stageMatches=match.stage==="group"?[]:tournament.matches.filter((candidate)=>candidate.stage===match.stage);
  const firstRoundCount=stageMatches.filter((candidate)=>candidate.round===1).length;
  const totalRounds=firstRoundCount?Math.log2(firstRoundCount)+1:match.round;
  const stageLabel=match.stage==="group"
    ?`Grupo ${tournament.groups.find((group)=>group.id===match.groupId)?.name.replace("Grupo ","")}`
    :match.stage==="placement"
      ?`${match.placementFor==="main"?"Open A":"Open B"} · Puestos ${match.placementStart}–${match.placementEnd}`
      :`${match.stage==="main"?"Open A":"Open B"} · ${eliminationRoundLabel(match.round,totalRounds)}`;
  const umpire=match.umpireId?playerName(tournament,match.umpireId):"Por asignar";
  const eligible=tournament.players.filter((player)=>player.id!==match.player1Id&&player.id!==match.player2Id);
  const umpireControls=!match.bye&&match.player1Id&&match.player2Id
    ?`<button type="button" class="button button-outline" data-edit-umpire="${escapeHtml(match.id)}"${eligible.length?"":' disabled title="No hay jugadores disponibles"'}>Editar árbitro</button>`:"";
  const umpireForm=state.editingUmpire===match.id&&!match.bye&&match.player1Id&&match.player2Id&&eligible.length
    ?`<form class="umpire-form" data-umpire-form="${escapeHtml(match.id)}"><div class="field"><label>Árbitro<select name="umpire" required><option value="" disabled${eligible.some((player)=>player.id===match.umpireId)?"":" selected"}>Elige un jugador</option>${eligible.map((player)=>`<option value="${escapeHtml(player.id)}"${player.id===match.umpireId?" selected":""}>${escapeHtml(player.name)}</option>`).join("")}</select></label></div><div class="form-actions"><button type="button" class="button button-quiet" data-cancel-umpire>Cancelar</button><button class="button button-lime">Guardar árbitro</button></div></form>`:"";
  const reorderControls=reorderable?`<span class="match-reorder-controls"><span class="match-drag-handle" title="Arrastrar partido" aria-hidden="true">⠿</span><button type="button" class="match-move" data-move-match="up" aria-label="Mover partido arriba"${reorderable.index===0?" disabled":""}>↑</button><button type="button" class="match-move" data-move-match="down" aria-label="Mover partido abajo"${reorderable.index===reorderable.count-1?" disabled":""}>↓</button></span>`:"";
  return `<article class="match-card" data-match-id="${escapeHtml(match.id)}"><div class="match-top"><span class="badge ${match.status==="completed"?"done":"pending"}">${escapeHtml(stageLabel)}</span><span class="match-top-actions"><span class="subtle">${scheduleIndex?`Partido ${scheduleIndex} · `:""}${match.bye?"BYE":match.status==="completed"?"Finalizado":"Pendiente"}</span>${reorderControls}</span></div>
    ${printScoreGrid?renderPrintScoreGrid(p1,p2,tournament.settings.bestOf):renderScoreRows(match,p1,p2)}
    <div class="match-result"><span class="scoreline">${match.bye?"Pasa por BYE":`Árbitro: ${escapeHtml(umpire)}`}</span>${umpireControls}
    ${match.status==="pending"||editable||match.status==="completed"&&match.sets.length&&!match.bye?`<button class="button button-outline" data-result="${match.id}">${match.status==="completed"?"Editar resultado":"Anotar resultado"}</button>`:""}</div>
    ${umpireForm}${state.editingMatch===match.id?scoreForm(tournament,match):""}</article>`;
}

function renderMatchList(tournament,matches,showScheduleNumbers=true,printScoreGrid=false) {
  let scheduleNumber=0;
  const ordered=orderedMatches(tournament,matches);
  const cards=ordered.map((match,index)=>{
    const number=showScheduleNumbers&&tournament.settings.singleTable&&match.player1Id&&match.player2Id?++scheduleNumber:null;
    return matchCard(tournament,match,number,canEditMatchResult(tournament,match),
      ordered.length>1?{index,count:ordered.length}:false,printScoreGrid);
  }).join("");
  return `<div class="match-list" data-match-list>${cards}</div>`;
}

function scoreForm(tournament,match) {
  const need=Math.ceil(tournament.settings.bestOf/2);
  const count=tournament.settings.bestOf;
  const removalOnly=match.status==="completed"&&!canEditMatchResult(tournament,match);
  return `<form class="score-form" data-score-form="${match.id}"><div class="helper-line">Introduce los puntos de cada set. El partido acaba al alcanzar ${need} sets ganados.${match.status==="completed"?" Para borrar el resultado, deja todos los sets vacíos y guarda.":""}${removalOnly?" Por ahora solo se puede borrar este resultado.":""}</div>${Array.from({length:count},(_,index)=>{
    const previous=match.sets[index]||["",""];
    return `<div class="set-row"><span>Set ${index+1}</span><input class="score-input" type="number" min="0" inputmode="numeric" value="${previous[0]}" aria-label="Puntos de ${escapeHtml(playerName(tournament,match.player1Id))}, set ${index+1}"><span>–</span><input class="score-input" type="number" min="0" inputmode="numeric" value="${previous[1]}" aria-label="Puntos de ${escapeHtml(playerName(tournament,match.player2Id))}, set ${index+1}"></div>`;
  }).join("")}<div class="form-actions"><button type="button" class="button button-quiet" data-cancel-result>Cancelar</button><button class="button button-lime">${match.status==="completed"?"Guardar cambios":"Guardar resultado"}</button></div></form>`;
}

const standingsNote=`<p class="standings-note">Desempates: enfrentamientos directos entre empatados, diferencia de sets y diferencia de puntos.</p>`;

function renderGroupStanding(tournament,group) {
  const rows=standings(tournament,group);
  return `<section class="group-card"><h3>${escapeHtml(group.name)}</h3><div class="table-scroll"><table><thead><tr><th>#</th><th>Jugador</th><th>J</th><th>G</th><th>P</th><th>Pts</th><th>Sets</th><th>Puntos</th></tr></thead><tbody>${rows.map((row,index)=>`<tr><td class="rank">${index+1}</td><td>${escapeHtml(playerName(tournament,row.playerId))}</td><td>${row.played}</td><td>${row.wins}</td><td>${row.losses}</td><td><strong>${row.points}</strong></td><td>${row.setsFor-row.setsAgainst}</td><td>${row.pointsFor-row.pointsAgainst}</td></tr>`).join("")}</tbody></table></div></section>`;
}

function renderGroupStandings(tournament) {
  return tournament.groups.map((group)=>renderGroupStanding(tournament,group)).join("")+standingsNote;
}

function renderPrintOrientation() {
  const portrait=state.printOrientation==="portrait";
  return `<label class="print-orientation">Orientación <select data-print-orientation><option value="landscape"${portrait?"":" selected"}>Apaisado</option><option value="portrait"${portrait?" selected":""}>Vertical</option></select></label>`;
}

function renderGroups(tournament) {
  const groupMatches=tournament.matches.filter((match)=>match.stage==="group");
  const groupsComplete=groupMatches.every((match)=>match.status==="completed");
  const knockoutResults=tournament.matches.some((match)=>
    (match.stage==="main"||match.stage==="consolation"||match.stage==="placement")&&match.sets.length>0);
  const bracketControls=groupsComplete&&!tournament.mainGenerated
    ?`<div class="bracket-controls"><p>Todos los partidos de grupo tienen resultado. Puedes generar los cuadros ahora.</p><button class="button button-lime" id="generateBrackets">Generar cuadros</button></div>`
    :tournament.mainGenerated&&!knockoutResults
      ?`<div class="bracket-controls"><button class="button button-outline" id="undoBrackets">Deshacer cuadros y editar grupos</button></div>`:"";
  const drawWarnings=renderDrawWarnings(tournament);
  return `<div>${drawWarnings}${renderGroupStandings(tournament)}
    ${bracketControls}
    <div class="section-head"><h2>Partidos de grupo</h2><span class="status-filter">${tournament.matches.filter((match)=>match.stage==="group"&&match.status==="completed").length}/${tournament.matches.filter((match)=>match.stage==="group").length} completados</span></div>
    <div class="print-controls">${renderPrintOrientation()}<button class="button button-outline" data-print-pending="group">Imprimir partidos pendientes</button><button class="button button-outline" data-print-all="group">Imprimir todos los partidos y clasificaciones</button></div>
    ${renderMatchList(tournament,tournament.matches.filter((match)=>match.stage==="group"))}</div>`;
}

function eliminationRoundLabel(round,totalRounds) {
  const fromFinal=totalRounds-round;
  return fromFinal===0?"Final":fromFinal===1?"Semifinal":fromFinal===2?"Cuartos":fromFinal===3?"Octavos":`1/${2**fromFinal}`;
}

function renderKnockout(tournament,stage) {
  const matches=tournament.matches.filter((match)=>match.stage===stage);
  const champion=stage==="main"&&tournament.winnerId?`<div class="winner-banner">🏆 Ganador del torneo: ${escapeHtml(playerName(tournament,tournament.winnerId))}</div>`:"";
  const drawWarnings=renderDrawWarnings(tournament,stage);
  const placementContent=renderPlacementMatches(tournament,stage);
  if(!matches.length) return `${drawWarnings}${champion}${champion?placementContent:`<div class="empty">${stage==="main"?"Open A se generará cuando estén completos todos los grupos.":"Open B aún no está disponible."}</div>`}`;
  const rounds=[...new Set(matches.map((match)=>match.round))].sort((a,b)=>a-b);
  const firstRoundCount=matches.filter((match)=>match.round===1).length;
  const totalRounds=firstRoundCount?Math.log2(firstRoundCount)+1:rounds.length;
  const entrantCount=new Set(matches.filter((match)=>match.round===1).flatMap((match)=>[match.player1Id,match.player2Id]).filter(Boolean)).size;
  const view=state.bracketViews[stage]||"list";
  const firstRound=matches.filter((match)=>match.round===1).sort((a,b)=>a.slot-b.slot);
  const options=(selected)=>firstRound.flatMap((match,matchIndex)=>[match.player1Id,match.player2Id].map((playerId,index)=>{
    const value=matchIndex*2+index;
    return `<option value="${value}"${value===selected?" selected":""}>Partido ${match.slot} · ${escapeHtml(playerId?playerName(tournament,playerId):"BYE")}</option>`;
  })).join("");
  const playerEditor=canEditBracketPlayers(tournament,stage)
    ?`<form class="bracket-controls" data-swap-bracket="${stage}"><div><strong>Editar enfrentamientos</strong><p>Intercambia dos plazas, incluidos los BYEs.</p></div><div class="field"><label>Primera plaza<select name="first">${options(0)}</select></label></div><div class="field"><label>Segunda plaza<select name="second">${options(2)}</select></label></div><button class="button button-outline" type="submit">Intercambiar</button></form>`:"";
  const controls=`<div class="bracket-view-controls"><button class="button ${view==="list"?"button-lime":"button-outline"}" data-bracket-view="list">Lista</button><button class="button ${view==="tree"?"button-lime":"button-outline"}" data-bracket-view="tree">Cuadro esquemático</button></div>
    <div class="print-controls">${renderPrintOrientation()}<button class="button button-outline" data-print-pending="${stage}">Imprimir partidos pendientes</button><button class="button button-outline" data-print-all="${stage}">Imprimir todos los partidos</button><button class="button button-outline" data-print-bracket="${stage}">Imprimir cuadro esquemático</button></div>`;
  const content=view==="tree"?renderBracketTree(tournament,stage,matches,totalRounds):rounds.map((round)=>{
    const matchesInRound=matches.filter((match)=>match.round===round);
    const label=eliminationRoundLabel(round,totalRounds);
    return `<h3 class="round-title">${label}</h3>${renderMatchList(tournament,matchesInRound)}`;
  }).join("");
  return `${drawWarnings}${champion}<div class="bracket-summary"><h2>${stage==="main"?"Open A":"Open B"}</h2><span>${entrantCount} jugadores</span></div>${playerEditor}${controls}${content}${placementContent}`;
}

function renderDrawWarnings(tournament,stage=null) {
  const label=stage==="main"?"Open A":stage==="consolation"?"Open B":null;
  const warnings=(tournament.drawWarnings||[]).filter((warning)=>!label||warning.startsWith(`${label}:`));
  return warnings.length?`<div class="bracket-warning" role="status">${warnings.map(escapeHtml).join("<br>")}</div>`:"";
}

function renderPlacementMatches(tournament,stage) {
  const pools=(tournament.placementPools||[]).filter((pool)=>pool.stage===stage&&pool.playerIds.length>1);
  if(!pools.length)return "";
  return `<section class="placement-section"><div class="section-head"><h2>Partidos por puestos</h2></div>${pools.sort((a,b)=>a.firstPlace-b.firstPlace).map((pool)=>{
    const matches=tournament.matches.filter((match)=>match.stage==="placement"&&match.placementPoolId===pool.id);
    return `<h3 class="round-title">Puestos ${pool.firstPlace}–${pool.lastPlace}</h3>${renderMatchList(tournament,matches)}`;
  }).join("")}</section>`;
}

function finalStageRanking(tournament,stage) {
  const ranking=(tournament.placementPools||[]).filter((pool)=>pool.stage===stage)
    .sort((a,b)=>a.firstPlace-b.firstPlace)
    .flatMap((pool)=>{
      if(pool.playerIds.length===1)return pool.playerIds;
      return standings(tournament,{id:pool.id,placementPoolId:pool.id,playerIds:pool.playerIds}).map((row)=>row.playerId);
    });
  if(stage!=="main"||tournament.settings.mode!=="knockout"||!tournament.settings.consolation)return ranking;
  const mainMatches=tournament.matches.filter((match)=>match.stage==="main");
  const firstRoundLosers=[...new Set(mainMatches.filter((match)=>match.round===1&&match.loserId).map((match)=>match.loserId))];
  if(!firstRoundLosers.length)return ranking;
  const firstPlace=2+mainMatches.filter((match)=>match.round>1&&match.loserId).length;
  const consolationOrder=finalStageRanking(tournament,"consolation");
  const rankedConsolation=new Set(consolationOrder);
  const missing=firstRoundLosers.filter((playerId)=>!rankedConsolation.has(playerId));
  ranking.splice(firstPlace-1,0,...consolationOrder,...missing);
  return ranking;
}

function renderFinalClassification(tournament) {
  if(!tournament.settings.placementMatches||tournament.status!=="completed")return "";
  let playerIds=finalStageRanking(tournament,"main");
  if(tournament.settings.mode==="groups") {
    if(tournament.settings.consolation)playerIds.push(...finalStageRanking(tournament,"consolation"));
    else {
      const rankedGroups=tournament.groups.map((group)=>standings(tournament,group));
      const allRanked=selectMainQualifiers(tournament,rankedGroups,tournament.players.length).map((row)=>row.playerId);
      const alreadyRanked=new Set(playerIds);
      playerIds.push(...allRanked.filter((playerId)=>!alreadyRanked.has(playerId)));
    }
  }
  const rankedIds=[...new Set(playerIds)];
  if(rankedIds.length!==tournament.players.length)return "";
  return `<section class="final-classification"><div class="section-head"><h2>Clasificación final</h2></div><ol>${rankedIds.map((playerId)=>
    `<li>${escapeHtml(playerName(tournament,playerId))}</li>`).join("")}</ol></section>`;
}

function renderBracketTree(tournament,stage,matches,totalRounds) {
  const nodeWidth=248;
  const columnGap=76;
  const nodeHeight=78;
  const rowStep=128;
  const titleHeight=42;
  const columnStep=nodeWidth+columnGap;
  const firstRoundCount=matches.filter((match)=>match.round===1).length;
  const visibleRounds=Array.from({length:totalRounds},(_,index)=>index+1);
  const width=visibleRounds.length*nodeWidth+(visibleRounds.length-1)*columnGap;
  const height=titleHeight+Math.max(1,firstRoundCount)*rowStep-nodeHeight+nodeHeight+24;
  const actualMatches=new Map(matches.map((match)=>[`${match.round}:${match.slot}`,match]));
  const sortedRounds=[];
  for(let round=1;round<=totalRounds;round++) {
    const matchCount=Math.max(1,firstRoundCount/2**(round-1));
    const roundMatches=[];
    for(let index=0;index<matchCount;index++) {
      const actual=actualMatches.get(`${round}:${index+1}`);
      if(actual) {
        roundMatches.push(actual);
        continue;
      }
      const previous=sortedRounds[round-2];
      const firstParent=previous?.[index*2];
      const secondParent=previous?.[(index*2)+1];
      const one=firstParent?.status==="completed"?firstParent.winnerId:null;
      const two=secondParent?.status==="completed"?secondParent.winnerId:null;
      roundMatches.push({
        round,slot:index+1,player1Id:one,player2Id:two,sets:[],winnerId:null,status:"pending",bye:false,
      });
    }
    sortedRounds.push(roundMatches);
  }
  const paths=[];
  for(let roundIndex=1;roundIndex<sortedRounds.length;roundIndex++) {
    const previous=sortedRounds[roundIndex-1];
    for(let targetIndex=0;targetIndex<sortedRounds[roundIndex].length;targetIndex++) {
      const target=sortedRounds[roundIndex][targetIndex];
      const actual=actualMatches.get(`${roundIndex+1}:${target.slot}`);
      const mappedParents=actual?[target.player1Id,target.player2Id].filter(Boolean)
        .map((playerId)=>previous.findIndex((match)=>match.status==="completed"&&match.winnerId===playerId)).filter((index)=>index>=0):[];
      const parents=mappedParents.length===2?mappedParents:[targetIndex*2,targetIndex*2+1];
      const startX=(roundIndex-1)*columnStep+nodeWidth;
      const endX=roundIndex*columnStep;
      const middleX=(startX+endX)/2;
      const targetY=(2**roundIndex-1)*rowStep/2+targetIndex*rowStep*2**roundIndex+nodeHeight/2;
      const parentYs=parents.map((index)=>(2**(roundIndex-1)-1)*rowStep/2+index*rowStep*2**(roundIndex-1)+nodeHeight/2);
      paths.push(`<path d="M ${startX} ${parentYs[0]} H ${middleX} M ${startX} ${parentYs[1]} H ${middleX} M ${middleX} ${Math.min(...parentYs)} V ${Math.max(...parentYs)} M ${middleX} ${targetY} H ${endX}"/>`);
    }
  }
  const columns=visibleRounds.map((round,roundIndex)=>{
    const label=eliminationRoundLabel(round,totalRounds);
    const top=(2**roundIndex-1)*rowStep/2;
    const gap=rowStep*2**roundIndex-nodeHeight;
    const nodes=sortedRounds[roundIndex].map((match,index)=>{
      const first=match.player1Id?playerName(tournament,match.player1Id):"";
      const second=match.player2Id?playerName(tournament,match.player2Id):match.bye?"BYE":"";
      const result=match.bye?"BYE":match.status==="completed"?"Finalizado":"Pendiente";
      const umpire=match.umpireId?`Árbitro: ${escapeHtml(playerName(tournament,match.umpireId))}`:"";
      const position=titleHeight+top+index*rowStep*2**roundIndex;
      return `<article class="bracket-node ${match.status==="completed"?"complete":""}" style="top:${position}px;height:${nodeHeight}px;margin-bottom:${gap}px">
        ${renderScoreRows(match,first,second)}
        <div class="bracket-node-footer"><span>${escapeHtml(result)}</span>${umpire?`<span>${umpire}</span>`:""}</div>
      </article>`;
    }).join("");
    return `<section class="bracket-round" style="left:${roundIndex*columnStep}px"><h3>${label}</h3>${nodes}</section>`;
  }).join("");
  return `<p class="bracket-drag-hint">Arrastra el cuadro para desplazarte</p><div class="bracket-viewport" data-bracket-viewport tabindex="0" role="region" aria-label="Cuadro esquemático de ${stage==="main"?"Open A":"Open B"}">
    <div class="bracket-canvas" style="width:${width}px;height:${height}px"><svg class="bracket-connectors" width="${width}" height="${height-titleHeight}" aria-hidden="true">${paths.join("")}</svg>${columns}</div>
  </div>`;
}

function renderPrintMatches(tournament,stage,all=false) {
  const matches=tournament.matches.filter((match)=>
    (match.stage===stage||(match.stage==="placement"&&match.placementFor===stage))&&
    (all||(match.status==="pending"&&!match.bye&&match.player1Id&&match.player2Id)));
  if(all&&stage==="group") {
    return `<h2>Clasificaciones de grupos</h2>${tournament.groups.map((group)=>{
      const groupMatches=matches.filter((match)=>match.groupId===group.id);
      return `${renderGroupStanding(tournament,group)}<h3>Partidos de ${escapeHtml(group.name)}</h3>${groupMatches.length?renderMatchList(tournament,groupMatches,false):"<p>No hay partidos en este grupo.</p>"}`;
    }).join("")}${standingsNote}`;
  }
  const empty=all?"No hay partidos en esta fase.":"No hay partidos pendientes de disputar.";
  return matches.length?renderMatchList(tournament,matches,true,!all):`<p>${empty}</p>`;
}

function bracketPrintLayout(width,height,nodeHeight,orientation) {
  const limitWidth=orientation==="portrait"?680:980;
  const limitHeight=orientation==="portrait"?920:600;
  const scale=Math.min(1,Math.max(0.8,Math.min(limitWidth/width,limitHeight/height)));
  const offsets=(size,limit,overlap)=>{
    const positions=[0];
    while(positions[positions.length-1]+limit<size) {
      positions.push(Math.min(positions[positions.length-1]+limit-overlap,size-limit));
    }
    return positions;
  };
  const scaledWidth=width*scale,scaledHeight=height*scale;
  return {
    limitWidth,limitHeight,scale,scaledWidth,scaledHeight,
    xOffsets:offsets(scaledWidth,limitWidth,248*scale),
    yOffsets:offsets(scaledHeight,limitHeight,nodeHeight*scale),
  };
}

function printTournament(tournament,stage,mode) {
  const orientation=state.printOrientation;
  if(orientation!=="portrait"&&orientation!=="landscape")throw new Error("Orientación de impresión no válida.");
  const label=stage==="group"?"Grupos":stage==="main"?"Open A":"Open B";
  const output=document.createElement("div");
  output.className="print-output";
  const title=mode==="bracket"?"Cuadro esquemático":mode==="all"?"Todos los partidos":"Partidos pendientes";
  output.innerHTML=`<h1>${escapeHtml(tournament.name)}</h1><h2>${escapeHtml(label)} · ${title}</h2>`;
  if(mode==="bracket") {
    const matches=tournament.matches.filter((match)=>match.stage===stage);
    const firstRoundCount=matches.filter((match)=>match.round===1).length;
    const totalRounds=Math.log2(firstRoundCount)+1;
    output.insertAdjacentHTML("beforeend",renderBracketTree(tournament,stage,matches,totalRounds));
    const viewport=output.querySelector(".bracket-viewport");
    const canvas=viewport.querySelector(".bracket-canvas");
    const width=parseFloat(canvas.style.width),height=parseFloat(canvas.style.height);
    const nodeHeight=parseFloat(canvas.querySelector(".bracket-node").style.height);
    const {limitWidth,limitHeight,scale,scaledWidth,scaledHeight,xOffsets,yOffsets}=
      bracketPrintLayout(width,height,nodeHeight,orientation);
    viewport.remove();
    output.querySelector(".bracket-drag-hint").remove();
    const pageCount=xOffsets.length*yOffsets.length;
    let pageNumber=0;
    for(const y of yOffsets)for(const x of xOffsets) {
      pageNumber++;
      const sheet=document.createElement("section");
      sheet.className="print-bracket-page";
      if(pageCount>1)sheet.innerHTML=`<p>Hoja ${pageNumber} de ${pageCount}</p>`;
      const tile=document.createElement("div");
      tile.className="print-bracket-tile";
      tile.style.width=`${Math.min(limitWidth,scaledWidth-x)}px`;
      tile.style.height=`${Math.min(limitHeight,scaledHeight-y)}px`;
      const copy=canvas.cloneNode(true);
      copy.style.transform=`translate(${-x}px,${-y}px) scale(${scale})`;
      tile.append(copy);
      sheet.append(tile);
      output.append(sheet);
    }
  } else {
    output.insertAdjacentHTML("beforeend",renderPrintMatches(tournament,stage,mode==="all"));
  }
  const pageStyle=document.createElement("style");
  pageStyle.textContent=`@page{size:A4 ${orientation}}`;
  document.head.append(pageStyle);
  document.body.append(output);
  const cleanup=()=>{output.remove();pageStyle.remove();};
  window.addEventListener("afterprint",cleanup,{once:true});
  try { window.print(); }
  catch(error) {
    window.removeEventListener("afterprint",cleanup);
    cleanup();
    throw error;
  }
}

function enableBracketDrag(viewport) {
  let active=false;
  let originX=0;
  let originY=0;
  let scrollX=0;
  let scrollY=0;
  viewport.addEventListener("pointerdown",(event)=>{
    if(event.button!==undefined&&event.button!==0)return;
    active=true;
    originX=event.clientX;
    originY=event.clientY;
    scrollX=viewport.scrollLeft;
    scrollY=viewport.scrollTop;
    viewport.classList.add("dragging");
    viewport.setPointerCapture(event.pointerId);
  });
  viewport.addEventListener("pointermove",(event)=>{
    if(!active)return;
    viewport.scrollLeft=scrollX-(event.clientX-originX);
    viewport.scrollTop=scrollY-(event.clientY-originY);
  });
  const finish=()=>{active=false;viewport.classList.remove("dragging");};
  viewport.addEventListener("pointerup",finish);
  viewport.addEventListener("pointercancel",finish);
}

function enableMatchDrag(list,onMove) {
  let drag=null;
  let scrollFrame=null;
  const clearMarker=()=>{
    list.querySelectorAll(".drop-before,.drop-after").forEach((card)=>card.classList.remove("drop-before","drop-after"));
  };
  const updateMarker=()=>{
    clearMarker();
    const bounds=list.getBoundingClientRect();
    if(drag.x<bounds.left||drag.x>bounds.right||drag.y<bounds.top-20||drag.y>bounds.bottom+20) {
      drag.target=null;
      return;
    }
    const cards=[...list.children].filter((card)=>card!==drag.card);
    const next=cards.find((card)=>{
      const rect=card.getBoundingClientRect();
      return drag.y<rect.top+rect.height/2;
    });
    drag.target=next||cards[cards.length-1];
    drag.after=!next;
    drag.target.classList.add(drag.after?"drop-after":"drop-before");
  };
  const scrollWhileDragging=()=>{
    scrollFrame=null;
    if(!drag||!drag.active||!drag.scroll)return;
    window.scrollBy(0,drag.scroll);
    updateMarker();
    scrollFrame=requestAnimationFrame(scrollWhileDragging);
  };
  list.addEventListener("pointerdown",(event)=>{
    if(event.button!==undefined&&event.button!==0)return;
    if(event.target.closest("button,input,select,textarea,a,form"))return;
    if(event.pointerType==="touch"&&!event.target.closest(".match-drag-handle"))return;
    const card=event.target.closest(".match-card");
    if(!card||card.parentElement!==list||list.children.length<2)return;
    drag={card,pointerId:event.pointerId,startX:event.clientX,startY:event.clientY,active:false,target:null,after:false,scroll:0};
    card.setPointerCapture(event.pointerId);
  });
  list.addEventListener("pointermove",(event)=>{
    if(!drag||event.pointerId!==drag.pointerId)return;
    if(!drag.active&&Math.hypot(event.clientX-drag.startX,event.clientY-drag.startY)<6)return;
    drag.active=true;
    drag.card.classList.add("match-dragging");
    drag.x=event.clientX;
    drag.y=event.clientY;
    updateMarker();
    drag.scroll=event.clientY<50?-12:event.clientY>window.innerHeight-50?12:0;
    if(drag.scroll&&scrollFrame===null)scrollFrame=requestAnimationFrame(scrollWhileDragging);
    event.preventDefault();
  });
  const finish=(event,cancelled)=>{
    if(!drag||event.pointerId!==drag.pointerId)return;
    const current=drag;
    drag=null;
    if(scrollFrame!==null)cancelAnimationFrame(scrollFrame);
    scrollFrame=null;
    current.card.classList.remove("match-dragging");
    clearMarker();
    if(!cancelled&&current.active&&current.target)onMove(current.card.dataset.matchId,current.target.dataset.matchId,current.after);
  };
  list.addEventListener("pointerup",(event)=>finish(event,false));
  list.addEventListener("pointercancel",(event)=>finish(event,true));
  list.addEventListener("click",(event)=>{
    const button=event.target.closest("[data-move-match]");
    if(!button)return;
    const card=button.closest(".match-card");
    const cards=[...list.children];
    const index=cards.indexOf(card);
    const after=button.dataset.moveMatch==="down";
    const target=cards[index+(after?1:-1)];
    if(target)onMove(card.dataset.matchId,target.dataset.matchId,after);
  });
}

function renderTournament() {
  const tournament=state.tournament;
  if(!tournament)return;
  homeButton.classList.remove("hidden");
  const hasGroups=tournament.settings.mode==="groups";
  const tabs=hasGroups?[["groups","Grupos"],["main","Open A"],...(tournament.settings.consolation?[["consolation","Open B"]]:[])]:[["main","Open A"],...(tournament.settings.consolation?[["consolation","Open B"]]:[])];
  if(!tabs.some(([key])=>key===state.tab))state.tab=tabs[0][0];
  app.innerHTML=`<div class="page-head"><div><div class="eyebrow">${tournament.players.length} jugadores · ${tournament.settings.bestOf===1?"1 set":`Al mejor de ${tournament.settings.bestOf}`}</div><h1>${escapeHtml(tournament.name)}</h1><div class="subtle">${hasGroups?`${tournament.groups.length} grupos · ${tournament.settings.groupMethod==="manual"?"Grupos manuales":tournament.settings.groupMethod==="seed"?"Sorteo por seed":"Sorteo puro"}`:"Eliminatorias"}${tournament.settings.singleTable?" · Una mesa":""}</div></div><div class="page-actions"><button id="renameTournament" class="button button-outline">Cambiar nombre</button><button id="saveBackup" class="button button-lime">Guardar torneo</button><button id="refreshButton" class="button button-outline">Actualizar</button><button id="deleteTournament" class="button button-danger">Eliminar torneo</button></div></div>
  ${tournament.status==="completed"&&tournament.winnerId?`<div class="winner-banner">🏆 Torneo finalizado · ${escapeHtml(playerName(tournament,tournament.winnerId))}</div>`:""}
  <nav class="tabs">${tabs.map(([key,label])=>`<button class="tab ${state.tab===key?"active":""}" data-tab="${key}">${label}</button>`).join("")}</nav>
  ${state.tab==="groups"?renderGroups(tournament):`${renderKnockout(tournament,state.tab)}${state.tab==="main"?renderFinalClassification(tournament):""}`}`;
  document.querySelector("#renameTournament").addEventListener("click", renameTournament);
  document.querySelector("#deleteTournament").addEventListener("click", deleteTournament);
  document.querySelector("#refreshButton").addEventListener("click",()=>openTournament(tournament.id));
  document.querySelector("#saveBackup").addEventListener("click",async()=>{
    try {
      const saved=await saveTournamentBackup(tournament);
      if(saved)toast("Copia del torneo guardada.");
    } catch(error) {
      if(error.name!=="AbortError")toast(error.message);
    }
  });
  document.querySelectorAll("[data-tab]").forEach((button)=>button.addEventListener("click",()=>{state.tab=button.dataset.tab;state.editingMatch=null;state.editingUmpire=null;renderTournament();}));
  document.querySelectorAll("[data-bracket-view]").forEach((button)=>button.addEventListener("click",()=>{
    state.bracketViews[state.tab]=button.dataset.bracketView;
    renderTournament();
  }));
  document.querySelectorAll("[data-print-orientation]").forEach((select)=>select.addEventListener("change",()=>{
    state.printOrientation=select.value;
  }));
  document.querySelectorAll("[data-print-pending]").forEach((button)=>button.addEventListener("click",()=>
    printTournament(tournament,button.dataset.printPending,"pending")));
  document.querySelectorAll("[data-print-all]").forEach((button)=>button.addEventListener("click",()=>
    printTournament(tournament,button.dataset.printAll,"all")));
  document.querySelectorAll("[data-print-bracket]").forEach((button)=>button.addEventListener("click",()=>
    printTournament(tournament,button.dataset.printBracket,"bracket")));
  const bracketViewport=document.querySelector("[data-bracket-viewport]");
  if(bracketViewport)enableBracketDrag(bracketViewport);
  document.querySelectorAll("[data-result]").forEach((button)=>button.addEventListener("click",()=>{state.editingMatch=state.editingMatch===button.dataset.result?null:button.dataset.result;state.editingUmpire=null;renderTournament();}));
  document.querySelectorAll("[data-cancel-result]").forEach((button)=>button.addEventListener("click",()=>{state.editingMatch=null;renderTournament();}));
  document.querySelectorAll("[data-score-form]").forEach((form)=>form.addEventListener("submit",(event)=>saveScore(event,form)));
  document.querySelectorAll("[data-edit-umpire]").forEach((button)=>button.addEventListener("click",()=>{
    state.editingUmpire=state.editingUmpire===button.dataset.editUmpire?null:button.dataset.editUmpire;
    state.editingMatch=null;
    renderTournament();
  }));
  document.querySelectorAll("[data-cancel-umpire]").forEach((button)=>button.addEventListener("click",()=>{state.editingUmpire=null;renderTournament();}));
  let savingMatchChanges=false;
  const saveMatchChange=async(change,message)=>{
    if(savingMatchChanges)return toast("Espera a que se guarden los cambios.");
    savingMatchChanges=true;
    try {
      const updated=JSON.parse(JSON.stringify(state.tournament));
      if(change(updated)===false)return;
      state.editingUmpire=null;
      await saveCurrent(updated);
      toast(message);
    } catch(error) { toast(error.message); }
    finally { savingMatchChanges=false; }
  };
  document.querySelectorAll("[data-umpire-form]").forEach((form)=>form.addEventListener("submit",(event)=>{
    event.preventDefault();
    saveMatchChange((updated)=>setMatchUmpire(updated,form.dataset.umpireForm,form.elements.umpire.value),"Árbitro actualizado.");
  }));
  document.querySelectorAll("[data-match-list]").forEach((list)=>enableMatchDrag(list,(matchId,targetId,after)=>
    saveMatchChange((updated)=>moveMatch(updated,matchId,targetId,after),"Orden de partidos actualizado.")));
  document.querySelectorAll("[data-swap-bracket]").forEach((form)=>form.addEventListener("submit",async(event)=>{
    event.preventDefault();
    try {
      swapBracketPlayers(tournament,form.dataset.swapBracket,Number(form.elements.first.value),Number(form.elements.second.value));
      state.editingMatch=null;
      state.editingUmpire=null;
      await saveCurrent();
      toast("Enfrentamientos actualizados.");
    } catch(error) { toast(error.message); }
  }));
  document.querySelector("#generateBrackets")?.addEventListener("click",async()=>{
    if(!window.confirm("Se han completado todos los grupos. ¿Quieres generar ahora los cuadros?"))return;
    try {
      addKnockoutFromGroups(tournament);
      updateTournamentStatus(tournament);
      await saveCurrent();
      toast("Cuadros generados.");
    } catch(error) { toast(error.message); }
  });
  document.querySelector("#undoBrackets")?.addEventListener("click",async()=>{
    if(!window.confirm("Se eliminarán los cuadros sin resultados y podrás editar los resultados de grupo. ¿Continuar?"))return;
    resetGeneratedBrackets(tournament);
    updateTournamentStatus(tournament);
    await saveCurrent();
    toast("Cuadros deshechos; ya puedes editar los grupos.");
  });
}

async function saveScore(event,form) {
  event.preventDefault();
  const match=state.tournament.matches.find((item)=>item.id===form.dataset.scoreForm);
  const editingCompleted=match.status==="completed";
  const fields=[...form.querySelectorAll(".score-input")];
  if(editingCompleted&&fields.every((field)=>field.value==="")) {
    try {
      const tournament=state.tournament;
      const plan=planResultDeletion(tournament,match);
      const dependentResults=plan.removedMatches.filter((item)=>item.sets.length).length;
      const hasDependencies=plan.resetBrackets||plan.removedMatches.length||
        plan.placementStages?.some((stage)=>tournament.placementGeneratedFor?.includes(stage));
      const resultsWarning=dependentResults?`, ${dependentResults===1?"incluido 1 resultado":`incluidos ${dependentResults} resultados`}`:"";
      if(hasDependencies&&!window.confirm(`Al borrar este resultado se eliminarán los cuadros, rondas o clasificaciones dependientes${resultsWarning}. ¿Continuar?`))return;
      const updated=JSON.parse(JSON.stringify(tournament));
      deleteMatchResult(updated,updated.matches.find((item)=>item.id===match.id));
      state.editingMatch=null;
      await saveCurrent(updated);
      toast("Resultado borrado.");
    } catch(error) { toast(error.message); }
    return;
  }
  if(editingCompleted&&!canEditMatchResult(state.tournament,match))return toast("Solo se pueden editar resultados del último nivel jugado.");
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
    if(editingCompleted&&match.stage!=="group") {
      const hasConsolationResults=match.stage==="main"&&state.tournament.settings.mode==="knockout"&&
        state.tournament.matches.some((item)=>(item.stage==="consolation"||item.placementFor==="consolation")&&item.sets.length>0);
      const affectedPlacementStages=match.stage==="main"&&state.tournament.settings.mode==="knockout"
        ?["main","consolation"]:[match.stage];
      const hasPlacementResults=affectedPlacementStages.some((stage)=>state.tournament.matches.some((item)=>
        item.stage==="placement"&&item.placementFor===stage&&item.sets.length>0));
      if((hasConsolationResults||hasPlacementResults)&&
        !window.confirm("Editar este resultado reiniciará los cuadros y partidos por puestos dependientes. ¿Continuar?"))return;
      state.tournament.matches=state.tournament.matches.filter((item)=>
        !(item.stage===match.stage&&item.round>match.round)&&
        !(match.stage==="main"&&state.tournament.settings.mode==="knockout"&&item.stage==="consolation")&&
        !(item.stage==="placement"&&affectedPlacementStages.includes(item.placementFor)));
      pruneMatchOrders(state.tournament);
      state.tournament.placementPools=(state.tournament.placementPools||[])
        .filter((pool)=>!affectedPlacementStages.includes(pool.stage));
      state.tournament.placementGeneratedFor=(state.tournament.placementGeneratedFor||[])
        .filter((stage)=>!affectedPlacementStages.includes(stage));
      state.tournament.placementGeneratedRounds=(state.tournament.placementGeneratedRounds||[])
        .filter((key)=>!affectedPlacementStages.some((stage)=>key.startsWith(`${stage}:`)));
      if(match.stage==="main")state.tournament.winnerId=null;
      if(match.stage==="main"&&state.tournament.settings.mode==="knockout") {
        state.tournament.consolationGenerated=false;
        rebuildMainFirstMatchHistory(state.tournament);
      }
    }
    const savedMatch=state.tournament.matches.find((item)=>item.id===match.id);
    Object.assign(savedMatch,{sets:updated.sets,winnerId:updated.winnerId,loserId:updated.loserId,status:"completed"});
    if(match.stage==="placement") {
      // Placement standings are derived directly from this pool's round-robin results.
    } else if(match.stage==="group") {
      if(allGroupMatchesComplete(state.tournament)&&!state.tournament.mainGenerated&&
        window.confirm("Se han completado todos los grupos. ¿Quieres generar ahora los cuadros?")) {
        try { addKnockoutFromGroups(state.tournament); }
        catch(error) {
          state.editingMatch=null;
          updateTournamentStatus(state.tournament);
          await saveCurrent();
          toast(error.message);
          return;
        }
      }
    }
    else {
      if(match.stage==="main"&&state.tournament.settings.mode==="knockout") {
        rebuildMainFirstMatchHistory(state.tournament);
      }
      advanceBracket(state.tournament,match.stage,match.round);
      maybeCreateNoGroupsConsolation(state.tournament);
    }
    state.editingMatch=null;
    updateTournamentStatus(state.tournament);
    await saveCurrent();
    toast(editingCompleted?"Resultado actualizado.":"Resultado guardado.");
  }catch(error){toast(error.message);}
}

async function openTournament(tournamentId) {
  try {
    state.tournament=migrateLegacyTournament(await api(`/api/tournaments/${tournamentId}`));
    state.tab=state.tournament.settings.mode==="groups"?"groups":"main";
    state.editingMatch=null;
    state.editingUmpire=null;
    renderTournament();
    return true;
  }catch(error){toast(error.message);return false;}
}

async function loadHome() {
  state.tournament=null;
  try {renderHome(await api("/api/tournaments"));}
  catch(error){app.innerHTML=`<div class="empty">${escapeHtml(error.message)}</div>`;}
}

homeButton.addEventListener("click",loadHome);
loadHome();

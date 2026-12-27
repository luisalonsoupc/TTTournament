const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const PORT = Number(process.env.PORT || 3000);
const DATA_FILE = path.join(process.env.DATA_DIR || path.join(__dirname, "data"), "tournaments.json");
const PUBLIC_DIR = path.join(__dirname, "public");
const MAX_BODY_BYTES = 10_000_000;
let writeQueue = Promise.resolve();

async function readTournaments() {
  try {
    const data = await fs.readFile(DATA_FILE, "utf8");
    const parsed = JSON.parse(data);
    if (!Array.isArray(parsed)) throw new Error("El archivo de torneos no tiene el formato esperado.");
    return parsed;
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function saveTournaments(tournaments) {
  await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
  const temporaryFile = `${DATA_FILE}.${process.pid}.tmp`;
  await fs.writeFile(temporaryFile, JSON.stringify(tournaments, null, 2), "utf8");
  await fs.rename(temporaryFile, DATA_FILE);
}

async function updateTournaments(update) {
  const previous = writeQueue;
  let release;
  writeQueue = new Promise((resolve) => { release = resolve; });
  await previous;
  try {
    const tournaments = await readTournaments();
    const result = await update(tournaments);
    await saveTournaments(tournaments);
    return result;
  } finally {
    release();
  }
}

function sendJson(response, status, value) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(value));
}

async function readBody(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
      const error = new Error("La solicitud es demasiado grande.");
      error.status = 413;
      throw error;
    }
  }
  try {
    return JSON.parse(body || "{}");
  } catch {
    const error = new Error("El cuerpo de la solicitud no es JSON válido.");
    error.status = 400;
    throw error;
  }
}

function validateTournament(input) {
  if (!input || typeof input.name !== "string" || !input.name.trim()) return "Indica el nombre del torneo.";
  for (const field of ["createdAt", "updatedAt"]) {
    if (input[field] != null && (typeof input[field] !== "string" || !Number.isFinite(Date.parse(input[field])))) {
      return "La fecha del torneo no es válida.";
    }
  }
  if (!Array.isArray(input.players) || input.players.length < 2 || input.players.length > 128) return "El torneo debe tener entre 2 y 128 jugadores.";
  if (input.players.some((player) => !player.name || !player.name.trim())) return "Todos los jugadores deben tener nombre.";
  if (!input.settings || ![1, 3, 5].includes(Number(input.settings.bestOf))) return "Formato de partido no válido.";
  if (!["groups", "knockout"].includes(input.settings.mode)) return "Formato de torneo no válido.";
  if (input.settings.mode === "groups") {
    const count = Number(input.settings.groupCount);
    if (!Number.isInteger(count) || count < 1 || count > input.players.length) return "Número de grupos no válido.";
    const main = Number(input.settings.mainQualifiers);
    if (!Number.isInteger(main) || main < 1 || main > input.players.length) {
      return "Indica un total entre 1 y el número de jugadores para Open A.";
    }
  }
  return null;
}

async function serveStatic(pathname, response) {
  const requested = pathname === "/" ? "index.html" : decodeURIComponent(pathname.slice(1));
  const file = path.resolve(PUBLIC_DIR, requested);
  if (!file.startsWith(`${PUBLIC_DIR}${path.sep}`) && file !== path.join(PUBLIC_DIR, "index.html")) {
    response.writeHead(403);
    response.end("Prohibido");
    return;
  }
  try {
    const content = await fs.readFile(file);
    const extension = path.extname(file);
    const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml" };
    response.writeHead(200, { "Content-Type": types[extension] || "application/octet-stream", "Cache-Control": "no-store" });
    response.end(content);
  } catch (error) {
    if (error.code === "ENOENT") {
      response.writeHead(404);
      response.end("No encontrado");
      return;
    }
    throw error;
  }
}

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
    if (url.pathname === "/api/health") return sendJson(response, 200, { ok: true });

    if (url.pathname === "/api/tournaments" && request.method === "GET") {
      const tournaments = await readTournaments();
      return sendJson(response, 200, tournaments.map(({ id, name, createdAt, updatedAt, settings, players, status }) =>
        ({ id, name, createdAt, updatedAt, settings, playerCount: players.length, status })));
    }

    if (url.pathname === "/api/tournaments" && request.method === "POST") {
      const input = await readBody(request);
      const issue = validateTournament(input);
      if (issue) return sendJson(response, 400, { error: issue });
      const now = new Date().toISOString();
      const tournament = {
        ...input,
        id: randomUUID(),
        name: input.name.trim(),
        createdAt: input.createdAt || now,
        updatedAt: input.updatedAt || now,
        status: input.status === "completed" ? "completed" : "in_progress",
      };
      await updateTournaments((tournaments) => tournaments.push(tournament));
      return sendJson(response, 201, tournament);
    }

    const match = url.pathname.match(/^\/api\/tournaments\/([a-f0-9-]+)$/i);
    if (match && request.method === "GET") {
      const tournament = (await readTournaments()).find((item) => item.id === match[1]);
      return tournament ? sendJson(response, 200, tournament) : sendJson(response, 404, { error: "No se encontró el torneo." });
    }
    if (match && request.method === "PUT") {
      const input = await readBody(request);
      const tournament = await updateTournaments((tournaments) => {
        const index = tournaments.findIndex((item) => item.id === match[1]);
        if (index < 0) return null;
        tournaments[index] = { ...input, id: match[1], createdAt: tournaments[index].createdAt, updatedAt: new Date().toISOString() };
        return tournaments[index];
      });
      return tournament ? sendJson(response, 200, tournament) : sendJson(response, 404, { error: "No se encontró el torneo." });
    }
    if (match && request.method === "DELETE") {
      const deleted = await updateTournaments((tournaments) => {
        const index = tournaments.findIndex((item) => item.id === match[1]);
        if (index < 0) return false;
        tournaments.splice(index, 1);
        return true;
      });
      return deleted ? sendJson(response, 200, { ok: true }) : sendJson(response, 404, { error: "No se encontró el torneo." });
    }

    if (url.pathname.startsWith("/api/")) return sendJson(response, 404, { error: "Ruta API no encontrada." });
    return await serveStatic(url.pathname, response);
  } catch (error) {
    console.error(error);
    if (!response.headersSent) sendJson(response, error.status || 500, { error: error.status ? error.message : "Error interno del servidor." });
    else response.destroy();
  }
});

server.listen(PORT, "0.0.0.0", () => console.log(`Minitorneo disponible en el puerto ${PORT}`));

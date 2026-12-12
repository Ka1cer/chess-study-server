const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const { Chess } = require("chess.js");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const allowedOrigins = [
  "https://ka1cer.github.io",
  "http://localhost:5173",
  "http://127.0.0.1:5173"
];
const io = new Server(server, {
  cors: { origin: allowedOrigins, methods: ["GET", "POST"] }
});
const rooms = new Map();

app.get("/", (req, res) => res.json({
  status: "online",
  name: "Chess Study Server",
  version: "1.4.0",
  rooms: rooms.size
}));

function generateRoomCode() {
  let code;
  do { code = crypto.randomInt(100000, 1000000).toString(); }
  while (rooms.has(code));
  return code;
}
function normalizePreference(value) {
  return ["white", "black", "random"].includes(value) ? value : "random";
}
function chooseAvailableColor(room, preference) {
  const occupied = new Set([...room.players.values()].map(player => player.color));
  if (preference === "random") {
    const available = ["white", "black"].filter(color => !occupied.has(color));
    return available.length ? available[crypto.randomInt(available.length)] : null;
  }
  return occupied.has(preference) ? null : preference;
}
function clockSnapshot(room, now = Date.now()) {
  const clock = room.clock;
  if (!clock?.enabled) return null;
  let whiteMs = clock.whiteMs;
  let blackMs = clock.blackMs;
  if (clock.active === "white") whiteMs = Math.max(0, whiteMs - (now - clock.turnStartedAt));
  if (clock.active === "black") blackMs = Math.max(0, blackMs - (now - clock.turnStartedAt));
  return { whiteMs, blackMs, active: clock.active, serverNow: now };
}
function stopRoomClock(room) {
  if (room.clockTimer) clearTimeout(room.clockTimer);
  room.clockTimer = null;
  if (room.clock) room.clock.active = null;
}
function finishOnTime(room, code, flaggedColor) {
  if (!room.started) return;
  if (room.clock?.enabled && flaggedColor) {
    const key = flaggedColor === "white" ? "whiteMs" : "blackMs";
    room.clock[key] = 0;
  }
  room.started = false;
  stopRoomClock(room);
  const winner = flaggedColor === "white" ? "black" : "white";
  io.to(code).emit("game:over", { result: "timeout", loser: flaggedColor, winner, clocks: clockSnapshot(room) });
}
function scheduleRoomTimeout(room, code) {
  if (room.clockTimer) clearTimeout(room.clockTimer);
  if (!room.clock?.enabled || !room.clock.active || !room.started) return;
  const remaining = room.clock[room.clock.active === "white" ? "whiteMs" : "blackMs"];
  room.clockTimer = setTimeout(() => {
    const now = Date.now();
    const actual = room.clock[room.clock.active === "white" ? "whiteMs" : "blackMs"] - (now - room.clock.turnStartedAt);
    if (actual <= 0) finishOnTime(room, code, room.clock.active);
    else scheduleRoomTimeout(room, code);
  }, Math.max(1, remaining));
}
function removePlayer(socket) {
  const code = socket.data.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  socket.data.roomCode = null;
  if (!room) return;
  room.players.delete(socket.id);
  room.started = false;
  stopRoomClock(room);
  room.game = new Chess();
  room.ply = 0;
  room.turn = "white";
  socket.to(code).emit("room:player-left", {
    message: "Соперник отключился. Партия остановлена; можно пригласить другого игрока."
  });
  if (room.players.size === 0) rooms.delete(code);
  socket.leave(code);
}

io.on("connection", socket => {
  socket.emit("server:ready", { message: "Connected to Chess Study Server" });

  socket.on("room:create", data => {
    if (socket.data.roomCode) {
      socket.emit("room:error", { message: "Сначала покинь текущую комнату." });
      return;
    }
    const initialTimeMs = Math.max(30000, Math.min(1800000, Number(data?.initialTimeMs) || 60000));
    const incrementMs = Math.max(0, Math.min(30000, Number(data?.incrementMs) || 0));
    const room = { code: generateRoomCode(), players: new Map(), started: false,
      turn: "white", ply: 0, game: new Chess(), clock: { enabled: true, initialMs: initialTimeMs,
        incrementMs, whiteMs: initialTimeMs, blackMs: initialTimeMs, active: null, turnStartedAt: 0 }, clockTimer: null };
    const color = chooseAvailableColor(room, normalizePreference(data?.colorPreference));
    room.players.set(socket.id, { color });
    rooms.set(room.code, room);
    socket.data.roomCode = room.code;
    socket.join(room.code);
    socket.emit("room:created", { code: room.code, color, status: "waiting" });
  });

  socket.on("room:join", data => {
    if (socket.data.roomCode) {
      socket.emit("room:error", { message: "Сначала покинь текущую комнату." });
      return;
    }
    const code = String(data?.code || "").trim();
    const room = rooms.get(code);
    if (!/^\d{6}$/.test(code) || !room) {
      socket.emit("room:error", { message: "Комната не найдена. Проверь код." });
      return;
    }
    if (room.players.size >= 2) {
      socket.emit("room:error", { message: "В комнате уже два игрока." });
      return;
    }
    const creator = room.players.values().next().value;
    const color = creator?.color === "white" ? "black" : "white";
    room.players.set(socket.id, { color });
    socket.data.roomCode = code;
    socket.join(code);
    const colors = Object.fromEntries([...room.players.entries()].map(([id, p]) => [id, p.color]));
    socket.emit("room:joined", { code, color, status: "ready", colors });
    socket.to(code).emit("room:player-joined", { status: "ready", colors });

    room.game = new Chess();
    room.started = true;
    room.turn = "white";
    room.ply = 0;
    const startedAt = Date.now();
    room.clock.whiteMs = room.clock.blackMs = room.clock.initialMs;
    room.clock.active = "white";
    room.clock.turnStartedAt = startedAt;
    scheduleRoomTimeout(room, code);
    io.to(code).emit("game:start", { status: "started", turn: room.turn, ply: room.ply, colors,
      timeControl: { initialTimeMs: room.clock.initialMs, incrementMs: room.clock.incrementMs },
      clocks: clockSnapshot(room, startedAt) });
  });

  socket.on("room:move", data => {
    const code = socket.data.roomCode;
    const room = code && rooms.get(code);
    if (!room || !room.started || room.players.size !== 2) {
      socket.emit("game:move-rejected", { message: "Партия ещё не началась." });
      return;
    }
    const player = room.players.get(socket.id);
    if (!player || player.color !== room.turn) {
      socket.emit("game:move-rejected", { message: "Сейчас ход соперника." });
      return;
    }
    const { from, to, promotion = "q" } = data || {};
    if (!/^[a-h][1-8]$/.test(from || "") || !/^[a-h][1-8]$/.test(to || "") ||
        !["q", "r", "b", "n"].includes(promotion)) {
      socket.emit("game:move-rejected", { message: "Некорректные данные хода." });
      return;
    }
    let move;
    try { move = room.game.move({ from, to, promotion }); } catch {}
    if (!move) {
      socket.emit("game:move-rejected", { message: "Недопустимый шахматный ход." });
      return;
    }
    const now = Date.now();
    if (room.clock?.enabled) {
      const moverColor = player.color;
      const moverKey = moverColor === "white" ? "whiteMs" : "blackMs";
      const elapsed = Math.max(0, now - room.clock.turnStartedAt);
      room.clock[moverKey] = Math.max(0, room.clock[moverKey] - elapsed);
      if (room.clock[moverKey] <= 0) {
        finishOnTime(room, code, moverColor);
        return;
      }
      room.clock[moverKey] += room.clock.incrementMs;
    }
    room.ply += 1;
    room.turn = room.game.turn() === "w" ? "white" : "black";
    if (room.clock?.enabled && !room.game.game_over()) {
      room.clock.active = room.turn;
      room.clock.turnStartedAt = now;
      scheduleRoomTimeout(room, code);
    } else stopRoomClock(room);
    const moveResult = {
      move: { from: move.from, to: move.to, promotion: move.promotion || "q" },
      by: player.color, turn: room.turn, ply: room.ply,
      fen: room.game.fen(), isGameOver: room.game.game_over(),
      clocks: clockSnapshot(room, now)
    };
    io.to(code).emit("game:move", moveResult);
    socket.emit("game:move-accepted", moveResult);
    if (room.game.game_over()) {
      room.started = false;
      stopRoomClock(room);
      io.to(code).emit("game:over", { result: room.game.in_checkmate() ? "mate" : "draw", clocks: clockSnapshot(room) });
    }
  });

  socket.on("room:leave", () => {
    removePlayer(socket);
    socket.emit("room:left", { status: "left" });
  });
  socket.on("disconnect", () => removePlayer(socket));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => console.log(`Chess Study Server running on port ${PORT}`));

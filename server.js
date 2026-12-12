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
  version: "1.3.0",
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
function removePlayer(socket) {
  const code = socket.data.roomCode;
  if (!code) return;
  const room = rooms.get(code);
  socket.data.roomCode = null;
  if (!room) return;
  room.players.delete(socket.id);
  room.started = false;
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
    const room = { code: generateRoomCode(), players: new Map(), started: false,
      turn: "white", ply: 0, game: new Chess() };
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
    const color = chooseAvailableColor(room, normalizePreference(data?.colorPreference));
    if (!color) {
      socket.emit("room:error", { code: "COLOR_TAKEN",
        message: "Этот цвет уже выбрал соперник. Выбери другой цвет или случайный." });
      return;
    }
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
    io.to(code).emit("game:start", { status: "started", turn: room.turn, ply: room.ply, colors });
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
    room.ply += 1;
    room.turn = room.game.turn() === "w" ? "white" : "black";
    io.to(code).emit("game:move", {
      move: { from: move.from, to: move.to, promotion: move.promotion || "q" },
      by: player.color, turn: room.turn, ply: room.ply,
      fen: room.game.fen(), isGameOver: room.game.game_over()
    });
    if (room.game.game_over()) {
      room.started = false;
      io.to(code).emit("game:over", { result: room.game.in_checkmate() ? "mate" : "draw" });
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

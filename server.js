
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);

const allowedOrigins = [
  "https://ka1cer.github.io",
  "http://localhost:5173",
  "http://127.0.0.1:5173"
];

const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"]
  }
});

// Хранилище игровых комнат
const rooms = new Map();

// Проверка сервера
app.get("/", (req, res) => {
  res.json({
    status: "online",
    name: "Chess Study Server",
    version: "1.1.0",
    rooms: rooms.size
  });
});

// Генерация шестизначного кода
function generateRoomCode() {
  let code;

  do {
    code = crypto.randomInt(100000, 1000000).toString();
  } while (rooms.has(code));

  return code;
}

// Удаление игрока из комнаты
function removePlayer(socket) {
  const roomCode = socket.data.roomCode;

  if (!roomCode) return;

  const room = rooms.get(roomCode);

  if (!room) {
    socket.data.roomCode = null;
    return;
  }

  room.players.delete(socket.id);
  socket.data.roomCode = null;

  socket.to(roomCode).emit("room:player-left", {
    message: "Opponent disconnected"
  });

  if (room.players.size === 0) {
    rooms.delete(roomCode);
    console.log("Room deleted:", roomCode);
  } else {
    console.log("Player left room:", roomCode);
  }

  socket.leave(roomCode);
}

// Подключение игроков
io.on("connection", (socket) => {
  console.log("Player connected:", socket.id);

  socket.emit("server:ready", {
    message: "Connected to Chess Study Server"
  });

  // Создание комнаты
  socket.on("room:create", () => {
    if (socket.data.roomCode) {
      socket.emit("room:error", {
        message: "You are already in a room"
      });
      return;
    }

    const code = generateRoomCode();

    const room = {
      code,
      players: new Map()
    };

    room.players.set(socket.id, {
      color: "white"
    });

    rooms.set(code, room);

    socket.data.roomCode = code;
    socket.join(code);

    socket.emit("room:created", {
      code,
      color: "white",
      status: "waiting"
    });

    console.log("Room created:", code);
  });

  // Подключение к комнате
  socket.on("room:join", (data) => {
    if (socket.data.roomCode) {
      socket.emit("room:error", {
        message: "Leave your current room first"
      });
      return;
    }

    const code = String(data?.code || "").trim();
    const room = rooms.get(code);

    if (!/^\d{6}$/.test(code) || !room) {
      socket.emit("room:error", {
        message: "Room not found"
      });
      return;
    }

    if (room.players.size >= 2) {
      socket.emit("room:error", {
        message: "Room is full"
      });
      return;
    }

    room.players.set(socket.id, {
      color: "black"
    });

    socket.data.roomCode = code;
    socket.join(code);

    socket.emit("room:joined", {
      code,
      color: "black",
      status: "ready"
    });

    socket.to(code).emit("room:player-joined", {
      color: "black",
      status: "ready"
    });

    console.log("Player joined room:", code);
  });

  // Выход из комнаты
  socket.on("room:leave", () => {
    removePlayer(socket);

    socket.emit("room:left", {
      status: "left"
    });
  });

  // Отключение игрока
  socket.on("disconnect", () => {
    removePlayer(socket);
    console.log("Player disconnected:", socket.id);
  });
});

// Запуск сервера
const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Chess Study Server running on port ${PORT}`);
});


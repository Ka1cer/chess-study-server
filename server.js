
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

const rooms = new Map();

// Проверка сервера
app.get("/", (req, res) => {
  res.json({
    status: "online",
    name: "Chess Study Server",
    version: "1.2.0",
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

// Проверка предпочтения цвета
function normalizePreference(value) {
  return ["white", "black", "random"].includes(value)
    ? value
    : "random";
}

// Выбор свободного цвета
function chooseAvailableColor(room, preference) {
  const occupied = new Set(
    [...room.players.values()].map(player => player.color)
  );

  if (preference === "random") {
    const available = ["white", "black"].filter(
      color => !occupied.has(color)
    );

    if (!available.length) return null;

    return available[crypto.randomInt(available.length)];
  }

  return occupied.has(preference) ? null : preference;
}

// Удаление игрока из комнаты
function removePlayer(socket) {
  const roomCode = socket.data.roomCode;

  if (!roomCode) return;

  const room = rooms.get(roomCode);
  socket.data.roomCode = null;

  if (!room) return;

  room.players.delete(socket.id);

  socket.to(roomCode).emit("room:player-left", {
    message: "Соперник отключился. Можно пригласить другого игрока."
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
io.on("connection", socket => {
  console.log("Player connected:", socket.id);

  socket.emit("server:ready", {
    message: "Connected to Chess Study Server"
  });

  // Создание комнаты
  socket.on("room:create", data => {
    if (socket.data.roomCode) {
      socket.emit("room:error", {
        message: "Сначала покинь текущую комнату."
      });
      return;
    }

    const code = generateRoomCode();

    const room = {
      code,
      players: new Map()
    };

    const color = chooseAvailableColor(
      room,
      normalizePreference(data?.colorPreference)
    );

    room.players.set(socket.id, { color });
    rooms.set(code, room);

    socket.data.roomCode = code;
    socket.join(code);

    socket.emit("room:created", {
      code,
      color,
      status: "waiting"
    });

    console.log("Room created:", code, color);
  });

  // Подключение к комнате
  socket.on("room:join", data => {
    if (socket.data.roomCode) {
      socket.emit("room:error", {
        message: "Сначала покинь текущую комнату."
      });
      return;
    }

    const code = String(data?.code || "").trim();
    const room = rooms.get(code);

    if (!/^\d{6}$/.test(code) || !room) {
      socket.emit("room:error", {
        message: "Комната не найдена. Проверь код."
      });
      return;
    }

    if (room.players.size >= 2) {
      socket.emit("room:error", {
        message: "В комнате уже два игрока."
      });
      return;
    }

    const color = chooseAvailableColor(
      room,
      normalizePreference(data?.colorPreference)
    );

    // Если выбранный цвет занят
    if (!color) {
      socket.emit("room:error", {
        code: "COLOR_TAKEN",
        message: "Этот цвет уже выбрал соперник. Выбери другой цвет или случайный."
      });
      return;
    }

    room.players.set(socket.id, { color });

    socket.data.roomCode = code;
    socket.join(code);

    const colors = Object.fromEntries(
      [...room.players.entries()].map(
        ([id, player]) => [id, player.color]
      )
    );

    socket.emit("room:joined", {
      code,
      color,
      status: "ready",
      colors
    });

    socket.to(code).emit("room:player-joined", {
      status: "ready",
      colors
    });

    console.log("Player joined room:", code, color);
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



const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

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

// Проверка работы сервера
app.get("/", (req, res) => {
  res.json({
    status: "online",
    name: "Chess Study Server",
    version: "1.0.0"
  });
});

// Проверка соединения с игроками
io.on("connection", (socket) => {
  console.log("Player connected:", socket.id);

  socket.emit("server:ready", {
    message: "Connected to Chess Study Server"
  });

  socket.on("disconnect", () => {
    console.log("Player disconnected:", socket.id);
  });
});

// Запуск сервера
const PORT = process.env.PORT || 3000;

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Chess Study Server running on port ${PORT}`);
});

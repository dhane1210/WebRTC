require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
const server = http.createServer(app);

// Middleware
app.use(cors({
  origin: "http://localhost:5173",
  credentials: true
}));
app.use(express.json());

// Store chat messages in memory
const chatMessages = new Map(); // roomID -> array of messages
const roomUsers = new Map(); // roomID -> array of users

const io = new Server(server, {
  cors: {
    origin: "http://localhost:5173", // Your Vite client port
    methods: ['GET', 'POST'],
    credentials: true
  }
});

// REST API endpoints for chat history
app.get('/api/chat/:roomID', (req, res) => {
  const { roomID } = req.params;
  const messages = chatMessages.get(roomID) || [];
  res.json({ success: true, messages });
});

app.post('/api/chat/:roomID', (req, res) => {
  const { roomID } = req.params;
  const { message, username, userId } = req.body;
  
  if (!message || !username) {
    return res.status(400).json({ success: false, error: 'Message and username are required' });
  }
  
  const newMessage = {
    id: Date.now(),
    userId,
    username,
    message,
    timestamp: new Date().toISOString(),
    roomID
  };
  
  if (!chatMessages.has(roomID)) {
    chatMessages.set(roomID, []);
  }
  
  const messages = chatMessages.get(roomID);
  messages.push(newMessage);
  
  // Keep only last 100 messages per room
  if (messages.length > 100) {
    chatMessages.set(roomID, messages.slice(-100));
  }
  
  // Broadcast to all users in the room
  io.to(roomID).emit('chat message', newMessage);
  
  res.json({ success: true, message: newMessage });
});

// Socket.io for real-time chat
io.on('connection', (socket) => {
  console.log('Chat user connected:', socket.id);

  socket.on('join chat room', ({ roomID, username, userId }) => {
    console.log(`${username} joined chat room: ${roomID}`);
    
    // Join the room
    socket.join(roomID);
    
    // Add user to room users list
    if (!roomUsers.has(roomID)) {
      roomUsers.set(roomID, []);
    }
    
    const users = roomUsers.get(roomID);
    if (!users.find(u => u.userId === userId)) {
      users.push({ userId, username, socketId: socket.id });
      roomUsers.set(roomID, users);
    }
    
    // Send current users list to everyone in the room
    io.to(roomID).emit('chat users updated', users);
    
    // Send chat history to the new user
    const messages = chatMessages.get(roomID) || [];
    socket.emit('chat history', messages);
  });

  socket.on('send chat message', ({ roomID, message, username, userId }) => {
    console.log(`New message in ${roomID} from ${username}: ${message}`);
    
    const newMessage = {
      id: Date.now(),
      userId,
      username,
      message,
      timestamp: new Date().toISOString(),
      roomID
    };
    
    // Store message
    if (!chatMessages.has(roomID)) {
      chatMessages.set(roomID, []);
    }
    
    const messages = chatMessages.get(roomID);
    messages.push(newMessage);
    
    // Keep only last 100 messages per room
    if (messages.length > 100) {
      chatMessages.set(roomID, messages.slice(-100));
    }
    
    // Broadcast to all users in the room
    io.to(roomID).emit('chat message', newMessage);
  });

  socket.on('disconnect', () => {
    console.log('Chat user disconnected:', socket.id);
    
    // Remove user from all rooms
    roomUsers.forEach((users, roomID) => {
      const updatedUsers = users.filter(user => user.socketId !== socket.id);
      roomUsers.set(roomID, updatedUsers);
      io.to(roomID).emit('chat users updated', updatedUsers);
    });
  });
});

const PORT = process.env.CHAT_PORT || 8001;
server.listen(PORT, () => {
  console.log(`Group chat server running on port ${PORT}`);
});
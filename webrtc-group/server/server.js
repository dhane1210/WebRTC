require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: "http://localhost:5173", // Your Vite client port
    methods: ['GET', 'POST'],
    credentials: true
  }
});

const users = {};        // { roomId: [{id: socketId, username: name}, ...] }
const socketToRoom = {}; // { socketId: roomId }
const socketToUsername = {}; // { socketId: username }

io.on('connection', socket => {
  console.log('socket connected:', socket.id);

  socket.on('join room', ({ roomID, username }) => {
    console.log('join room', roomID, socket.id, username);
    
    // Leave any previous room
    const previousRoom = socketToRoom[socket.id];
    if (previousRoom && users[previousRoom]) {
      users[previousRoom] = users[previousRoom].filter(user => user.id !== socket.id);
      if (users[previousRoom].length === 0) {
        delete users[previousRoom];
      } else {
        socket.to(previousRoom).emit('user left', socket.id);
      }
    }
    
    if (users[roomID]) {
      const length = users[roomID].length;
      if (length >= 4) {
        socket.emit('room full');
        return;
      }
      users[roomID].push({ id: socket.id, username });
    } else {
      users[roomID] = [{ id: socket.id, username }];
    }
    
    socketToRoom[socket.id] = roomID;
    socketToUsername[socket.id] = username;

    // Join the room
    socket.join(roomID);

    // Send list of other users in room (excluding self)
    const otherUsers = users[roomID].filter(user => user.id !== socket.id);
    console.log('Sending all users to', socket.id, ':', otherUsers);
    socket.emit('all users', otherUsers);

    // Notify others about the new user
    socket.to(roomID).emit('user joined', { 
      signal: null, 
      callerID: socket.id,
      username: username
    });
  });

  socket.on('sending signal', payload => {
    console.log('sending signal from', payload.callerID, 'to', payload.userToSignal);
    io.to(payload.userToSignal).emit('user joined', { 
      signal: payload.signal, 
      callerID: payload.callerID,
      username: payload.username
    });
  });

  socket.on('returning signal', payload => {
    console.log('returning signal to', payload.callerID, 'from', socket.id);
    io.to(payload.callerID).emit('receiving returned signal', { 
      signal: payload.signal, 
      id: socket.id 
    });
  });

  socket.on('chat message', (payload) => {
    console.log('chat message in room', payload.roomID);
    socket.to(payload.roomID).emit('chat message', {
      userId: socket.id,
      username: payload.username,
      message: payload.message
    });
  });

  socket.on('disconnect', () => {
    console.log('disconnect', socket.id);
    const roomID = socketToRoom[socket.id];
    const username = socketToUsername[socket.id];
    
    if (roomID && users[roomID]) {
      users[roomID] = users[roomID].filter(user => user.id !== socket.id);
      
      if (users[roomID].length === 0) {
        delete users[roomID];
      } else {
        // Notify others that someone left
        io.to(roomID).emit('user left', socket.id);
      }
    }
    
    delete socketToRoom[socket.id];
    delete socketToUsername[socket.id];
  });
});

const PORT = process.env.PORT || 8000;
server.listen(PORT, () => console.log(`Signaling server running on port ${PORT}`));
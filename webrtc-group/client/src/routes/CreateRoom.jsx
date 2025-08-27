import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { v4 as uuidv4 } from 'uuid';

export default function CreateRoom() {
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [roomId, setRoomId] = useState('');

  const createRoom = () => {
    if (!username.trim()) {
      alert('Please enter your name');
      return;
    }
    
    const id = uuidv4();
    navigate(`/room/${id}`, { state: { username } });
  };

  const joinRoom = (e) => {
    e.preventDefault();
    if (!username.trim()) {
      alert('Please enter your name');
      return;
    }
    
    if (!roomId.trim()) {
      alert('Please enter a room ID');
      return;
    }
    
    navigate(`/room/${roomId}`, { state: { username } });
  };

  return (
    <div className="page">
      <div className="hero">
        <h1>Video Conference</h1>
        <p>Connect with your team, friends, and family</p>
        
        <div className="room-form">
          <input
            type="text"
            placeholder="Enter your name"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          
          <button onClick={createRoom} className="primary-btn">
            Create New Room
          </button>
        </div>

        <div className="divider">
          <span>Or join existing room</span>
        </div>

        <form onSubmit={joinRoom} className="room-form">
          <input
            type="text"
            placeholder="Enter room ID"
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
          />
          
          <button type="submit" className="secondary-btn">
            Join Room
          </button>
        </form>

        <p className="info-text">
          Share the room ID with others to invite them to your video call.
        </p>
      </div>
    </div>
  );
}
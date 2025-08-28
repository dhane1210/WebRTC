import React, { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { v4 as uuidv4 } from 'uuid';
import GroupChat from '../components/GroupChat';

export default function GroupChatRoom() {
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState(location.state?.username || 'User');
  const [roomId, setRoomId] = useState('');
  const [userId] = useState(() => Math.random().toString(36).substr(2, 9));
  const [activeRoom, setActiveRoom] = useState(null);

  const createChatRoom = () => {
    if (!username.trim()) {
      alert('Please enter your name');
      return;
    }
    
    const id = uuidv4();
    setActiveRoom(id);
  };

  const joinChatRoom = (e) => {
    e.preventDefault();
    if (!username.trim()) {
      alert('Please enter your name');
      return;
    }
    
    if (!roomId.trim()) {
      alert('Please enter a room ID');
      return;
    }
    
    setActiveRoom(roomId);
  };

  const goBack = () => {
    setActiveRoom(null);
  };

  const goToVideoChat = () => {
    navigate('/');
  };

  if (activeRoom) {
    return (
      <div className="page">
        <div className="chat-room-container">
          <div className="chat-room-header">
            <button onClick={goBack} className="back-btn">← Back</button>
            <h2>Chat Room: {activeRoom}</h2>
            <button onClick={goToVideoChat} className="video-chat-btn">Video Chat</button>
          </div>
          <GroupChat 
            roomID={activeRoom}
            username={username}
            userId={userId}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="hero">
        <h1>Group Text Chat</h1>
        <p>Chat with your team, friends, and family</p>
        
        <div className="room-form">
          <input
            type="text"
            placeholder="Enter your name"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          
          <button onClick={createChatRoom} className="primary-btn">
            Create New Chat Room
          </button>
        </div>

        <div className="divider">
          <span>Or join existing chat room</span>
        </div>

        <form onSubmit={joinChatRoom} className="room-form">
          <input
            type="text"
            placeholder="Enter chat room ID"
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
          />
          
          <button type="submit" className="secondary-btn">
            Join Chat Room
          </button>
        </form>

        <p className="info-text">
          Share the room ID with others to invite them to your chat.
        </p>

        <div className="chat-actions">
          <button onClick={goToVideoChat} className="switch-mode-btn">
            Go to Video Chat
          </button>
        </div>
      </div>
    </div>
  );
}
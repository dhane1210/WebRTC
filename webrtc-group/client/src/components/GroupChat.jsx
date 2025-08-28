import React, { useState, useEffect, useRef } from 'react';
import io from 'socket.io-client';

const CHAT_SERVER = import.meta.env.VITE_CHAT_SERVER || 'http://localhost:8001';

export default function GroupChat({ roomID, username, userId, onClose }) {
  const [messages, setMessages] = useState([]);
  const [newMessage, setNewMessage] = useState('');
  const [users, setUsers] = useState([]);
  const [isConnected, setIsConnected] = useState(false);
  
  const socketRef = useRef();
  const messagesEndRef = useRef();

  useEffect(() => {
    // Connect to chat server
    socketRef.current = io(CHAT_SERVER);
    
    socketRef.current.emit('join chat room', { roomID, username, userId });
    
    socketRef.current.on('connect', () => {
      setIsConnected(true);
    });
    
    socketRef.current.on('disconnect', () => {
      setIsConnected(false);
    });
    
    socketRef.current.on('chat history', (history) => {
      setMessages(history);
    });
    
    socketRef.current.on('chat message', (message) => {
      setMessages(prev => [...prev, message]);
    });
    
    socketRef.current.on('chat users updated', (usersList) => {
      setUsers(usersList);
    });
    
    // Load initial chat history from API
    fetchChatHistory();
    
    return () => {
      if (socketRef.current) {
        socketRef.current.disconnect();
      }
    };
  }, [roomID, username, userId]);
  
  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);
  
  const fetchChatHistory = async () => {
    try {
      const response = await fetch(`${CHAT_SERVER}/api/chat/${roomID}`);
      const data = await response.json();
      if (data.success) {
        setMessages(data.messages);
      }
    } catch (error) {
      console.error('Failed to fetch chat history:', error);
    }
  };
  
  const sendMessage = async (e) => {
    e.preventDefault();
    
    if (!newMessage.trim()) return;
    
    try {
      // Choose ONLY ONE method to prevent duplicate messages:
      
      // OPTION 1: Send via socket only (recommended for real-time)
      socketRef.current.emit('send chat message', {
        roomID,
        message: newMessage.trim(),
        username,
        userId
      });
      
      // OPTION 2: Send via REST API only (if you prefer REST)
      // await fetch(`${CHAT_SERVER}/api/chat/${roomID}`, {
      //   method: 'POST',
      //   headers: {
      //     'Content-Type': 'application/json',
      //   },
      //   body: JSON.stringify({
      //     message: newMessage.trim(),
      //     username,
      //     userId
      //   })
      // });
      
      setNewMessage('');
    } catch (error) {
      console.error('Failed to send message:', error);
    }
  };
  
  const formatTime = (timestamp) => {
    return new Date(timestamp).toLocaleTimeString([], { 
      hour: '2-digit', 
      minute: '2-digit' 
    });
  };

  return (
    <div className="group-chat-container">
      <div className="chat-header">
        <div className="chat-title">
          <h3>Group Chat</h3>
          <span className={`connection-status ${isConnected ? 'connected' : 'disconnected'}`}>
            ● {isConnected ? 'Connected' : 'Disconnected'}
          </span>
        </div>
        <div className="chat-users">
          <span className="users-count">{users.length} online</span>
          {onClose && (
            <button onClick={onClose} className="close-chat-btn">×</button>
          )}
        </div>
      </div>
      
      <div className="chat-messages">
        {messages.length === 0 ? (
          <div className="no-messages">
            <p>No messages yet. Start the conversation!</p>
          </div>
        ) : (
          messages.map((msg) => (
            <div 
              key={msg.id} 
              className={`message ${msg.userId === userId ? 'own-message' : ''}`}
            >
              <div className="message-header">
                <span className="message-username">{msg.username}</span>
                <span className="message-time">{formatTime(msg.timestamp)}</span>
              </div>
              <div className="message-content">{msg.message}</div>
            </div>
          ))
        )}
        <div ref={messagesEndRef} />
      </div>
      
      <form onSubmit={sendMessage} className="chat-input-form">
        <input
          type="text"
          placeholder="Type your message..."
          value={newMessage}
          onChange={(e) => setNewMessage(e.target.value)}
          disabled={!isConnected}
        />
        <button 
          type="submit" 
          disabled={!newMessage.trim() || !isConnected}
        >
          Send
        </button>
      </form>
    </div>
  );
}
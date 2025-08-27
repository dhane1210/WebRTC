import React, { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import io from 'socket.io-client';
import Peer from 'simple-peer';

const SIGNALING_SERVER = import.meta.env.VITE_SIGNALING_SERVER || 'http://localhost:8000';

export default function Room() {
  const { roomID } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { username } = location.state || { username: 'User' };
  
  const [peers, setPeers] = useState([]);
  const [isAudioMuted, setIsAudioMuted] = useState(false);
  const [isVideoMuted, setIsVideoMuted] = useState(false);
  const [chatMessages, setChatMessages] = useState([]);
  const [newMessage, setNewMessage] = useState('');
  const [showChat, setShowChat] = useState(false);
  const [users, setUsers] = useState([]);
  const [isConnected, setIsConnected] = useState(false);
  
  const userVideo = useRef();
  const peersRef = useRef([]);
  const socketRef = useRef();
  const localStreamRef = useRef();
  const chatContainerRef = useRef();

  useEffect(() => {
    socketRef.current = io(SIGNALING_SERVER);
    
    // Request media with error handling
    navigator.mediaDevices.getUserMedia({ video: true, audio: true })
      .then(stream => {
        localStreamRef.current = stream;
        if (userVideo.current) {
          userVideo.current.srcObject = stream;
          userVideo.current.muted = true;
        }

        // Join room with username
        socketRef.current.emit('join room', { roomID, username });
        setIsConnected(true);

        socketRef.current.on('all users', users => {
          console.log('All users in room:', users);
          const peersBuilt = users.map(user => {
            const peer = createPeer(user.id, socketRef.current.id, stream);
            peersRef.current.push({ 
              peerID: user.id, 
              peer, 
              username: user.username 
            });
            return { peerID: user.id, peer, username: user.username };
          });
          setPeers(peersBuilt);
          setUsers([...users, { id: socketRef.current.id, username }]);
        });

        socketRef.current.on('user joined', payload => {
          console.log('User joined:', payload);
          // Only create peer if we're not the one joining
          if (payload.callerID !== socketRef.current.id) {
            const peer = addPeer(payload.signal, payload.callerID, stream);
            peersRef.current.push({ 
              peerID: payload.callerID, 
              peer, 
              username: payload.username 
            });
            setPeers(users => [...users, { 
              peerID: payload.callerID, 
              peer, 
              username: payload.username 
            }]);
            setUsers(users => [...users, { 
              id: payload.callerID, 
              username: payload.username 
            }]);
            
            // Notification
            addChatMessage('system', `${payload.username} joined the room`);
          }
        });

        socketRef.current.on('receiving returned signal', payload => {
          console.log('Receiving returned signal:', payload);
          const item = peersRef.current.find(p => p.peerID === payload.id);
          if (item) {
            item.peer.signal(payload.signal);
          }
        });

        socketRef.current.on('room full', () => {
          alert('Room is full (max 4 participants)');
          navigate('/');
        });

        socketRef.current.on('user left', id => {
          console.log('User left:', id);
          const peerObj = peersRef.current.find(p => p.peerID === id);
          const leftUsername = users.find(u => u.id === id)?.username || 'User';
          
          if (peerObj) {
            peerObj.peer.destroy();
          }
          peersRef.current = peersRef.current.filter(p => p.peerID !== id);
          setPeers(peers => peers.filter(p => p.peerID !== id));
          setUsers(users => users.filter(u => u.id !== id));
          
          // Notification
          addChatMessage('system', `${leftUsername} left the room`);
        });

        // Chat functionality
        socketRef.current.on('chat message', (payload) => {
          addChatMessage(payload.userId, payload.message, payload.username);
        });
      })
      .catch(error => {
        console.error('Error accessing media devices:', error);
        alert('Could not access your camera and microphone. Please check permissions.');
        navigate('/');
      });

    return () => {
      if (socketRef.current) socketRef.current.disconnect();
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach(t => t.stop());
      }
      peersRef.current.forEach(p => {
        if (p.peer) {
          p.peer.destroy();
        }
      });
      setIsConnected(false);
    };
  }, [roomID, username, navigate]);

  // Auto-scroll chat to bottom
  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
    }
  }, [chatMessages]);

  function createPeer(userToSignal, callerID, stream) {
    const peer = new Peer({
      initiator: true,
      trickle: false,
      stream: stream,
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' }
        ]
      }
    });

    peer.on('signal', signal => {
      socketRef.current.emit('sending signal', { 
        userToSignal, 
        callerID, 
        signal,
        username 
      });
    });

    peer.on('error', err => {
      console.error('Peer error:', err);
    });

    peer.on('connect', () => {
      console.log('Peer connected:', userToSignal);
    });

    return peer;
  }

  function addPeer(incomingSignal, callerID, stream) {
    const peer = new Peer({
      initiator: false,
      trickle: false,
      stream: stream,
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' }
        ]
      }
    });

    peer.on('signal', signal => {
      socketRef.current.emit('returning signal', { 
        signal, 
        callerID 
      });
    });

    peer.on('error', err => {
      console.error('Peer error:', err);
    });

    peer.on('connect', () => {
      console.log('Peer connected:', callerID);
    });

    try {
      peer.signal(incomingSignal);
    } catch (error) {
      console.error('Error signaling peer:', error);
    }

    return peer;
  }

  const toggleAudio = () => {
    if (localStreamRef.current) {
      const audioTracks = localStreamRef.current.getAudioTracks();
      audioTracks.forEach(track => {
        track.enabled = !track.enabled;
      });
      setIsAudioMuted(!isAudioMuted);
    }
  };

  const toggleVideo = () => {
    if (localStreamRef.current) {
      const videoTracks = localStreamRef.current.getVideoTracks();
      videoTracks.forEach(track => {
        track.enabled = !track.enabled;
      });
      setIsVideoMuted(!isVideoMuted);
    }
  };

  const addChatMessage = (userId, message, username = 'User') => {
    const isOwn = userId === socketRef.current?.id;
    setChatMessages(prev => [...prev, {
      id: Date.now(),
      userId,
      username: isOwn ? 'You' : username,
      message,
      isOwn,
      timestamp: new Date()
    }]);
  };

  const sendMessage = (e) => {
    e.preventDefault();
    if (!newMessage.trim()) return;
    
    socketRef.current.emit('chat message', {
      roomID,
      message: newMessage,
      username
    });
    
    addChatMessage(socketRef.current.id, newMessage, username);
    setNewMessage('');
  };

  const copyRoomId = () => {
    navigator.clipboard.writeText(roomID);
    alert('Room ID copied to clipboard!');
  };

  const leaveCall = () => {
    navigate('/');
  };

  const reconnect = () => {
    if (localStreamRef.current && socketRef.current) {
      // Reinitialize connections
      peersRef.current.forEach(p => p.peer.destroy());
      peersRef.current = [];
      setPeers([]);
      
      socketRef.current.emit('join room', { roomID, username });
    }
  };

  return (
    <div className="room">
      <div className="room-header">
        <div>
          <h2>Room: {roomID}</h2>
          <p>{users.length} participant{users.length !== 1 ? 's' : ''} • 
            Status: {isConnected ? 'Connected' : 'Disconnected'}
          </p>
        </div>
        <div className="header-actions">
          <button onClick={copyRoomId} className="secondary-btn">
            Copy Room ID
          </button>
          <button onClick={reconnect} className="secondary-btn" style={{marginLeft: '10px'}}>
            Reconnect
          </button>
        </div>
      </div>

      <div className="video-grid">
        <div className="video-container">
          <video 
            muted 
            ref={userVideo} 
            autoPlay 
            playsInline 
            className="video" 
          />
          <div className="video-overlay">
            {username} (You) {isAudioMuted ? '🔇' : '🔊'} {isVideoMuted ? '❌' : '📹'}
          </div>
        </div>
        
        {peers.map((p) => (
          <Video key={p.peerID} peer={p.peer} username={p.username} />
        ))}
      </div>

      <div className="controls">
        <button 
          onClick={toggleAudio} 
          className={`control-btn ${isAudioMuted ? 'muted' : ''}`}
          title={isAudioMuted ? 'Unmute' : 'Mute'}
        >
          {isAudioMuted ? '🔇' : '🔊'}
        </button>
        
        <button 
          onClick={toggleVideo} 
          className="control-btn"
          title={isVideoMuted ? 'Enable Video' : 'Disable Video'}
        >
          {isVideoMuted ? '❌' : '📹'}
        </button>
        
        <button 
          onClick={() => setShowChat(!showChat)} 
          className="control-btn"
          title="Chat"
        >
          💬
        </button>
        
        <button 
          onClick={leaveCall} 
          className="control-btn"
          style={{background: '#fc8181'}}
          title="Leave Call"
        >
          📞
        </button>
      </div>

      {showChat && (
        <div className="chat-container">
          <div className="chat-header">
            Chat ({chatMessages.length})
          </div>
          <div className="chat-messages" ref={chatContainerRef}>
            {chatMessages.map(msg => (
              <div 
                key={msg.id} 
                className={`message ${msg.isOwn ? 'own' : ''}`}
              >
                <strong>{msg.username}:</strong> {msg.message}
                <span className="message-time">
                  {msg.timestamp.toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
          <form onSubmit={sendMessage} className="chat-input">
            <input
              type="text"
              placeholder="Type a message..."
              value={newMessage}
              onChange={(e) => setNewMessage(e.target.value)}
            />
            <button type="submit">Send</button>
          </form>
        </div>
      )}
    </div>
  );
}

function Video({ peer, username }) {
  const ref = useRef();
  const [isMuted, setIsMuted] = useState(false);
  const [hasVideo, setHasVideo] = useState(false);

  useEffect(() => {
    if (!peer) return;

    const handleStream = (stream) => {
      if (ref.current) {
        ref.current.srcObject = stream;
        setHasVideo(true);
        
        // Check if audio is available
        const audioTracks = stream.getAudioTracks();
        setIsMuted(!audioTracks.length || !audioTracks[0]?.enabled);
      }
    };

    peer.on('stream', handleStream);
    
    peer.on('error', (err) => {
      console.error('Video peer error:', err);
      setHasVideo(false);
    });

    return () => {
      peer.off('stream', handleStream);
      peer.off('error');
    };
  }, [peer]);

  return (
    <div className="video-container">
      <video 
        ref={ref} 
        autoPlay 
        playsInline 
        className="video" 
        style={{ backgroundColor: hasVideo ? 'transparent' : '#000' }}
      />
      <div className="video-overlay">
        {username} {isMuted ? '🔇' : '🔊'} 
        {!hasVideo && ' (No video)'}
      </div>
    </div>
  );
}
import { Routes, Route, Link } from "react-router-dom";
import CreateRoom from "./routes/CreateRoom";
import Room from "./routes/Room";
import GroupChatRoom from "./routes/GroupChatRoom";
import "./App.css";

export default function App() {
  return (
    <div>
      <nav className="app-nav">
        <div className="nav-container">
          <h1>WebRTC App</h1>
          <div className="nav-links">
            <Link to="/">Video Chat</Link>
            <Link to="/chat">Text Chat</Link>
          </div>
        </div>
      </nav>
      
      <Routes>
        <Route path="/" element={<CreateRoom />} />
        <Route path="/room/:roomID" element={<Room />} />
        <Route path="/chat" element={<GroupChatRoom />} />
      </Routes>
    </div>
  );
}
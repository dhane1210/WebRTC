import { Routes, Route } from "react-router-dom";
import CreateRoom from "./routes/CreateRoom";
import Room from "./routes/Room";
import "./App.css";

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<CreateRoom />} />
      <Route path="/room/:roomID" element={<Room />} />
    </Routes>
  );
}

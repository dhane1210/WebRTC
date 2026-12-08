# Mindful — Realtime Services

![Node.js](https://img.shields.io/badge/Node.js-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![Socket.IO](https://img.shields.io/badge/Socket.IO-010101?style=flat-square&logo=socketdotio&logoColor=white)
![WebRTC](https://img.shields.io/badge/WebRTC-333333?style=flat-square&logo=webrtc&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=flat-square&logo=docker&logoColor=white)

## Overview

Mindful Realtime provides the real-time communication infrastructure for the Mindful mental wellbeing and community platform.

The repository contains two independently running Node.js services responsible for authenticated community messaging and WebRTC video meeting signaling.

Both services integrate with the Spring Boot backend to verify user identity, community membership, and meeting participation.

## Core Features

### Real-Time Community Messaging

- Authenticated Socket.IO connections
- Community-based chat rooms
- Community membership authorization
- Persistent message storage through Spring Boot
- Server-verified sender identity
- Message delivery acknowledgements
- Reconnection support
- Access revocation handling

### WebRTC Video Meetings

- Authenticated signaling connections
- Meeting participation verification
- Peer-to-peer audio and video communication
- SDP offer and answer exchange
- Participant discovery
- Meeting room management
- Participant departure notifications
- Connection recovery
- Authorization-based participant eviction

## System Architecture

```mermaid
flowchart TD
    Browser["Mindful Frontend"]
    Proxy["Nginx Reverse Proxy"]
    Chat["Socket.IO Chat Service"]
    Signal["WebRTC Signaling Service"]
    Backend["Spring Boot Backend"]
    DB[("MySQL")]

    Browser --> Proxy
    Proxy --> Chat
    Proxy --> Signal
    Proxy --> Backend

    Chat --> Backend
    Signal --> Backend
    Backend --> DB
```

The real-time services delegate application authorization and persistent business records to the Spring Boot backend.

## WebRTC Communication

```mermaid
flowchart LR
    A["Participant A"]
    B["Participant B"]
    Signal["Signaling Server"]

    A <-->|Signaling| Signal
    B <-->|Signaling| Signal
    A <-->|Peer-to-peer media| B
```

The signaling service coordinates peer discovery and connection negotiation. Audio and video streams are exchanged between browser peers using native WebRTC APIs.

The local meeting implementation uses a small peer-to-peer mesh. Connectivity across restrictive external networks depends on appropriate ICE and TURN infrastructure.

## Technology Stack

| Category | Technology |
|---|---|
| Runtime | Node.js |
| Language | JavaScript |
| Real-time messaging | Socket.IO |
| Media communication | WebRTC |
| Authentication integration | JWT and Spring Boot REST APIs |
| Persistence integration | Spring Boot and MySQL |
| Containerization | Docker, Docker Compose |
| Reverse proxy | Nginx |
| Task automation | Go Task |

## Engineering Highlights

- **Service separation:** Independent messaging and signaling processes.
- **Backend-driven authorization:** User identity and resource permissions are validated through the main application backend.
- **Persistent messaging:** Community messages are stored in MySQL through authenticated REST requests.
- **Room isolation:** Chat and meeting participants are restricted to authorized rooms.
- **Connection lifecycle management:** Join, leave, reconnect, and disconnect handling.
- **Failure handling:** Invalid requests and upstream service failures are handled without bypassing authorization.
- **Containerized development:** Independently running services connected through a shared Docker network.

## Project Structure

```text
mindful-realtime/
├── webrtc-group/
│   └── server/
│       ├── chat-server.js
│       ├── server.js
│       ├── package.json
│       └── package-lock.json
├── Taskfile.yml
└── README.md
```

## Getting Started

### Prerequisites

- Git
- Node.js 22
- npm
- Docker Engine
- Docker Compose
- Go Task
- Running Mindful backend

### Clone the Repository

```bash
git clone https://github.com/dhane1210/mindful-realtime.git

cd mindful-realtime
```

### Install Dependencies

For local Node.js development:

```bash
cd webrtc-group/server

npm ci
```

### Environment Configuration

Configure the backend API address and allowed browser origin using the provided environment template.

The Spring Boot backend must be accessible to both real-time services.

Default standalone service ports:

| Service | Port |
|---|---|
| Community messaging | 8001 |
| WebRTC signaling | 8000 |

## Running with Docker

From the repository root:

```bash
task build
task up
task status
```

For complete application usage, start the Mindful backend and frontend using their respective repositories.

In the containerized application, Nginx routes Socket.IO traffic to the appropriate real-time service.

## Task Commands

| Command | Description |
|---|---|
| `task build` | Build service images |
| `task up` | Start real-time services |
| `task down` | Stop real-time services |
| `task restart` | Restart services |
| `task logs` | Display recent logs |
| `task status` | Display container status |
| `task test` | Run automated tests |

## Testing

Run the automated service tests from the repository root:

```bash
task test
```

Test coverage includes:

- Authentication and authorization
- Community room access
- Message persistence contracts
- Invalid request handling
- Meeting participation
- Signaling authorization
- Participant eviction and connection lifecycle behavior

## Related Repositories

| Repository | Description |
|---|---|
| [Mindful Backend](https://github.com/dhane1210/mindful-backend) | Spring Boot REST APIs and business logic |
| [Mindful Frontend](https://github.com/dhane1210/mindful-frontend) | React and TypeScript application |
| [Mindful NLP Service](https://github.com/dhane1210/mindful-nlp-service) | MentalBERT text classification |

## Author

**Dhanesha Manorathne**

[GitHub](https://github.com/dhane1210)

Developed as the real-time communication layer of the Mindful platform, incorporating authenticated WebSocket communication, peer-to-peer media connections, and containerized service integration.

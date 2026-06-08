# Spur AI Live Chat Widget — Backend (Gemini Edition)

An upgraded, production-ready backend for a customer engagement & automation AI chat widget. Built using Node.js, Express, TypeScript, PostgreSQL, Prisma, and the official Google Gen AI SDK.

This implementation represents a founding-engineer-level architecture designed for maximum reliability, cost control, premium user experience (streaming responses), and future expansion (such as plugging in WhatsApp, Instagram, or Facebook channels).

---

## 🚀 Key Upgrades & Architectural Highlights

1. **Layered Clean Architecture (separation of concerns)**:
   - **Routes & Middlewares**: Handles security (`helmet`), CORS, and JSON parsing. Uses Zod for input validation (rejecting empty values, sanitizing inputs, and safely truncating over-long messages).
   - **Controllers**: Orchestrates API requests, manages Server-Sent Events (SSE) connections, and handles client disconnect gracefully to terminate active LLM calls.
   - **Services (`ChatService`, `LLMService`)**: Contains the core business logic. Completely decouples the Gemini model logic from the database logging layer.
   - **Repositories (`ConversationRepository`, `MessageRepository`)**: Abstracts Prisma ORM database interactions.
2. **Real-time Streaming (Server-Sent Events)**:
   - Instead of making the user wait for the entire AI completion (which can take 5-10 seconds), responses are streamed token-by-token using standard SSE.
3. **Advanced Tool Calling (Function Calling)**:
   - Equipped the agent with tools: `get_store_policy` (queries database FAQs) and `check_order_status` (retrieves real-time tracking from order systems).
   - Enables a fully "agentic" experience where the LLM can query the DB and react dynamically.
4. **Resilient Conversation History & Cost Control**:
   - Stores all conversation states (user message, assistant's tool-calling request, tool execution results, and final synthesized assistant responses) in PostgreSQL.
   - Automatically truncates history to the last 20 messages before sending to Gemini to prevent token bloat and save costs.
5. **Robust Error Handling**:
   - Global error middleware catches system exceptions and returns polite, user-friendly JSON payloads.
   - Streams are wrapped in try-catch-finally loops to send graceful error-state chunks before terminating if any network or API issue arises.

---

## 🛠️ Step-by-Step Local Setup

### 1. Clone & Install Dependencies
Navigate to the directory and install all node packages:
```bash
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to create `.env`:
```bash
cp .env.example .env
```
Open `.env` and configure:
- `PORT`: Server port (defaults to `5000`)
- `DATABASE_URL`: Connection string for your PostgreSQL database (e.g., local Postgres or Neon DB)
- `GEMINI_API_KEY`: Your real Google Gemini API Key

### 3. Setup Database (Migrations & Seed)
Run the Prisma migration to create the tables in your PostgreSQL database, and seed it with store knowledge (FAQs):
```bash
# Run migrations and generate Prisma Client
npx prisma migrate dev --name init

# Seed FAQs (shipping policy, return policy, support hours, order tracking)
npm run prisma:seed
```

### 4. Run the Server
Start the development server with hot-reloading:
```bash
npm run dev
```
The server will start at `http://localhost:5000`.

---

## 🧪 Running Tests
This project includes a comprehensive Supertest + Jest integration suite testing routes, Zod input validation, error bounds, and database model handlers using mocked Gemini interactions.

To run tests:
```bash
npm test
```

---

## 🗺️ API Endpoints

### 1. Health Check
`GET /health`
- **Response (200)**:
  ```json
  {
    "status": "healthy",
    "timestamp": "2026-06-08T06:00:00.000Z"
  }
  ```

### 2. Get Chat History
`GET /api/chat/history/:conversationId`
- **Params**: `conversationId` (UUID)
- **Response (200)**:
  ```json
  {
    "success": true,
    "data": [
      {
        "id": "msg-uuid",
        "conversationId": "conv-uuid",
        "role": "user",
        "content": "What is your return policy?",
        "toolCalls": null,
        "createdAt": "2026-06-08T06:01:00.000Z"
      },
      {
        "id": "msg-uuid-2",
        "conversationId": "conv-uuid",
        "role": "assistant",
        "content": "We offer a 30-day return policy...",
        "toolCalls": null,
        "createdAt": "2026-06-08T06:01:05.000Z"
      }
    ]
  }
  ```

### 3. Send Message (Server-Sent Events Stream)
`POST /api/chat/message`
- **Headers**: `Content-Type: application/json`
- **Body**:
  ```json
  {
    "message": "Do you ship to Canada?",
    "conversationId": "d3b07384-d113-4ec6-a558-7beb2d68b23f" // Optional: omit to start a new chat
  }
  ```
- **SSE Stream Chunks**:
  - `session`: Sent first to return the newly generated/resolved UUID session ID.
    ```json
    { "type": "session", "content": "d3b07384-d113-4ec6-a558-7beb2d68b23f" }
    ```
  - `tool-call`: Sent if the agent decides to invoke a backend tool.
    ```json
    { "type": "tool-call", "content": "{\"topic\":\"shipping_policy\"}", "name": "get_store_policy", "toolCallId": "call_abc" }
    ```
  - `tool-result`: Sent when the backend executes the tool and passes findings back to the LLM.
    ```json
    { "type": "tool-result", "content": "We ship to USA, Canada...", "name": "get_store_policy", "toolCallId": "call_abc" }
    ```
  - `text`: Word-by-word streaming token deltas.
    ```json
    { "type": "text", "content": "Yes" }
    ```
  - `done`: Final chunk indicating completion.
    ```json
    { "type": "done", "content": "" }
    ```

---

## 📈 Extensibility & Future Integrations
Since we completely decoupled Express controllers and database logic into a dedicated `ChatService`, adding channels like **WhatsApp** or **Instagram** is trivial:
1. Create a WhatsApp webhook endpoint inside `src/routes/whatsappRoutes.ts`.
2. Upon receiving an incoming message webhook, extract the WhatsApp number (use it as `conversationId` or map it to a session).
3. Invoke `ChatService.handleUserMessage(text, mappedSessionId, (chunk) => { ... })`.
4. In the chunk callback, send the text chunk or buffer it to send as a complete reply via WhatsApp API!
This reuse of core business logic highlights the enterprise-ready design.

---

## 🏗️ Technical Trade-offs & Decisions
- **PostgreSQL over SQLite**: SQLite is easier to set up but PostgreSQL represents what Spur uses in production. This allows utilizing json-b columns in Prisma for saving tool call payloads cleanly, keeping the schema normalized yet flexible.
- **Direct Google Gen AI SDK**: Direct SDK utilization removes massive package overhead, increases raw performance, and gives full type safety. It ensures the codebase compiles quickly, remains readable, and is easily maintainable without breaking changes from third-party framework updates.
- **Cost Controls**: We implemented active history boundaries (20 messages cap) and string truncation (1000 chars limit) on input to avoid runaway Gemini invoices.

---

**Built with ❤️ for the Spur Founding Full-Stack Engineer Assignment.**

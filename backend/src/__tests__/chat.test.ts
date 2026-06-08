import request from "supertest";
import app from "../index.js";
import prisma from "../lib/prisma.js";
import { GoogleGenAI } from "@google/genai";

// Mock the modern @google/genai SDK
// We define the mock functions and Type enum inside the factory to hoist cleanly with no TDZ issues.
jest.mock("@google/genai", () => {
  const mockGen = jest.fn();
  const mockGenStream = jest.fn();
  
  // Mock Type enum values so they resolve perfectly during tests
  const Type = {
    OBJECT: "OBJECT",
    STRING: "STRING",
  };

  return {
    GoogleGenAI: jest.fn().mockImplementation(() => {
      return {
        models: {
          generateContent: mockGen,
          generateContentStream: mockGenStream,
        },
      };
    }),
    Type, // Export Type enum mock
  };
});

describe("Spur Chat Backend API Tests (Google Gemini)", () => {
  let mockGenerateContent: jest.Mock;
  let mockGenerateContentStream: jest.Mock;

  beforeAll(() => {
    // Set a dummy API Key for testing
    process.env.GEMINI_API_KEY = "sk-mock-gemini-key-for-testing-purposes";

    // Resolve the active mocked functions from a test instance
    const aiInstance = new GoogleGenAI({ apiKey: "" }) as any;
    mockGenerateContent = aiInstance.models.generateContent;
    mockGenerateContentStream = aiInstance.models.generateContentStream;
  });

  afterAll(async () => {
    // Disconnect Prisma
    await prisma.$disconnect();
  });

  beforeEach(() => {
    // Clear mock calls and implementations before each test
    mockGenerateContent.mockClear();
    mockGenerateContentStream.mockClear();
  });

  describe("GET /health", () => {
    it("should return a 200 status and healthy status message", async () => {
      const res = await request(app).get("/health");
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty("status", "healthy");
      expect(res.body).toHaveProperty("timestamp");
    });
  });

  describe("POST /api/chat/message (Validation)", () => {
    it("should reject an empty message with 400 Bad Request", async () => {
      const res = await request(app)
        .post("/api/chat/message")
        .send({ message: "" });
      
      expect(res.status).toBe(400);
      expect(res.body).toHaveProperty("error", "Validation Error");
      expect(res.body.details[0]).toHaveProperty("message", "Message cannot be empty.");
    });

    it("should reject a message of only spaces with 400 Bad Request", async () => {
      const res = await request(app)
        .post("/api/chat/message")
        .send({ message: "    " });
      
      expect(res.status).toBe(400);
      expect(res.body).toHaveProperty("error", "Validation Error");
    });

    it("should reject an invalid UUID format for conversationId", async () => {
      const res = await request(app)
        .post("/api/chat/message")
        .send({ message: "Hello", conversationId: "not-a-uuid" });
      
      expect(res.status).toBe(400);
      expect(res.body).toHaveProperty("error", "Validation Error");
      expect(res.body.details[0]).toHaveProperty("message", "Invalid Conversation/Session ID format.");
    });
  });

  describe("GET /api/chat/history/:conversationId (Validation)", () => {
    it("should reject an invalid UUID format as a 400 Bad Request", async () => {
      const res = await request(app).get("/api/chat/history/invalid-uuid-123");
      expect(res.status).toBe(400);
      expect(res.body).toHaveProperty("error", "Validation Error");
      expect(res.body.details[0]).toHaveProperty("message", "Invalid Conversation ID format.");
    });

    it("should return 404 for a valid UUID that does not exist in the database", async () => {
      const nonExistentUuid = "d3b07384-d113-4ec6-a558-7beb2d68b23f";
      const res = await request(app).get(`/api/chat/history/${nonExistentUuid}`);
      expect(res.status).toBe(404);
      expect(res.body).toHaveProperty("success", false);
      expect(res.body.error).toContain("Conversation not found");
    });
  });

  describe("POST /api/chat/message (End-to-End Chat Streaming with Mocked Gemini LLM)", () => {
    it("should execute the Gemini tool calling loop, record messages to DB, and stream back SSE chunks", async () => {
      // Mock Content Response 1: Gemini chooses to run the "get_store_policy" tool
      const mockCompletionResponse1 = {
        functionCalls: [
          {
            name: "get_store_policy",
            args: { topic: "shipping_policy" },
          },
        ],
      };

      // Mock Content Response 2: Second iteration, Gemini has no further tool calls and is done evaluating
      const mockCompletionResponse2 = {
        functionCalls: null,
      };

      // Mock Stream Chunks: Yields final text delta contents
      const mockStreamChunks = [
        { text: "We " },
        { text: "ship " },
        { text: "worldwide." },
      ];

      // Define sequential responses with a simple local counter to be 100% deterministic
      let nonStreamCallCount = 0;
      mockGenerateContent.mockImplementation(async () => {
        nonStreamCallCount++;
        if (nonStreamCallCount === 1) {
          return mockCompletionResponse1;
        }
        return mockCompletionResponse2;
      });

      mockGenerateContentStream.mockImplementation(async () => {
        // Return an async iterable object for streaming chunks
        return (async function* () {
          for (const chunk of mockStreamChunks) {
            yield chunk;
          }
        })();
      });

      // 2. Fire the Supertest request and buffer the SSE stream chunks manually
      let rawStreamResponse = "";
      const sseResponse = await request(app)
        .post("/api/chat/message")
        .set("Accept", "text/event-stream")
        .send({ message: "Do you ship to USA?", stream: true })
        .buffer(true)
        .parse((res, callback) => {
          res.on("data", (chunk) => {
            rawStreamResponse += chunk.toString();
          });
          res.on("end", () => {
            callback(null, rawStreamResponse);
          });
        });

      expect(sseResponse.status).toBe(200);
      expect(sseResponse.header["content-type"]).toBe("text/event-stream");

      // 3. Parse the SSE stream chunks
      const events = rawStreamResponse
        .split("\n\n")
        .filter((line) => line.startsWith("data: "))
        .map((line) => JSON.parse(line.replace("data: ", "")));

      // Asserting stream chunks sequence
      // Event 1: session ID creation
      expect(events[0]).toHaveProperty("type", "session");
      const conversationId = events[0].content;
      expect(conversationId).toBeDefined();

      // Event 2: tool-call trigger
      expect(events[1]).toHaveProperty("type", "tool-call");
      expect(events[1]).toHaveProperty("name", "get_store_policy");
      expect(JSON.parse(events[1].content)).toHaveProperty("topic", "shipping_policy");

      // Event 3: tool-result return
      expect(events[2]).toHaveProperty("type", "tool-result");
      expect(events[2]).toHaveProperty("name", "get_store_policy");
      expect(events[2].content).toContain("We ship to the USA"); // Authoritative FAQ text from seed DB

      // Event 4-6: Text stream deltas
      const textEvents = events.filter((e) => e.type === "text");
      expect(textEvents.length).toBe(3);
      expect(textEvents[0].content).toBe("We ");
      expect(textEvents[1].content).toBe("ship ");
      expect(textEvents[2].content).toBe("worldwide.");

      // Event 7: done completion signal
      expect(events[events.length - 1]).toHaveProperty("type", "done");

      // 4. Verify Database Persistence (Prisma)
      const messagesInDb = await prisma.message.findMany({
        where: { conversationId },
        orderBy: { createdAt: "asc" },
      });

      // Expected persisted message trace:
      // Row 1: user message
      expect(messagesInDb[0]).toHaveProperty("role", "user");
      expect(messagesInDb[0]).toHaveProperty("content", "Do you ship to USA?");

      // Row 2: assistant message representing the tool calls trigger
      expect(messagesInDb[1]).toHaveProperty("role", "assistant");
      expect(messagesInDb[1].content).toBeNull();
      expect(messagesInDb[1].toolCalls).toBeDefined();

      // Row 3: tool execution results
      expect(messagesInDb[2]).toHaveProperty("role", "tool");
      expect(messagesInDb[2].content).toContain("We ship to the USA");

      // Row 4: final streamed assistant response
      expect(messagesInDb[3]).toHaveProperty("role", "assistant");
      expect(messagesInDb[3].content).toBe("We ship worldwide.");

      // Clean up the created conversation from the DB so the tests are self-cleaning
      await prisma.conversation.delete({
        where: { id: conversationId },
      });
    });
  });
});

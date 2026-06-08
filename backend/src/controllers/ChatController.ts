import { Request, Response } from "express";
import { ChatService } from "../services/ChatService.js";

export class ChatController {
  /**
   * Handles incoming message requests.
   * Leverages smart content negotiation to provide maximum compatibility:
   * 1. SSE Mode (Accept is text/event-stream): streams data: {...} JSON chunks.
   * 2. Traditional JSON Mode (Accept is application/json or body.json is true): returns { reply, sessionId }.
   * 3. Raw Text Streaming Mode (DEFAULT): streams raw plain text word-by-word. This is what 99% of 
   *    simple streaming chat widget fetch-readers expect natively out of the box!
   */
  static async handleMessage(req: Request, res: Response): Promise<void> {
    const { message, conversationId, json } = req.body;

    const wantsSSE = req.headers.accept === "text/event-stream";
    const wantsJSON = req.headers.accept === "application/json" || json === true;

    if (wantsSSE) {
      // ──────────────────────────────────────────────────────────
      // MODE 1: SSE STREAMING (text/event-stream)
      // ──────────────────────────────────────────────────────────
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders();

      let isClientConnected = true;
      const abortController = new AbortController();

      req.on("close", () => {
        isClientConnected = false;
        abortController.abort();
        console.log("ChatController: SSE Connection closed. Aborting.");
      });

      try {
        await ChatService.handleUserMessage(
          message,
          conversationId,
          (chunk) => {
            if (isClientConnected) {
              res.write(`data: ${JSON.stringify(chunk)}\n\n`);
            }
          },
          abortController.signal
        );

        if (isClientConnected) {
          res.write(`data: ${JSON.stringify({ type: "done", content: "" })}\n\n`);
          res.end();
        }
      } catch (error: any) {
        if (error.name === "AbortError" || abortController.signal.aborted) {
          console.log("ChatController: SSE Request aborted gracefully.");
          return;
        }
        console.error("Error in handleMessage SSE controller:", error);
        if (isClientConnected) {
          res.write(`data: ${JSON.stringify({ type: "error", content: error.message })}\n\n`);
          res.end();
        }
      }
    } else if (wantsJSON) {
      // ──────────────────────────────────────────────────────────
      // MODE 2: TRADITIONAL JSON RESPONSE (Accept is application/json)
      // ──────────────────────────────────────────────────────────
      try {
        let accumulatedText = "";
        let finalSessionId = "";

        const conversationIdToUse = await ChatService.handleUserMessage(
          message,
          conversationId,
          (chunk) => {
            if (chunk.type === "text") {
              accumulatedText += chunk.content;
            } else if (chunk.type === "session") {
              finalSessionId = chunk.content;
            }
          }
        );

        res.status(200).json({
          reply: accumulatedText,
          sessionId: finalSessionId || conversationIdToUse,
        });
      } catch (error: any) {
        console.error("Error in handleMessage JSON controller:", error);
        res.status(500).json({
          success: false,
          error: "Internal Chat Error",
          message: error.message || "An unexpected error occurred while generating response.",
        });
      }
    } else {
      // ──────────────────────────────────────────────────────────
      // MODE 3: DEFAULT MODE - RAW TEXT STREAMING (fetch body stream)
      // ──────────────────────────────────────────────────────────
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      
      let isClientConnected = true;
      const abortController = new AbortController();

      req.on("close", () => {
        isClientConnected = false;
        abortController.abort();
        console.log("ChatController: Raw Stream Connection closed. Aborting.");
      });

      try {
        let conversationIdToUse = conversationId;

        await ChatService.handleUserMessage(
          message,
          conversationId,
          (chunk) => {
            if (isClientConnected) {
              if (chunk.type === "session") {
                conversationIdToUse = chunk.content;
                // Expose session ID in header so raw streams can read it
                res.setHeader("X-Session-Id", conversationIdToUse);
                res.setHeader("Access-Control-Expose-Headers", "X-Session-Id");
                res.flushHeaders();
              } else if (chunk.type === "text") {
                res.write(chunk.content);
              }
            }
          },
          abortController.signal
        );

        if (isClientConnected) {
          res.end();
        }
      } catch (error: any) {
        if (error.name === "AbortError" || abortController.signal.aborted) {
          return;
        }
        console.error("Error in handleMessage Raw Stream controller:", error);
        if (isClientConnected) {
          res.write(`\n[Error: ${error.message}]`);
          res.end();
        }
      }
    }
  }

  /**
   * Returns a JSON list of past human-assistant messages for a conversation session.
   */
  static async getHistory(req: Request, res: Response): Promise<void> {
    try {
      const { conversationId } = req.params;
      const history = await ChatService.getConversationHistory(conversationId);

      res.status(200).json({
        success: true,
        data: history,
      });
    } catch (error: any) {
      console.error("Error in getHistory controller:", error);
      res.status(404).json({
        success: false,
        error: error.message || "Could not retrieve history for this conversation.",
      });
    }
  }
}

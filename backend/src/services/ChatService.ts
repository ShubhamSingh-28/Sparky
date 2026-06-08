import { ConversationRepository } from "../repositories/ConversationRepository.js";
import { MessageRepository } from "../repositories/MessageRepository.js";
import { LLMService } from "./LLMService.js";

export class ChatService {
  /**
   * Orchestrates the incoming message flow:
   * 1. Resolves/Creates the conversation.
   * 2. Saves the user's message.
   * 3. Fetches past history (with truncation limits).
   * 4. Triggers the Gemini streaming engine (with AbortSignal support).
   * 5. Persists the final assistant message and any executed tool calls.
   */
  static async handleUserMessage(
    userMessageText: string,
    conversationId?: string,
    onChunk?: (chunk: { type: "text" | "tool-call" | "tool-result" | "session" | "error"; content: string; name?: string; toolCallId?: string }) => void,
    signal?: AbortSignal
  ): Promise<string> {
    // 1. Resolve or create conversation
    let conversationIdToUse = conversationId;
    if (!conversationIdToUse) {
      const newConv = await ConversationRepository.create();
      conversationIdToUse = newConv.id;
    } else {
      const existingConv = await ConversationRepository.findById(conversationIdToUse);
      if (!existingConv) {
        // Fallback: create a new one if specified ID does not exist
        const newConv = await ConversationRepository.create();
        conversationIdToUse = newConv.id;
      }
    }

    // Send session ID back to client as the first event so they can store it
    if (onChunk) {
      onChunk({ type: "session", content: conversationIdToUse });
    }

    // Warn the user inside the chat stream if the message was truncated
    if (userMessageText.includes("[Truncated by server due to length limit]") && onChunk) {
      onChunk({
        type: "text",
        content: "⚠️ *Notice: Your message exceeded the 1000-character limit and was truncated for performance.* \n\n",
      });
    }

    // 2. Persist user message to database
    await MessageRepository.create(conversationIdToUse, "user", userMessageText);

    if (signal?.aborted) {
      return conversationIdToUse;
    }

    // 3. Load historical messages for the LLM
    const pastMessages = await MessageRepository.findByConversationId(conversationIdToUse);

    // Cost/Token Control: Cap history to the last 20 messages to prevent token bloat
    const maxHistoryCount = 20;
    const boundedMessages = pastMessages.slice(-maxHistoryCount);

    // Convert flat database messages into structured Gemini Content parameters
    // We only pass human-readable user and model (assistant) text responses.
    // This keeps history clean, minimizes token usage, and completely avoids Gemini "thought_signature" errors.
    const geminiHistory: any[] = [];
    for (const msg of boundedMessages) {
      if (msg.role === "user" && msg.content) {
        geminiHistory.push({
          role: "user",
          parts: [{ text: msg.content }],
        });
      } else if (msg.role === "assistant" && msg.content) {
        geminiHistory.push({
          role: "model",
          parts: [{ text: msg.content }],
        });
      }
    }

    // Local state to accumulate the assistant's generation for saving to DB
    let accumulatedAssistantText = "";
    const pendingToolCalls: any[] = [];
    const pendingToolResults: any[] = [];

    // 4. Call LLM Service with streaming callback, passing the AbortSignal
    await LLMService.generateStreamingReply(geminiHistory, (chunk) => {
      // Forward the chunk to the controller/client
      if (onChunk) {
        onChunk(chunk);
      }

      // Record contents for db persistence at the end of the stream
      if (chunk.type === "text") {
        accumulatedAssistantText += chunk.content;
      } else if (chunk.type === "tool-call") {
        pendingToolCalls.push({
          toolCallId: chunk.toolCallId,
          name: chunk.name,
          args: JSON.parse(chunk.content),
        });
      } else if (chunk.type === "tool-result") {
        let parsedResult: any = chunk.content;
        try {
          parsedResult = JSON.parse(chunk.content);
        } catch {
          // Fallback to raw string if the content is not JSON (e.g. plain text policies)
        }
        pendingToolResults.push({
          toolCallId: chunk.toolCallId,
          name: chunk.name,
          result: parsedResult,
        });
      }
    }, signal);

    // If the request was aborted, we do not want to block execution, 
    // but we can exit early before database persistence to keep records clean.
    if (signal?.aborted) {
      console.log("ChatService: Aborted early. DB writes skipped.");
      return conversationIdToUse;
    }

    // 5. Persist the AI's responses to database
    // If the assistant performed a tool call, we save that interaction
    if (pendingToolCalls.length > 0) {
      await MessageRepository.create(
        conversationIdToUse,
        "assistant",
        null,
        pendingToolCalls
      );

      // Save each tool execution result
      for (const result of pendingToolResults) {
        await MessageRepository.create(
          conversationIdToUse,
          "tool",
          JSON.stringify(result.result),
          { toolCallId: result.toolCallId, name: result.name }
        );
      }
    }

    // Save final generated text message if any text was produced
    if (accumulatedAssistantText.trim() !== "") {
      await MessageRepository.create(
        conversationIdToUse,
        "assistant",
        accumulatedAssistantText
      );
    }

    return conversationIdToUse;
  }

  /**
   * Retrieves conversation history for UI reload.
   */
  static async getConversationHistory(conversationId: string) {
    const existing = await ConversationRepository.findById(conversationId);
    if (!existing) {
      throw new Error(`Conversation not found for ID: ${conversationId}`);
    }

    // Load only human-readable messages (user and assistant final answers)
    // We filter out raw 'tool' messages and assistant messages that ONLY had toolCalls (content is null)
    // to present a clean, beautiful chat history to the end user.
    const rawMessages = await MessageRepository.findByConversationId(conversationId);
    return rawMessages.filter(
      (msg) => msg.role === "user" || (msg.role === "assistant" && msg.content !== null && msg.content !== "")
    );
  }
}

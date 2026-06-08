import prisma from "../lib/prisma.js";
import { Message } from "@prisma/client";

export class MessageRepository {
  static async create(
    conversationId: string,
    role: "user" | "assistant" | "system" | "tool",
    content: string | null,
    toolCalls?: any
  ): Promise<Message> {
    return prisma.message.create({
      data: {
        conversationId,
        role,
        content,
        toolCalls: toolCalls || null,
      },
    });
  }

  static async findByConversationId(conversationId: string): Promise<Message[]> {
    return prisma.message.findMany({
      where: { conversationId },
      orderBy: { createdAt: "asc" },
    });
  }
}

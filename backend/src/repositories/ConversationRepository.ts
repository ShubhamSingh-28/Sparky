import prisma from "../lib/prisma.js";
import { Conversation } from "@prisma/client";

export class ConversationRepository {
  static async create(channel: string = "web_widget", metadata?: any): Promise<Conversation> {
    return prisma.conversation.create({
      data: {
        channel,
        metadata: metadata || {},
      },
    });
  }

  static async findById(id: string): Promise<Conversation | null> {
    return prisma.conversation.findUnique({
      where: { id },
    });
  }
}

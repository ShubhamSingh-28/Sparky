import { Router } from "express";
import { ChatController } from "../controllers/ChatController.js";
import { validateBody, validateParams, chatMessageSchema } from "../middlewares/validate.js";
import { z } from "zod";

const router = Router();

// Validation schema for conversationId parameter
const getHistoryParamsSchema = z.object({
  conversationId: z.string().uuid("Invalid Conversation ID format."),
});

router.post(
  "/message",
  validateBody(chatMessageSchema),
  ChatController.handleMessage
);

router.get(
  "/history/:conversationId",
  validateParams(getHistoryParamsSchema),
  ChatController.getHistory
);

export default router;

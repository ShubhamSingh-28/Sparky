import { Request, Response, NextFunction } from "express";
import { z, ZodError } from "zod";

export const chatMessageSchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, "Message cannot be empty.")
    .transform((val) => {
      // Truncate and warn if too long
      const LIMIT = 1000;
      if (val.length > LIMIT) {
        console.warn(`Input message exceeded length limit. Truncating to ${LIMIT} characters.`);
        return val.slice(0, LIMIT) + " [Truncated by server due to length limit]";
      }
      return val;
    }),
  conversationId: z.string().uuid("Invalid Conversation/Session ID format.").optional(),
});

export const validateBody = (schema: z.ZodSchema) => {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      req.body = await schema.parseAsync(req.body);
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        res.status(400).json({
          success: false,
          error: "Validation Error",
          details: error.errors.map((e) => ({ field: e.path.join("."), message: e.message })),
        });
        return;
      }
      res.status(400).json({ success: false, error: "Invalid Request Payload" });
    }
  };
};

export const validateParams = (schema: z.ZodSchema) => {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      req.params = await schema.parseAsync(req.params);
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        res.status(400).json({
          success: false,
          error: "Validation Error",
          details: error.errors.map((e) => ({ field: e.path.join("."), message: e.message })),
        });
        return;
      }
      res.status(400).json({ success: false, error: "Invalid Request Parameters" });
    }
  };
};

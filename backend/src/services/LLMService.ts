import { GoogleGenAI, Type } from "@google/genai";
import prisma from "../lib/prisma.js";

// Initialize the official Google Gen AI client with the Gemini API Key
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || "",
});

export class LLMService {
  /**
   * Generates a streaming response for the given conversation history using Google Gemini.
   * Manually handles the tool/function calling loop using the modern Google Gen AI SDK,
   * then streams the final text response back to the client.
   * Supports AbortSignal for immediate request cancellation upon client disconnect.
   */
  static async generateStreamingReply(
    history: any[], // Array of Gemini Content objects: { role: 'user'|'model'|'tool', parts: Part[] }
    onChunk: (chunk: {
      type: "text" | "tool-call" | "tool-result" | "error";
      content: string;
      name?: string;
      toolCallId?: string;
    }) => void,
    signal?: AbortSignal
  ): Promise<void> {
    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey || apiKey === "your-gemini-api-key-here" || apiKey.trim() === "") {
        throw new Error("Missing or invalid Gemini API Key. Please configure GEMINI_API_KEY in your environment.");
      }

      const systemPrompt = `You are "Sparky", a helpful, polite, and expert customer support AI agent for SparkCart, a premium eco-friendly store specializing in sustainable kitchenware, home decor, and zero-waste lifestyle products.

Guidelines:
1. Always be welcoming, warm, and highly professional.
2. Rely strictly on the tools provided to retrieve store policies (shipping, returns, store overview, support hours) and order tracking details. Do not invent details.
3. If a user asks a question about policies or hours, always call the 'get_store_policy' tool to fetch the authoritative answer.
4. If a user asks about their order status, check if they provided both the Order ID (must start with 'ORD-') and their email. If they didn't, politely ask for the missing details. Once provided, call the 'check_order_status' tool.
5. If you cannot find the answer via your tools, or if it lies outside our policies, politely guide the customer to email support at support@sparkcart.com or call 1-800-555-0199 (Mon-Fri 9AM-6PM EST).
6. Keep your final answers concise, readable, and structured using markdown where appropriate.`;

      const currentMessages: any[] = [...history];

      // Define our tool declarations for Gemini using Type enum for strict type safety
      const geminiTools = [
        {
          functionDeclarations: [
            {
              name: "get_store_policy",
              description: "Retrieve official store policy or overview.",
              parameters: {
                type: Type.OBJECT,
                properties: {
                  topic: {
                    type: Type.STRING,
                    description: "The topic of the policy to retrieve.",
                    enum: ["store_overview", "shipping_policy", "return_policy", "support_hours", "order_tracking"],
                  },
                },
                required: ["topic"],
              },
            },
            {
              name: "check_order_status",
              description: "Check status of a customer's order. Requires orderId (starts with 'ORD-') and email.",
              parameters: {
                type: Type.OBJECT,
                properties: {
                  orderId: { type: Type.STRING, description: "Order ID (e.g. ORD-12345)" },
                  email: { type: Type.STRING, description: "Customer email used for the order" },
                },
                required: ["orderId", "email"],
              },
            },
          ],
        },
      ];

      let runLoop = true;
      let iterations = 0;
      const MAX_ITERATIONS = 3;

      while (runLoop && iterations < MAX_ITERATIONS) {
        if (signal?.aborted) {
          console.log("LLM generation aborted by client signal before starting iteration.");
          return;
        }

        iterations++;

        // 1. Call Gemini (non-stream) to evaluate if function calling is required
        const response = await ai.models.generateContent({
          model: "gemini-2.5-flash",
          contents: currentMessages,
          config: {
            systemInstruction: systemPrompt,
            tools: geminiTools as any,
          },
        });

        if (signal?.aborted) {
          console.log("LLM generation aborted by client signal after Gemini call.");
          return;
        }

        const functionCalls = response.functionCalls;

        if (functionCalls && functionCalls.length > 0) {
          // Gemini decided to invoke one or more tools!
          // 1. Append the model's original tool call content block directly to preserve its "thought_signature"
          if (response.candidates?.[0]?.content) {
            currentMessages.push(response.candidates[0].content);
          } else {
            currentMessages.push({
              role: "model",
              parts: functionCalls.map((fc) => ({
                functionCall: {
                  name: fc.name,
                  args: fc.args,
                },
              })),
            });
          }

          for (const fc of functionCalls) {
            if (signal?.aborted) {
              console.log("LLM generation aborted by client signal during tool iteration.");
              return;
            }

            const mockToolCallId = `call_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`;

            // Emit the tool call details so the frontend is aware ("Agent is checking policy...")
            onChunk({
              type: "tool-call",
              content: JSON.stringify(fc.args),
              name: fc.name,
              toolCallId: mockToolCallId,
            });

            // Execute the tool locally with safety guards
            let resultText = "";
            try {
              if (fc.name === "get_store_policy") {
                const args = fc.args as any;
                resultText = await LLMService.executeGetStorePolicy(args.topic);
              } else if (fc.name === "check_order_status") {
                const args = fc.args as any;
                resultText = await LLMService.executeCheckOrderStatus(args.orderId, args.email);
              } else {
                resultText = `Error: Unsupported tool name: "${fc.name}"`;
              }
            } catch (err: any) {
              console.error("Failed to execute tool locally:", err);
              resultText = `Error executing tool "${fc.name}". Details: ${err.message}`;
            }

            // Append the tool result back into Gemini conversation history as "tool" role
            currentMessages.push({
              role: "tool",
              parts: [
                {
                  functionResponse: {
                    name: fc.name,
                    response: { result: resultText },
                  },
                },
              ],
            });

            // Emit the result details to the client
            onChunk({
              type: "tool-result",
              content: resultText,
              name: fc.name,
              toolCallId: mockToolCallId,
            });
          }
          // Continue the loop so Gemini can process the function response and generate the answer
        } else {
          // No more tool calls required! Now stream the final text generation.
          runLoop = false;

          const responseStream = await ai.models.generateContentStream({
            model: "gemini-2.5-flash",
            contents: currentMessages,
            config: {
              systemInstruction: systemPrompt,
            },
          });

          for await (const chunk of responseStream) {
            if (signal?.aborted) {
              console.log("LLM generation stream aborted by client signal.");
              return;
            }
            const text = chunk.text;
            if (text) {
              onChunk({ type: "text", content: text });
            }
          }
        }
      }
    } catch (error: any) {
      if (error.name === "AbortError" || signal?.aborted) {
        console.log("Gemini API call was safely aborted on request cancellation.");
        return;
      }
      console.error("LLMService Gemini generation error:", error);
      onChunk({ type: "error", content: error.message || "An unexpected error occurred." });
    }
  }

  /**
   * Local execution for fetching DB store policies
   */
  private static async executeGetStorePolicy(topic: string): Promise<string> {
    try {
      const article = await prisma.knowledgeArticle.findUnique({
        where: { topic },
      });
      if (!article) {
        return `Error: Could not find any policy on topic "${topic}".`;
      }
      return article.content;
    } catch (err: any) {
      return `Error loading policy from DB: ${err.message}`;
    }
  }

  /**
   * Local execution for mock order status checking
   */
  private static async executeCheckOrderStatus(orderId: string, email: string): Promise<string> {
    if (!orderId || !email) {
      return "Error: Both Order ID and customer email are required to check order status.";
    }
    if (!orderId.toUpperCase().startsWith("ORD-")) {
      return "Error: Order ID must start with 'ORD-'. Example: ORD-12345";
    }
    const mockOrders: Record<string, any> = {
      "ORD-12345": {
        status: "Shipped",
        carrier: "FedEx",
        trackingNumber: "FX-881923-01",
        estimatedDelivery: "2 business days",
        items: "Eco-Friendly Bamboo Cutting Board x1",
      },
      "ORD-54321": {
        status: "Processing",
        carrier: "Pending",
        trackingNumber: "N/A",
        estimatedDelivery: "5-7 business days",
        items: "Reusable Cotton Mesh Produce Bags x3",
      },
      "ORD-99999": {
        status: "Delivered",
        carrier: "UPS",
        trackingNumber: "1Z999AA10123456784",
        estimatedDelivery: "Delivered yesterday",
        items: "Stainless Steel Bento Box x1, Charcoal Water Filter x2",
      },
    };

    const order = mockOrders[orderId.toUpperCase()];
    if (!order) {
      return `Could not find an order with ID "${orderId}" matching the email "${email}". Please verify your Order ID and email.`;
    }

    return JSON.stringify({
      orderId,
      email,
      status: order.status,
      carrier: order.carrier,
      trackingNumber: order.trackingNumber,
      estimatedDelivery: order.estimatedDelivery,
      items: order.items,
      statusDescription: `The order ${orderId} is currently ${order.status.toLowerCase()}.`
    });
  }
}

import "dotenv/config";
import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || "",
});

async function run() {
  try {
    console.log("Fetching available models for your Gemini API key...");
    const response = await ai.models.list() as any;
    console.log("\nResponse Keys:", Object.keys(response));
    if (response.models) {
      console.log("\nAvailable Models:");
      for (const model of response.models) {
        console.log(`- Name: ${model.name}, DisplayName: ${model.displayName}`);
      }
    } else {
      console.log("Raw Response:", JSON.stringify(response, null, 2));
    }
  } catch (error: any) {
    console.error("Error listing models:", error);
  }
}

run();

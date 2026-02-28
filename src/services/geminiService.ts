import { GoogleGenAI, Type } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });

export async function getStyleAdvice(prompt: string, hairType?: string) {
  const systemInstruction = `You are a professional hair braiding expert at "Black Diamond Braids & Weaves". 
  Your goal is to help customers choose the best braiding style or weave based on their hair type, face shape, and occasion.
  Be warm, encouraging, and professional. 
  Suggest specific styles like Knotless Braids, Box Braids, Cornrows, or Goddess Braids.
  Mention maintenance tips for the suggested styles.`;

  const response = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: `Customer question: ${prompt}${hairType ? `\nCustomer hair type: ${hairType}` : ""}`,
    config: {
      systemInstruction,
    },
  });

  return response.text;
}

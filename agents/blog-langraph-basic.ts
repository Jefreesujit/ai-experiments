import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import Together from "together-ai";
import { Annotation, StateGraph, START, END } from "@langchain/langgraph";
// @ts-ignore - Module resolution issue with subpath exports
import { HumanMessage, SystemMessage, MessageContent } from "@langchain/core/messages";
import * as dotenv from "dotenv";
import fs from "fs";

dotenv.config();

const makeModel = (modelName: string, options?: Record<string, unknown>) => {
  return new ChatGoogleGenerativeAI({
    apiKey: process.env.GEMINI_API_KEY || "",
    model: modelName,
    ...(options || {}),
  });
};

const StateAnnotation = Annotation.Root({
  inputVars: Annotation<string>(),
  messages: Annotation<string[]>(),
  title: Annotation<string>(),
  outline: Annotation<string>(),
  content: Annotation<string>(),
  coverImage: Annotation<string>(),
});

const stateGraph = new StateGraph(StateAnnotation);

const getTogetherClient = () => {
  const apiKey = process.env.TOGETHER_API_KEY;
  if (!apiKey) {
    throw new Error(
      "TOGETHER_API_KEY is required for Together AI image generation."
    );
  }
  return new Together({ apiKey });
};

const contentToString = (content: MessageContent): string => {
  if (typeof content === "string") return content;
  try {
    return content
      .map((part: any) => (typeof part?.text === "string" ? part.text : ""))
      .join("");
  } catch {
    return "";
  }
};

type GraphState = typeof StateAnnotation.State;

const blogOutlineAgent = async (state: GraphState) => {
  const { inputVars } = state;
  const model = makeModel("gemini-2.5-flash-lite");
  const systemMessage = new SystemMessage(
    "You generate a concise 3-5 bullet blog outline based on the user's input."
  );
  const response = await (model as any).invoke([
    systemMessage,
    new HumanMessage(inputVars),
  ]);
  return { outline: contentToString(response.content) };
};

const blogTitleAgent = async (state: GraphState) => {
  const { inputVars, outline } = state;
  const model = makeModel("gemini-2.5-flash-lite");
  const systemMessage = new SystemMessage(
    "Generate only one short, catchy blog title based on the user's input and outline."
  );
  const userMessage = new HumanMessage(
    `User input: ${inputVars}\nOutline: ${outline}`
  );
  const response = await (model as any).invoke([systemMessage, userMessage]);
  return { title: contentToString(response.content) };
};

const blogContentAgent = async (state: GraphState) => {
  const { outline, title } = state;
  const model = makeModel("gemini-2.5-flash");
  const systemMessage = new SystemMessage(
    "Write a detailed blog post that follows the outline. Keep it clear and useful."
  );
  const userMessage = new HumanMessage(`Title: ${title}\nOutline:\n${outline}`);
  const response = await (model as any).invoke([systemMessage, userMessage]);
  return { content: contentToString(response.content) };
};

// This node generates a descriptive image prompt for a cover image instead of
// calling the image generation API directly, ensuring compatibility.
const blogCoverImageAgent = async (state: GraphState) => {
  const { outline, title } = state;
  const client = getTogetherClient();
  const instructions = [
    "Design a visually engaging blog cover image in a landscape 18:9 format.",
    "Keep the visuals tightly aligned with the blog title and outline below.",
    "Include the title text when it elevates clarity and impact.",
  ];
  const prompt = [
    instructions.join(" "),
    `Blog title: ${title}`,
    "Outline:",
    outline,
  ].join("\n");
  const response = await client.images.create({
    model: "black-forest-labs/FLUX.1-schnell",
    prompt,
    width: 1536,
    height: 864,
    steps: 6,
    response_format: "base64",
  });
  const imageBase64 = response.data?.[0]?.b64_json ?? "";
  if (imageBase64) {
    fs.writeFileSync("./images/blog-cover-image.png", imageBase64, "base64");
    console.log("Cover image saved to ./images/blog-cover-image.png");
  } else {
    console.warn("Together AI did not return image data.");
  }
  const summary = imageBase64
    ? "Cover image saved to ./images/blog-cover-image.png"
    : "Cover image generation failed.";
  return { coverImage: `${summary}\nPrompt:\n${prompt}` };
};

const graph = stateGraph
  .addNode("blogOutlineAgent", blogOutlineAgent)
  .addNode("blogTitleAgent", blogTitleAgent)
  .addNode("blogContentAgent", blogContentAgent)
  .addNode("blogCoverImageAgent", blogCoverImageAgent)
  .addEdge(START, "blogOutlineAgent")
  .addEdge("blogOutlineAgent", "blogContentAgent")
  .addEdge("blogContentAgent", "blogTitleAgent")
  .addEdge("blogTitleAgent", "blogCoverImageAgent")
  .addEdge("blogCoverImageAgent", END);

const compiled = graph.compile();

async function runGraph() {
  try {
    const result = await compiled.invoke({
      inputVars:
        "I want to write a blog about the benefits of meditation",
    });
    console.log('Result:');
    console.log('Title:', result.title);
    console.log('Outline:', result.outline);
    console.log('Content:', result.content);
    console.log('Cover Image:', result.coverImage);
  } catch (err) {
    console.error('Error running graph:', err);
  } finally {
    process.exit(0);
  }
}

runGraph();

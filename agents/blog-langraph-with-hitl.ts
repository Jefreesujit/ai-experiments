import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import Together from "together-ai";
import { Annotation, StateGraph, START, END } from "@langchain/langgraph";
// @ts-ignore - Module resolution issue with subpath exports
import { HumanMessage, SystemMessage, MessageContent } from "@langchain/core/messages";
import * as dotenv from "dotenv";
import fs from "fs";
import readline from "readline";

dotenv.config();

const makeModel = (modelName: string, options?: Record<string, unknown>) => {
  return new ChatGoogleGenerativeAI({
    apiKey: process.env.GEMINI_API_KEY || "",
    model: modelName,
    ...(options || {}),
  });
};

const StateAnnotation = Annotation.Root({
  inputPrompt: Annotation<string>(),
  title: Annotation<string>(),
  outline: Annotation<string>(),
  content: Annotation<string>(),
  coverImage: Annotation<string>(),
  approved: Annotation<boolean>(),
  feedback: Annotation<string>(),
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

const rl = readline.createInterface({
  input: process.stdin as NodeJS.ReadableStream,
  output: process.stdout as NodeJS.WritableStream,
});

const question = (prompt: string): Promise<string> => {
  return new Promise((resolve) => {
    rl.question(prompt, resolve);
  });
};

const askForApproval = async (
  outputName: string,
  output: string
): Promise<{ approved: boolean; feedback: string }> => {
  console.log(`\n=== ${outputName} ===`);
  console.log(output);
  console.log(`\n---`);

  const response = await question(
    `Do you approve this ${outputName.toLowerCase()}? (yes/no): `
  );

  const approved = /^y(es)?$/i.test(response.trim());

  if (approved) {
    return { approved: true, feedback: "" };
  }

  const feedback = await question(
    `Please provide feedback on what you'd like to change: `
  );

  return { approved: false, feedback };
};

type GraphState = typeof StateAnnotation.State;

const blogOutlineAgent = async (state: GraphState) => {
  const { inputPrompt, feedback, outline } = state;
  const model = makeModel("gemini-2.5-flash-lite");

  let systemPrompt = "You generate a concise 3-5 bullet blog outline based on the user's input.";
  let userPrompt = inputPrompt;

  if (feedback) {
    systemPrompt = `You regenerate a blog outline based on the user's feedback.
    IMPORTANT:
    - If the user references a previous output (like "option 4" or "the third one"), use that specific option
    - If the user provides specific feedback, incorporate it precisely
    - If the user wants changes to specific parts, modify only those parts
    - Always return ONLY the revised outline, not explanations or multiple options`;
    userPrompt = `Original request: ${inputPrompt}\n\nPrevious outline:\n${outline}\n\nUser feedback: ${feedback}`;
  }

  const systemMessage = new SystemMessage(systemPrompt);
  const response = await (model as any).invoke([
    systemMessage,
    new HumanMessage(userPrompt),
  ]);

  const generatedOutline = contentToString(response.content);

  // Share the generated outline with the user and ask for approval
  const { approved, feedback: userFeedback } = await askForApproval(
    "Blog Outline",
    generatedOutline
  );

  return {
    outline: generatedOutline,
    approved,
    feedback: approved ? "" : userFeedback,
  };
};

const blogTitleAgent = async (state: GraphState) => {
  const { inputPrompt, outline, feedback, title } = state;
  const model = makeModel("gemini-2.5-flash-lite");

  let systemPrompt = "Generate only one short, catchy blog title based on the user's input and outline. Return ONLY the title, nothing else. Do NOT provide multiple options.";
  let userPrompt = `User input: ${inputPrompt}\nOutline: ${outline}`;

  if (feedback) {
    // Check if user is selecting a specific option (e.g., "option 4", "the 4th one", "number 4")
    const optionMatch = feedback.match(/(?:option|the\s+|number\s+)?(\d+)(?:th|rd|nd|st)?(?:\s+one|\s+looks?\s+good)?/i);

    if (optionMatch && title.includes("Option")) {
      // Previous output has multiple options, user selected one
      const optionNum = parseInt(optionMatch[1]);

      // Better regex to find option N - looks for "Option N:" or "**Option N:" patterns
      const lines = title.split('\n');
      let foundOption = false;
      let selectedTitle = '';

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // Check if this line indicates Option N
        if (new RegExp(`(?:^|\\*\\*)?option\\s+${optionNum}`, 'i').test(line)) {
          foundOption = true;
          // Extract the title from this line or next few lines
          let titleLine = line.replace(/.*?(?:option\s+\d+[:]?\s*)?\*?\*?\s*/i, '').trim();
          if (!titleLine || titleLine.length < 10) {
            // Look at next non-empty line
            for (let j = i + 1; j < Math.min(i + 3, lines.length); j++) {
              const nextLine = lines[j].trim();
              if (nextLine && !nextLine.match(/^(option|#|\d+[\.)])/i)) {
                titleLine = nextLine.replace(/^\*\*\s*|\s*\*\*$/g, '').trim();
                break;
              }
            }
          }
          if (titleLine && titleLine.length > 10) {
            selectedTitle = titleLine;
            break;
          }
        }
      }

      if (foundOption && selectedTitle) {
        // Clean up the selected title
        const cleaned = selectedTitle
          .replace(/^\*\*|\*\*$/g, '')
          .replace(/^[\d.\s\-:\*]*\s*/, '')
          .trim();

        if (cleaned.length > 10) {
          const { approved, feedback: userFeedback } = await askForApproval(
            "Blog Title",
            cleaned
          );
          return {
            title: cleaned,
            approved,
            feedback: approved ? "" : userFeedback,
          };
        }
      }
    }

    systemPrompt = `You regenerate a blog title based on the user's feedback.
    CRITICAL INSTRUCTIONS:
    - If the user says "option X" or "the Xth one" or references a specific option number, look at the PREVIOUS OUTPUT and extract ONLY that specific option's title text. Do NOT regenerate - just return that exact option text.
    - If the user provides general feedback like "make it catchier" or "make it shorter", regenerate accordingly while using the previous title as context
    - Return ONLY the final title text, no explanations, no "Option X:", no preamble, no additional text - just the clean title itself
    - If previous output had multiple options and user selected one, return ONLY that selected option's text`;
    userPrompt = `User input: ${inputPrompt}\nOutline: ${outline}\n\nPrevious title output:\n${title}\n\nUser feedback: ${feedback}\n\nANALYZE: Does the user's feedback reference a specific option number (like "option 4", "the 4th one")? If yes, extract ONLY that option's title from the previous output. If no, regenerate based on the feedback.`;
  }

  const systemMessage = new SystemMessage(systemPrompt);
  const userMessage = new HumanMessage(userPrompt);
  const response = await (model as any).invoke([systemMessage, userMessage]);
  const titleText = contentToString(response.content).trim();
  // Clean up common prefixes that models sometimes add
  const cleanedTitle = titleText
    .replace(/^(Option \d+[:]?\s*)?(Blog Title[:]?\s*)?/i, '')
    .replace(/^\*\*|\*\*$/g, '')
    .replace(/^[\d.\s\-:\*]*\s*/, '') // Remove leading numbers/bullets
    .trim();

  const { approved, feedback: userFeedback } = await askForApproval(
    "Blog Title",
    cleanedTitle
  );

  return {
    title: cleanedTitle,
    approved,
    feedback: approved ? "" : userFeedback,
  };
};

const blogContentAgent = async (state: GraphState) => {
  const { outline, title, feedback, content } = state;
  const model = makeModel("gemini-2.5-flash");

  let systemPrompt = "Write a detailed blog post that follows the outline. Keep it clear and useful.";
  let userPrompt = `Title: ${title}\nOutline:\n${outline}`;

  if (feedback) {
    systemPrompt = `You regenerate a blog post based on the user's feedback.
    CRITICAL INSTRUCTIONS:
    - If the user asks to change ONLY a specific section (like "rewrite the conclusion" or "change the introduction"), KEEP ALL OTHER SECTIONS EXACTLY AS THEY ARE and modify ONLY the requested section
    - If the user says "change only X section", preserve the entire rest of the blog post unchanged
    - When modifying a specific section, maintain the same structure, tone, and style as the original
    - Always return the COMPLETE blog post with only the requested changes, not just the modified section
    - Analyze the feedback carefully - if it's about a specific part, modify only that part`;
    userPrompt = `Title: ${title}\nOutline:\n${outline}\n\nPrevious blog content:\n${content}\n\nUser feedback: ${feedback}\n\nIMPORTANT: If the feedback mentions a specific section (like "conclusion", "introduction", etc.), modify ONLY that section and keep everything else unchanged.`;
  }

  const systemMessage = new SystemMessage(systemPrompt);
  const userMessage = new HumanMessage(userPrompt);
  const response = await (model as any).invoke([systemMessage, userMessage]);
  const generatedContent = contentToString(response.content);

  const { approved, feedback: userFeedback } = await askForApproval(
    "Blog Content",
    generatedContent
  );

  return {
    content: generatedContent,
    approved,
    feedback: approved ? "" : userFeedback,
  };
};

const blogCoverImageAgent = async (state: GraphState) => {
  const { outline, title, feedback, coverImage } = state;
  const client = getTogetherClient();
  const baseInstructions = [
    "Design a visually engaging blog cover image in a landscape 18:9 format.",
    "Ensure the concept aligns with the blog title and outline below.",
    "Incorporate the title text when it improves clarity and impact.",
  ];
  const promptSections = [
    baseInstructions.join(" "),
    `Blog title: ${title}`,
    "Outline:",
    outline,
  ];
  if (feedback) {
    promptSections.push("Previous summary:", coverImage || "N/A");
    promptSections.push("User feedback:", feedback);
  }
  const prompt = promptSections.join("\n");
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
  const outputText = `${summary}\n\nPrompt:\n${prompt}`;
  const { approved, feedback: userFeedback } = await askForApproval(
    "Blog Cover Image",
    outputText
  );

  return {
    coverImage: outputText,
    approved,
    feedback: approved ? "" : userFeedback,
  };
};

// Common routing function for all agents
// Returns "retry" if not approved (self-loop), "next" if approved (move forward)
const routeByApproval = (state: GraphState): "retry" | "next" => {
  const { approved } = state;
  return approved ? "next" : "retry";
};

const graph = stateGraph
  .addNode("blogOutlineAgent", blogOutlineAgent)
  .addNode("blogTitleAgent", blogTitleAgent)
  .addNode("blogContentAgent", blogContentAgent)
  .addNode("blogCoverImageAgent", blogCoverImageAgent)
  .addEdge(START, "blogOutlineAgent")
  .addConditionalEdges("blogOutlineAgent", routeByApproval, {
    retry: "blogOutlineAgent",
    next: "blogTitleAgent",
  })
  .addConditionalEdges("blogTitleAgent", routeByApproval, {
    retry: "blogTitleAgent",
    next: "blogContentAgent",
  })
  .addConditionalEdges("blogContentAgent", routeByApproval, {
    retry: "blogContentAgent",
    next: "blogCoverImageAgent",
  })
  .addConditionalEdges("blogCoverImageAgent", routeByApproval, {
    retry: "blogCoverImageAgent",
    next: END,
  });

const compiled = graph.compile();

async function runGraph() {
  try {
    console.log('Welcome to the Blog Generation Assistant!\n');
    const inputPrompt = await question('Please enter your blog topic: ');

    const result = await compiled.invoke({
      inputPrompt: inputPrompt.trim(),
      approved: false,
      feedback: "",
    });

    console.log('\n\n=== Final Result ===');
    console.log('Title:', result.title);
    console.log('\nOutline:');
    console.log(result.outline);
    console.log('\nContent:');
    console.log(result.content);
    if (result.coverImage) {
      console.log('\nCover Image Description:', result.coverImage);
    }
    console.log('\nBlog generation complete!');
  } catch (err) {
    console.error('Error running graph:', err);
  } finally {
    rl.close();
    process.exit(0);
  }
}

runGraph();

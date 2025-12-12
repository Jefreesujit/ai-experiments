const { GoogleGenerativeAI } = require("@google/generative-ai");
const fs = require("fs");

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

async function generateImage() {
  // const contents = "Hi, can you create a 3d rendered image of a pig " +
  //                 "with wings and a top hat flying over a happy " +
  //                 "futuristic scifi city with lots of greenery?";

  const contents = `
    Generate an image with aspect_ratio="1:1" based on the provided image prompt and scene description.
    ### Image Prompt
    3D animated style. Toby the turtle rests contentedly on a lily pad in the peaceful pond, bathed in soft moonlight. Lily the dragonfly rests on a nearby lily pad. Barnaby Bear is seen walking away on the shore, smiling. The overall scene is calm and serene, with soft pastel colors and a dreamy feel.

    ### Image Style
    3d-animated

    ### Scene Description
    Toby is now nestled comfortably on a lily pad in the middle of the pond, looking peaceful and content. Lily is resting on another lily pad nearby. Barnaby Bear is heading home, still smiling. The moon is just starting to appear in the soft evening sky.

    ### Characters
    Name: Toby, Appearance: A small, bright green turtle with a shell patterned like a sun., Personality: Gentle, curious, a little timid., Role: Main hero
    Name: Lily, Appearance: A graceful, shimmering blue dragonfly with iridescent wings and a friendly smile., Personality: Kind, encouraging, bubbly., Role: Toby's best friend and guide
    Name: Barnaby Bear, Appearance: A fluffy, honey-colored bear wearing a little blue waistcoat., Personality: Wise, patient, comforting., Role: Wise elder
  `;

  // Set responseModalities to include "Image" so the model can generate  an image
  const model = genAI.getGenerativeModel({
    model: "gemini-2.0-flash-preview-image-generation",
    generationConfig: {
        responseModalities: ['Text', 'Image']
    },
  });

  try {
    const response = await model.generateContent(contents);
    for (const part of  response.response.candidates[0].content.parts) {
      // Based on the part type, either show the text or save the image
      if (part.text) {
        console.log(part.text);
      } else if (part.inlineData) {
        const imageData = part.inlineData.data;
        const buffer = Buffer.from(imageData, 'base64');
        fs.writeFileSync('./images/gemini-native-image.png', buffer);
        console.log('Image saved as gemini-native-image.png');
      }
    }
  } catch (error) {
    console.error("Error generating content:", error);
  }
}

generateImage();

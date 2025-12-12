const { Together } = require("together-ai");
const dotenv = require("dotenv");
dotenv.config();
const fs = require("fs");

const apiKey = process.env.TOGETHER_API_KEY;

const togetherClient = new Together({
    apiKey,
});

const generateImage = async (prompt) => {
    const imgResponse = await togetherClient.images.create({
      prompt,
      model: "black-forest-labs/FLUX.1-schnell-Free",
      response_format: "base64",
      width: 512,
      height: 512,
      n: 1,
    });
    console.log('imgResponse', imgResponse.data);
    const imgData = imgResponse.data[0].b64_json;
    console.log('imgData', imgData);
    const buffer = Buffer.from(imgData, "base64");
    fs.writeFileSync("./images/together-image.png", buffer);
};

const prompt = `Generate an image with aspect_ratio="1:1" based on the provided image prompt and scene description.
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

generateImage(prompt);

import dotenv from 'dotenv';
dotenv.config();

const API_KEY = process.env.GEMINI_API_KEY;
fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${API_KEY}`)
  .then(res => res.json())
  .then(data => {
      if (data.error) {
        console.error("API Error Response:", JSON.stringify(data.error, null, 2));
      } else if (data.models) {
        console.log("AVAILABLE MODELS FOR THIS KEY:");
        data.models.forEach(m => console.log(`- ${m.name} (methods: ${m.supportedGenerationMethods.join(', ')})`));
      } else {
        console.log("Unexpected response:", data);
      }
  })
  .catch(console.error);

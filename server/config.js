require('dotenv').config();

module.exports = {
    LLM: {
        API_KEY: process.env.LLM_API_KEY,
        BASE_URL: process.env.LLM_BASE_URL,
        MODEL_NAME: "gpt-5.4-high"  
    },
    IMAGE_API: {
        MODEL: 'doubao-seedream-4-0',
        KEY: process.env.IMAGE_API_KEY,
        URL: `${process.env.IMAGE_API_BASE_URL}/images/generations`,
    },
    VIDEO_API: {
        KEY: process.env.VIDEO_API_KEY,
        URL: `${process.env.LLM_BASE_URL}/videos`,
        MODEL: "doubao-seedance-1-0-pro-250528"  
    },
    PORT: process.env.PORT || 3001
};
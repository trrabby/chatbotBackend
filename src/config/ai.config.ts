export const aiConfig = {
  provider: (process.env.AI_PROVIDER || "openai-compatible").toLowerCase(),
  model: process.env.AI_MODEL || "gpt-4o-mini",
  visionModel: process.env.AI_VISION_MODEL || "",
  // V5.0: embedding-model override for the product knowledge index. Blank
  // = derived from the provider (Gemini → gemini-embedding-001, OpenAI /
  // openai-compatible → text-embedding-3-small). Embeddings always use
  // the SAME already-configured AI key — never a second service or key.
  embeddingModel: process.env.CHATBOT_EMBEDDING_MODEL || "",
  apiKey: process.env.AI_API_KEY || "",
  baseUrl: (process.env.AI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, ""),
};
export const webSearchConfig = {
  provider: (process.env.WEB_SEARCH_PROVIDER || "none").toLowerCase(),
  apiKey: process.env.WEB_SEARCH_API_KEY || "",
  apiUrl: process.env.WEB_SEARCH_API_URL || "",
};
export const imageConfig = {
  storageProvider: (process.env.IMAGE_STORAGE_PROVIDER || "local").toLowerCase(),
  storageDir: process.env.IMAGE_STORAGE_DIR || "storage/images",
  retentionHours: Number(process.env.IMAGE_RETENTION_HOURS || 24) || 24,
  maxBytes: Number(process.env.IMAGE_MAX_BYTES || 5 * 1024 * 1024) || 5 * 1024 * 1024,
  cloudinary: {
    cloudName: process.env.CLOUDINARY_CLOUD_NAME || "",
    apiKey: process.env.CLOUDINARY_API_KEY || "",
    apiSecret: process.env.CLOUDINARY_API_SECRET || "",
    folder: process.env.CLOUDINARY_UPLOAD_FOLDER || "chatbot-image-search",
  },
  s3: {
    endpoint: process.env.S3_ENDPOINT || "",
    bucket: process.env.S3_BUCKET || "",
    accessKeyId: process.env.S3_ACCESS_KEY_ID || "",
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || "",
    region: process.env.S3_REGION || "us-east-1",
    // Public base for stored-object URLs (optional; blank = endpoint/bucket).
    publicBaseUrl: (process.env.S3_PUBLIC_BASE_URL || "").replace(/\/+$/, ""),
  },
};

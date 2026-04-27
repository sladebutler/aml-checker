import Anthropic from '@anthropic-ai/sdk';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

/**
 * Upload a file buffer to the Anthropic Files API.
 * Returns the file_id for use in Claude message content blocks.
 * Throws on failure — caller is responsible for error mapping.
 */
export async function uploadFile(
  buffer: Buffer,
  filename: string,
  mimetype: string,
): Promise<string> {
  const file = new File([buffer], filename, { type: mimetype });
  const response = await client.beta.files.upload({ file });
  return response.id;
}

/**
 * Delete a file from the Anthropic Files API.
 * Swallows errors — cleanup failures must not mask the primary result.
 * Files also expire automatically; deletion is best-effort.
 */
export async function deleteFile(fileId: string): Promise<void> {
  try {
    await client.beta.files.delete(fileId);
  } catch (err) {
    console.warn(`[filesApi] Failed to delete file ${fileId}:`, err);
  }
}

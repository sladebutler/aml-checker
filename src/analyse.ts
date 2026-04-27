import { Request, Response } from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { uploadFile, deleteFile } from './filesApi';
import { systemPrompt } from './systemPrompt';
import { errorResponse } from './errors';
import { EntityInput, EntityResult, AnalysisOutput, OverallStatus } from './types';

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
const ALLOWED_MIMETYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// Files API beta identifier — verify against SDK release notes if calls return 400
const FILES_API_BETA = 'files-api-2025-04-14';

const MANUAL_CHECKS = [
  'Photo match: Confirm the photo on the ID matches the client in person or via video call',
  'PEPs and sanctions screening: Search client name against NZ Police, UN, OFAC, and EU sanctions lists',
  'Source of funds: For higher-risk transactions, confirm source of funds is consistent with client profile',
];

function validateApiKey(req: Request, res: Response): boolean {
  const configuredKey = process.env.API_KEY;
  if (!configuredKey) return true;
  const key = req.headers['x-api-key'];
  if (!key || key !== configuredKey) {
    res.status(401).json(errorResponse('UNAUTHORIZED', 'Missing or invalid API key'));
    return false;
  }
  return true;
}

interface ValidatedFields {
  submission_id: string;
  submitted_at: string;
  entities: Array<{ entity_id: string; entity_type: 'individual' }>;
}

function validateFields(req: Request, res: Response): ValidatedFields | null {
  const { submission_id, submitted_at, entities: entitiesRaw } = req.body as Record<string, string>;

  if (!submission_id) {
    res.status(400).json(errorResponse('INVALID_INPUT', 'Missing required field: submission_id'));
    return null;
  }
  if (!submitted_at) {
    res.status(400).json(errorResponse('INVALID_INPUT', 'Missing required field: submitted_at', submission_id));
    return null;
  }
  if (!entitiesRaw) {
    res.status(400).json(errorResponse('INVALID_INPUT', 'Missing required field: entities', submission_id));
    return null;
  }

  let entities: Array<{ entity_id: string; entity_type: string }>;
  try {
    entities = JSON.parse(entitiesRaw);
  } catch {
    res.status(400).json(errorResponse('INVALID_INPUT', 'entities must be a valid JSON array', submission_id));
    return null;
  }

  if (!Array.isArray(entities) || entities.length === 0) {
    res.status(400).json(errorResponse('INVALID_INPUT', 'entities must be a non-empty array', submission_id));
    return null;
  }

  for (const entity of entities) {
    if (!entity.entity_id) {
      res.status(400).json(errorResponse('INVALID_INPUT', 'Each entity must have an entity_id', submission_id));
      return null;
    }
    if (entity.entity_type !== 'individual') {
      res.status(400).json(errorResponse('INVALID_INPUT', `Unsupported entity_type: "${entity.entity_type}". Only "individual" is supported.`, submission_id));
      return null;
    }
  }

  return {
    submission_id,
    submitted_at,
    entities: entities as Array<{ entity_id: string; entity_type: 'individual' }>,
  };
}

function assignFilesToEntities(
  req: Request,
  res: Response,
  submission_id: string,
  entities: Array<{ entity_id: string; entity_type: 'individual' }>,
): EntityInput[] | null {
  const files = (req.files as Express.Multer.File[]) ?? [];
  const entityIds = new Set(entities.map(e => e.entity_id));
  const fileMap = new Map<string, Array<{ buffer: Buffer; mimetype: string; filename: string }>>();

  for (const entity of entities) {
    fileMap.set(entity.entity_id, []);
  }

  for (const file of files) {
    // Field name format: files[entity_id][]
    const match = /^files\[(.+)\]\[\]$/.exec(file.fieldname);
    if (!match) continue;

    const entityId = match[1];
    if (!entityIds.has(entityId)) {
      res.status(400).json(errorResponse('INVALID_INPUT', `File submitted for unknown entity_id: "${entityId}"`, submission_id));
      return null;
    }
    if (!ALLOWED_MIMETYPES.has(file.mimetype)) {
      res.status(400).json(errorResponse('UNSUPPORTED_DOCUMENT_TYPE', `File "${file.originalname}" has unsupported type: ${file.mimetype}. Allowed: PDF, JPEG, PNG`, submission_id));
      return null;
    }
    if (file.size > MAX_FILE_SIZE) {
      res.status(413).json(errorResponse('FILE_TOO_LARGE', `File "${file.originalname}" exceeds the 10MB limit`, submission_id));
      return null;
    }

    fileMap.get(entityId)!.push({
      buffer: file.buffer,
      mimetype: file.mimetype,
      filename: file.originalname,
    });
  }

  for (const entity of entities) {
    if ((fileMap.get(entity.entity_id) ?? []).length === 0) {
      res.status(422).json(errorResponse('INSUFFICIENT_DOCUMENTS', `No files submitted for entity: "${entity.entity_id}"`, submission_id));
      return null;
    }
  }

  return entities.map(entity => ({
    entity_id: entity.entity_id,
    entity_type: entity.entity_type,
    files: fileMap.get(entity.entity_id)!,
  }));
}

function buildContentBlock(fileId: string, mimetype: string): unknown {
  // Files API beta content blocks — typed as unknown to satisfy strict TS
  // until the SDK exports stable beta types for file references
  if (mimetype === 'application/pdf') {
    return { type: 'document', source: { type: 'file', file_id: fileId } };
  }
  return { type: 'image', source: { type: 'file', file_id: fileId } };
}

async function analyseEntity(
  entity: EntityInput,
  fileIds: string[],
  submission_id: string,
  submitted_at: string,
): Promise<EntityResult> {
  const content: unknown[] = [
    ...entity.files.map((file, i) => buildContentBlock(fileIds[i], file.mimetype)),
    {
      type: 'text',
      text: [
        'Submission metadata:',
        `- submission_id: ${submission_id}`,
        `- entity_id: ${entity.entity_id}`,
        `- entity_type: ${entity.entity_type}`,
        `- submitted_at: ${submitted_at}`,
        '',
        'Analyse the submitted documents and return the JSON result.',
      ].join('\n'),
    },
  ];

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const message = await (anthropic as any).beta.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 2048,
    system: systemPrompt,
    messages: [{ role: 'user', content }],
    betas: [FILES_API_BETA],
  });

  const textBlock = message.content.find((b: { type: string }) => b.type === 'text');
  const responseText: string = textBlock ? (textBlock as Anthropic.TextBlock).text : '';

  const jsonMatch = responseText.match(/```(?:json)?\s*([\s\S]*?)```/) ??
    responseText.match(/(\{[\s\S]*\})/);
  const jsonText = jsonMatch ? jsonMatch[1].trim() : responseText.trim();

  const parsed = JSON.parse(jsonText);

  return {
    entity_id: entity.entity_id,
    overall_status: parsed.overall_status,
    document_inventory: parsed.document_inventory,
    checks: parsed.checks,
    flags: parsed.flags,
  };
}

function deriveOverallStatus(results: EntityResult[]): OverallStatus {
  if (results.some(r => r.overall_status === 'FAIL')) return 'FAIL';
  if (results.some(r => r.overall_status === 'REVIEW_REQUIRED')) return 'REVIEW_REQUIRED';
  return 'PASS';
}

export async function analyseHandler(req: Request, res: Response): Promise<void> {
  if (!validateApiKey(req, res)) return;

  const fields = validateFields(req, res);
  if (!fields) return;

  const { submission_id, submitted_at, entities } = fields;

  const entityInputs = assignFilesToEntities(req, res, submission_id, entities);
  if (!entityInputs) return;

  const allFileIds: string[] = [];

  try {
    // Upload all files for all entities in parallel
    const entityFileIds = await Promise.all(
      entityInputs.map(entity =>
        Promise.all(entity.files.map(f => uploadFile(f.buffer, f.filename, f.mimetype)))
      )
    );

    for (const ids of entityFileIds) allFileIds.push(...ids);

    // Analyse each entity in parallel
    const entityResults = await Promise.all(
      entityInputs.map((entity, i) =>
        analyseEntity(entity, entityFileIds[i], submission_id, submitted_at)
      )
    );

    res.status(200).json({
      submission_id,
      overall_status: deriveOverallStatus(entityResults),
      entities: entityResults,
      manual_checks: MANUAL_CHECKS,
      processed_at: new Date().toISOString(),
    } satisfies AnalysisOutput);

  } catch (err) {
    console.error('[analyse error]', err);
    if (!res.headersSent) {
      res.status(500).json(errorResponse('ANALYSIS_FAILED', 'Analysis failed. Safe to retry.', submission_id));
    }
  } finally {
    await Promise.allSettled(allFileIds.map(deleteFile));
  }
}

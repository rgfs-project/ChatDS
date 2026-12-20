import { z } from 'zod';
import { LIMITS } from '../../shared/api.js';
import { AppError } from '../errors.js';

const canonicalUuid = z
  .string()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    'must be a canonical lowercase UUID',
  );

const username = z.string().min(LIMITS.usernameMin).max(LIMITS.usernameMax);
const password = z.string().min(LIMITS.passwordMin).max(LIMITS.passwordMax);
const title = z
  .string()
  .min(1)
  .max(LIMITS.titleMax)
  .refine((value) => !/[\r\n]/.test(value), 'must not contain line breaks');

export const loginSchema = z.object({ username, password }).strict();
export const registerSchema = z.object({ username, password }).strict();
export const changePasswordSchema = z
  .object({ currentPassword: password, newPassword: password })
  .strict();

export const createConversationSchema = z.object({ title: title.optional() }).strict();
export const renameConversationSchema = z.object({ title }).strict();

export const startGenerationSchema = z
  .object({
    conversationId: canonicalUuid,
    providerId: z.string().min(1).max(32),
    modelId: z.string().min(1).max(200),
    content: z.string().min(1).max(LIMITS.messageMax),
    attachmentIds: z.array(canonicalUuid).max(LIMITS.maxAttachmentsPerMessage).optional(),
  })
  .strict();

export const regenerateSchema = z
  .object({
    conversationId: canonicalUuid,
    providerId: z.string().min(1).max(32),
    modelId: z.string().min(1).max(200),
  })
  .strict();

export const editLastSchema = regenerateSchema
  .extend({ content: z.string().trim().min(1).max(LIMITS.messageMax) })
  .strict();

export const cancelGenerationSchema = z.object({}).strict();

const capabilities = z
  .object({ vision: z.boolean().optional(), reasoning: z.boolean().optional() })
  .strict();

export const adminCreateUserSchema = z
  .object({ username, password, role: z.enum(['user', 'admin']) })
  .strict();

export const adminUpdateUserSchema = z
  .object({
    role: z.enum(['user', 'admin']).optional(),
    status: z.enum(['active', 'disabled']).optional(),
    password: password.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, 'at least one field is required');

export const adminDeleteUserSchema = z.object({ confirmUsername: username }).strict();

export const adminProviderSchema = z
  .object({
    name: z.string().min(1).max(64),
    baseUrl: z.string().min(1).max(2048),
    apiKey: z.string().max(4096).optional(),
    timeoutMs: z.number().int().min(1000).max(600_000).optional(),
    contextTokens: z.number().int().min(128).max(4_000_000).nullable().optional(),
    capabilities: capabilities.optional(),
  })
  .strict();

export const adminUpdateProviderSchema = z
  .object({
    name: z.string().min(1).max(64).optional(),
    baseUrl: z.string().min(1).max(2048).optional(),
    apiKey: z.string().max(4096).optional(),
    clearApiKey: z.boolean().optional(),
    timeoutMs: z.number().int().min(1000).max(600_000).optional(),
    contextTokens: z.number().int().min(128).max(4_000_000).nullable().optional(),
    capabilities: capabilities.optional(),
  })
  .strict();

export const adminSettingsSchema = z
  .object({
    registrationMode: z.enum(['open', 'closed']).optional(),
    defaultProviderId: z.string().min(1).max(32).nullable().optional(),
    defaultModelId: z.string().min(1).max(200).nullable().optional(),
    hiddenModels: z.array(z.string().min(3).max(240)).max(LIMITS.maxHiddenModels).optional(),
    kiwix: z
      .object({
        baseUrl: z.string().max(2048).nullable().optional(),
        books: z.array(z.string().min(1).max(120)).max(8).optional(),
      })
      .strict()
      .optional(),
    attachments: z
      .object({
        maxFileSize: z
          .number()
          .int()
          .min(1024)
          .max(512 * 1024 * 1024)
          .optional(),
        maxPerMessage: z.number().int().min(1).max(10).optional(),
        maxTotalBytesPerUser: z
          .number()
          .int()
          .min(1024)
          .max(100 * 1024 * 1024 * 1024)
          .optional(),
        maxInlinedTextBytes: z
          .number()
          .int()
          .min(1024)
          .max(4 * 1024 * 1024)
          .optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export const kiwixTestSchema = z
  .object({
    baseUrl: z.string().max(2048).optional(),
    books: z.array(z.string().min(1).max(120)).max(8).optional(),
  })
  .strict();

export const indexRebuildSchema = z.object({ userId: canonicalUuid.optional() }).strict();
export const emptyBodySchema = z.object({}).strict();

export const auditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(1000).optional(),
});

type AnySchema = z.ZodTypeAny;

export function validateBody<T extends AnySchema>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body ?? {});
  if (!result.success) {
    throw new AppError('VALIDATION', 'Invalid request body', {
      issues: result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }
  return result.data;
}

export function validateQuery<T extends AnySchema>(schema: T, query: unknown): z.infer<T> {
  const result = schema.safeParse(query ?? {});
  if (!result.success) {
    throw new AppError('VALIDATION', 'Invalid query parameters', {
      issues: result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }
  return result.data;
}

export { canonicalUuid, password, title, username };

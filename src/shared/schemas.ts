import { z } from 'zod';
import type { PriorityFactor } from './priority';
import type {
  ACTION_STATUSES,
  CHECK_OUTCOMES,
  EXTRACTION_ENGINES,
  SignalRelation,
  VERIFICATION_STATUSES,
} from './constants';
import { CATEGORIES, INCIDENT_STATUSES, INTAKE_SOURCES, LIMITS, SEVERITIES, SIGNAL_KINDS } from './constants';

/**
 * Request/response contracts. Everything that crosses the network boundary is
 * parsed with one of these schemas, so an untrusted payload can never reach the
 * domain layer in an unexpected shape.
 */

/**
 * Rejects markup delimiters and control characters: defence in depth against
 * stored XSS. Iterating code points avoids both a control-character regex and
 * the Unicode edge cases of a character class.
 */
function rejectUnsafeCharacters(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f || character === '<' || character === '>') return false;
  }
  return true;
}

export const plainTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .refine(rejectUnsafeCharacters, 'Contains unsupported characters');

export const headlineSchema = z
  .string()
  .trim()
  .min(3)
  .max(160)
  .refine(rejectUnsafeCharacters, 'Contains unsupported characters');

export const locationSchema = z.object({
  text: z.string().trim().min(1).max(300),
  region: z.string().trim().max(120).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
});

/** Shape the AI model (or the deterministic fallback) must return. */
export const extractionSchema = z.object({
  title: z.string().trim().min(3).max(160),
  summary: z.string().trim().min(10).max(LIMITS.maxSummaryLength),
  category: z.enum(CATEGORIES),
  severity: z.enum(SEVERITIES),
  location: locationSchema,
  peopleAffected: z.number().int().min(0).max(1_000_000).nullable(),
  vulnerableGroups: z.array(z.string().trim().min(1).max(40)).max(10),
  needs: z.array(z.string().trim().min(1).max(60)).max(12),
  hazards: z.array(z.string().trim().min(1).max(60)).max(12),
  lifeThreat: z.boolean(),
  missingInfo: z.array(z.string().trim().min(1).max(120)).max(8),
});
export type Extraction = z.infer<typeof extractionSchema>;

const photoSchema = z.object({
  mimeType: z.enum(LIMITS.allowedPhotoTypes),
  dataBase64: z
    .string()
    .min(64)
    .max(LIMITS.maxPhotoBase64Length)
    .regex(/^[A-Za-z0-9+/=\r\n]+$/, 'Photo payload must be base64'),
});

export const intakeSchema = z
  .object({
    text: z.string().max(LIMITS.maxReportTextLength).default(''),
    sourceType: z.enum(INTAKE_SOURCES),
    language: z.string().trim().min(2).max(12).default('en'),
    photo: photoSchema.optional(),
  })
  .superRefine((value, ctx) => {
    const hasText = value.text.trim().length > 0;
    if (value.sourceType === 'photo') {
      if (!value.photo) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['photo'],
          message: 'A photo is required for photo reports',
        });
      }
      return;
    }
    if (!hasText) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['text'], message: 'Describe what is happening' });
      return;
    }
    if (value.text.trim().length < 8) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['text'],
        message: 'Add a little more detail (at least 8 characters)',
      });
    }
  });
export type IntakeInput = z.infer<typeof intakeSchema>;

/** Only real web links: `javascript:`/`data:` URLs would become script in the console. */
const httpUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((value) => {
    try {
      const protocol = new URL(value).protocol;
      return protocol === 'http:' || protocol === 'https:';
    } catch {
      return false;
    }
  }, 'Enter an http or https URL');

export const signalInputSchema = z.object({
  kind: z.enum(SIGNAL_KINDS),
  headline: headlineSchema,
  body: z.string().trim().max(1000).default(''),
  area: z.string().trim().min(2).max(120),
  category: z.enum(CATEGORIES).nullable().default(null),
  severity: z.enum(SEVERITIES),
  observedAt: z.string().datetime({ offset: true }).or(z.string().datetime()),
  sourceName: z.string().trim().min(2).max(80),
  sourceUrl: httpUrlSchema.optional(),
});
export type SignalInput = z.infer<typeof signalInputSchema>;

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(8).max(200),
});

export const incidentQuerySchema = z.object({
  status: z.enum(INCIDENT_STATUSES).optional(),
  band: z.enum(['S1', 'S2', 'S3', 'S4']).optional(),
  category: z.enum(CATEGORIES).optional(),
  search: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});
export type IncidentQuery = z.infer<typeof incidentQuerySchema>;

export const statusUpdateSchema = z.object({
  status: z.enum(INCIDENT_STATUSES),
});

export const actionDecisionSchema = z.object({
  decision: z.enum(['approved', 'blocked']),
  note: z.string().trim().max(500).default(''),
});

export const auditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const signalQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const verifySchema = z.object({
  verified: z.boolean(),
  note: z.string().trim().max(500).default(''),
});

/** Public-facing result of a report submission (no raw PII echoed back). */
export interface IntakeReceipt {
  id: string;
  title: string;
  summary: string;
  category: (typeof CATEGORIES)[number];
  severity: (typeof SEVERITIES)[number];
  priorityBand: 'S1' | 'S2' | 'S3' | 'S4';
  priorityScore: number;
  verificationStatus: (typeof VERIFICATION_STATUSES)[number];
  confidence: number;
  engine: (typeof EXTRACTION_ENGINES)[number];
  engineNote: string | null;
  checks: AssessmentCheck[];
  peopleAffected: number | null;
  locationText: string;
  actions: { title: string; ownerRole: string; timeframe: string }[];
  duplicateSuspected: boolean;
}

/** Serialised shapes returned by the API. */
export interface AssessmentCheck {
  id: string;
  label: string;
  outcome: (typeof CHECK_OUTCOMES)[number];
  detail: string;
}

export type { PriorityFactor } from './priority';

export interface IncidentSummary {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: (typeof INCIDENT_STATUSES)[number];
  category: (typeof CATEGORIES)[number];
  severity: (typeof SEVERITIES)[number];
  title: string;
  summary: string;
  locationText: string;
  region: string | null;
  latitude: number | null;
  longitude: number | null;
  peopleAffected: number | null;
  vulnerableGroups: string[];
  needs: string[];
  hazards: string[];
  missingInfo: string[];
  priorityScore: number;
  priorityBand: 'S1' | 'S2' | 'S3' | 'S4';
  priorityFactors: PriorityFactor[];
  verificationStatus: (typeof VERIFICATION_STATUSES)[number];
  confidence: number;
  checks: AssessmentCheck[];
  engine: (typeof EXTRACTION_ENGINES)[number];
  engineNote: string | null;
  sourceType: (typeof INTAKE_SOURCES)[number];
  language: string;
  redactedText: string;
  actions: ActionRecord[];
  signalLinks: SignalLink[];
}

export interface SignalLink {
  signalId: string;
  relation: SignalRelation;
  note: string;
  headline: string;
  kind: (typeof SIGNAL_KINDS)[number];
  observedAt: string;
  sourceName: string;
}

export interface ActionRecord {
  id: string;
  incidentId: string;
  title: string;
  detail: string;
  ownerRole: string;
  timeframe: string;
  priorityBand: 'S1' | 'S2' | 'S3' | 'S4';
  status: (typeof ACTION_STATUSES)[number];
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  decisionNote: string | null;
  completedAt: string | null;
}

export interface SignalRecord {
  id: string;
  kind: (typeof SIGNAL_KINDS)[number];
  headline: string;
  body: string;
  area: string;
  category: (typeof CATEGORIES)[number] | null;
  severity: (typeof SEVERITIES)[number];
  observedAt: string;
  sourceName: string;
  sourceUrl: string | null;
  createdAt: string;
}

export interface AuditEntry {
  id: string;
  entity: string;
  entityId: string;
  event: string;
  actor: string;
  detail: Record<string, unknown>;
  createdAt: string;
}

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  role: 'operator' | 'coordinator';
}

export interface AuthSessionResponse {
  user: SessionUser;
  csrfToken: string;
}

export interface IncidentDetail extends IncidentSummary {
  rawText: string;
}

export interface IncidentPage {
  items: IncidentSummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface LiveFeedResult {
  id: string;
  label: string;
  fetched: number;
  inserted: number;
  skipped: number;
  error: string | null;
}

export interface LiveSyncReport {
  enabled: boolean;
  at: string;
  inserted: number;
  sources: LiveFeedResult[];
}

export interface MetricsResponse {
  openIncidents: number;
  byBand: Record<'S1' | 'S2' | 'S3' | 'S4', number>;
  pendingActions: number;
  verifiedShare: number;
  activeSignals: number;
  engine: { geminiConfigured: boolean; weatherEnabled: boolean };
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    requestId?: string;
    fields?: Record<string, string>;
  };
}

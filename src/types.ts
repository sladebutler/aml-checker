export type CheckStatus = 'PASS' | 'FAIL' | 'FLAG' | 'SKIPPED';
export type OverallStatus = 'PASS' | 'FAIL' | 'REVIEW_REQUIRED';
export type DocumentType =
  | 'PASSPORT'
  | 'NZ_DRIVER_LICENCE'
  | 'NZ_FIREARMS_LICENCE'
  | 'UTILITY_BILL'
  | 'BANK_STATEMENT'
  | 'GOVERNMENT_STATEMENT'
  | 'UNKNOWN';

export interface DocumentInventoryItem {
  filename: string;
  type_identified: DocumentType;
  status: CheckStatus;
}

export interface Check {
  name: string;
  status: CheckStatus;
  detail: string;
}

export interface EntityInput {
  entity_id: string;
  entity_type: 'individual';
  files: Array<{ buffer: Buffer; mimetype: string; filename: string }>;
}

export interface EntityResult {
  entity_id: string;
  overall_status: OverallStatus;
  document_inventory: DocumentInventoryItem[];
  checks: Check[];
  flags: string[];
}

export interface AnalysisOutput {
  submission_id: string;
  overall_status: OverallStatus;
  entities: EntityResult[];
  manual_checks: string[];
  processed_at: string;
}

export interface ErrorResponse {
  error: string;
  message: string;
  submission_id?: string;
}

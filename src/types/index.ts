export type ModelId =
  | 'gemini-3-flash-preview'
  | 'gemini-3-pro-preview'
  | 'gemini-2.5-flash'
  | 'gemini-2.5-pro'
  | 'gpt-5.5'
  | 'gpt-4o'
  | 'gpt-4o-mini'
  | 'claude-opus-4-7'
  | 'claude-sonnet-4-6'
  | 'claude-haiku-4-5';

export type ModelProvider = 'anthropic' | 'openai' | 'google';

export type ArtifactKind = 'presentation' | 'document' | 'spreadsheet' | 'pdf_document';

export type SectionDeliverable = 'narrative' | 'table' | 'data' | 'mixed';

export type OutputTarget = 'docx' | 'excel' | null;

export type AgentName =
  | 'planner'
  | 'writer'
  | 'critic'
  | 'fixer'
  | 'qa';

export type AgentStatus = 'pending' | 'running' | 'done' | 'error';

export interface AgentStep {
  id: string;
  agent: AgentName;
  label: string;
  status: AgentStatus;
  output?: string;
  iteration?: number;
  sectionIndex?: number;
  sectionTitle?: string;
  error?: string;
  startedAt?: number;
  finishedAt?: number;
}

export interface DocumentSection {
  index: number;
  title: string;
  description: string;
  deliverable: SectionDeliverable;
}

export interface PlannerOutput {
  title: string;
  kind: ArtifactKind;
  scale: 'large' | 'enterprise';
  tableMode: boolean;
  sections: DocumentSection[];
}

export type CriticIssueStatus =
  | 'new'
  | 'resolved'
  | 'partially_resolved'
  | 'unresolved';

export interface CriticIssue {
  section: string;
  issue: string;
  severity: 'low' | 'medium' | 'high';
  status?: CriticIssueStatus;
  previousIssue?: string;
  resolutionNote?: string;
}

export interface CriticOutput {
  issues: CriticIssue[];
  overallScore: number;
  summary: string;
}

export interface QAOutput {
  score: number;
  verdict: 'approved' | 'needs_revision';
  feedback: string;
}

export interface GenerateRequest {
  model: ModelId;
  prompt: string;
  maxCriticIterations?: number;
  outputTarget?: OutputTarget;
}

export interface GenerateSSEEvent {
  type: 'step_start' | 'step_done' | 'step_error' | 'content_chunk' | 'ping' | 'done' | 'error';
  step?: Partial<AgentStep>;
  chunk?: string;
  document?: string;
  plan?: PlannerOutput;
  qa?: QAOutput;
  error?: string;
}

export interface ModelInfo {
  id: ModelId;
  label: string;
  provider: ModelProvider;
  apiModel: string;
  description: string;
}

export const MODELS: ModelInfo[] = [
  {
    id: 'claude-opus-4-7',
    label: 'Claude Opus 4.7',
    provider: 'anthropic',
    apiModel: 'claude-opus-4-7',
    description: 'Anthropic · strongest reasoning',
  },
  {
    id: 'claude-sonnet-4-6',
    label: 'Claude Sonnet 4.6',
    provider: 'anthropic',
    apiModel: 'claude-sonnet-4-6',
    description: 'Anthropic · balanced',
  },
  {
    id: 'claude-haiku-4-5',
    label: 'Claude Haiku 4.5',
    provider: 'anthropic',
    apiModel: 'claude-haiku-4-5-20251001',
    description: 'Anthropic · fast',
  },
  {
    id: 'gpt-5.5',
    label: 'GPT-5.5',
    provider: 'openai',
    apiModel: 'gpt-5.5',
    description: 'OpenAI · flagship',
  },
  {
    id: 'gpt-4o',
    label: 'GPT-4o',
    provider: 'openai',
    apiModel: 'gpt-4o',
    description: 'OpenAI · multimodal',
  },
  {
    id: 'gpt-4o-mini',
    label: 'GPT-4o Mini',
    provider: 'openai',
    apiModel: 'gpt-4o-mini',
    description: 'OpenAI · fast & cheap',
  },
  {
    id: 'gemini-2.5-pro',
    label: 'Gemini 2.5 Pro',
    provider: 'google',
    apiModel: 'gemini-2.5-pro-preview-06-05',
    description: 'Google · best quality',
  },
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    provider: 'google',
    apiModel: 'gemini-2.5-flash-preview-05-20',
    description: 'Google · fast',
  },
  {
    id: 'gemini-3-pro-preview',
    label: 'Gemini 3 Pro Preview',
    provider: 'google',
    apiModel: 'gemini-3-pro-preview',
    description: 'Google · next-gen',
  },
  {
    id: 'gemini-3-flash-preview',
    label: 'Gemini 3 Flash Preview',
    provider: 'google',
    apiModel: 'gemini-3-flash-preview',
    description: 'Google · next-gen fast',
  },
];

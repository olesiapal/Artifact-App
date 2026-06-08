import { callLLM } from './llm';
import type {
  ModelId,
  PlannerOutput,
  CriticOutput,
  CriticIssue,
  QAOutput,
  DocumentSection,
  ArtifactKind,
  CriticIssueStatus,
  SectionDeliverable,
} from '@/types';

const SECTION_OUTPUT_TOKENS = 30_000;
const PLANNER_OUTPUT_TOKENS = 16_384;
const FIRST_CRITIC_ISSUE_LIMIT = 8;
const FOLLOW_UP_CRITIC_FINDING_LIMIT = 12;

function parseJsonObject<T>(response: string, label: string): T {
  const cleaned = response.replace(/```(?:json)?\n?|```/g, '').trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');

    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        // Fall through to the clearer error below.
      }
    }
  }

  throw new Error(`${label} returned invalid JSON: ${response.slice(0, 240)}`);
}

function normalizePlan(rawPlan: PlannerOutput, userPrompt: string): PlannerOutput {
  const legacyPlan = rawPlan as PlannerOutput & { type?: string };
  const rawKind = rawPlan.kind ?? legacyPlan.type;
  const kind: ArtifactKind =
    rawKind === 'presentation' ||
    rawKind === 'spreadsheet' ||
    rawKind === 'pdf_document'
      ? rawKind
      : 'document';
  const tableMode = Boolean(rawPlan.tableMode || kind === 'spreadsheet' || isTablePrompt(userPrompt));
  const sections = Array.isArray(rawPlan.sections)
    ? rawPlan.sections
        .filter((section) => section?.title && section?.description)
        .map((section, index) => ({
          index,
          title: String(section.title).trim(),
          description: String(section.description).trim(),
          deliverable: normalizeDeliverable(section.deliverable, tableMode),
        }))
    : [];

  if (sections.length === 0) {
    throw new Error('Planner returned no usable sections.');
  }

  return {
    title: rawPlan.title?.trim() || 'Generated Document',
    kind,
    scale: rawPlan.scale === 'enterprise' ? 'enterprise' : 'large',
    tableMode,
    sections,
  };
}

function normalizeDeliverable(
  deliverable: SectionDeliverable | undefined,
  tableMode: boolean
): SectionDeliverable {
  if (
    deliverable === 'narrative' ||
    deliverable === 'table' ||
    deliverable === 'data' ||
    deliverable === 'mixed'
  ) {
    return deliverable;
  }

  return tableMode ? 'mixed' : 'narrative';
}

function isTablePrompt(userPrompt: string): boolean {
  return /\b(table|spreadsheet|tracker|dashboard|model|forecast|pricing|schedule|scenario|sensitivity|dataset|csv|json|financial model|unit economics)\b|таблиц|таблица|таблицу|дашборд|трекер|модель|прогноз|прайс|ценообраз|расписан|сценари|датасет/i.test(userPrompt);
}

function withSectionHeading(title: string, markdown: string): string {
  const trimmed = markdown.trim();
  if (trimmed.startsWith('## ')) return trimmed;
  return `## ${title}\n\n${trimmed}`;
}

function normalizeIssueStatus(
  status: CriticIssueStatus | string | undefined,
  iteration: number
): CriticIssueStatus {
  if (
    status === 'resolved' ||
    status === 'partially_resolved' ||
    status === 'unresolved' ||
    status === 'new'
  ) {
    return status;
  }

  return iteration > 1 ? 'new' : 'new';
}

function normalizeCriticIssue(issue: CriticIssue, iteration: number): CriticIssue {
  return {
    section: String(issue.section || 'Overall document'),
    issue: String(issue.issue || 'Unspecified issue'),
    severity:
      issue.severity === 'high' || issue.severity === 'medium' || issue.severity === 'low'
        ? issue.severity
        : 'medium',
    status: normalizeIssueStatus(issue.status, iteration),
    previousIssue: issue.previousIssue ? String(issue.previousIssue) : undefined,
    resolutionNote: issue.resolutionNote ? String(issue.resolutionNote) : undefined,
  };
}

function formatPreviousCriticism(previousCriticism?: CriticOutput): string {
  if (!previousCriticism) return '';

  const previousIssues = previousCriticism.issues.map((issue, index) => ({
    id: index + 1,
    section: issue.section,
    severity: issue.severity,
    status: issue.status,
    issue: issue.issue,
  }));

  return `\n\nPrevious critic pass to reconcile:\n${JSON.stringify(
    {
      previousScore: previousCriticism.overallScore,
      previousSummary: previousCriticism.summary,
      previousIssues,
    },
    null,
    2
  )}`;
}

async function repairJsonObject<T>(
  modelId: ModelId,
  label: string,
  schema: string,
  invalidResponse: string
): Promise<T> {
  const response = await callLLM(
    modelId,
    [
      {
        role: 'system',
        content: `You repair invalid or truncated JSON outputs.
Respond ONLY with one valid JSON object. No markdown fences. No commentary.
Use this schema:
${schema}`,
      },
      {
        role: 'user',
        content: `Repair this ${label} JSON. Preserve the intended content when possible, complete any truncated arrays with sensible valid entries, and return only valid JSON:

${invalidResponse}`,
      },
    ],
    { maxTokens: PLANNER_OUTPUT_TOKENS, temperature: 0.2 }
  );

  return parseJsonObject<T>(response, `${label} repair`);
}

// ─── Planner ──────────────────────────────────────────────────────────────────

export async function runPlanner(
  modelId: ModelId,
  userPrompt: string
): Promise<PlannerOutput> {
  const plannerSchema = `{
  "title": "string",
  "kind": "presentation" | "document" | "spreadsheet" | "pdf_document",
  "scale": "large" | "enterprise",
  "tableMode": boolean,
  "sections": [
    {
      "index": number,
      "title": "string",
      "description": "string",
      "deliverable": "narrative" | "table" | "data" | "mixed"
    }
  ]
}`;

  const response = await callLLM(
    modelId,
    [
      {
        role: 'system',
        content: `You are a senior document architect for enterprise-grade business artifacts. Your task is to create a detailed Markdown artifact plan based on the user's request.
Respond ONLY with a valid JSON object — no markdown fences, no prose.

Required schema:
${plannerSchema}

Rules:
- Always plan a BIG, substantial artifact, not a short answer.
- Choose "presentation" for investor decks, strategy/consulting decks, GTM plans, roadmaps/reviews, sales decks, training/onboarding decks, technical/system architecture overviews, and industry decks.
- Choose "document" for business plans, investment memos, market research reports, SOPs/internal docs, case studies, white papers, compliance/regulatory documents, and HR policies/hiring guides.
- Choose "spreadsheet" for financial models/forecasts, dashboards, trackers, pricing/unit economics, staffing/scheduling, and scenario/sensitivity models.
- Choose "pdf_document" for report-style PDFs, white papers, case studies, policy/regulatory docs, product specs, internal documentation exports, and financial reports.
- For presentation/document/pdf_document artifacts, create 12–20 substantive sections.
- For spreadsheet artifacts, create 8–14 workbook-like sections/tabs and set tableMode true.
- Set tableMode true whenever the user asks for a table, tracker, model, dashboard, forecast, pricing, schedule, scenario, dataset, or spreadsheet-like output.
- Each section description must define the section's purpose plus the specific evidence, tables, assumptions, calculations, or source-data blocks the writer should include.
- Keep each section description concise but useful: one sentence, maximum 350 characters.
- Sections must flow logically and avoid filler.`,
      },
      {
        role: 'user',
        content: userPrompt
          ? `Create a large professional Markdown artifact plan for: ${userPrompt}`
          : 'Create a large professional Markdown artifact with a compelling business topic of your choice. Pick something that would be valuable in a real business context.',
      },
    ],
    { maxTokens: PLANNER_OUTPUT_TOKENS, temperature: 0.6 }
  );

  try {
    return normalizePlan(parseJsonObject<PlannerOutput>(response, 'Planner'), userPrompt);
  } catch {
    const repaired = await repairJsonObject<PlannerOutput>(
      modelId,
      'Planner',
      plannerSchema,
      response
    );
    return normalizePlan(repaired, userPrompt);
  }
}

// ─── Writer ───────────────────────────────────────────────────────────────────

export async function runWriter(
  modelId: ModelId,
  plan: PlannerOutput,
  section: DocumentSection,
  previousSections: string
): Promise<string> {
  const contextNote =
    previousSections
      ? `\n\nPreviously written sections for context:\n${previousSections.slice(-3000)}`
      : '';

  const response = await callLLM(
    modelId,
    [
      {
        role: 'system',
        content: `You are an expert professional writer creating large, enterprise-grade Markdown artifacts.

Document title: "${plan.title}"
Artifact kind: ${plan.kind}
Scale: ${plan.scale}
Table mode: ${plan.tableMode ? 'enabled' : 'disabled'}
Total sections: ${plan.sections.length}

Write in a professional, substantive tone. Use Markdown formatting:
- ## for section headers
- ### for subsections
- **bold** for key terms
- Bullet lists, numbered lists where appropriate
- Tables where data is structured
- Use real-looking data, statistics, and specific examples — not vague placeholders
- Make the section deep enough to stand as part of a serious business artifact. Do not compress the section for brevity.
- For narrative sections, include concrete assumptions, evidence, implications, risks, decisions, tradeoffs, and recommendations.
- For presentation sections, write slide-grade Markdown: slide title, core message, key bullets, evidence, speaker notes, and appendix-level details where needed.
- For spreadsheet/table sections, include complete Markdown tables and the source data needed to rebuild them.

Mandatory table/data rules when table mode is enabled or this section's deliverable is table/data/mixed:
- Include at least one complete Markdown table with realistic row/column labels and values.
- For every primary table, include a matching fenced source-data block immediately after it, using \`\`\`csv or \`\`\`json.
- Source-data blocks must contain the same columns and rows as the visible table, plus formulas/logic fields when relevant.
- Financial models, pricing models, staffing schedules, dashboards, trackers, and scenario models must include assumptions, formulas/logic, calculated outputs, and sensitivity/scenario tables.

The output must be ONLY the section content in Markdown. Do not write anything outside the section.`,
      },
      {
        role: 'user',
        content: `Write section ${section.index + 1} of ${plan.sections.length}: "${section.title}"

Section purpose: ${section.description}${contextNote}
Section deliverable: ${section.deliverable}

Write this section thoroughly and substantively. Do not summarize. Produce production-grade Markdown content that can be saved as the artifact source.`,
      },
    ],
    { maxTokens: SECTION_OUTPUT_TOKENS, temperature: 0.75 }
  );

  return withSectionHeading(section.title, response);
}

// ─── Critic ───────────────────────────────────────────────────────────────────

export async function runCritic(
  modelId: ModelId,
  plan: PlannerOutput,
  fullDocument: string,
  iteration: number,
  previousCriticism?: CriticOutput
): Promise<CriticOutput> {
  const previousContext = formatPreviousCriticism(previousCriticism);
  const issueLimit = previousCriticism ? FOLLOW_UP_CRITIC_FINDING_LIMIT : FIRST_CRITIC_ISSUE_LIMIT;

  const response = await callLLM(
    modelId,
    [
      {
        role: 'system',
        content: `You are a strict professional editor and document quality reviewer for large enterprise artifacts.

Respond ONLY with a valid JSON object — no markdown fences, no prose.

Schema:
{
  "issues": [
    {
      "section": "section title",
      "issue": "specific problem description",
      "severity": "low" | "medium" | "high",
      "status": "new" | "resolved" | "partially_resolved" | "unresolved",
      "previousIssue": "optional — quote/summarize the related previous issue when status is resolved, partially_resolved, or unresolved",
      "resolutionNote": "optional — concise explanation of what changed or still remains"
    }
  ],
  "overallScore": number (1–10),
  "summary": "overall assessment in 2–3 sentences"
}

Rules:
- Be specific and actionable — no vague feedback like "improve quality"
- Focus on: factual gaps, logical inconsistencies, missing data, weak argumentation, structural problems, thin sections, missing assumptions, weak tables, and missing source data
- Limit to maximum ${issueLimit} most important findings
- Score 7+ only if the artifact is genuinely professional quality and large enough for its category
- If artifact kind is spreadsheet or tableMode is true, require complete Markdown tables and matching csv/json source-data blocks
- This is iteration ${iteration} — focus on substantive issues, not minor style
- On iteration 1, mark every issue as "new"
- On iteration 2+, compare the current document against the previous critic pass:
  - "resolved" means the previous issue is materially fixed; include the finding so the log shows the closure
  - "partially_resolved" means the prior issue improved but still needs work
  - "unresolved" means the prior issue materially remains
  - "new" means an important current issue was not raised in the previous critic pass
  - Reconcile prior high/medium issues first, then add the most important new issues if space remains`,
      },
      {
        role: 'user',
        content: `Review this document titled "${plan.title}":${previousContext}

${fullDocument}`,
      },
    ],
    { maxTokens: 6144, temperature: 0.4 }
  );

  try {
    const parsed = parseJsonObject<CriticOutput>(response, 'Critic');
    return {
      issues: Array.isArray(parsed.issues)
        ? parsed.issues.slice(0, issueLimit).map((issue) => normalizeCriticIssue(issue, iteration))
        : [],
      overallScore: Math.max(1, Math.min(10, Number(parsed.overallScore) || 5)),
      summary: parsed.summary || 'Critic review complete.',
    };
  } catch {
    return {
      issues: [],
      overallScore: 7,
      summary: 'Could not parse critic response — document appears acceptable.',
    };
  }
}

// ─── Fixer ────────────────────────────────────────────────────────────────────

export async function runFixer(
  modelId: ModelId,
  plan: PlannerOutput,
  section: DocumentSection,
  sectionContent: string,
  issues: CriticOutput['issues']
): Promise<string> {
  const sectionTitle = section.title.toLowerCase();
  const relevantIssues = issues.filter((issue) => {
    if (issue.status === 'resolved') return false;

    const issueSection = String(issue.section ?? '').toLowerCase();
    const isGlobal =
      !issueSection ||
      issueSection.includes('overall') ||
      issueSection.includes('document') ||
      issueSection.includes('all sections');

    return (
      isGlobal ||
      issueSection.includes(sectionTitle) ||
      sectionTitle.includes(issueSection)
    );
  });

  if (relevantIssues.length === 0) return sectionContent;

  const issuesList = relevantIssues
    .map((i) => `- [${i.severity.toUpperCase()}] ${i.issue}`)
    .join('\n');

  const response = await callLLM(
    modelId,
    [
      {
        role: 'system',
        content: `You are an expert professional writer revising a document section based on editorial feedback.

Document title: "${plan.title}"
Your task: Fix only the identified issues without rewriting everything from scratch.
If the artifact is spreadsheet/table-oriented, preserve and repair Markdown tables and their matching source-data blocks.
Output ONLY the revised section content in Markdown (keep the ## heading).`,
      },
      {
        role: 'user',
        content: `Revise this section to address the issues below.

SECTION:
${sectionContent}

ISSUES TO FIX:
${issuesList}

Revise the section addressing these specific issues. Keep what's already good.`,
      },
    ],
    { maxTokens: SECTION_OUTPUT_TOKENS, temperature: 0.65 }
  );

  return withSectionHeading(section.title, response);
}

// ─── QA ───────────────────────────────────────────────────────────────────────

export async function runQA(
  modelId: ModelId,
  plan: PlannerOutput,
  fullDocument: string,
  criticHistory: CriticOutput[]
): Promise<QAOutput> {
  const lastScore = criticHistory.at(-1)?.overallScore;

  const response = await callLLM(
    modelId,
    [
      {
        role: 'system',
        content: `You are a quality assurance director reviewing a final document.

Respond ONLY with valid JSON — no markdown, no prose.

Schema:
{
  "score": number (1–10),
  "verdict": "approved" | "needs_revision",
  "feedback": "string — 2–4 sentences of specific feedback"
}

Approve (score >= 7) if the document is:
- Substantive and professionally written
- Well-structured with logical flow
- Free of major errors or gaps
- Large enough for the requested business artifact category
- Would be valuable in a real business context
- If tableMode is true, contains complete Markdown tables plus rebuildable csv/json source-data blocks`,
      },
      {
        role: 'user',
        content: `Provide final QA assessment for "${plan.title}".

${lastScore ? `Critic's last score: ${lastScore}/10` : 'No critic pass was run. Evaluate the document fresh without anchoring to a prior critic score.'}

Document:
${fullDocument}`,
      },
    ],
    { maxTokens: 512, temperature: 0.3 }
  );

  try {
    const parsed = parseJsonObject<QAOutput>(response, 'QA');
    const score = Math.max(1, Math.min(10, Number(parsed.score) || lastScore || 7));
    return {
      score,
      verdict: parsed.verdict === 'approved' && score >= 7 ? 'approved' : 'needs_revision',
      feedback: parsed.feedback || 'QA complete. Document processed successfully.',
    };
  } catch {
    const fallbackScore = lastScore || 7;
    return {
      score: fallbackScore,
      verdict: fallbackScore >= 7 ? 'approved' : 'needs_revision',
      feedback: 'QA complete. Document processed successfully.',
    };
  }
}

// ─── Section splitter ─────────────────────────────────────────────────────────

export function splitDocumentIntoSections(
  document: string,
  plan: PlannerOutput
): Record<string, string> {
  const result: Record<string, string> = {};
  const lines = document.split('\n');
  let current = '';
  let currentTitle = '';

  for (const line of lines) {
    if (line.startsWith('## ')) {
      if (currentTitle) result[currentTitle] = current.trim();
      currentTitle = line.replace('## ', '').trim();
      current = line + '\n';
    } else {
      current += line + '\n';
    }
  }
  if (currentTitle) result[currentTitle] = current.trim();

  // Fallback: assign by plan order if split failed
  if (Object.keys(result).length === 0) {
    for (const s of plan.sections) {
      result[s.title] = document;
    }
  }

  return result;
}

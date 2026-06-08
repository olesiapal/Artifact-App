# Artifact Generator

Local one-page app for multi-agent Markdown artifact generation.

Pipeline:

1. Planner creates a large artifact structure.
2. Writer runs once per planned section and writes the section in Markdown.
3. Critic reviews the full document.
4. Fixer revises each section against critic notes.
5. QA gives the final score and verdict.

The app does not generate DOCX, PDF, or XLSX directly. It produces high-quality Markdown that can be saved, copied, reviewed, and then handed to another tool or agent for final document/spreadsheet production.

Spreadsheet-style requests are still table-first: the generated Markdown should include complete Markdown tables plus matching fenced `csv` or `json` source-data blocks so the data can be rebuilt into XLSX later.

## Setup

Create `.env.local`:

```bash
ANTHROPIC_API_KEY=...
OPENAI_API_KEY=...
GOOGLE_API_KEY=...
```

Then run:

```bash
npm install
npm run dev
```

Open the local URL printed by Next.js. If ports `3000` or `3001` are busy, run:

```bash
npm run dev -- --port 3002
```

## Checks

```bash
npx tsc --noEmit
npm run lint
npm run build
```

## Outputs

Generated Markdown files are saved to `generated-docs/`.

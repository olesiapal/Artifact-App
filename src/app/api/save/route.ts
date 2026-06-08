import { NextRequest, NextResponse } from 'next/server';
import { writeFile, mkdir } from 'fs/promises';
import { join } from 'path';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const { markdown, title }: { markdown: string; title: string } = await req.json();

  try {
    const docsDir = join(process.cwd(), 'generated-docs');
    await mkdir(docsDir, { recursive: true });

    const slug = title
      .toLowerCase()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_]+/g, '-')
      .slice(0, 60);

    const timestamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
    const filename = `${timestamp}_${slug}.md`;
    const filePath = join(docsDir, filename);

    await writeFile(filePath, markdown, 'utf-8');
    return NextResponse.json({ filename, path: filePath });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

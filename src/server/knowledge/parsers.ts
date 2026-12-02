import * as XLSX from 'xlsx';
import mammoth from 'mammoth';
import { validateExternalUrl } from '../security/ssrf';

export interface ParsedChunk {
  chunkIndex: number;
  section: string;
  pageOrRow: string;
  content: string;
  metadata: Record<string, unknown>;
}

export interface ParsedDocumentResult {
  title: string;
  rawPreview: string;
  chunks: ParsedChunk[];
}

export async function parseUploadedBuffer(params: {
  filename: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<ParsedDocumentResult> {
  const lower = params.filename.toLowerCase();

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
    return parseSpreadsheetBuffer(params.filename, params.buffer);
  }

  if (lower.endsWith('.pdf') || params.mimeType === 'application/pdf') {
    return parsePdfBuffer(params.filename, params.buffer);
  }

  if (
    lower.endsWith('.docx') ||
    params.mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const result = await mammoth.extractRawText({ buffer: params.buffer });
    const text = result.value || '';
    return chunkProseDocument(params.filename, text);
  }

  if (lower.endsWith('.json') || params.mimeType === 'application/json') {
    return parseJsonText(params.filename, params.buffer.toString('utf8'));
  }

  if (lower.endsWith('.html') || lower.endsWith('.htm') || params.mimeType === 'text/html') {
    const stripped = stripHtmlToText(params.buffer.toString('utf8'));
    return chunkProseDocument(params.filename, stripped);
  }

  // TXT, MD, etc.
  return chunkProseDocument(params.filename, params.buffer.toString('utf8'));
}

function parseSpreadsheetBuffer(filename: string, buffer: Buffer): ParsedDocumentResult {
  const workbook = XLSX.read(buffer, { type: 'buffer' });
  const chunks: ParsedChunk[] = [];
  const previewLines: string[] = [];

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

    rows.forEach((row, idx) => {
      const pairs = Object.entries(row)
        .filter(([, val]) => String(val ?? '').trim() !== '')
        .map(([col, val]) => `${col.trim()}: ${String(val).trim()}`);
      if (pairs.length === 0) return;

      // Keep entire semantic row together (Category, Title, Error Code, Description, Solution, etc.)
      const content = pairs.join(' | ');
      const sectionTitle =
        String(row['Title'] || row['title'] || row['Category'] || row['category'] || row['Error Code'] || sheetName);

      chunks.push({
        chunkIndex: chunks.length,
        section: `${sheetName} · ${sectionTitle}`.slice(0, 120),
        pageOrRow: `Row ${idx + 2}`,
        content,
        metadata: {
          sheetName,
          rowNumber: idx + 2,
          columns: Object.keys(row),
        },
      });
      if (previewLines.length < 25) {
        previewLines.push(content);
      }
    });
  }

  return {
    title: filename,
    rawPreview: previewLines.join('\n').slice(0, 4000),
    chunks,
  };
}

async function parsePdfBuffer(filename: string, buffer: Buffer): Promise<ParsedDocumentResult> {
  // Dynamic import to handle pdf-parse CJS/ESM export variations cleanly
  const pdfMod = (await import('pdf-parse')) as unknown as {
    default?: (buf: Buffer) => Promise<{ text: string; numpages?: number }>;
    PDFParse?: new (opts: { data: Uint8Array }) => { getText: () => Promise<{ text: string; total?: number }> };
  };

  let extractedText = '';
  if (typeof pdfMod.default === 'function') {
    const parsed = await pdfMod.default(buffer);
    extractedText = parsed.text || '';
  } else if (typeof pdfMod.PDFParse === 'function') {
    const parser = new pdfMod.PDFParse({ data: new Uint8Array(buffer) });
    const parsed = await parser.getText();
    extractedText = parsed.text || '';
  } else {
    throw new Error('PDF parser unavailable in current runtime.');
  }

  return chunkProseDocument(filename, extractedText);
}

function parseJsonText(filename: string, rawText: string): ParsedDocumentResult {
  const parsed = JSON.parse(rawText) as unknown;
  const records = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).items)
    ? ((parsed as Record<string, unknown>).items as unknown[])
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).data)
    ? ((parsed as Record<string, unknown>).data as unknown[])
    : [parsed];

  const chunks: ParsedChunk[] = [];
  records.forEach((rec, idx) => {
    const text =
      typeof rec === 'object' && rec !== null
        ? Object.entries(rec as Record<string, unknown>)
            .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
            .join(' | ')
        : String(rec);
    if (!text.trim()) return;
    chunks.push({
      chunkIndex: idx,
      section: `${filename} · Record ${idx + 1}`,
      pageOrRow: `Record ${idx + 1}`,
      content: text,
      metadata: { recordIndex: idx },
    });
  });

  return {
    title: filename,
    rawPreview: chunks
      .slice(0, 10)
      .map((c) => c.content)
      .join('\n')
      .slice(0, 4000),
    chunks,
  };
}

export function chunkProseDocument(title: string, rawText: string, maxChars = 1100): ParsedDocumentResult {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  const paragraphs = normalized.split(/\n{2,}/).filter((p) => p.trim().length > 0);
  const chunks: ParsedChunk[] = [];
  let currentHeading = title;
  let buffer = '';

  const flush = () => {
    const cleaned = buffer.trim();
    if (!cleaned) return;
    chunks.push({
      chunkIndex: chunks.length,
      section: currentHeading.slice(0, 120),
      pageOrRow: `Section ${chunks.length + 1}`,
      content: cleaned,
      metadata: { heading: currentHeading },
    });
    buffer = '';
  };

  for (const para of paragraphs) {
    const headingMatch = para.match(/^#{1,4}\s+(.+)$/m);
    if (headingMatch) {
      flush();
      currentHeading = headingMatch[1].trim();
    }
    if ((buffer + '\n\n' + para).length > maxChars && buffer.length > 0) {
      flush();
    }
    if (para.length > maxChars) {
      // Split overly long paragraph cleanly at sentence boundaries
      const sentences = para.split(/(?<=[.!?])\s+/);
      for (const s of sentences) {
        if ((buffer + ' ' + s).length > maxChars && buffer.length > 0) {
          flush();
        }
        buffer = buffer ? `${buffer} ${s}` : s;
      }
    } else {
      buffer = buffer ? `${buffer}\n\n${para}` : para;
    }
  }
  flush();

  return {
    title,
    rawPreview: normalized.slice(0, 4000),
    chunks,
  };
}

export function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/(p|div|h1|h2|h3|h4|li|tr|section)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function fetchAndParseUrl(url: string): Promise<ParsedDocumentResult> {
  const check = await validateExternalUrl(url);
  if (!check.valid || !check.parsedUrl) {
    throw new Error(check.error || 'URL rejected by security policy.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(check.parsedUrl.toString(), {
      method: 'GET',
      headers: { 'User-Agent': 'JARVIS-Knowledge-Crawler/2.0' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching URL`);
    }
    const contentType = res.headers.get('content-type') || '';
    const text = await res.text();
    if (text.length > 2_000_000) {
      throw new Error('Remote document exceeds 2MB safety limit.');
    }
    if (contentType.includes('application/json')) {
      return parseJsonText(check.parsedUrl.hostname, text);
    }
    const cleanText = contentType.includes('html') ? stripHtmlToText(text) : text;
    return chunkProseDocument(check.parsedUrl.toString(), cleanText);
  } finally {
    clearTimeout(timer);
  }
}

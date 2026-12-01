// Shared plumbing for the PDF documents (payslips and reports).
//
//   * Fonts: Noto Sans (open licence, in backend/assets/fonts) is embedded, because it has the
//     rupee sign. If the font files are missing the PDF is still produced with the built-in
//     Helvetica, and amounts are printed with "Rs." instead.
//   * Text is cleaned before it is drawn: a character the font cannot draw becomes a visible
//     placeholder mark, never a wrong or missing letter.
//   * Nothing relies on automatic page breaks. Callers ask for room with ensure() and every block
//     is drawn at an exact position, so the layout is the same on every run.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { formatINR } from '../../lib/money.ts';

export type PdfDoc = InstanceType<typeof PDFDocument>;

export const INK = '#111827';
export const TEXT = '#1f2937';
export const MUTED = '#6b7280';
export const RULE = '#e5e7eb';
export const SOFT = '#f9fafb';
export const HEAD = '#f1f5f9';
export const ACCENT = '#1e40af';
export const ACCENT_SOFT = '#eff6ff';
export const ACCENT_LINE = '#bfdbfe';
export const WARN_INK = '#92400e';
export const WARN_SOFT = '#fef3c7';

const FONT_DIR = fileURLToPath(new URL('../../../assets/fonts/', import.meta.url));

type FontFiles = { regular: Buffer; bold: Buffer };
let fontFiles: FontFiles | null | undefined;

function loadFontFiles(): FontFiles | null {
  if (fontFiles !== undefined) return fontFiles;
  try {
    fontFiles = { regular: fs.readFileSync(path.join(FONT_DIR, 'NotoSans-Regular.ttf')), bold: fs.readFileSync(path.join(FONT_DIR, 'NotoSans-Bold.ttf')) };
  } catch {
    fontFiles = null;
    console.warn('[pdf] The Noto Sans font files are not in backend/assets/fonts. PDFs use Helvetica and print "Rs." instead of the rupee sign.');
  }
  return fontFiles;
}

/** True when the PDFs are drawn with the embedded Noto Sans fonts (and so can print the rupee sign). */
export function hasEmbeddedFonts(): boolean {
  return loadFontFiles() !== null;
}

// The two kinds of font object inside pdfkit answer "can you draw this character" differently.
type GlyphSource = { hasGlyphForCodePoint?: (codePoint: number) => boolean; characterToGlyph?: (codePoint: number) => string };

function glyphSource(doc: PdfDoc): GlyphSource {
  return (doc as unknown as { _font: { font: GlyphSource } })._font.font;
}

function canDraw(font: GlyphSource, codePoint: number): boolean {
  if (typeof font.hasGlyphForCodePoint === 'function') return font.hasGlyphForCodePoint(codePoint);
  if (typeof font.characterToGlyph === 'function') return font.characterToGlyph(codePoint) !== '.notdef';
  return codePoint >= 0x20 && codePoint < 0x7f;
}

/** Registers the fonts as "regular" and "bold". Returns a test for "both weights can draw this character". */
function registerFonts(doc: PdfDoc): (codePoint: number) => boolean {
  const files = loadFontFiles();
  let embedded = false;
  if (files) {
    try {
      doc.registerFont('regular', files.regular);
      doc.registerFont('bold', files.bold);
      doc.font('bold');
      doc.font('regular');
      embedded = true;
    } catch (err) {
      fontFiles = null;
      console.warn(`[pdf] The Noto Sans font files could not be read (${(err as Error).message}). PDFs use Helvetica instead.`);
    }
  }
  if (!embedded) {
    doc.registerFont('regular', 'Helvetica');
    doc.registerFont('bold', 'Helvetica-Bold');
  }
  doc.font('bold');
  const bold = glyphSource(doc);
  doc.font('regular');
  const regular = glyphSource(doc);
  const known = new Map<number, boolean>();
  return (codePoint) => {
    let value = known.get(codePoint);
    if (value === undefined) {
      value = canDraw(regular, codePoint) && canDraw(bold, codePoint);
      known.set(codePoint, value);
    }
    return value;
  };
}

const clusters = new Intl.Segmenter('en', { granularity: 'grapheme' });
// Invisible characters: dropped silently when the font has no glyph for them.
const INVISIBLE = new Set([0x00ad, 0x200b, 0x200c, 0x200d, 0x2060, 0xfe0e, 0xfe0f, 0xfeff]);

/**
 * Makes text safe to draw. Whatever the font cannot draw (for example a name written in a script
 * the font does not contain) becomes one placeholder mark per run, instead of a broken character.
 */
function makeCleaner(can: (codePoint: number) => boolean): (text: string) => string {
  const mark = can(0xfffd) ? '\uFFFD' : '[?]';
  return (text) => {
    let out = '';
    let marked = false;
    for (const { segment } of clusters.segment(text)) {
      if (segment === '\n' || segment === '\r\n' || segment === '\r') {
        out += '\n';
        marked = false;
        continue;
      }
      let kept = '';
      let drawable = true;
      for (const ch of segment) {
        const codePoint = ch.codePointAt(0) ?? 0;
        if (codePoint === 0x09) kept += ' ';
        else if (codePoint < 0x20 || codePoint === 0x7f) continue;
        else if (can(codePoint)) kept += ch;
        else if (/\s/u.test(ch)) kept += ' ';
        else if (!INVISIBLE.has(codePoint)) drawable = false;
      }
      if (!drawable) {
        if (!marked) out += mark;
        marked = true;
      } else if (kept) {
        out += kept;
        marked = false;
      }
    }
    return out;
  };
}

export type TextStyle = {
  font?: 'regular' | 'bold';
  size?: number;
  color?: string;
  align?: 'left' | 'right' | 'center';
  /** Extra space between the lines of wrapped text. */
  lineGap?: number;
};

const DEFAULT_SIZE = 9;

/** A page being drawn: exact-position text and shapes, plus a cursor (`y`) for flowing content. */
export class Pdf {
  readonly doc: PdfDoc;
  readonly left: number;
  readonly width: number;
  /** "₹" when the font can draw it, otherwise "Rs. ". */
  readonly rupee: string;
  /** Where the next block starts. */
  y: number;
  /** Called after ensure() started a new page, for example to repeat a table heading. */
  onNewPage: (() => void) | null = null;
  private readonly cleaner: (text: string) => string;

  constructor(doc: PdfDoc) {
    this.doc = doc;
    const can = registerFonts(doc);
    this.cleaner = makeCleaner(can);
    this.rupee = can(0x20b9) ? '\u20B9' : 'Rs. ';
    this.left = doc.page.margins.left;
    this.width = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    this.y = doc.page.margins.top;
  }

  get right(): number {
    return this.left + this.width;
  }

  get top(): number {
    return this.doc.page.margins.top;
  }

  /** The lowest point content may reach. */
  get bottom(): number {
    return this.doc.page.height - this.doc.page.margins.bottom;
  }

  clean(text: string): string {
    return this.cleaner(text);
  }

  /** An amount with the currency sign: "₹12,34,567.89". */
  money(paise: number): string {
    return formatINR(paise, this.rupee);
  }

  /** An amount for a table column whose heading names the currency: "12,34,567.89". */
  amount(paise: number): string {
    return formatINR(paise, '');
  }

  private use(style: TextStyle): void {
    this.doc
      .font(style.font ?? 'regular')
      .fontSize(style.size ?? DEFAULT_SIZE)
      .fillColor(style.color ?? TEXT);
  }

  /** The height of one line of text in a style. */
  lineHeight(style: TextStyle = {}): number {
    this.use(style);
    return this.doc.currentLineHeight(true);
  }

  /** The width of text on one line in a style. */
  textWidth(text: string, style: TextStyle = {}): number {
    const clean = this.clean(text).replace(/\n/g, ' ');
    if (!clean) return 0;
    this.use(style);
    return this.doc.widthOfString(clean);
  }

  /** The height wrapped text needs in a given width. */
  measure(text: string, width: number, style: TextStyle = {}): number {
    const clean = this.clean(text);
    if (!clean.trim()) return 0;
    this.use(style);
    return this.doc.heightOfString(clean, { width, lineGap: style.lineGap ?? 0, align: style.align ?? 'left' });
  }

  /**
   * Draws wrapped text at an exact position and returns its height.
   * The caller makes sure it fits on the page (see ensure), so no page break can happen inside.
   */
  paragraph(text: string, x: number, y: number, width: number, style: TextStyle = {}): number {
    const clean = this.clean(text);
    if (!clean.trim()) return 0;
    this.use(style);
    const options = { width, lineGap: style.lineGap ?? 0, align: style.align ?? 'left' } as const;
    const height = this.doc.heightOfString(clean, options);
    this.doc.text(clean, x, y, options);
    return height;
  }

  /**
   * Draws text on one line inside a width, aligned left, right or centre. Text that is too wide
   * is drawn smaller rather than wrapped or cut, so a figure is always complete.
   */
  line(text: string, x: number, y: number, width: number, style: TextStyle = {}): void {
    const clean = this.clean(text).replace(/\n/g, ' ');
    if (!clean.trim()) return;
    this.use(style);
    let textWidth = this.doc.widthOfString(clean);
    let dy = 0;
    if (textWidth > width && textWidth > 0) {
      const size = style.size ?? DEFAULT_SIZE;
      const smaller = Math.max(3, (size * width) / textWidth);
      const before = this.doc.currentLineHeight(true);
      this.doc.fontSize(smaller);
      // Keep the smaller text on the same baseline area as its neighbours.
      dy = (before - this.doc.currentLineHeight(true)) * 0.75;
      textWidth = this.doc.widthOfString(clean);
    }
    const align = style.align ?? 'left';
    const dx = align === 'right' ? width - textWidth : align === 'center' ? (width - textWidth) / 2 : 0;
    this.doc.text(clean, x + Math.max(0, dx), y + dy, { lineBreak: false });
  }

  /** A horizontal line. */
  hr(y: number, color: string = RULE, x: number = this.left, width: number = this.width, weight = 0.6): void {
    this.doc
      .lineWidth(weight)
      .strokeColor(color)
      .moveTo(x, y)
      .lineTo(x + width, y)
      .stroke();
  }

  /** A vertical line. */
  vr(x: number, y: number, height: number, color: string = RULE, weight = 0.6): void {
    this.doc
      .lineWidth(weight)
      .strokeColor(color)
      .moveTo(x, y)
      .lineTo(x, y + height)
      .stroke();
  }

  fillRect(x: number, y: number, width: number, height: number, color: string, radius = 0): void {
    if (radius > 0) this.doc.roundedRect(x, y, width, height, radius).fill(color);
    else this.doc.rect(x, y, width, height).fill(color);
  }

  strokeRect(x: number, y: number, width: number, height: number, color: string, radius = 0, weight = 0.6): void {
    this.doc.lineWidth(weight).strokeColor(color);
    if (radius > 0) this.doc.roundedRect(x, y, width, height, radius).stroke();
    else this.doc.rect(x, y, width, height).stroke();
  }

  /**
   * Makes sure `height` more points fit below the cursor; when they do not, starts a new page.
   * Returns true when a page was added.
   */
  ensure(height: number): boolean {
    if (this.y + height <= this.bottom) return false;
    this.doc.addPage();
    this.y = this.top;
    this.onNewPage?.();
    return true;
  }

  /** How many pages the document has so far. */
  get pageCount(): number {
    return this.doc.bufferedPageRange().count;
  }

  /**
   * Goes back to a page (0 is the first) so a footer can be added once the number of pages is
   * known. Below the bottom margin only line(), hr(), vr() and the rectangle helpers may be used:
   * wrapped text there would start a new page.
   */
  toPage(index: number): void {
    this.doc.switchToPage(this.doc.bufferedPageRange().start + index);
  }

  /** The y position of a footer line, measured up from the bottom edge of the page. */
  footerY(fromBottom = 30): number {
    return this.doc.page.height - fromBottom;
  }
}

export type PdfOptions = {
  title: string;
  author: string;
  createdAt: Date;
  layout?: 'portrait' | 'landscape';
  margins?: { top: number; bottom: number; left: number; right: number };
};

/** Builds an A4 PDF in memory and returns its bytes. */
export function renderPdf(options: PdfOptions, draw: (pdf: Pdf) => void): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        layout: options.layout ?? 'portrait',
        margins: options.margins ?? { top: 40, bottom: 56, left: 40, right: 40 },
        bufferPages: true,
        info: { Title: options.title, Author: options.author, Creator: 'PayrollLite', Producer: 'PayrollLite', CreationDate: options.createdAt },
      });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      draw(new Pdf(doc));
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

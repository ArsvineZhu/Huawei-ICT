import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Evidence, Observation } from "../contracts";

export class PdfParseError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

export const disclosurePdfParserId = "poppler-layout-bbox";
export const maxDisclosurePdfBytes = 40 * 1024 * 1024;

interface PdfMetadata {
  caseId: string;
  documentId: string;
  period: string;
  scope: string;
  publishedAt: string;
  company?: string;
}

type Unit = NonNullable<Observation["unit"]>;
type Bounds = NonNullable<Evidence["region"]>;
type TextLocator = { page: number; text: string };
type UnitLocator = TextLocator & { unit: Unit };
type ProfitTable = {
  heading: TextLocator;
  unit?: UnitLocator;
  columns?: TextLocator & { year: string };
};
type LocatedProfit = {
  page: number;
  label: string;
  printedAmount: string;
  priorAmount: string;
  table: Required<ProfitTable>;
};
type Word = { text: string; box: Bounds };

const statementHeadings = new Set([
  "合并利润表", "母公司利润表", "合并资产负债表", "母公司资产负债表", "合并现金流量表",
  "母公司现金流量表", "合并所有者权益变动表", "母公司所有者权益变动表",
]);
const cnyNotes = [
  "本公司的记账本位币为人民币", "本公司以人民币为记账本位币", "财务报表以人民币列报",
  "财务报表列报货币为人民币", "财务报表的列报货币为人民币", "人民币为本公司的记账本位币",
];

const compact = (text: string) => text.replace(/\s/g, "");
const removeListNumber = (text: string) => text.replace(/^(?:\d+|[一二三四五六七八九十]+)[、.．]/, "");
const isProfitLabel = (text: string) => removeListNumber(compact(text)).split(/[（(]/, 1)[0] === "利润总额";

function locateUnit(text: string): Unit | undefined {
  const match = /^单位[：:]\s*(亿元|万元|元)(?:\s|币种|$)/.exec(text);
  return match?.[1] as Unit | undefined;
}

function decimal(text: string) {
  const value = text.replace(/[－−]/g, "-").replace(/，/g, ",");
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) return;
  return value.replace(/,/g, "");
}

function profitLine(lines: string[], index: number) {
  const [first, ...following] = lines[index].trim().split(/\s{2,}/);
  if (!isProfitLabel(first)) return;
  let fields = following;
  let nextLine = index + 1;
  if (!fields.length) {
    const next = lines[nextLine]?.trim().split(/\s{2,}/) ?? [];
    if (next.length === 2 && next.every(amount => decimal(amount) !== undefined)) {
      fields = next;
      nextLine++;
    }
  }
  if (fields.length !== 2 || fields.some(amount => decimal(amount) === undefined)) return;
  const suffix = lines[nextLine]?.trim();
  const wraps = (first.includes("（") && !first.includes("）")) || (first.includes("(") && !first.includes(")"));
  const label = wraps && (suffix === "填列）" || suffix === "填列)") ? first + "\n" + suffix : first;
  return { label, printedAmount: fields[0], priorAmount: fields[1] };
}

function findProfit(pages: string[], period: string) {
  let table: ProfitTable | undefined;
  let cnyNote: TextLocator | undefined;
  const matches: LocatedProfit[] = [];
  for (const [pageIndex, pageText] of pages.entries()) {
    const page = pageIndex + 1;
    const lines = pageText.split("\n");
    for (const [lineIndex, rawLine] of lines.entries()) {
      const line = rawLine.trim();
      const clean = compact(line);
      const heading = removeListNumber(clean);
      if (!cnyNote && cnyNotes.some(note => clean.includes(note))) cnyNote = { page, text: line };
      if (statementHeadings.has(heading)) {
        table = heading === "合并利润表" ? { heading: { page, text: line } } : undefined;
        continue;
      }
      if (!table || page - table.heading.page > 3) continue;
      const unit = locateUnit(line);
      if (unit && !table.unit) table.unit = { page, text: line, unit };
      const years = [...line.matchAll(/(\d{4})\s*年度?/g)].map(match => match[1]);
      if (clean.startsWith("项目") && years.length === 2 && Number(years[0]) === Number(years[1]) + 1) {
        table.columns = { page, text: line, year: years[0] };
      }
      if (table.columns?.year !== period || !table.unit) continue;
      const row = profitLine(lines, lineIndex);
      if (row) matches.push({ page, ...row, table: { heading: table.heading, unit: table.unit, columns: table.columns } });
    }
  }
  if (matches.length !== 1) {
    throw new PdfParseError(422, "PDF_PROFIT_TABLE_NOT_FOUND", "未能唯一确认所登记年度的合并利润总额及其比较列。");
  }
  const located = matches[0];
  const unitText = compact(located.table.unit.text);
  const currency = unitText.includes("人民币") ? located.table.unit : cnyNote;
  if (!currency || (unitText.includes("币种") && !unitText.includes("人民币"))) {
    throw new PdfParseError(422, "PDF_CURRENCY_UNCONFIRMED", "原件未能确认合并利润表的人民币金额口径。");
  }
  return { located, currency };
}

function printedPage(pageText: string) {
  const last = pageText.trim().split("\n").at(-1)?.trim();
  return last && /^\d{1,4}$/.test(last) ? last : undefined;
}

async function popplerOutput(binary: string, args: string[]) {
  const deadline = AbortSignal.timeout(45_000);
  const child = Bun.spawn([binary, ...args], { stdout: "pipe", stderr: "ignore", signal: deadline, env: { LC_ALL: "C" } });
  const [output, exit] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (deadline.aborted) throw new PdfParseError(422, "PDF_PARSE_TIMEOUT", "原件解析超时。请确认 PDF 可正常打开后再上传。");
  if (exit !== 0 || !output.trim()) throw new PdfParseError(422, "PDF_UNREADABLE", "无法读取该 PDF 的文本层，请检查原件。");
  return output;
}

async function valueRegion(pdftotext: string, path: string, located: LocatedProfit): Promise<Bounds> {
  const page = String(located.page);
  const html = await popplerOutput(pdftotext, ["-f", page, "-l", page, "-enc", "UTF-8", "-bbox-layout", path, "-"]);
  const words: Word[] = [];
  let size: [number, number] | undefined;
  let current: Word | undefined;
  const rewriter = new HTMLRewriter()
    .on("page", { element: element => { size = [Number(element.getAttribute("width")), Number(element.getAttribute("height"))]; } })
    .on("word", {
      element: element => {
        const box: Bounds = [
          Number(element.getAttribute("xMin")), Number(element.getAttribute("yMin")),
          Number(element.getAttribute("xMax")), Number(element.getAttribute("yMax")),
        ];
        current = { text: "", box };
        if (box.every(Number.isFinite) && box[2] > box[0] && box[3] > box[1]) words.push(current);
      },
      text: text => { if (current) current.text += text.text; },
    });
  await rewriter.transform(new Response(html)).arrayBuffer();

  const center = (word: Word) => (word.box[1] + word.box[3]) / 2;
  const anchors = words.filter(word => isProfitLabel(word.text));
  const amountWords = words.filter(word => compact(word.text) === compact(located.printedAmount));
  const priorWords = words.filter(word => compact(word.text) === compact(located.priorAmount));
  const pairs: { label: Word; amount: Word }[] = [];
  for (const label of anchors) {
    for (const amount of amountWords) {
      if (amount.box[0] <= label.box[2] || Math.abs(center(label) - center(amount)) > 15) continue;
      const prior = priorWords.filter(word => word.box[0] > amount.box[2] && Math.abs(center(word) - center(amount)) < 3);
      if (prior.length === 1) pairs.push({ label, amount });
    }
  }
  if (!size || size.some(dimension => !Number.isFinite(dimension) || dimension <= 0) || pairs.length !== 1) {
    throw new PdfParseError(422, "PDF_PROFIT_POSITION_UNCONFIRMED", "无法把金额与原件中唯一的利润总额行和本年列对齐。");
  }
  const { label, amount } = pairs[0];
  const [width, height] = size;
  const continuation = words.find(word => word.box[0] < label.box[2] &&
    center(word) > center(label) && center(word) - center(label) <= 14 &&
    (word.text === "填列）" || word.text === "填列)"));
  const clamp = (coordinate: number) => Math.max(0, Math.min(1, coordinate));
  return [
    clamp((Math.min(label.box[0], amount.box[0]) - 2) / width),
    clamp((Math.min(label.box[1], amount.box[1]) - 2) / height),
    clamp((Math.max(label.box[2], amount.box[2]) + 2) / width),
    clamp((Math.max(label.box[3], amount.box[3], continuation?.box[3] ?? 0) + 2) / height),
  ];
}

export async function parseDisclosurePdf(bytes: Uint8Array, metadata: PdfMetadata) {
  if (bytes.byteLength > maxDisclosurePdfBytes) throw new PdfParseError(413, "PDF_TOO_LARGE", "年报 PDF 须小于 40 MB。");
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") {
    throw new PdfParseError(422, "PDF_FORMAT", "请选择可打开的 PDF 原件。");
  }
  if (metadata.scope !== "合并" || !/^\d{4}$/.test(metadata.period)) {
    throw new PdfParseError(422, "PDF_REPORT_SCOPE", "请登记合并口径和四位报告年度。");
  }
  const pdftotext = Bun.which("pdftotext");
  const pdfinfo = Bun.which("pdfinfo");
  if (!pdftotext || !pdfinfo) throw new PdfParseError(503, "PDF_PARSER_UNAVAILABLE", "工作台尚未安装 Poppler PDF 解析工具。");

  const temporary = await mkdtemp(join(tmpdir(), "mingzheng-pdf-"));
  try {
    const path = join(temporary, "disclosure.pdf");
    await Bun.write(path, bytes);
    const info = await popplerOutput(pdfinfo, [path]);
    const pageCount = Number(/^Pages:\s+(\d+)$/m.exec(info)?.[1]);
    if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > 1200) {
      throw new PdfParseError(422, "PDF_PAGE_LIMIT", "原件页数未知或超过可解析范围。");
    }
    const pages = (await popplerOutput(pdftotext, ["-layout", "-enc", "UTF-8", path, "-"])).split("\f").slice(0, pageCount);
    if (pages.length !== pageCount) throw new PdfParseError(422, "PDF_PAGE_MISMATCH", "PDF 文本层未保留完整的物理页序。");
    const company = metadata.company && compact(metadata.company);
    if (company && !pages.slice(0, 3).some(page => compact(page).includes(company))) {
      throw new PdfParseError(422, "PDF_COMPANY_MISMATCH", "PDF 封面或前言与登记的公司不一致。");
    }
    const { located, currency } = findProfit(pages, metadata.period);
    const region = await valueRegion(pdftotext, path, located);
    const prefix = metadata.documentId;
    const valueId = prefix + ":p";
    const makeEvidence = (id: string, page: number, section: string, quote: string, region?: Bounds): Evidence => {
      const printed = printedPage(pages[page - 1]);
      return { id, caseId: metadata.caseId, documentId: prefix, page, section, quote,
        ...(printed ? { printedPage: printed } : {}), ...(region ? { region } : {}) };
    };
    const { heading, unit, columns } = located.table;
    const evidence = [makeEvidence(valueId, located.page, "合并利润表 · 利润总额",
      located.label + "\n" + located.printedAmount, region)];
    const context = new Map<number, string[]>();
    for (const loc of [heading, unit, columns]) context.set(loc.page, [...(context.get(loc.page) ?? []), loc.text]);
    for (const [page, lines] of context) {
      evidence.push(makeEvidence(prefix + ":p-header:" + page, page, "合并利润表 · 表头", lines.join("\n")));
    }
    if (currency !== unit) evidence.push(makeEvidence(prefix + ":p-currency", currency.page, "会计政策 · 记账本位币", currency.text));

    const observation: Observation = {
      id: prefix + ":profit-before-tax",
      caseId: metadata.caseId,
      metric: "P",
      status: "known",
      measurement: "consolidated-profit-before-tax",
      currency: "CNY",
      value: decimal(located.printedAmount)!,
      unit: unit.unit,
      period: columns.year,
      scope: metadata.scope,
      effectiveAt: metadata.publishedAt,
      sourceText: located.printedAmount,
      evidenceIds: evidence.map(item => item.id),
      reason: "取原件合并利润表的利润总额行和本年金额列。",
    };
    return { pageCount, evidence, observations: [observation] };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

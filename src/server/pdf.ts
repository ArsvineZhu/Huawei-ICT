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
type IssuerLocator = TextLocator & { names: Set<string> };
type UnitLocator = TextLocator & { unit: Unit };
type CurrencyLocator = TextLocator & { isRmb: boolean };
type ColumnLocator = TextLocator & { label: string; note?: string; current: string; prior: string };
type ProfitTable = {
  heading: TextLocator;
  unit?: UnitLocator;
  currency?: CurrencyLocator;
  columns?: ColumnLocator;
  dates?: TextLocator;
};
type LocatedProfit = {
  page: number;
  table: ProfitTable & { unit: UnitLocator; columns: ColumnLocator };
};
type Word = { text: string; box: Bounds };
type PageLayout = { size: [number, number]; lines: Word[][] };

const statementHeadings = new Set([
  "合并利润表", "母公司利润表", "公司利润表", "合并资产负债表", "母公司资产负债表", "公司资产负债表",
  "合并现金流量表", "母公司现金流量表", "公司现金流量表", "合并所有者权益变动表", "母公司所有者权益变动表",
  "合并股东权益变动表", "母公司股东权益变动表", "公司股东权益变动表",
]);
const cnyNotes = [
  "本公司的记账本位币为人民币", "本公司以人民币为记账本位币", "财务报表以人民币列报",
  "财务报表列报货币为人民币", "财务报表的列报货币为人民币", "人民币为本公司的记账本位币",
  "编制本合并财务报表时所采用的本位币为人民币",
];
const currentColumnNames = new Set(["本期", "本期发生额", "本期金额", "本年", "本年金额", "本年发生额"]);
const priorColumnNames = new Set(["上期", "上期发生额", "上期金额", "上年", "上年金额", "上年发生额"]);

const compact = (text: string) => text.replace(/\s/g, "");
const removeListNumber = (text: string) =>
  text.replace(/^(?:[（(][\d一二三四五六七八九十]+[)）]|[\d一二三四五六七八九十]+[、.．])/, "");
const isProfitLabel = (text: string) => removeListNumber(compact(text)).split(/[（(]/, 1)[0] === "利润总额";

function periodMismatch(message: string): never {
  throw new PdfParseError(422, "PDF_REPORT_PERIOD_MISMATCH", message);
}

function reportHeading(lines: string[], period: string): TextLocator {
  const headings = lines.map(compact);
  const annualTitles: TextLocator[] = [];
  for (const [i, line] of headings.entries()) {
    if (/(?:半年度报告|第[一二三四1234]季度报告)(?:全文|[（(][^）)]{1,12}[）)])?$/.test(line)) {
      throw new PdfParseError(422, "PDF_NOT_ANNUAL", "原件封面为中期报告，请上传完整会计年度的年度报告。");
    }
    const inline = /^(?:[\p{L}\p{N}·()（）]+有限公司)?(\d{4})年?(?:年度报告|年报)(?:全文)?(?:[（(][^）)]{1,12}[）)])?$/u.exec(line)?.[1];
    const splitTitle = /^年度报告(?:全文)?(?:[（(][^）)]{1,12}[）)])?$/.test(line);
    const splitIndex = splitTitle ? [i + 1, i - 1].find(index => /^\d{4}$/.test(headings[index] ?? "")) : undefined;
    const splitYear = splitIndex === undefined ? undefined : headings[splitIndex];
    const year = inline ?? splitYear;
    if (!year) continue;
    if (year !== period) periodMismatch("登记年度与 PDF 封面的报告年度不一致。");
    annualTitles.push({ page: 1, text: splitIndex === undefined ? lines[i] :
      lines.slice(Math.min(i, splitIndex), Math.max(i, splitIndex) + 1).join("\n") });
  }
  if (!annualTitles.length) throw new PdfParseError(422, "PDF_NOT_ANNUAL", "PDF 封面未确认完整会计年度的年度报告。");
  return annualTitles.at(-1)!;
}

function reportIssuer(lines: string[], company?: string): IssuerLocator | undefined {
  const name = company && compact(company);
  const aliases = lines.flatMap(line => {
    const alias = /(?:公司|证券|股票)简称[：:]\s*([^\s：:]+)/.exec(line)?.[1];
    return alias ? [{ line, alias }] : [];
  });
  const literal = name && lines.find(line => compact(line) === name);
  const legalName = lines.find(line => /^[\p{L}\p{N}·()（）]{2,80}(?:股份有限公司|有限责任公司|有限公司)$/u.test(compact(line)));
  const full = legalName && compact(legalName);
  const names = new Set([...aliases.map(({ alias }) => alias), full,
    full?.replace(/(?:股份有限公司|有限责任公司|有限公司)$/, ""), literal && name].filter((value): value is string => Boolean(value)));
  if (name && !names.has(name)) {
    throw new PdfParseError(422, "PDF_COMPANY_MISMATCH", "PDF 封面列示的披露主体与登记公司不一致。");
  }
  if (!names.size) return;
  const coverLines = [aliases.find(({ alias }) => alias === name)?.line ?? literal, legalName].filter(Boolean);
  return { page: 1, text: [...new Set(coverLines)].join("\n"), names };
}

function documentedPeriod(text: string) {
  const source = compact(text)
    .replace(/^(?:报告期间|报告期)(?:指|[：:])/, "")
    .replace(/[。；;]$/, "");
  const days = /^(\d{4})年(\d{1,2})月(\d{1,2})日(?:至|到|[-－–—~～])(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日$/.exec(source);
  if (days) return { year: days[1], full: (!days[4] || days[4] === days[1]) &&
    Number(days[2]) === 1 && Number(days[3]) === 1 && Number(days[5]) === 12 && Number(days[6]) === 31 };
  const months = /^(\d{4})年(\d{1,2})月?(?:至|到|[-－–—~～])(\d{1,2})月$/.exec(source);
  if (months) return { year: months[1], full: Number(months[2]) === 1 && Number(months[3]) === 12 };
}

function readPeriod(text: string, year: string) {
  const dates = documentedPeriod(text);
  if (!dates) return false;
  if (!dates.full || dates.year !== year) periodMismatch("原件标注的报告期间不是登记年度的 1 至 12 月。");
  return true;
}

function locateUnit(text: string): Unit | undefined {
  const unit = /单位[：:](?:人民币)?(亿元|万元|元)(?=币种[：:]|$)/.exec(compact(text))?.[1];
  return unit as Unit | undefined;
}

function locateCurrency(text: string): boolean | undefined {
  const clean = compact(text);
  const currency = /币种[：:]([^：:]+?)(?=单位[：:]|$)/.exec(clean)?.[1];
  if (currency) return currency === "人民币";
  if (/单位[：:]人民币(?:亿元|万元|元)$/.test(clean)) return true;
}

function decimal(text: string) {
  const value = text.replace(/[－−]/g, "-").replace(/，/g, ",");
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) return;
  return value.replace(/,/g, "");
}

function locateColumns(text: string, page: number, period: string): ColumnLocator | undefined {
  const [label, ...fields] = text.split(/\s{2,}/).map(compact);
  if (label !== "项目") return;
  const note = fields[0] === "附注" || fields[0] === "行次" ? fields.shift() : undefined;
  if (fields.length !== 2) return;
  const [current, prior] = fields;
  if (currentColumnNames.has(current) && priorColumnNames.has(prior)) {
    return { page, text, label, note, current, prior };
  }
  const year = (value: string) => {
    const dates = documentedPeriod(value);
    if (dates && !dates.full) periodMismatch("合并利润表的列头包含非完整年度的报告期间。");
    return dates?.year ?? /^(\d{4})年(?:度)?$/.exec(value)?.[1];
  };
  const currentYear = year(current);
  const priorYear = year(prior);
  if (!currentYear || !priorYear || Number(currentYear) !== Number(priorYear) + 1) return;
  if (currentYear !== period) periodMismatch("合并利润表本年列的年度与 PDF 封面的报告年度不一致。");
  return { page, text, label, note, current, prior };
}

function findProfit(pages: string[], period: string, issuer: IssuerLocator | undefined) {
  let table: ProfitTable | undefined;
  let cnyNote: TextLocator | undefined;
  let reportedDates: TextLocator | undefined;
  const matches: LocatedProfit[] = [];
  for (const [pageIndex, pageText] of pages.entries()) {
    const page = pageIndex + 1;
    for (const rawLine of pageText.split("\n")) {
      const text = rawLine.trim();
      const clean = compact(text);
      const heading = removeListNumber(clean);
      if (page <= 12 && /^报告期(?:间)?(?:指|[：:])/.test(clean) && readPeriod(text, period)) {
        reportedDates ??= { page, text };
      }
      if (!cnyNote && cnyNotes.some(note => clean.includes(note))) cnyNote = { page, text };
      if (statementHeadings.has(heading)) {
        table = heading === "合并利润表" ? { heading: { page, text } } : undefined;
        continue;
      }
      if (!table || page - table.heading.page > 3) continue;
      if (readPeriod(text, period)) table.dates = { page, text };
      if (!table.columns) {
        const preparedBy = /^编制单位[：:]([^：:]+?)(?=单位[：:]|币种[：:]|$)/.exec(clean)?.[1];
        if (preparedBy && issuer && !issuer.names.has(preparedBy)) {
          throw new PdfParseError(422, "PDF_COMPANY_MISMATCH", "合并利润表的编制主体与封面列示的披露主体不一致。");
        }
      }
      if (clean.startsWith("单位") || clean.startsWith("币种")) {
        const unit = locateUnit(text);
        const isRmb = locateCurrency(text);
        if (unit && table.unit && table.unit.unit !== unit) {
          throw new PdfParseError(422, "PDF_UNIT_UNCONFIRMED", "合并利润表的金额单位标注不一致。");
        }
        if (isRmb !== undefined && table.currency && table.currency.isRmb !== isRmb) {
          throw new PdfParseError(422, "PDF_CURRENCY_UNCONFIRMED", "合并利润表的币种标注不一致。");
        }
        if (unit) table.unit = { page, text, unit };
        if (isRmb !== undefined) table.currency = { page, text, isRmb };
      }
      const columns = locateColumns(text, page, period);
      if (columns) table.columns = columns;
      if (table.columns && table.unit && isProfitLabel(text.split(/\s{2,}/)[0])) {
        matches.push({ page, table: { ...table, unit: table.unit, columns: table.columns } });
      }
    }
  }
  if (matches.length !== 1) {
    throw new PdfParseError(422, "PDF_PROFIT_TABLE_NOT_FOUND", "未能唯一确认所登记年度的合并利润总额行和本年列。");
  }
  const located = matches[0];
  const currency = located.table.currency ?? cnyNote;
  if (!currency || located.table.currency?.isRmb === false) {
    throw new PdfParseError(422, "PDF_CURRENCY_UNCONFIRMED", "原件未能确认合并利润表的人民币金额口径。");
  }
  return { located, currency, reportedDates };
}

function printedPage(pageText: string) {
  const last = pageText.trim().split("\n").at(-1)?.trim();
  return last && /^(\d{1,4})(?:\s*\/\s*\d{1,4})?$/.exec(last)?.[1] || undefined;
}

async function popplerOutput(binary: string, args: string[]) {
  const deadline = AbortSignal.timeout(45_000);
  const child = Bun.spawn([binary, ...args], { stdout: "pipe", stderr: "ignore", signal: deadline, env: { LC_ALL: "C" } });
  const [output, exit] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (deadline.aborted) throw new PdfParseError(422, "PDF_PARSE_TIMEOUT", "原件解析超时。请确认 PDF 可正常打开后再上传。");
  if (exit !== 0 || !output.trim()) throw new PdfParseError(422, "PDF_UNREADABLE", "无法读取该 PDF 的文本层，请检查原件。");
  return output;
}

function positionError(): never {
  throw new PdfParseError(422, "PDF_PROFIT_POSITION_UNCONFIRMED", "无法将唯一的金额格与合并利润总额行和本年列对齐。");
}

async function pageLayout(pdftotext: string, path: string, pageNumber: number): Promise<PageLayout> {
  const page = String(pageNumber);
  const html = await popplerOutput(pdftotext, ["-f", page, "-l", page, "-enc", "UTF-8", "-bbox-layout", path, "-"]);
  const lines: Word[][] = [];
  let size: [number, number] | undefined;
  let line: Word[] | undefined;
  let word: Word | undefined;
  await new HTMLRewriter()
    .on("page", { element: element => { size = [Number(element.getAttribute("width")), Number(element.getAttribute("height"))]; } })
    .on("line", { element: () => { line = []; lines.push(line); } })
    .on("word", {
      element: element => {
        const box: Bounds = [
          Number(element.getAttribute("xMin")), Number(element.getAttribute("yMin")),
          Number(element.getAttribute("xMax")), Number(element.getAttribute("yMax")),
        ];
        word = { text: "", box };
        if (line && box.every(Number.isFinite) && box[2] > box[0] && box[3] > box[1]) line.push(word);
      },
      text: text => { if (word) word.text += text.text; },
    }).transform(new Response(html)).arrayBuffer();
  if (!size || size.some(dimension => !Number.isFinite(dimension) || dimension <= 0)) positionError();
  return { size, lines };
}

function enclosing(words: Word[]): Bounds {
  return [Math.min(...words.map(w => w.box[0])), Math.min(...words.map(w => w.box[1])),
    Math.max(...words.map(w => w.box[2])), Math.max(...words.map(w => w.box[3]))];
}

const centerX = (box: Bounds) => (box[0] + box[2]) / 2;
const centerY = (box: Bounds) => (box[1] + box[3]) / 2;

function matchingBoxes(page: PageLayout, label: string): Bounds[] {
  return page.lines.flatMap(line => line.flatMap((_, start) => {
    let text = "";
    for (let index = start; index < line.length; index++) {
      text += compact(line[index].text);
      if (text === label) return [enclosing(line.slice(start, index + 1))];
      if (!label.startsWith(text)) break;
    }
    return [];
  }));
}

function columnBounds(page: PageLayout, columns: ColumnLocator) {
  const current = matchingBoxes(page, columns.current);
  const prior = matchingBoxes(page, columns.prior);
  const project = matchingBoxes(page, columns.label);
  const note = columns.note ? matchingBoxes(page, columns.note) : [];
  const pairs = current.flatMap(now => {
    const aligned = (box: Bounds) => Math.abs(centerY(box) - centerY(now)) <= 4;
    const label = project.find(box => aligned(box) && box[2] < now[0]);
    const prev = prior.find(box => aligned(box) && box[0] > now[2]);
    const annotation = note.find(box => aligned(box) && box[2] < now[0]);
    if (!label || !prev || (columns.note && !annotation)) return [];
    return [{ now, prev, label, annotation }];
  });
  if (pairs.length !== 1) positionError();
  const { now, prev, label, annotation } = pairs[0];
  const distance = centerX(prev) - centerX(now);
  const left = Math.max((annotation ?? label)[2], centerX(now) - distance / 2);
  const right = centerX(now) + distance / 2;
  const nameRight = annotation ? (centerX(label) + centerX(annotation)) / 2 : left;
  if (left >= centerX(now) || right <= now[2]) positionError();
  const header: Bounds = [now[0], Math.min(now[1], prev[1]), prev[2], Math.max(now[3], prev[3])];
  return { left, right, nameRight, header };
}

function profitCell(page: PageLayout, header: PageLayout, columns: ColumnLocator) {
  const widthScale = page.size[0] / header.size[0];
  const { left, right, nameRight, header: headerBox } = columnBounds(header, columns);
  const labelLines = page.lines.flatMap(line => {
    const words = line.filter(word => word.box[0] < nameRight * widthScale);
    return words.length ? [{ text: words.map(word => word.text).join(" ").trim(), box: enclosing(words) }] : [];
  }).sort((a, b) => a.box[1] - b.box[1]);
  const anchors = labelLines.filter(line => isProfitLabel(line.text));
  if (anchors.length !== 1) positionError();
  const label = anchors[0];
  const start = labelLines.indexOf(label);
  const parts = [label];
  const truncated = () => {
    const text = parts.map(part => part.text).join("");
    return (text.includes("（") && !text.includes("）")) || (text.includes("(") && !text.includes(")"));
  };
  for (let i = start + 1; i < labelLines.length && parts.length < 4 && truncated(); i++) {
    const line = labelLines[i];
    if (line.box[1] - parts.at(-1)!.box[3] > 18 || Math.abs(line.box[0] - label.box[0]) > 15) break;
    if (/^(?:[一二三四五六七八九十]+、|(?:加|减|其中)[：:])/.test(compact(line.text))) break;
    parts.push(line);
  }
  if (truncated()) positionError();
  const row = enclosing(parts);
  const above = labelLines[start - 1];
  const below = labelLines[start + parts.length];
  const yMin = above ? Math.max(row[1] - 4, (centerY(above.box) + centerY(label.box)) / 2) : row[1] - 4;
  const yMax = below ? Math.min(row[3] + 4, (centerY(below.box) + centerY(parts.at(-1)!.box)) / 2) : row[3] + 4;
  const amounts = page.lines.flat().filter(word =>
    word.box[0] >= left * widthScale && word.box[2] <= right * widthScale &&
    centerY(word.box) >= yMin && centerY(word.box) <= yMax &&
    decimal(compact(word.text)) !== undefined);
  if (amounts.length !== 1) positionError();
  const amount = amounts[0];
  const normalized = (box: Bounds, dimensions: [number, number]): Bounds =>
    [box[0] / dimensions[0], box[1] / dimensions[1], box[2] / dimensions[0], box[3] / dimensions[1]];
  return {
    value: decimal(compact(amount.text))!,
    sourceText: amount.text,
    valueRegion: normalized(amount.box, page.size),
    rowLabel: parts.map(part => part.text).join("\n"),
    rowRegion: normalized(row, page.size),
    columnRegion: normalized(headerBox, header.size),
  };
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
    const cover = pages[0].split("\n").map(line => line.trim()).filter(Boolean);
    const report = reportHeading(cover, metadata.period);
    const issuer = reportIssuer(cover, metadata.company);
    const { located, currency, reportedDates } = findProfit(pages, metadata.period, issuer);
    const { heading, unit, columns, dates } = located.table;
    const rowLayout = await pageLayout(pdftotext, path, located.page);
    const headerLayout = columns.page === located.page ? rowLayout : await pageLayout(pdftotext, path, columns.page);
    const cell = profitCell(rowLayout, headerLayout, columns);
    const prefix = metadata.documentId;
    const makeEvidence = (suffix: string, page: number, section: string, quote: string, region?: Bounds): Evidence => {
      const printed = printedPage(pages[page - 1]);
      return { id: prefix + suffix, caseId: metadata.caseId, documentId: prefix, page, section, quote,
        ...(printed ? { printedPage: printed } : {}), ...(region ? { region } : {}) };
    };
    const evidence = [
      makeEvidence(":p", located.page, "合并利润表 · 利润总额", cell.sourceText, cell.valueRegion),
      makeEvidence(":p-row", located.page, "合并利润表 · 利润总额行", cell.rowLabel, cell.rowRegion),
      makeEvidence(":p-columns", columns.page, "合并利润表 · 本年及比较列", columns.text, cell.columnRegion),
      makeEvidence(":p-report", report.page, "封面 · 年度及披露主体", [issuer?.text, report.text].filter(Boolean).join("\n")),
    ];
    const context = new Map<number, string[]>();
    for (const item of [heading, unit, dates, reportedDates, currency]) {
      if (!item) continue;
      const quotes = context.get(item.page) ?? [];
      if (!quotes.includes(item.text)) context.set(item.page, [...quotes, item.text]);
    }
    for (const [page, quotes] of context) {
      const sameTable = page >= heading.page && page <= located.page;
      evidence.push(makeEvidence(":p-context:" + page, page,
        sameTable ? "合并利润表 · 范围及金额单位" : "年度报告 · 期间或记账本位币", quotes.join("\n")));
    }

    const observation: Observation = {
      id: prefix + ":profit-before-tax",
      caseId: metadata.caseId,
      metric: "P",
      status: "known",
      measurement: "consolidated-profit-before-tax",
      currency: "CNY",
      value: cell.value,
      unit: unit.unit,
      period: metadata.period,
      scope: metadata.scope,
      effectiveAt: metadata.publishedAt,
      sourceText: cell.sourceText,
      evidenceIds: evidence.map(item => item.id),
      reason: "取年度报告合并利润表的利润总额行与本年列交叉金额。",
    };
    return { pageCount, evidence, observations: [observation] };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

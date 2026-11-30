import React from "react";
import { safeExternalUrl } from "./format";

interface MarkdownProps {
  text: string;
  onOpenEvidence?: (evidenceId: string) => void;
}

function renderInline(line: string, onOpenEvidence?: (evidenceId: string) => void): React.ReactNode[] {
  const tokens: React.ReactNode[] = [];
  const pattern = /(\[([^\]]+)\]\(([^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(line.slice(lastIndex, match.index));
    }
    if (match[2] && match[3]) {
      const label = match[2];
      const rawUrl = match[3];
      const safeHref = safeExternalUrl(rawUrl);
      let evidenceId: string | null = null;
      if (safeHref) {
        try {
          const parsed = new URL(safeHref);
          const ev = parsed.searchParams.get("evidence");
          if (ev && (parsed.origin === window.location.origin || parsed.pathname === "/")) {
            evidenceId = ev;
          }
        } catch {
          // ignore
        }
      }
      if (evidenceId && onOpenEvidence) {
        const targetId = evidenceId;
        tokens.push(
          <button
            key={`ev-${key++}`}
            type="button"
            onClick={() => onOpenEvidence(targetId)}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[var(--accent)] bg-[var(--accent-soft)] font-medium hover:underline"
          >
            {label}
          </button>,
        );
      } else if (safeHref) {
        tokens.push(
          <a
            key={`a-${key++}`}
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--accent)] underline underline-offset-3 hover:text-[var(--accent-hover)]"
          >
            {label}
          </a>,
        );
      } else {
        tokens.push(label);
      }
    } else if (match[4]) {
      tokens.push(
        <code
          key={`c-${key++}`}
          className="rounded px-1.5 py-0.5 text-[13px] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)]"
        >
          {match[4]}
        </code>,
      );
    } else if (match[5]) {
      tokens.push(
        <strong key={`b-${key++}`} className="font-semibold text-[var(--text-primary)]">
          {match[5]}
        </strong>,
      );
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < line.length) {
    tokens.push(line.slice(lastIndex));
  }
  return tokens;
}

export function MarkdownContent({ text, onOpenEvidence }: MarkdownProps) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const line = lines[i].trimEnd();
    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (/^#{1,3}\s+/.test(line)) {
      const level = line.match(/^(#{1,3})\s+/)![1].length;
      const headingText = line.replace(/^#{1,3}\s+/, "");
      const className =
        level === 1
          ? "text-[18px] font-semibold text-[var(--text-primary)] mt-3 mb-1.5"
          : level === 2
            ? "text-[16px] font-semibold text-[var(--text-primary)] mt-3 mb-1"
            : "text-[15px] font-semibold text-[var(--text-primary)] mt-2 mb-1";
      blocks.push(
        <div key={`h-${blockKey++}`} className={className}>
          {renderInline(headingText, onOpenEvidence)}
        </div>,
      );
      i += 1;
      continue;
    }

    if (/^[-*]\s+/.test(line.trimStart())) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trimStart())) {
        items.push(lines[i].trimStart().replace(/^[-*]\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${blockKey++}`} className="list-disc pl-5 space-y-1.5 text-[15px] leading-relaxed">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, onOpenEvidence)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\d+\.\s+/.test(line.trimStart())) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trimStart())) {
        items.push(lines[i].trimStart().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${blockKey++}`} className="list-decimal pl-5 space-y-1.5 text-[15px] leading-relaxed">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, onOpenEvidence)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    const paragraphLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^#{1,3}\s+/.test(lines[i]) &&
      !/^[-*]\s+/.test(lines[i].trimStart()) &&
      !/^\d+\.\s+/.test(lines[i].trimStart())
    ) {
      paragraphLines.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <p key={`p-${blockKey++}`} className="text-[15px] leading-relaxed text-[var(--text-primary)]">
        {paragraphLines.map((pLine, idx) => (
          <React.Fragment key={idx}>
            {idx > 0 ? <br /> : null}
            {renderInline(pLine, onOpenEvidence)}
          </React.Fragment>
        ))}
      </p>,
    );
  }

  return <div className="space-y-2.5 break-words">{blocks}</div>;
}

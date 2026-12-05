"use client";

import * as React from "react";

import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";

export interface AiMessageMarkdownProps {
  content: string;
  className?: string;
  onLinkClick?: () => void;
}

type Segment =
  | { kind: "code_block"; language: string; code: string }
  | { kind: "prose"; text: string };

function splitCodeBlocks(raw: string): Segment[] {
  const segments: Segment[] = [];
  const fenceRegex = /```([a-zA-Z0-9_+-]*)\s*\n?([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = fenceRegex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        kind: "prose",
        text: raw.slice(lastIndex, match.index),
      });
    }
    segments.push({
      kind: "code_block",
      language: (match[1] ?? "").trim().toLowerCase(),
      code: (match[2] ?? "").replace(/\n$/, ""),
    });
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < raw.length) {
    const trailing = raw.slice(lastIndex);
    // Support live streaming of an in-progress fenced code block before its closing ``` arrives
    const openFenceMatch = trailing.match(/^([\s\S]*?)```([a-zA-Z0-9_+-]*)\s*\n([\s\S]*)$/);
    if (openFenceMatch) {
      if (openFenceMatch[1]) {
        segments.push({
          kind: "prose",
          text: openFenceMatch[1],
        });
      }
      segments.push({
        kind: "code_block",
        language: (openFenceMatch[2] ?? "").trim().toLowerCase(),
        code: (openFenceMatch[3] ?? "").replace(/\n$/, ""),
      });
    } else {
      segments.push({
        kind: "prose",
        text: trailing,
      });
    }
  }

  return segments;
}

function normalizeInternalHref(rawHref: string): string | null {
  const trimmed = rawHref.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return null;
  }
  const strippedLocale = trimmed.replace(/^\/(?:ar|en)(?=\/|$)/i, "");
  return strippedLocale || "/";
}

function renderInlineNodes(
  text: string,
  keyPrefix: string,
  onLinkClick?: () => void,
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches: `inline code`, [label](/internal/path), or **bold**
  const tokenRegex =
    /`([^`\n]+)`|\[([^\]\n]+)\]\((\/[a-zA-Z0-9/_?=&%-]*)\)|\*\*([^*\n]+)\*\*/g;
  let lastIndex = 0;
  let idx = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    if (match[1] !== undefined) {
      nodes.push(
        <code
          key={`${keyPrefix}-code-${idx}`}
          dir="ltr"
          className="rounded bg-background/85 px-1.5 py-0.5 font-mono text-[0.88em] text-brand-text border border-border/60"
        >
          {match[1]}
        </code>,
      );
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const safeHref = normalizeInternalHref(match[3]);
      if (safeHref) {
        nodes.push(
          <Link
            key={`${keyPrefix}-link-${idx}`}
            href={safeHref}
            onClick={onLinkClick}
            className="font-semibold text-brand-text underline underline-offset-2 hover:text-brand"
          >
            {match[2]}
          </Link>,
        );
      } else {
        nodes.push(match[2]);
      }
    } else if (match[4] !== undefined) {
      nodes.push(
        <strong key={`${keyPrefix}-strong-${idx}`} className="font-semibold">
          {match[4]}
        </strong>,
      );
    }

    idx += 1;
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function renderProseBlock(
  prose: string,
  blockKey: string,
  onLinkClick?: () => void,
): React.ReactNode {
  const lines = prose.split("\n");
  const elements: React.ReactNode[] = [];
  let listItems: Array<{ ordered: boolean; content: string }> = [];
  let paragraphLines: string[] = [];

  const flushParagraph = (keySuffix: number) => {
    if (paragraphLines.length === 0) return;
    const joined = paragraphLines.join("\n").trim();
    paragraphLines = [];
    if (!joined) return;
    elements.push(
      <p key={`${blockKey}-p-${keySuffix}`} className="whitespace-pre-line">
        {renderInlineNodes(joined, `${blockKey}-p-${keySuffix}`, onLinkClick)}
      </p>,
    );
  };

  const flushList = (keySuffix: number) => {
    if (listItems.length === 0) return;
    const isOrdered = listItems[0]?.ordered ?? false;
    const itemsSnapshot = listItems;
    listItems = [];
    const ListTag = isOrdered ? "ol" : "ul";
    elements.push(
      <ListTag
        key={`${blockKey}-list-${keySuffix}`}
        className={cn(
          "space-y-1 ps-5",
          isOrdered ? "list-decimal" : "list-disc",
        )}
      >
        {itemsSnapshot.map((item, i) => (
          <li key={`${blockKey}-li-${keySuffix}-${i}`}>
            {renderInlineNodes(
              item.content,
              `${blockKey}-li-${keySuffix}-${i}`,
              onLinkClick,
            )}
          </li>
        ))}
      </ListTag>,
    );
  };

  lines.forEach((rawLine, lineIdx) => {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushParagraph(lineIdx);
      flushList(lineIdx);
      return;
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch?.[2]) {
      flushParagraph(lineIdx);
      flushList(lineIdx);
      elements.push(
        <p
          key={`${blockKey}-h-${lineIdx}`}
          className="font-bold text-foreground pt-1"
        >
          {renderInlineNodes(
            headingMatch[2],
            `${blockKey}-h-${lineIdx}`,
            onLinkClick,
          )}
        </p>,
      );
      return;
    }

    const bulletMatch = trimmed.match(/^(?:[-*•])\s+(.+)$/);
    if (bulletMatch?.[1]) {
      flushParagraph(lineIdx);
      if (listItems.length > 0 && listItems[0]?.ordered) {
        flushList(lineIdx);
      }
      listItems.push({ ordered: false, content: bulletMatch[1] });
      return;
    }

    const orderedMatch = trimmed.match(/^\d+[.)]\s+(.+)$/);
    if (orderedMatch?.[1]) {
      flushParagraph(lineIdx);
      if (listItems.length > 0 && !listItems[0]?.ordered) {
        flushList(lineIdx);
      }
      listItems.push({ ordered: true, content: orderedMatch[1] });
      return;
    }

    flushList(lineIdx);
    paragraphLines.push(rawLine);
  });

  flushParagraph(lines.length + 1);
  flushList(lines.length + 2);

  return elements;
}

/**
 * Safe, XSS-free Markdown & Code Block Renderer for Dalilak AI responses.
 * Uses pure React elements (never `dangerouslySetInnerHTML`) and restricts links
 * strictly to verified internal relative paths.
 */
export function AiMessageMarkdown({
  content,
  className,
  onLinkClick,
}: AiMessageMarkdownProps) {
  const segments = React.useMemo(() => splitCodeBlocks(content), [content]);

  return (
    <div className={cn("space-y-2.5", className)}>
      {segments.map((seg, idx) => {
        if (seg.kind === "code_block") {
          return (
            <div
              key={`seg-code-${idx}`}
              dir="ltr"
              className="overflow-hidden rounded-xl border border-border/80 bg-background/95 text-left shadow-2xs"
            >
              {seg.language && (
                <div className="border-b border-border/70 bg-muted/50 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  {seg.language}
                </div>
              )}
              <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-foreground">
                <code>{seg.code}</code>
              </pre>
            </div>
          );
        }
        return (
          <React.Fragment key={`seg-prose-${idx}`}>
            {renderProseBlock(seg.text, `seg-${idx}`, onLinkClick)}
          </React.Fragment>
        );
      })}
    </div>
  );
}

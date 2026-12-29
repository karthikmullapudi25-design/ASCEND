import React, { useState } from 'react';
import { ArrowRight, Check, Copy } from 'lucide-react';

interface Block {
  type: 'text' | 'code' | 'diagram';
  language?: string;
  content: string;
}

/** Strips fenced code & diagram blocks so TTS reads only the natural spoken explanation. */
export function stripRichBlocksForSpeech(text: string): string {
  return text
    .replace(/```diagram[\s\S]*?(?:```|$)/gi, ' I have shown a visual diagram on screen. ')
    .replace(/```[\w+-]*[\s\S]*?(?:```|$)/g, ' I have shown the code on screen. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseBlocks(raw: string): Block[] {
  const blocks: Block[] = [];
  const regex = /```([\w+-]*)\r?\n?([\s\S]*?)(?:```|$)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      const textChunk = raw.slice(lastIndex, match.index);
      if (textChunk.trim()) {
        blocks.push({ type: 'text', content: textChunk });
      }
    }
    const lang = (match[1] || '').trim().toLowerCase();
    const content = match[2].replace(/\r?\n$/, '');
    if (lang === 'diagram') {
      blocks.push({ type: 'diagram', language: 'diagram', content });
    } else {
      blocks.push({ type: 'code', language: lang || 'code', content });
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < raw.length) {
    const tail = raw.slice(lastIndex);
    if (tail.trim()) {
      blocks.push({ type: 'text', content: tail });
    }
  }

  return blocks;
}

function parseDiagramSteps(raw: string): string[] {
  const normalized = raw
    .replace(/->|→|⇒/g, '\n')
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\d.)\-•*\s]+/, '').trim())
    .filter(Boolean);
  return normalized.slice(0, 8);
}

const CodeCard: React.FC<{ language: string; code: string }> = ({ language, code }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback for older browsers / restricted clipboard contexts
      const textarea = document.createElement('textarea');
      textarea.value = code;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  return (
    <div className="my-2 overflow-hidden rounded-xl border border-white/15 bg-[#090b18] text-left shadow-lg">
      <div className="flex items-center justify-between border-b border-white/10 bg-white/[0.04] px-3 py-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
          {language}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-[#e5e8f8] transition hover:bg-white/[0.14]"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              <span className="text-emerald-300">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 text-[12.5px] leading-relaxed text-[#e8ebff]">
        <code className="font-mono whitespace-pre">{code}</code>
      </pre>
    </div>
  );
};

const DiagramCard: React.FC<{ raw: string }> = ({ raw }) => {
  const steps = parseDiagramSteps(raw);
  if (steps.length === 0) return null;

  return (
    <div className="my-2.5 rounded-2xl border border-violet-400/30 bg-gradient-to-br from-violet-500/10 via-indigo-500/5 to-sky-500/10 p-3.5">
      <p className="mb-2.5 text-[10.5px] font-semibold uppercase tracking-wider text-violet-300">
        Visual Flow
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {steps.map((step, idx) => (
          <React.Fragment key={`${idx}-${step}`}>
            <div className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.08] px-3 py-2 text-[12.5px] font-medium text-white shadow-sm">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-violet-500/40 text-[10.5px] font-bold text-white">
                {idx + 1}
              </span>
              <span>{step}</span>
            </div>
            {idx < steps.length - 1 && (
              <ArrowRight className="h-4 w-4 shrink-0 text-sky-300" aria-hidden="true" />
            )}
          </React.Fragment>
        ))}
      </div>
    </div>
  );
};

function renderInline(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded-md bg-white/[0.1] px-1.5 py-0.5 font-mono text-[12.5px] text-sky-200"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const RichMessage: React.FC<{ content: string }> = ({ content }) => {
  const blocks = parseBlocks(content);
  if (blocks.length === 0) {
    return <span className="whitespace-pre-wrap">{content}</span>;
  }

  return (
    <div className="space-y-2">
      {blocks.map((block, idx) => {
        if (block.type === 'code') {
          return <CodeCard key={idx} language={block.language || 'code'} code={block.content} />;
        }
        if (block.type === 'diagram') {
          return <DiagramCard key={idx} raw={block.content} />;
        }
        return (
          <div key={idx} className="whitespace-pre-wrap leading-relaxed">
            {renderInline(block.content.trim())}
          </div>
        );
      })}
    </div>
  );
};

'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Printer } from 'lucide-react';
import type { MarkdownHeading } from '@nogaps/markdown';

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  if (typeof document === 'undefined') return false;

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function PublishedTopBarActions() {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopyLink = async () => {
    if (typeof window === 'undefined') return;
    await copyTextToClipboard(window.location.href);
    setCopied(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setCopied(false), 1800);
  };

  const handlePrint = () => {
    if (typeof window !== 'undefined') {
      window.print();
    }
  };

  return (
    <div className="published-no-print flex shrink-0 items-center gap-2">
      <button
        type="button"
        onClick={handleCopyLink}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-secondary)]"
        style={{
          border: '0.5px solid var(--border-weak)',
          background: 'var(--bg-primary)',
          color: copied ? 'var(--success-text)' : 'var(--text-secondary)',
        }}
      >
        {copied ? (
          <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        )}
        <span>{copied ? 'Copied' : 'Copy link'}</span>
      </button>

      <button
        type="button"
        onClick={handlePrint}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors hover:bg-[var(--bg-secondary)]"
        style={{
          border: '0.5px solid var(--border-weak)',
          background: 'var(--bg-primary)',
          color: 'var(--text-secondary)',
        }}
      >
        <Printer className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">Print</span>
      </button>
    </div>
  );
}

export function PublishedOutlineNav({
  headings,
}: {
  headings: MarkdownHeading[];
}) {
  const [activeId, setActiveId] = useState<string>(headings[0]?.id ?? '');

  useEffect(() => {
    if (headings.length === 0 || typeof window === 'undefined') return;

    const headingElements = headings
      .map((h) => document.getElementById(h.id))
      .filter((el): el is HTMLElement => el !== null);

    if (headingElements.length === 0) return;

    const updateActiveFromScroll = () => {
      const scrollTop = window.scrollY;
      // Highlight the last heading that has crossed the top offset
      const offset = 112;
      let current = headingElements[0].id;
      for (const el of headingElements) {
        if (el.getBoundingClientRect().top <= offset) {
          current = el.id;
        } else {
          break;
        }
      }
      if (scrollTop < 40) {
        current = headingElements[0].id;
      }
      setActiveId(current);
    };

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) {
          setActiveId(visible[0].target.id);
        } else {
          updateActiveFromScroll();
        }
      },
      {
        rootMargin: '-88px 0px -65% 0px',
        threshold: [0, 1],
      }
    );

    for (const el of headingElements) {
      observer.observe(el);
    }

    window.addEventListener('scroll', updateActiveFromScroll, {
      passive: true,
    });
    updateActiveFromScroll();

    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', updateActiveFromScroll);
    };
  }, [headings]);

  return (
    <nav aria-label="On this page" className="flex flex-col">
      {headings.map((heading) => {
        const isActive = activeId === heading.id;
        return (
          <a
            key={heading.id}
            href={`#${heading.id}`}
            onClick={() => setActiveId(heading.id)}
            aria-current={isActive ? 'location' : undefined}
            className={`py-1.5 text-[13px] leading-snug transition-colors ${
              heading.level === 3 ? 'pl-5' : 'pl-3'
            } ${isActive ? 'font-medium' : 'hover:text-[var(--text-primary)]'}`}
            style={{
              borderLeft: isActive
                ? '2px solid var(--accent-text)'
                : '1px solid var(--editor-border)',
              marginLeft: isActive ? '-0.5px' : '0',
              color: isActive ? 'var(--accent-text)' : 'var(--text-secondary)',
              textDecoration: 'none',
            }}
          >
            {heading.text}
          </a>
        );
      })}
    </nav>
  );
}

const COPY_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>';
const CHECK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
const LINK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';

function detectCodeLanguage(codeEl: HTMLElement): string {
  for (const cls of Array.from(codeEl.classList)) {
    const match = /^language-([a-z0-9_+-]+)$/i.exec(cls);
    if (match?.[1]) {
      return match[1].toLowerCase();
    }
  }
  return 'text';
}

/**
 * Lightweight client-side enhancer for pre-rendered `.published-article` HTML.
 * Adds code-block language badges + copy buttons and heading anchor copy links
 * without interfering with SSR/ISR or no-JS readability.
 */
export function PublishedArticleEnhancer({
  articleId,
  html,
}: {
  articleId: string;
  html: string;
}) {
  useEffect(() => {
    const article = document.getElementById(articleId);
    if (!article) return;

    const cleanups: Array<() => void> = [];
    const timers: Array<ReturnType<typeof setTimeout>> = [];

    // 1. Enhance fenced code blocks with header bar (language badge + Copy button)
    const preBlocks = Array.from(article.querySelectorAll('pre'));
    for (const pre of preBlocks) {
      if (pre.closest('.published-code-block')) continue;
      const code = pre.querySelector('code');
      if (!code || !pre.parentNode) continue;

      const lang = detectCodeLanguage(code);
      const wrapper = document.createElement('div');
      wrapper.className = 'published-code-block';

      const header = document.createElement('div');
      header.className = 'published-code-header';

      const langBadge = document.createElement('span');
      langBadge.className = 'published-code-lang';
      langBadge.textContent = lang;

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'published-code-copy published-no-print';
      copyBtn.setAttribute('aria-label', `Copy ${lang} code`);
      copyBtn.innerHTML = `${COPY_SVG}<span>Copy</span>`;

      const handleCopyCode = async () => {
        const rawCode = code.textContent ?? '';
        await copyTextToClipboard(rawCode);
        copyBtn.dataset.copied = 'true';
        copyBtn.innerHTML = `${CHECK_SVG}<span>Copied</span>`;
        const timer = setTimeout(() => {
          delete copyBtn.dataset.copied;
          copyBtn.innerHTML = `${COPY_SVG}<span>Copy</span>`;
        }, 1800);
        timers.push(timer);
      };

      copyBtn.addEventListener('click', handleCopyCode);
      header.appendChild(langBadge);
      header.appendChild(copyBtn);

      pre.parentNode.insertBefore(wrapper, pre);
      wrapper.appendChild(header);
      wrapper.appendChild(pre);

      cleanups.push(() => {
        copyBtn.removeEventListener('click', handleCopyCode);
        if (wrapper.parentNode) {
          wrapper.parentNode.insertBefore(pre, wrapper);
          wrapper.remove();
        }
      });
    }

    // 2. Enhance headings (h2, h3) with hover/focus anchor link copy buttons
    const headings = Array.from(
      article.querySelectorAll<HTMLElement>('h2[id], h3[id]')
    );
    for (const heading of headings) {
      if (heading.querySelector('.published-heading-anchor')) continue;
      const id = heading.id;
      if (!id) continue;

      const labelText = heading.textContent?.trim() || 'section';
      const anchor = document.createElement('a');
      anchor.href = `#${id}`;
      anchor.className = 'published-heading-anchor published-no-print';
      anchor.setAttribute('aria-label', `Copy link to ${labelText}`);
      anchor.setAttribute('title', 'Copy link to section');
      anchor.innerHTML = LINK_SVG;

      const handleAnchorClick = async (event: MouseEvent) => {
        event.preventDefault();
        const url = `${window.location.origin}${window.location.pathname}${window.location.search}#${id}`;
        window.history.replaceState(null, '', `#${id}`);
        heading.scrollIntoView({ behavior: 'smooth', block: 'start' });
        await copyTextToClipboard(url);
        anchor.dataset.copied = 'true';
        anchor.innerHTML = CHECK_SVG;
        const timer = setTimeout(() => {
          delete anchor.dataset.copied;
          anchor.innerHTML = LINK_SVG;
        }, 1800);
        timers.push(timer);
      };

      anchor.addEventListener('click', handleAnchorClick);
      heading.appendChild(anchor);

      cleanups.push(() => {
        anchor.removeEventListener('click', handleAnchorClick);
        anchor.remove();
      });
    }

    return () => {
      for (const timer of timers) clearTimeout(timer);
      for (const cleanup of cleanups) cleanup();
    };
  }, [articleId, html]);

  return null;
}

'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';

export interface TruncatedHoverProps {
  as?: 'h2' | 'p' | 'span';
  text: string;
  className?: string;
  wrapperClassName?: string;
}

export function TruncatedHover({
  as: Tag = 'span',
  text,
  className = '',
  wrapperClassName = '',
}: TruncatedHoverProps) {
  const tooltipId = useId();
  const textRef = useRef<HTMLElement | null>(null);
  const [isTruncated, setIsTruncated] = useState(false);
  const [showTooltip, setShowTooltip] = useState(false);

  const measureTruncation = useCallback(() => {
    const el = textRef.current;
    if (!el) return false;
    const clipped = el.scrollWidth > el.clientWidth + 1;
    setIsTruncated(clipped);
    return clipped;
  }, []);

  const setElementRef = useCallback(
    (node: HTMLElement | null) => {
      textRef.current = node;
      if (node) {
        setIsTruncated(node.scrollWidth > node.clientWidth + 1);
      }
    },
    [],
  );

  useEffect(() => {
    measureTruncation();
  }, [text, measureTruncation]);

  const handleOpen = () => {
    if (measureTruncation()) {
      setShowTooltip(true);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && showTooltip) {
      e.stopPropagation();
      setShowTooltip(false);
    }
  };

  const handleClick = () => {
    if (measureTruncation()) {
      setShowTooltip((prev) => !prev);
    }
  };

  return (
    <div
      className={`relative min-w-0 ${wrapperClassName}`}
      onMouseEnter={handleOpen}
      onMouseLeave={() => setShowTooltip(false)}
      onBlur={() => setShowTooltip(false)}
      onKeyDown={handleKeyDown}
    >
      <Tag
        ref={setElementRef}
        tabIndex={isTruncated ? 0 : undefined}
        aria-describedby={showTooltip ? tooltipId : undefined}
        title={showTooltip ? undefined : text}
        onFocus={handleOpen}
        onClick={handleClick}
        className={`block truncate ${isTruncated ? 'cursor-help' : ''} ${className}`}
      >
        {text}
      </Tag>
      {showTooltip && (
        <div
          id={tooltipId}
          role="tooltip"
          className="absolute bottom-full left-0 z-30 mb-1 max-w-xs break-words rounded-lg border border-[var(--border-strong)] bg-[var(--bg-raised)] px-3 py-2 text-xs leading-5 text-[var(--text-primary)] shadow-[0_8px_24px_rgba(0,0,0,0.45)]"
        >
          {text}
        </div>
      )}
    </div>
  );
}

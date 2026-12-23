'use client';

import { useEffect } from 'react';
import type { ErrorInfo } from 'next/error';

export default function GlobalError({
  error,
  retry,
  reset,
}: Partial<ErrorInfo> & { error: unknown }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  const handleRetry = () => {
    if (typeof retry === 'function') {
      retry();
      return;
    }
    if (typeof reset === 'function') {
      reset();
    }
  };

  return (
    <html lang="en" className="dark">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          backgroundColor: '#161513',
          color: '#efe9de',
          fontFamily:
            'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
        }}
      >
        <title>Something went wrong — Playlist Tierlist</title>
        <main
          style={{
            width: '100%',
            maxWidth: '460px',
            backgroundColor: '#1c1a18',
            border: '1px solid rgba(239, 233, 222, 0.16)',
            borderRadius: '16px',
            padding: '28px',
          }}
        >
          <p
            style={{
              margin: '0 0 8px',
              fontSize: '12px',
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              color: '#d98a3c',
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            }}
          >
            Unexpected Error
          </p>
          <h1
            style={{
              margin: '0 0 12px',
              fontSize: '24px',
              fontWeight: 500,
              lineHeight: 1.25,
              color: '#efe9de',
            }}
          >
            Something went wrong
          </h1>
          <p
            style={{
              margin: '0 0 24px',
              fontSize: '14px',
              lineHeight: 1.6,
              color: '#aaa398',
            }}
          >
            The page hit an unexpected error. You can try loading it again or
            return to the home screen.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            <button
              type="button"
              onClick={handleRetry}
              style={{
                minHeight: '40px',
                padding: '0 16px',
                borderRadius: '10px',
                border: '1px solid rgba(217, 138, 60, 0.45)',
                backgroundColor: '#d98a3c',
                color: '#12110f',
                fontSize: '14px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Try again
            </button>
            {/* global-error replaces the root layout/router context, so use a plain anchor */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a
              href="/"
              style={{
                minHeight: '40px',
                padding: '0 16px',
                borderRadius: '10px',
                border: '1px solid rgba(239, 233, 222, 0.2)',
                backgroundColor: '#262421',
                color: '#efe9de',
                fontSize: '14px',
                fontWeight: 500,
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              Back to home
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}

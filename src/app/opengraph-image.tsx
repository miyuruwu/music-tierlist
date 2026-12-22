import { ImageResponse } from 'next/og';

export const alt =
  'Playlist Tierlist — Turn your Spotify or YouTube Music playlist into one exact ranking';
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = 'image/png';

const SAMPLE_ROWS = [
  { rank: '01', title: 'Plastic Love', artist: 'Mariya Takeuchi', time: '4:52' },
  { rank: '02', title: 'Midnight City', artist: 'M83', time: '4:03' },
  { rank: '03', title: 'Feather', artist: 'Nujabes', time: '2:55' },
  { rank: '04', title: 'Brave Shine', artist: 'Aimer', time: '3:53' },
];

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          backgroundColor: '#161513',
          color: '#efe9de',
          padding: '56px 64px',
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        {/* Top Bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: '1px solid rgba(239, 233, 222, 0.1)',
            paddingBottom: '20px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <svg
              width="28"
              height="28"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#d98a3c"
              strokeWidth="1.75"
            >
              <circle cx="12" cy="12" r="10" />
              <circle cx="12" cy="12" r="3" stroke="#efe9de" />
              <path d="M6.5 12a5.5 5.5 0 0 1 5.5-5.5" stroke="#efe9de" />
            </svg>
            <span
              style={{
                fontSize: '24px',
                fontWeight: 500,
                letterSpacing: '-0.01em',
                color: '#efe9de',
              }}
            >
              Playlist Tierlist
            </span>
          </div>
          <span
            style={{
              fontSize: '18px',
              color: '#928c81',
              fontFamily: 'monospace',
            }}
          >
            Head-to-head music ranker
          </span>
        </div>

        {/* Main Split Content */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '48px',
            flex: 1,
            paddingTop: '28px',
          }}
        >
          {/* Left Copy */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              width: '540px',
              gap: '20px',
            }}
          >
            <div
              style={{
                fontSize: '60px',
                lineHeight: 1.06,
                letterSpacing: '-0.02em',
                fontFamily: 'Georgia, serif',
                color: '#efe9de',
              }}
            >
              Turn your playlist into one exact ranking
            </div>
            <div
              style={{
                fontSize: '22px',
                lineHeight: 1.45,
                color: '#aaa398',
              }}
            >
              Import from Spotify or YouTube Music, compare two tracks at a
              time, and share your definitive top list.
            </div>
          </div>

          {/* Right Catalog Preview Card */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              width: '480px',
              backgroundColor: '#1c1a18',
              border: '1px solid rgba(239, 233, 222, 0.12)',
              borderRadius: '20px',
              padding: '28px',
              gap: '16px',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                borderBottom: '1px solid rgba(239, 233, 222, 0.08)',
                paddingBottom: '14px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '10px',
                    height: '10px',
                    borderRadius: '999px',
                    backgroundColor: '#d98a3c',
                  }}
                />
                <span style={{ fontSize: '16px', color: '#efe9de' }}>
                  Final catalog
                </span>
              </div>
              <span
                style={{
                  fontSize: '14px',
                  color: '#928c81',
                  fontFamily: 'monospace',
                }}
              >
                Spotify · YouTube Music
              </span>
            </div>

            {SAMPLE_ROWS.map((row, idx) => (
              <div
                key={row.rank}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 0',
                  borderBottom:
                    idx < SAMPLE_ROWS.length - 1
                      ? '1px solid rgba(239, 233, 222, 0.07)'
                      : 'none',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                  <span
                    style={{
                      width: '28px',
                      fontSize: '16px',
                      fontFamily: 'monospace',
                      color: idx === 0 ? '#d98a3c' : '#928c81',
                    }}
                  >
                    {row.rank}
                  </span>
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    <span
                      style={{
                        fontSize: '18px',
                        fontWeight: 500,
                        color: '#efe9de',
                      }}
                    >
                      {row.title}
                    </span>
                    <span style={{ fontSize: '14px', color: '#aaa398' }}>
                      {row.artist}
                    </span>
                  </div>
                </div>
                <span
                  style={{
                    fontSize: '14px',
                    fontFamily: 'monospace',
                    color: '#928c81',
                  }}
                >
                  {row.time}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    ),
    { ...size },
  );
}

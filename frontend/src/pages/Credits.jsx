import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import discoveryCredits from '../data/discoveryImageCredits.json';
import { PUBLIC_PLACEHOLDER_URL } from '../utils/imageFallbackCore';

export default function Credits() {
  useEffect(() => {
    document.title = 'Image Credits & Attribution | Explore India';
  }, []);

  const entries = Array.isArray(discoveryCredits?.images) ? discoveryCredits.images : [];

  return (
    <main className="credits-page">
      <div className="credits-container">
        <nav className="credits-breadcrumb" aria-label="Breadcrumb">
          <Link to="/">Home</Link>
          <span aria-hidden="true">/</span>
          <span aria-current="page">Image Credits</span>
        </nav>

        <header className="credits-header">
          <h1 className="credits-title">Image Credits &amp; Attribution</h1>
          <p className="credits-subtitle">
            Explore India uses authentic, openly licensed photography sourced from Wikimedia Commons for the
            Homepage Discovery category cards. Each photograph below retains its original creator credit,
            source link, exact license version, and processing notice.
          </p>
          <p className="credits-legal-note">
            Note: The Creative Commons licenses listed below apply solely to the individual photographs and
            their image derivatives, not to the Explore India website source code. Rights statements reflect
            each file&apos;s published Wikimedia Commons metadata; no independent model release is claimed.
          </p>
        </header>

        <section className="credits-grid" aria-label="Homepage Discovery Image Credits">
          {entries.map((entry) => {
            const thumbPath =
              entry.outputs?.find((o) => o.format === 'webp' && o.width === 320)?.path ||
              entry.outputs?.find((o) => o.format === 'jpg' && o.width === 320)?.path ||
              PUBLIC_PLACEHOLDER_URL;

            return (
              <article key={entry.categoryId} className="credits-card">
                <div className="credits-thumb-wrap">
                  <img
                    src={thumbPath}
                    alt={`${entry.categoryName} category photograph — ${entry.displayTitle}`}
                    width={320}
                    height={480}
                    loading="lazy"
                    decoding="async"
                    className="credits-thumb"
                    onError={(e) => {
                      if (e.currentTarget.getAttribute('src') !== PUBLIC_PLACEHOLDER_URL) {
                        e.currentTarget.setAttribute('src', PUBLIC_PLACEHOLDER_URL);
                      }
                    }}
                  />
                </div>

                <div className="credits-card-body">
                  <span className="credits-category-badge">{entry.categoryName}</span>
                  <h2 className="credits-card-title">{entry.displayTitle}</h2>

                  <dl className="credits-meta">
                    <div>
                      <dt>Creator</dt>
                      <dd>
                        {Array.isArray(entry.attributionChain) && entry.attributionChain.length > 1
                          ? entry.attributionChain
                              .map((part) => `${part.role === 'original' ? 'Original' : 'Derivative work'}: ${part.name}`)
                              .join(' · ')
                          : entry.creator}
                      </dd>
                    </div>
                    <div>
                      <dt>Source</dt>
                      <dd>
                        <a
                          href={entry.sourcePageUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="credits-link"
                        >
                          {entry.source} ({entry.originalFileTitle})
                        </a>
                      </dd>
                    </div>
                    <div>
                      <dt>License</dt>
                      <dd>
                        <a
                          href={entry.licenseUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="credits-link"
                        >
                          {entry.license}
                        </a>
                      </dd>
                    </div>
                    <div>
                      <dt>Modifications</dt>
                      <dd>{entry.modificationStatement}</dd>
                    </div>
                  </dl>
                </div>
              </article>
            );
          })}
        </section>

        <div className="credits-footer-nav">
          <Link to="/" className="btn btn-outline">
            ← Back to Home
          </Link>
        </div>
      </div>
    </main>
  );
}

import React, { useEffect, useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import discoveryCredits from '../data/discoveryImageCredits.json';
import { getCollectionItemCredits } from '../services/api';
import { PUBLIC_PLACEHOLDER_URL } from '../utils/imageFallbackCore';

export default function Credits() {
  const [collectionCredits, setCollectionCredits] = useState([]);
  const [collectionCreditsError, setCollectionCreditsError] = useState(null);

  useEffect(() => {
    document.title = 'Image Credits & Attribution | Explore India';
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    getCollectionItemCredits({ signal: controller.signal })
      .then((items) => {
        setCollectionCredits(Array.isArray(items) ? items : []);
        setCollectionCreditsError(null);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') {
          setCollectionCreditsError('Curated collection credits could not be loaded right now.');
        }
      });
    return () => controller.abort();
  }, []);

  const entries = Array.isArray(discoveryCredits?.images) ? discoveryCredits.images : [];

  const groupedCollectionCredits = useMemo(() => {
    const map = new Map();
    for (const item of collectionCredits) {
      const key = `${item.commonsPageId || item.sourcePageUrl || item.imageUrl}`;
      if (!map.has(key)) {
        map.set(key, {
          ...item,
          scopes: [item.displayScope || `${item.collectionSlug} #${item.itemId}`]
        });
      } else {
        const existing = map.get(key);
        const scopeLabel = item.displayScope || `${item.collectionSlug} #${item.itemId}`;
        if (!existing.scopes.includes(scopeLabel)) {
          existing.scopes.push(scopeLabel);
        }
      }
    }
    return Array.from(map.values());
  }, [collectionCredits]);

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

        <section className="credits-section" aria-labelledby="collection-credits-heading">
          <div className="credits-section-header">
            <h2 id="collection-credits-heading" className="credits-section-title">
              Curated Collection Image Credits
            </h2>
            <p className="credits-section-subtitle">
              Verified Wikimedia Commons photography used for curated Top Places and Homepage Travel Diaries
              collection entries that are not yet linked to a database tourist-place entity.
            </p>
          </div>

          {collectionCreditsError && (
            <p className="credits-legal-note" role="status">
              {collectionCreditsError}
            </p>
          )}

          {!collectionCreditsError && groupedCollectionCredits.length > 0 && (
            <div className="credits-grid" aria-label="Curated Collection Image Credits">
              {groupedCollectionCredits.map((entry) => (
                <article
                  key={`${entry.commonsPageId}-${entry.destinationName}`}
                  className="credits-card credits-card-landscape"
                >
                  <div className="credits-thumb-wrap credits-thumb-wrap-landscape">
                    <img
                      src={entry.thumbnailUrl || entry.imageUrl || PUBLIC_PLACEHOLDER_URL}
                      alt={`${entry.destinationName} — ${entry.originalFileTitle}`}
                      width={320}
                      height={213}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="credits-thumb"
                      onError={(e) => {
                        if (e.currentTarget.getAttribute('src') !== PUBLIC_PLACEHOLDER_URL) {
                          e.currentTarget.setAttribute('src', PUBLIC_PLACEHOLDER_URL);
                        }
                      }}
                    />
                  </div>

                  <div className="credits-card-body">
                    <span className="credits-category-badge">{entry.destinationName}</span>
                    <h3 className="credits-card-title">{entry.attribution}</h3>

                    <dl className="credits-meta">
                      <div>
                        <dt>Used In</dt>
                        <dd>{entry.scopes.join(' · ')}</dd>
                      </div>
                      <div>
                        <dt>Creator</dt>
                        <dd>{entry.creator}</dd>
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
                            {entry.provider} ({entry.originalFileTitle})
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
                        <dt>Verified</dt>
                        <dd>{entry.verifiedAt}</dd>
                      </div>
                      <div>
                        <dt>Modifications</dt>
                        <dd>{entry.modificationStatement}</dd>
                      </div>
                    </dl>
                  </div>
                </article>
              ))}
            </div>
          )}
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

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { getDestinations } from '../services/api';
import DestinationModal from '../components/DestinationModal';
import SmartImage from '../components/common/SmartImage';
import ExploreFeaturesHero from '../components/ExploreFeaturesHero';
import { useCardReveal } from '../hooks/useCardReveal';
import { useHeadingReveal } from '../hooks/useHeadingReveal';

const CATEGORIES = [
  { key: 'all', label: 'All Destinations' },
  { key: 'mountains', label: 'Mountains & Valleys' },
  { key: 'heritage', label: 'Royal Heritage' },
  { key: 'coastal', label: 'Coastal & Beaches' },
  { key: 'spiritual', label: 'Spiritual & Sacred' }
];

export default function Explore() {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [activeModalItem, setActiveModalItem] = useState(null);

  const [destinations, setDestinations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const containerRef = useRef(null);
  const heroRef = useRef(null);

  useHeadingReveal(heroRef, {
    groups: [
      {
        headingSelector: '.directory-title',
        subheadingSelector: '.directory-subtitle'
      }
    ]
  });

  const fetchDestinations = useCallback((signal) => {
    setLoading(true);
    setError(null);

    getDestinations({ signal })
      .then((data) => {
        setDestinations(data);
        setLoading(false);
      })
      .catch((err) => {
        if (err.name !== 'AbortError') {
          setError(err.message || 'Unable to connect to the tourism database');
          setLoading(false);
        }
      });
  }, []);

  useEffect(() => {
    document.title = 'Explore India — Curated Indian Travel Destinations';

    const controller = new AbortController();
    fetchDestinations(controller.signal);

    return () => controller.abort();
  }, [fetchDestinations]);

  const filteredDestinations = destinations.filter((item) => {
    const q = searchQuery.trim().toLowerCase();
    const matchCategory = selectedCategory === 'all' || item.category === selectedCategory;
    const matchQuery =
      !q ||
      item.name.toLowerCase().includes(q) ||
      (item.state && item.state.toLowerCase().includes(q)) ||
      (item.desc && item.desc.toLowerCase().includes(q)) ||
      (item.highlights && item.highlights.toLowerCase().includes(q));

    return matchCategory && matchQuery;
  });

  useCardReveal(containerRef, {
    family: 'explore-card',
    selector: '.explore-card',
    enabled: !loading && !error && filteredDestinations.length > 0,
    deps: [filteredDestinations.length, selectedCategory, searchQuery]
  });

  const handleReset = () => {
    setSearchQuery('');
    setSelectedCategory('all');
  };

  return (
    <div className="explore-page" ref={containerRef}>
      {/* ===== PHASE 1: CINEMATIC FEATURE CARD EXPERIENCE ===== */}
      <ExploreFeaturesHero />

      {/* ===== DIRECTORY HERO ===== */}
      <header className="directory-hero" ref={heroRef}>
        <div className="ambient-glow">
          <div className="glow-1"></div>
          <div className="glow-2"></div>
          <div className="glow-3"></div>
        </div>

        <div className="directory-hero-content">
          <span className="directory-badge">Curated Indian Travel Experiences</span>
          <h2 className="directory-title">Discover Your Next Adventure</h2>
          <p className="directory-subtitle">
            Explore breathtaking getaways across India, curated by landscape and travel style.
          </p>

          {/* Search Bar */}
          <div className="search-container" style={{ maxWidth: '600px', margin: '0 auto' }}>
            <div className="search-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8"></circle>
                <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
              </svg>
            </div>
            <input
              type="text"
              id="explore-search-input"
              className="search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search destinations, states, or themes..."
              autoComplete="off"
            />
            {searchQuery && (
              <button
                className="search-btn"
                id="explore-search-clear"
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                style={{ display: 'block' }}
              >
                Clear
              </button>
            )}
          </div>

          {/* Category Filter Tabs */}
          <div className="filter-tabs-container">
            <div className="filter-tabs" role="tablist" data-lenis-prevent-horizontal="">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat.key}
                  type="button"
                  className={`filter-tab ${selectedCategory === cat.key ? 'active' : ''}`}
                  data-category={cat.key}
                  role="tab"
                  onClick={() => setSelectedCategory(cat.key)}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* ===== DESTINATIONS GRID SECTION ===== */}
      <main className="section" style={{ paddingTop: 0 }}>
        <div className="directory-stats-bar" style={{ maxWidth: '1200px', margin: '0 auto 32px' }}>
          <div className="directory-count">
            Showing <span id="visible-count">{filteredDestinations.length}</span> Destinations
          </div>
          <div style={{ fontSize: '0.85rem', color: 'var(--text-tertiary)' }}>
            Click any card to view details
          </div>
        </div>

        {/* Loading State */}
        {loading && (
          <div data-route-loading="true" style={{ textAlign: 'center', padding: '60px 20px' }}>
            <div style={{
              width: '40px',
              height: '40px',
              border: '3px solid rgba(0, 113, 227, 0.2)',
              borderTopColor: 'var(--accent)',
              borderRadius: '50%',
              margin: '0 auto 16px',
              animation: 'spin 0.8s linear infinite'
            }} />
            <p style={{ color: 'var(--text-secondary)', fontSize: '0.95rem' }}>
              Loading curated travel destinations...
            </p>
          </div>
        )}

        {/* Error State */}
        {error && !loading && (
          <div className="no-results-card" style={{ display: 'block', maxWidth: '600px', margin: '40px auto' }}>
            <div className="no-results-icon">⚠️</div>
            <h3>Service Unavailable</h3>
            <p>{error}</p>
            <button className="btn" type="button" onClick={() => fetchDestinations()}>
              Retry Connection
            </button>
          </div>
        )}

        {/* Grid */}
        {!loading && !error && (
          <div className="explore-grid" id="explore-grid">
            {filteredDestinations.map((item, idx) => (
              <div
                key={`${item.name}-${idx}`}
                className="explore-card"
                data-category={item.category}
                data-name={item.name}
                data-state={item.state}
                data-img={item.img}
                data-best={item.best}
                data-highlights={item.highlights}
              >
                <div className="card-3d-surface">
                  <div className="card-image">
                    <SmartImage
                      src={item.img || item.image}
                      alt={item.name}
                      loading={idx < 3 ? 'eager' : 'lazy'}
                      decoding="async"
                      onlineImageId={item.onlineImageId}
                      provider={item.provider}
                      photographer={item.photographer}
                      license={item.license}
                      attribution={item.attribution}
                      sourcePageUrl={item.sourcePageUrl}
                      backupImage={item.backupImage}
                      backupImageMeta={item.backupImageMeta}
                    />
                  </div>
                  <div className="card-body">
                    <span className="type-badge">{item.badge}</span>
                    <h3>{item.name}</h3>
                    <span className="card-location">
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path>
                        <circle cx="12" cy="10" r="3"></circle>
                      </svg>
                      {item.state}
                    </span>
                    <p>{item.desc}</p>
                    <button
                      type="button"
                      className="btn explore-btn open-modal-btn"
                      onClick={() => setActiveModalItem(item)}
                    >
                      View Details
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {!loading && !error && filteredDestinations.length === 0 && (
          <div className="no-results-card" id="no-explore-found" style={{ display: 'block' }}>
            <div className="no-results-icon">🔍</div>
            <h3>No Destinations Found</h3>
            <p id="no-explore-text">
              We couldn't find any destinations matching your search. Please check your spelling or clear filters.
            </p>
            <button className="btn" id="reset-explore-search-btn" type="button" onClick={handleReset}>
              Reset Search &amp; Filters
            </button>
          </div>
        )}
      </main>

      {/* Modal Overlay */}
      <DestinationModal
        item={activeModalItem}
        onClose={() => setActiveModalItem(null)}
        type="explore"
      />
    </div>
  );
}

import React, { useState, useEffect, useCallback } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { getStates } from '../services/api';
import SmartImage from '../components/common/SmartImage';

const TABS = [
  { key: 'all', label: 'All (36)' },
  { key: 'state', label: '28 States' },
  { key: 'ut', label: '8 Union Territories' }
];

export default function States() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const initialQuery = searchParams.get('search') || '';
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [selectedCategory, setSelectedCategory] = useState('all');

  const [regions, setRegions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const fetchRegions = useCallback((signal) => {
    setLoading(true);
    setError(null);

    getStates(null, { signal })
      .then((data) => {
        setRegions(data);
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
    document.title = 'Explore India by State — 28 States & 8 Union Territories';

    const controller = new AbortController();
    fetchRegions(controller.signal);

    return () => controller.abort();
  }, [fetchRegions]);

  useEffect(() => {
    const q = searchParams.get('search');
    if (q !== null && q !== searchQuery) {
      setSearchQuery(q);
    }
  }, [searchParams]);

  const filteredRegions = regions.filter((region) => {
    const q = searchQuery.trim().toLowerCase();
    const matchCategory = selectedCategory === 'all' || region.category === selectedCategory;
    const matchQuery =
      !q ||
      region.name.toLowerCase().includes(q) ||
      (region.capital && region.capital.toLowerCase().includes(q)) ||
      (region.desc && region.desc.toLowerCase().includes(q));

    return matchCategory && matchQuery;
  });

  const getTargetUrl = (region) => {
    const raw = region.buttonUrl || region.url;
    if (!raw) return '/states.html';
    return raw.startsWith('/') ? raw : `/${raw}`;
  };

  const handleReset = () => {
    setSearchQuery('');
    setSelectedCategory('all');
    setSearchParams({});
  };

  return (
    <>
      {/* ===== DIRECTORY HERO ===== */}
      <header className="directory-hero">
        <div className="ambient-glow">
          <div className="glow-1"></div>
          <div className="glow-2"></div>
          <div className="glow-3"></div>
        </div>

        <div className="directory-hero-content">
          <span className="directory-badge">Complete Pan-India Directory</span>
          <h1 className="directory-title">Explore India by State</h1>
          <p className="directory-subtitle">
            Discover the 28 vibrant states and 8 union territories of India, each rich in distinctive culture, heritage, and landscapes.
          </p>

          {/* Instant Filter Search Bar */}
          <div className="search-container" style={{ maxWidth: '600px', margin: '0 auto' }}>
            <div className="search-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8"></circle>
                <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
              </svg>
            </div>
            <input
              type="text"
              id="state-search-input"
              className="search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search states, capitals, or union territories..."
              autoComplete="off"
            />
            {searchQuery && (
              <button
                className="search-btn"
                id="state-search-clear"
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                style={{ display: 'block' }}
              >
                Clear
              </button>
            )}
          </div>

          {/* Segmented Category Filter Tabs */}
          <div className="filter-tabs-container">
            <div className="filter-tabs" role="tablist" data-lenis-prevent-horizontal="">
              {TABS.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  className={`filter-tab ${selectedCategory === tab.key ? 'active' : ''}`}
                  data-category={tab.key}
                  role="tab"
                  onClick={() => setSelectedCategory(tab.key)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      {/* ===== MAIN STATES GRID SECTION ===== */}
      <main className="section" style={{ paddingTop: 0 }}>
        <div className="directory-stats-bar" style={{ maxWidth: '1200px', margin: '0 auto 32px' }}>
          <div className="directory-count">
            Showing <span id="visible-count">{filteredRegions.length}</span> of {regions.length || 36} Regions
          </div>
          <div style={{ fontSize: '0.85rem', color: 'var(--text-tertiary)' }}>
            Click any card to explore
          </div>
        </div>

        {/* Loading State */}
        {loading && (
          <div style={{ textAlign: 'center', padding: '60px 20px' }}>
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
              Loading all 28 states and 8 union territories...
            </p>
          </div>
        )}

        {/* Error State */}
        {error && !loading && (
          <div className="no-results-card" style={{ display: 'block', maxWidth: '600px', margin: '40px auto' }}>
            <div className="no-results-icon">⚠️</div>
            <h3>Service Unavailable</h3>
            <p>{error}</p>
            <button className="btn" type="button" onClick={() => fetchRegions()}>
              Retry Connection
            </button>
          </div>
        )}

        {/* Regions Grid */}
        {!loading && !error && (
          <div
            className="states-grid"
            id="states-grid"
            style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '24px' }}
          >
            {filteredRegions.map((region, idx) => {
              const targetUrl = getTargetUrl(region);
              return (
                <div
                  key={`${region.name}-${idx}`}
                  className="state-card"
                  data-category={region.category}
                  data-name={region.name}
                  data-capital={region.capital}
                  onClick={() => navigate(targetUrl)}
                  style={{ cursor: 'pointer' }}
                >
                  <SmartImage
                    src={region.image}
                    alt={region.alt || region.name}
                    loading={idx < 6 ? 'eager' : 'lazy'}
                    decoding="async"
                    onlineImageId={region.onlineImageId}
                    provider={region.provider}
                    photographer={region.photographer}
                    license={region.license}
                    attribution={region.attribution}
                    sourcePageUrl={region.sourcePageUrl}
                    backupImage={region.backupImage}
                    backupImageMeta={region.backupImageMeta}
                  />
                  <div className="state-overlay">
                    <h3>{region.name}</h3>
                    <p style={{ color: 'rgba(255,255,255,0.85)', fontSize: '0.88rem', marginBottom: '12px' }}>
                      {region.desc}
                    </p>
                    <Link
                      to={targetUrl}
                      className="btn state-btn"
                      style={{ background: 'var(--accent)', color: '#fff' }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {region.buttonText || (region.category === 'state' ? 'Explore Districts' : 'Explore Territory')}
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {!loading && !error && filteredRegions.length === 0 && (
          <div className="no-results-card" id="no-states-found" style={{ display: 'block' }}>
            <div className="no-results-icon">🔍</div>
            <h3>No States or UTs Found</h3>
            <p id="no-states-text">
              We couldn't find any state or union territory matching your search. Try another query or clear filters.
            </p>
            <button className="btn" id="reset-state-search-btn" type="button" onClick={handleReset}>
              Reset Search &amp; Filters
            </button>
          </div>
        )}
      </main>
    </>
  );
}

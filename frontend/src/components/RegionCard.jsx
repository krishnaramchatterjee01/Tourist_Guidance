import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import SmartImage from './common/SmartImage';
import { getRegionTargetUrl } from '../utils/stateDirectory';

export default function RegionCard({ region, eager = false }) {
  const navigate = useNavigate();
  const targetUrl = getRegionTargetUrl(region);

  return (
    <div
      className="state-card"
      data-category={region.category}
      data-name={region.name}
      data-capital={region.capital}
      onClick={() => navigate(targetUrl)}
      role="link"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          navigate(targetUrl);
        }
      }}
      style={{ cursor: 'pointer' }}
    >
      <div className="card-3d-surface">
        <SmartImage
          src={region.image}
          alt={region.alt || region.name}
          loading={eager ? 'eager' : 'lazy'}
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
          <p className="state-card-desc">
            {region.desc}
          </p>
          <Link
            to={targetUrl}
            className={`btn state-btn ${region.category === 'ut' ? 'state-btn--ut' : ''}`}
            onClick={(e) => e.stopPropagation()}
          >
            {region.buttonText || (region.category === 'state' ? 'Explore Districts' : 'Explore Territory')}
          </Link>
        </div>
      </div>
    </div>
  );
}

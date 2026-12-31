import React, { useEffect } from 'react';
import ExploreFeaturesHero from '../components/ExploreFeaturesHero';

export default function Discover() {
  useEffect(() => {
    document.title = 'Discover — Signature Travel Experiences | Explore India';
  }, []);

  return (
    <main className="discover-page">
      <ExploreFeaturesHero />
    </main>
  );
}

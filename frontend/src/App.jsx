import React, { useEffect } from 'react';
import { Routes, Route, useLocation } from 'react-router-dom';
import Navbar from './components/Navbar';
import Footer from './components/Footer';

import Home from './pages/Home';
import Explore from './pages/Explore';
import States from './pages/States';
import TopPlaces from './pages/TopPlaces';
import StateDirectory from './pages/StateDirectory';
import DistrictLanding from './pages/DistrictLanding';
import DistrictPlaces from './pages/DistrictPlaces';
import SpotDetail from './pages/SpotDetail';
import ComingSoon from './pages/ComingSoon';
import AdminImages from './pages/AdminImages';

export default function App() {
  const location = useLocation();

  // Scroll to top on route change unless hash is present
  useEffect(() => {
    if (location.hash === '#search') {
      setTimeout(() => {
        const el = document.getElementById('search-input');
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.focus();
        }
      }, 350);
    } else if (!location.hash) {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
  }, [location.pathname, location.search, location.hash]);

  return (
    <>
      <Navbar />
      <Routes>
        {/* Home */}
        <Route path="/" element={<Home />} />
        <Route path="/index.html" element={<Home />} />

        {/* Explore */}
        <Route path="/explore" element={<Explore />} />
        <Route path="/explore.html" element={<Explore />} />

        {/* States & Union Territories */}
        <Route path="/states" element={<States />} />
        <Route path="/states.html" element={<States />} />

        {/* Top Places */}
        <Route path="/top-places" element={<TopPlaces />} />
        <Route path="/top-places.html" element={<TopPlaces />} />

        {/* State Directory (West Bengal & Dynamic State Portal) */}
        <Route path="/west-bengal.html" element={<StateDirectory />} />
        <Route path="/state/:stateSlug" element={<StateDirectory />} />
        <Route path="/states/:stateSlug" element={<StateDirectory />} />

        {/* District Landing Page (reusable across all states & districts) */}
        <Route path="/district.html" element={<DistrictLanding />} />
        <Route path="/district/:districtSlug" element={<DistrictLanding />} />
        <Route path="/state/:stateSlug/:districtSlug" element={<DistrictLanding />} />
        <Route path="/states/:stateSlug/:districtSlug" element={<DistrictLanding />} />

        {/* District Category & Search Tourist Spot Listing Page */}
        <Route path="/district/:districtSlug/places" element={<DistrictPlaces />} />
        <Route path="/state/:stateSlug/:districtSlug/places" element={<DistrictPlaces />} />
        <Route path="/states/:stateSlug/:districtSlug/places" element={<DistrictPlaces />} />

        {/* Individual Tourist Spot Detail Page */}
        <Route path="/district/:districtSlug/places/:spotSlug" element={<SpotDetail />} />
        <Route path="/state/:stateSlug/:districtSlug/places/:spotSlug" element={<SpotDetail />} />
        <Route path="/states/:stateSlug/:districtSlug/places/:spotSlug" element={<SpotDetail />} />
        <Route path="/places/:spotSlug" element={<SpotDetail />} />

        {/* Coming Soon */}
        <Route path="/coming-soon" element={<ComingSoon />} />
        <Route path="/coming-soon.html" element={<ComingSoon />} />

        {/* Centralized Image System Admin Dashboard */}
        <Route path="/admin/images" element={<AdminImages />} />

        {/* Fallback */}
        <Route path="*" element={<Home />} />
      </Routes>
      <Footer />
    </>
  );
}

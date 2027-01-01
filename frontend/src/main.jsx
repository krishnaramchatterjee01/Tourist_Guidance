import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { ThemeProvider } from './context/ThemeContext';

// Import shared stylesheets
import 'lenis/dist/lenis.css';
import '../style.css';
import '../districts.css';
import './styles/typography.css';
import './styles/buttons.css';
import './styles/motion.css';
import './styles/exploreFeatures.css';
import './styles/perfectMatch.css';
import './styles/hiddenGems.css';
import './styles/travelPassport.css';
import './styles/credits.css';
import { initTouchFeedback } from './utils/touchFeedback';

initTouchFeedback();

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ThemeProvider>
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <App />
      </BrowserRouter>
    </ThemeProvider>
  </React.StrictMode>
);

import aiQualityAssessor from '../src/services/images/aiQualityAssessor.js';
import { REGIONAL_PROFILES } from '../src/services/images/regionalVisualProfiles.js';

const cand = {
  title: 'Howrah Bridge at twilight, Kolkata',
  description: 'View of the cantilever Howrah Bridge across the Hooghly River in Kolkata, West Bengal',
  width: 1920,
  height: 1080,
  format: 'image/jpeg',
  license: 'CC BY-SA 4.0',
  photographerName: 'TravelPhotographer'
};

const context1 = {
  stateName: 'West Bengal',
  regionType: 'state',
  role: 'hero',
  landmarkKeywords: ['Howrah Bridge Cantilever Span over the Hooghly River at Twilight']
};

const context2 = {
  stateName: 'West Bengal',
  regionType: 'state',
  role: 'hero',
  landmarkKeywords: ['Howrah Bridge', 'Hooghly River', 'Kolkata']
};

console.log('Context 1 (full sentence):', aiQualityAssessor.assess(cand, context1).totalScore);
console.log('Context 2 (key phrases):', aiQualityAssessor.assess(cand, context2).totalScore);

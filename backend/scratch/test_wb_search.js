import providerManager from '../src/services/images/imageProviderManager.js';
import aiQualityAssessor from '../src/services/images/aiQualityAssessor.js';

async function testWBSearch() {
  const wiki = providerManager.getProvider('wikimedia');
  const queries = ['Howrah Bridge Kolkata evening', 'Howrah Bridge night', 'Howrah Bridge Hooghly River'];
  for (const q of queries) {
    const res = await wiki.search(q, { limit: 5, targetWidth: 1920 });
    console.log(`Query: ${q} -> Found ${res.length}`);
    for (const c of res) {
      const assess = aiQualityAssessor.assess(c, {
        stateName: 'West Bengal',
        role: 'hero',
        landmarkKeywords: ['Howrah Bridge', 'Hooghly River', 'Kolkata']
      });
      console.log(`  - ${c.title} | QS: ${assess.totalScore} | URL: ${c.originalUrl.slice(0, 60)}...`);
    }
  }
}
testWBSearch();

import dns from 'dns';
dns.setDefaultResultOrder('ipv4first');

import providerManager from '../src/services/images/imageProviderManager.js';
import imageEnhancer from '../src/services/images/imageEnhancer.js';

async function testWBCand() {
  const wiki = providerManager.getProvider('wikimedia');
  const res = await wiki.search('Howrah Bridge evening time Kolkata India', { limit: 1, targetWidth: 1920 });
  const cand = res[0];
  console.log('Cand:', cand);
  const enhanced = imageEnhancer.enhance(cand, 'hero');
  console.log('Enhanced URL:', enhanced.enhancedUrl);
  const fetchRes = await fetch(enhanced.enhancedUrl, {
    headers: { 'User-Agent': 'ExploreIndia/2.0 Node/24' }
  });
  console.log('Status:', fetchRes.status, 'Type:', fetchRes.headers.get('content-type'));
  const buf = Buffer.from(await fetchRes.arrayBuffer());
  console.log('Bytes:', buf.length, 'Format:', buf[0] === 0xFF && buf[1] === 0xD8 ? 'jpeg' : 'other');
}
testWBCand();

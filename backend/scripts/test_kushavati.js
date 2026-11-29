import providerManager from '../src/services/images/imageProviderManager.js';

async function testKushavati() {
  const wiki = providerManager.getProvider('wikimedia');
  const res = await wiki.search('Kushavati River Goa', { limit: 5 });
  console.log('Kushavati River Goa:', res.map(r => ({ title: r.title, desc: r.description?.slice(0, 80) })));
  const res2 = await wiki.search('Usgalimal Goa', { limit: 5 });
  console.log('Usgalimal Goa:', res2.map(r => ({ title: r.title, desc: r.description?.slice(0, 80) })));
}
testKushavati();

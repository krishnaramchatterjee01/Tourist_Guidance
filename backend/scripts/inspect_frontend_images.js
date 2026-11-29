import fs from 'fs';
import path from 'path';

function walk(dir) {
  let results = [];
  const list = fs.readdirSync(dir);
  list.forEach(file => {
    const full = path.join(dir, file);
    const stat = fs.statSync(full);
    if (stat && stat.isDirectory()) results = results.concat(walk(full));
    else results.push(full);
  });
  return results;
}

const files = walk('frontend/src').filter(f => /\.(jsx?|css|json)$/.test(f));
console.log('Total files in frontend/src:', files.length);
let staticImgs = new Set();
files.forEach(f => {
  const content = fs.readFileSync(f, 'utf8');
  const matches = content.match(/https?:\/\/[^\s'"\`\)]+\.(jpg|jpeg|png|webp|avif)/gi) || [];
  matches.forEach(m => staticImgs.add(`${f} -> ${m}`));
});
console.log('Static image URLs found in frontend/src:', staticImgs.size);
for (const s of staticImgs) {
  console.log(' ', s);
}

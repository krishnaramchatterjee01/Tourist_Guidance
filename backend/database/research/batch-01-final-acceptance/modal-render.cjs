// From the repository root run node backend/database/research/batch-01-final-acceptance/modal-render.cjs
const path = require('node:path');
const frontend = path.resolve(__dirname, '../../../../frontend');
const frontRequire = require('node:module').createRequire(path.join(frontend, 'package.json'));
const {buildSync}=frontRequire('esbuild'),assert=require('node:assert/strict');
const src=`
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
import Attraction from './src/components/AttractionModal.jsx';
import Destination from './src/components/DestinationModal.jsx';
export function render(x){return renderToStaticMarkup(<MemoryRouter><Attraction spot={x}/><Destination item={x}/><Destination item={x} type="top"/></MemoryRouter>)}
`;
const code=buildSync({stdin:{contents:src,loader:'jsx',resolveDir:frontend},loader:{'.svg':'dataurl'},bundle:true,platform:'node',format:'cjs',write:false,packages:'external',define:{'import.meta.env':'{}'}}).outputFiles[0].text;
const mod={exports:{}};new Function('require','module','exports',code)(frontRequire,mod,mod.exports);
const spot={name:'Reference',location:'Test',mapVerificationStatus:'map_search_only',latitude:26.76543,longitude:88.123456,directionsEnabled:false};
for(const [status,access,expected] of [['informational_only','unconfirmed',3],['publishable_with_advisory','permission_required',3],['publishable','open',0]]){
const html=mod.exports.render({...spot,publicationStatus:status,publicAccessStatus:access,travelAdvisoryStatus:'none_identified'});
console.log(status,(html.match(/data-restriction-type=/g)||[]).length);assert.equal((html.match(/data-restriction-type=/g)||[]).length,expected);assert.ok(!html.includes('26.76543'));assert.equal((html.match(/data-map-mode="search-only"/g)||[]).length,2)}

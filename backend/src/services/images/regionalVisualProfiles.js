/**
 * CIMS Phase 5A: Regional Visual Profiles & Cinematic Specifications
 * Covers all 28 Indian States and 8 Union Territories (36 Regions, 72 Roles).
 * 
 * Enforces:
 * 1. Geographical Accuracy (terrain, vegetation, climate)
 * 2. Cultural & Architectural Accuracy (authentic monuments, heritage, style)
 * 3. Cinematic Travel Photography Aesthetics (natural lighting, balanced depth, photorealism)
 * 4. Regional Uniqueness (purpose-built distinct Card vs Hero visual targets)
 */

export const REGIONAL_PROFILES = {
  'andhra-pradesh': {
    name: 'Andhra Pradesh',
    slug: 'andhra-pradesh',
    type: 'state',
    geography: 'Eastern Ghats mountain ranges, Godavari and Krishna river deltas, deep sandstone canyons, Coromandel coast',
    culture: 'Dravidian temple architecture, Kakatiya and Vijayanagara heritage, coastal fishing communities',
    primary: {
      subject: 'Gandikota Grand Canyon',
      composition: 'Dramatic wide-angle landscape looking down the massive red sandstone gorge carved by the Penna River with ancient fort battlements in the foreground',
      lighting: 'Warm late-afternoon golden hour casting rich shadows along the canyon walls',
      colors: 'Deep terracotta, warm sandstone, azure blue river ribbon, sunlit rim',
      searchQueries: ['Gandikota canyon Andhra Pradesh cinematic', 'Gandikota red sandstone gorge travel photography'],
      prompt: 'Cinematic wide-angle travel photograph of Gandikota Grand Canyon, Andhra Pradesh. Massive dramatic red sandstone gorge carved by the Penna river far below, ancient sandstone stone fort ramparts in the foreground. Warm golden hour sunlight illuminating rugged canyon cliffs with rich terracotta tones, crystal clear azure sky, photorealistic, National Geographic travel aesthetic, 8k resolution, cinematic lighting'
    },
    hero: {
      subject: 'Araku Valley Coffee Plantations in Ananthagiri Hills',
      composition: 'Expansive sweeping panoramic view over terraced coffee estates and rolling lush mist-kissed hills of the Eastern Ghats',
      lighting: 'Soft morning sunrise breaking through layered mountain mist with delicate rays',
      colors: 'Vibrant emerald greens, deep earthy coffee plantation foliage, soft morning mist, golden morning haze',
      searchQueries: ['Araku Valley coffee plantations Eastern Ghats Andhra Pradesh', 'Araku Valley sunrise misty hills landscape'],
      prompt: 'Expansive cinematic landscape photograph of Araku Valley in the Eastern Ghats, Andhra Pradesh. Endless rolling emerald hills terraced with coffee plantations and silver oak trees, soft morning sunrise rays piercing through low-lying valley mist. Rich lush tropical green foliage, realistic atmospheric depth, authentic Indian mountain scenery, photorealistic travel magazine cover style'
    }
  },
  'arunachal-pradesh': {
    name: 'Arunachal Pradesh',
    slug: 'arunachal-pradesh',
    type: 'state',
    geography: 'Eastern Himalayas, snow-capped jagged peaks, alpine lakes, dense sub-tropical pine and rhododendron forests, deep river valleys',
    culture: 'Tibetan Buddhist monasteries, Monpa and Apatani tribal traditions, prayer flags, high-altitude mountain architecture',
    primary: {
      subject: 'Tawang Monastery in Himalayan Valley',
      composition: 'Fortress-like multi-tiered whitewashed and gold-roofed Tawang Monastery perched dramatically on a high mountain ridge overlooking the Tawang Chu valley',
      lighting: 'Crisp morning Himalayan alpine daylight with fluttering colorful Buddhist prayer flags catching the breeze',
      colors: 'Golden yellow monastery roofs, whitewashed stone walls, deep pine forest green, snow-capped mountain backdrop',
      searchQueries: ['Tawang Monastery Arunachal Pradesh cinematic landscape', 'Tawang Monastery Himalayan mountain valley'],
      prompt: 'Cinematic travel photograph of Tawang Monastery, Arunachal Pradesh. Grand Tibetan Buddhist monastery fortress with golden roofs and whitewashed walls perched high on a Himalayan mountain ridge, colorful prayer flags fluttering along stone pathways, snow-dusted Eastern Himalayan peaks in the crisp blue background, vibrant photorealistic travel documentary aesthetic'
    },
    hero: {
      subject: 'Sela Pass High-Altitude Lake and Alpine Snow Peaks',
      composition: 'Epic wide panoramic view of the frozen turquoise Sela Lake at 13,700 feet with snow-capped granite peaks and Buddhist memorial gate',
      lighting: 'Clear bright alpine sunshine with long shadows across snow drifts and prayer flags',
      colors: 'Glacial turquoise water, stark white snow, rugged dark slate rocks, vivid primary prayer flag accents',
      searchQueries: ['Sela Pass Arunachal Pradesh frozen lake mountain landscape', 'Sela Pass snow peaks prayer flags'],
      prompt: 'Breathtaking panoramic cinematic landscape of Sela Pass, Arunachal Pradesh at 13700 feet elevation. Glacial alpine lake surrounded by snow-covered Himalayan peaks, colorful prayer flags fluttering against stark white snow and rugged rocks, clear deep cobalt mountain sky, photorealistic, ultra-high detail, professional travel photography'
    }
  },
  'assam': {
    name: 'Assam',
    slug: 'assam',
    type: 'state',
    geography: 'Brahmaputra River valley, fertile floodplains, lush alluvial tea estates, Kaziranga marshlands, evergreen sub-Himalayan foothills',
    culture: 'Ahom dynasty monuments, Bihu cultural heritage, Assamese silk weaving, traditional riverboat navigation',
    primary: {
      subject: 'Kaziranga National Park Elephant Grassland & Greater One-Horned Rhinoceros',
      composition: 'Cinematic eye-level telephoto landscape of Kaziranga marshes with a majestic Indian one-horned rhino grazing in tall elephant grass beneath wild kapok trees',
      lighting: 'Misty golden dawn sunlight breaking through morning river haze over water bodies',
      colors: 'Lush golden elephant grass, deep marshland green, soft amber dawn, reflective wetlands',
      searchQueries: ['Kaziranga National Park Assam rhino landscape morning', 'Assam Kaziranga marshes sunrise photography'],
      prompt: 'Cinematic wildlife travel photograph of Kaziranga National Park, Assam. A majestic Greater One-Horned Rhinoceros grazing peacefully in golden elephant grass, tranquil wetland water reflecting the soft golden dawn light, distant sub-Himalayan foothills through morning mist, authentic natural habitat, photorealistic wildlife photography'
    },
    hero: {
      subject: 'Rolling Green Tea Gardens of Upper Assam along the Brahmaputra',
      composition: 'Sweeping panoramic view across meticulously manicured undulating green tea bushes with shade trees stretching to the distant misty river horizon',
      lighting: 'Warm late-afternoon sunlight glinting off emerald tea leaves, long gentle shadows',
      colors: 'Brilliant vibrant tea green, warm earthy soil, soft blue sky with gentle cumulus clouds',
      searchQueries: ['Assam tea garden rolling hills landscape cinematic', 'Assam tea plantation sunrise panoramic'],
      prompt: 'Stunning panoramic cinematic landscape of lush rolling tea gardens in Assam. Rolling undulating emerald green tea bushes stretching as far as the eye can see under tall leafy shade trees, golden evening sunlight catching the fresh green tea tips, authentic rural northeast India scenery, rich natural colors, photorealistic travel editorial style'
    }
  },
  'bihar': {
    name: 'Bihar',
    slug: 'bihar',
    type: 'state',
    geography: 'Indo-Gangetic alluvial plains, sacred Falgu and Ganga river basins, Rajgir hill ridges, ancient mango groves',
    culture: 'Cradle of Buddhism and Jainism, Mauryan and Gupta empire architecture, Bodh Gaya, Nalanda ancient seat of learning',
    primary: {
      subject: 'Mahabodhi Temple Complex at Bodh Gaya',
      composition: 'Majestic 50-meter ancient carved stone pyramidal shikhara of Mahabodhi Temple towering beside the sacred Bodhi Tree and stone railings',
      lighting: 'Tranquil twilight hour with warm butter lamps (diyas) illuminating the ancient stone carvings against an indigo sky',
      colors: 'Warm ochre stone, deep green Bodhi leaves, glowing amber flame, serene dusk indigo',
      searchQueries: ['Mahabodhi Temple Bodh Gaya Bihar cinematic', 'Mahabodhi temple shikhara golden hour'],
      prompt: 'Cinematic architectural travel photograph of Mahabodhi Temple at Bodh Gaya, Bihar. Ancient 50-meter intricately carved stone pyramidal tower rising beside the sacred Bodhi tree, serene atmosphere with glowing butter lamps along the stone courtyard at twilight, tranquil evening ambiance, photorealistic, sacred UNESCO heritage site, exquisite architectural detail'
    },
    hero: {
      subject: 'Ancient Nalanda University Monastic Ruins and Red Brick Viharas',
      composition: 'Grand sweeping panoramic perspective of the massive excavated red-brick stupa and monastic cells of Nalanda Mahavihara across manicured lawns',
      lighting: 'Warm golden hour sunlight highlighting the weathered ancient red brickwork and stone staircases',
      colors: 'Rich terracotta red brick, lush manicured emerald lawns, warm golden glow, clear azure sky',
      searchQueries: ['Nalanda University ruins Bihar cinematic sunset', 'Nalanda ancient university red brick stupa landscape'],
      prompt: 'Epic panoramic travel photograph of the ancient ruins of Nalanda University, Bihar. Massive weathered red-brick Great Stupa with excavated staircases and monastic cells surrounded by manicured green lawns, bathed in warm sunset golden hour light, photorealistic, historical ancient UNESCO archaeological wonder, cinematic depth'
    }
  },
  'chhattisgarh': {
    name: 'Chhattisgarh',
    slug: 'chhattisgarh',
    type: 'state',
    geography: 'Bastar plateau, dense Sal and teak forests, Indravati river gorge, horseshoe waterfalls, ancient tribal heartland',
    culture: 'Bastar tribal culture, Dhokra bronze casting, Dussehra palace heritage, pristine forested nature',
    primary: {
      subject: 'Chitrakote Horseshoe Waterfall on the Indravati River',
      composition: 'Wide dramatic landscape capturing the full 300-meter crescent horseshoe curve of Chitrakote Falls ("Niagara of India") cascading over rocky cliffs',
      lighting: 'Sunset glow with mist creating a vibrant natural rainbow over the plunging torrents',
      colors: 'Foaming white water, deep river emerald, dark basalt rock, golden-orange sunset reflections',
      searchQueries: ['Chitrakote Falls Bastar Chhattisgarh sunset', 'Chitrakote waterfall horseshoe cascade cinematic'],
      prompt: 'Dramatic cinematic landscape photograph of Chitrakote Falls, Bastar, Chhattisgarh. The massive 300-meter crescent horseshoe waterfall cascading powerfully into the Indravati river gorge, swirling water mist catching warm orange sunset light with a faint rainbow, dense sal forests along the canyon rim, photorealistic, awe-inspiring natural tourism'
    },
    hero: {
      subject: 'Tirathgarh Cascading Multi-Tiered Waterfalls in Kanger Valley',
      composition: 'Multi-tiered white cascade tumbling over stepped vertical rock blocks through the dense pristine jungle of Kanger Valley National Park',
      lighting: 'Dappled tropical forest sunlight piercing through the dense green canopy onto the cascading white foam',
      colors: 'Crystal white cascading foam, dark wet stone steps, lush jungle greens, turquoise plunge pool',
      searchQueries: ['Tirathgarh falls Kanger Valley Chhattisgarh', 'Tirathgarh multi-tiered waterfall jungle landscape'],
      prompt: 'Spectacular panoramic photograph of Tirathgarh Waterfalls inside Kanger Valley National Park, Chhattisgarh. White water cascading down stepped multi-tiered rocky ledges like a bridal veil into crystal clear pools, surrounded by pristine untouched sal jungle canopy with morning sunbeams, authentic Indian wilderness travel photography'
    }
  },
  'goa': {
    name: 'Goa',
    slug: 'goa',
    type: 'state',
    geography: 'Konkan coastline, Arabian Sea golden sand beaches, coconut palm groves, Mandovi and Zuari estuaries, Western Ghats fringe',
    culture: 'Portuguese colonial baroque churches, Latin Quarter Fontainhas, vibrant susegad coastal lifestyle, spice plantations',
    primary: {
      subject: 'Palolem Beach Crescent Coastline with Leaning Coconut Palms',
      composition: 'Iconic curved golden sand beach framed by graceful leaning coconut palms, calm turquoise Arabian Sea waves, and distant rocky headlands',
      lighting: 'Vibrant tropical sunset with warm pink and orange sky reflecting on the wet shoreline',
      colors: 'Warm golden sand, turquoise to deep blue water, lush palm green, coral sunset sky',
      searchQueries: ['Palolem beach Goa sunset coconut palms cinematic', 'Goa beach tropical coastline sunset photography'],
      prompt: 'Breathtaking cinematic travel photograph of Palolem Beach, South Goa. Crescent curved golden sand bay with graceful leaning coconut palm trees in the foreground, gentle turquoise Arabian sea waves washing the shore, vibrant warm sunset painting the sky in soft pink and amber, photorealistic luxury tropical travel magazine style'
    },
    hero: {
      subject: 'Dudhsagar Waterfalls Railway Bridge in Western Ghats',
      composition: 'Four-tiered milky-white torrent of Dudhsagar Falls plunging 310 meters down dark granite cliffs with the iconic stone railway arch bridge crossing directly in front',
      lighting: 'Dramatic mist-shrouded monsoon daylight with lush green rainforest canopy surrounding the falls',
      colors: 'Roaring white water foam, dark wet granite, intense monsoon rainforest emerald, moody atmospheric mist',
      searchQueries: ['Dudhsagar Falls railway bridge Goa cinematic', 'Dudhsagar milky waterfall Western Ghats landscape'],
      prompt: 'Epic panoramic travel photograph of Dudhsagar Waterfalls in the Western Ghats, Goa. Massive roaring four-tiered waterfall plunging down vertical dark granite cliffs, historic railway bridge spanning across the middle of the cascades, lush dense tropical rainforest foliage, photorealistic, cinematic scale and majesty'
    }
  },
  'gujarat': {
    name: 'Gujarat',
    slug: 'gujarat',
    type: 'state',
    geography: 'Great Rann of Kutch salt desert, Kathiawar peninsula coastline, Gir dry deciduous forests, Sabarmati river basin',
    culture: 'Harappan heritage, Solanki stepwell architecture, Somnath temple, vibrant Kutchi textiles, Garba traditions',
    primary: {
      subject: 'White Rann of Kutch Salt Desert at Twilight',
      composition: 'Endless surreal shimmering white salt crust desert stretching to an infinite horizon with a traditional Kutchi tent pavilion or camel caravan silhouette in the distance',
      lighting: 'Magical blue hour twilight with the full moon rising over the shimmering white crystalline salt crust',
      colors: 'Crystalline brilliant white, soft lilac and violet sky, deep twilight blue, warm lantern glow',
      searchQueries: ['White Rann of Kutch salt desert twilight Gujarat', 'Rann of Kutch full moon landscape cinematic'],
      prompt: 'Surreal cinematic travel photograph of the White Rann of Kutch, Gujarat. Endless expanse of crystalline white salt desert glittering under a magical blue hour twilight sky, pastel purple and soft orange horizon, distant silhouette of camel caravan, photorealistic, pristine natural wonder, minimalist breathtaking travel aesthetic'
    },
    hero: {
      subject: 'Somnath Temple Rising on the Arabian Sea Coast',
      composition: 'Grand sandstone temple fortress of Somnath standing directly against crashing ocean waves, intricate carvings and high spire illuminated',
      lighting: 'Golden sunset over the Arabian Sea with crashing waves catching the warm orange light at the temple plinth',
      colors: 'Warm golden sandstone, foaming ocean spray, deep sea blue, dramatic orange and gold sunset sky',
      searchQueries: ['Somnath Temple Gujarat Arabian Sea coastline sunset', 'Somnath temple sea shore cinematic photography'],
      prompt: 'Epic panoramic travel photograph of the sacred Somnath Temple on the coastline of Gujarat. Magnificent carved sandstone Hindu temple perched right at the edge of the Arabian Sea, golden waves crashing against the rocky sea-wall, brilliant sunset illuminating the ornate temple shikhara with golden rays, photorealistic, majestic spiritual heritage'
    }
  },
  'haryana': {
    name: 'Haryana',
    slug: 'haryana',
    type: 'state',
    geography: 'Fertile Ghaggar-Yamuna plains, Shivalik foothills in the north, Aravalli ridges in the south, ancient sacred sarovars',
    culture: 'Mahabharata heritage of Kurukshetra, agricultural abundance, traditional Haryanvi folk music, Mughal terraced gardens',
    primary: {
      subject: 'Brahma Sarovar Sacred Water Body at Kurukshetra',
      composition: 'Expansive historic sacred water tank reflecting red sandstone arched pavilions, ghats, and the bronze statue of Lord Krishna and Arjuna on the grand chariot',
      lighting: 'Serene sunset glow casting golden reflections across the mirror-calm waters',
      colors: 'Terracotta red sandstone, shimmering golden water, soft dusk indigo sky, warm evening illumination',
      searchQueries: ['Brahma Sarovar Kurukshetra Haryana sunset reflection', 'Kurukshetra Brahma Sarovar sacred ghats cinematic'],
      prompt: 'Cinematic travel photograph of Brahma Sarovar at Kurukshetra, Haryana. Vast ancient sacred water body with red sandstone arched pavilions and stepped stone ghats, calm water creating perfect mirror reflections of the grand chariot monument under a serene sunset, photorealistic, tranquil cultural heritage'
    },
    hero: {
      subject: 'Pinjore Yadavindra Mughal Terraced Gardens in Shivalik Foothills',
      composition: 'Multi-tiered terraced Mughal-style garden with central water channel fountains, historic arched palaces (Shish Mahal), and symmetrical cypress trees',
      lighting: 'Warm afternoon light with sparkling fountain sprays and soft mountain backdrop',
      colors: 'Crisp whitewashed palace arches, emerald green lawns, dark green cypress trees, sparkling water',
      searchQueries: ['Pinjore Gardens Haryana Mughal terrace fountain landscape', 'Yadavindra Gardens Pinjore Shivalik landscape'],
      prompt: 'Magnificent panoramic photograph of Yadavindra Pinjore Gardens, Haryana. Symmetrical terraced Mughal gardens with fountains spraying along a central water canal, elegant whitewashed heritage pavilions, formal cypress avenues, backdrop of gentle Shivalik foothills, photorealistic, historic architectural elegance'
    }
  },
  'himachal-pradesh': {
    name: 'Himachal Pradesh',
    slug: 'himachal-pradesh',
    type: 'state',
    geography: 'Western Himalayas, Dhauladhar and Pir Panjal ranges, Spiti high-altitude cold desert, lush valleys of Kullu and Kangra, deodar forests',
    culture: 'Pahari cultural heritage, wooden pagoda-style temples, Tibetan Buddhist gompas, apple orchards, mountain pastoral life',
    primary: {
      subject: 'Key Gompa (Kye Monastery) in Spiti Valley',
      composition: 'Centuries-old tiered whitewashed Buddhist monastery fortress crowning a conical rocky hill surrounded by the rugged barren mountains of Spiti Valley',
      lighting: 'Crisp morning alpine sunlight highlighting the whitewashed monastery walls against dark mountain slopes',
      colors: 'Whitewashed mud-brick monastery, warm ochre and brown mountain rock, vivid blue Himalayan sky',
      searchQueries: ['Key Gompa Spiti Valley Himachal Pradesh cinematic', 'Kye Monastery Spiti valley landscape morning'],
      prompt: 'Breathtaking cinematic landscape photograph of Key Gompa (Kye Monastery), Spiti Valley, Himachal Pradesh. Ancient fortress-like Buddhist monastery perched on a conical desert mountain hill at 13,600 feet, winding Spiti river far below, dramatic snow-capped peaks under a crystal clear azure sky, photorealistic, epic mountain photography'
    },
    hero: {
      subject: 'Solang Valley and Snow-Capped Himalayan Peaks near Manali',
      composition: 'Expansive panoramic view over lush alpine meadows and dense deodar pine forests rising to towering snow-covered Himalayan summits',
      lighting: 'Brilliant golden morning sun illuminating the jagged glaciers and fresh snow ridges',
      colors: 'Deep deodar evergreen, fresh white snow and glacier ice, vibrant green meadow grass, crisp blue sky',
      searchQueries: ['Solang Valley Manali snow mountain peaks landscape', 'Himachal Pradesh mountain valley deodar forest snow'],
      prompt: 'Stunning panoramic cinematic landscape of Solang Valley, Himachal Pradesh. Vast alpine green meadows dotted with wildflowers, dense ancient deodar cedar forests, towering glaciated Himalayan mountain peaks covered in gleaming white snow under bright clear morning sun, photorealistic travel magazine cover'
    }
  },
  'jharkhand': {
    name: 'Jharkhand',
    slug: 'jharkhand',
    type: 'state',
    geography: 'Chota Nagpur plateau, dense sal and palash forests, rocky river gorges, cascading waterfalls, rolling hillocks of Netarhat',
    culture: 'Tribal heritage of Santhal, Munda, and Oraon communities, Sohrai and Khovar folk art, rich mining and natural landscape',
    primary: {
      subject: 'Hundru Falls Cascading over Black Granite Cliffs',
      composition: 'Majestic 98-meter waterfall of the Subarnarekha River plunging into a deep rocky pool surrounded by lush plateau greenery',
      lighting: 'Mid-morning sun creating bright white spray mist and clear deep pool reflections',
      colors: 'Gleaming white cascade, dark slate granite rock, lush monsoon forest green, clear pool water',
      searchQueries: ['Hundru Falls Ranchi Jharkhand waterfall landscape', 'Hundru falls Subarnarekha river cinematic'],
      prompt: 'Cinematic travel photograph of Hundru Falls near Ranchi, Jharkhand. Powerful 98-meter waterfall cascading down dark stepped granite cliffs into a natural rocky pool, surrounded by lush green Chota Nagpur plateau forests, sunlit spray mist, authentic natural wilderness, photorealistic, high visual clarity'
    },
    hero: {
      subject: 'Netarhat "Queen of Chotanagpur" Sunset Viewpoint over Rolling Hills',
      composition: 'Sweeping panoramic view from the edge of Netarhat plateau looking across endless rolling forested hills and valleys',
      lighting: 'Spectacular sunset with layered purple, crimson, and golden sky casting long shadows over forest ridges',
      colors: 'Fiery crimson and gold horizon, deep purple-blue valley shadows, rich forest green canopy',
      searchQueries: ['Netarhat sunset point Jharkhand landscape panoramic', 'Netarhat hills Chotanagpur plateau sunrise'],
      prompt: 'Spectacular panoramic cinematic landscape of Netarhat, Jharkhand. Endless rolling forested mountain ridges of the Chota Nagpur plateau stretching to the horizon, breathtaking crimson and golden sunset sky with soft valley mist, tranquil untouched nature, photorealistic, National Geographic travel aesthetic'
    }
  },
  'karnataka': {
    name: 'Karnataka',
    slug: 'karnataka',
    type: 'state',
    geography: 'Deccan plateau, Western Ghats (Malenadu), Arabian Sea coast (Karavali), Tungabhadra river valley, boulder-strewn landscapes of Hampi',
    culture: 'Vijayanagara empire architecture, Hoysala temples, Mysore royal heritage, coffee estates of Coorg, Yakshagana',
    primary: {
      subject: 'Hampi Vijayanagara Stone Chariot at Vittala Temple',
      composition: 'Iconic 16th-century intricately carved granite stone chariot shrine standing proudly in the open stone courtyard of Vittala Temple against boulder-strewn hills',
      lighting: 'Warm golden sunrise light casting intricate carved wheel shadows across the ancient stone courtyard',
      colors: 'Golden granite stone, terracotta earth, weathered grey monolithic boulders, clear morning blue sky',
      searchQueries: ['Hampi stone chariot Vijayanagara Karnataka cinematic', 'Vittala temple stone chariot golden hour'],
      prompt: 'Cinematic architectural travel photograph of the Stone Chariot at Vittala Temple, Hampi, Karnataka. Magnificent 16th-century Vijayanagara granite chariot shrine with carved wheels and elephant guards, warm golden hour sunrise illuminating the ancient carved stonework, surreal boulder-strewn hills in the background, photorealistic, UNESCO World Heritage marvel'
    },
    hero: {
      subject: 'Mysore Palace Grand Illuminated Architecture at Night',
      composition: 'Monumental Indo-Saracenic palace facade dazzlingly illuminated by nearly 100,000 golden incandescent bulbs against a royal twilight sky',
      lighting: 'Mesmerizing night illumination with thousands of warm golden lights reflecting on the wide grand palace grounds',
      colors: 'Brilliant golden incandescent lights, royal indigo night sky, warm stone arches, manicured gardens',
      searchQueries: ['Mysore Palace illuminated night Karnataka grand', 'Mysore Palace lighting celebration cinematic'],
      prompt: 'Epic panoramic travel photograph of the grand Mysore Palace, Karnataka. Magnificent Indo-Saracenic royal palace glowing brilliantly with nearly 100,000 golden incandescent lights against a deep royal blue dusk sky, symmetrical palace towers and central dome, pristine grounds, photorealistic, regal grandeur and majesty'
    }
  },
  'kerala': {
    name: 'Kerala',
    slug: 'kerala',
    type: 'state',
    geography: 'Malabar coast, labyrinthine Vembanad backwaters, lush Western Ghats mountain slopes, Periyar river, tropical palm fringed lagoons',
    culture: 'Traditional kettuvallam houseboats, Kathakali dance heritage, Ayurvedic traditions, temple architecture, spice trade',
    primary: {
      subject: 'Traditional Houseboat Navigating Alleppey (Alappuzha) Backwaters',
      composition: 'Authentic wooden thatched-roof kettuvallam houseboat gently gliding down a calm palm-fringed canal covered with floating water lilies',
      lighting: 'Soft warm golden afternoon sunlight filtering through arched coconut palm fronds',
      colors: 'Vibrant emerald palm canopy, tranquil reflective green water, warm honey-toned woven bamboo houseboat, golden sunbeams',
      searchQueries: ['Alleppey houseboat backwaters Kerala palms cinematic', 'Alappuzha backwaters traditional kettuvallam sunset'],
      prompt: 'Cinematic travel photograph of a traditional kettuvallam houseboat cruising the backwaters of Alleppey, Kerala. Gracefully crafted wooden houseboat with woven thatched roof gliding on calm reflective canal waters flanked by towering arching coconut palms, soft golden hour sunlight filtering through lush greenery, photorealistic luxury tropical travel'
    },
    hero: {
      subject: 'Munnar Rolling Emerald Tea Estates in the Western Ghats Mist',
      composition: 'Sweeping panoramic vista across endless undulating hills blanketed in vibrant green tea bushes with morning mist swirling in the valleys',
      lighting: 'Soft early morning sunrise with gentle golden rays breaking through rolling mountain mist',
      colors: 'Brilliant lime to deep emerald green tea bushes, misty violet valley shadows, soft golden sunrise rays',
      searchQueries: ['Munnar tea plantations rolling hills mist Kerala', 'Munnar Western Ghats tea garden sunrise panoramic'],
      prompt: 'Breathtaking panoramic cinematic landscape of Munnar tea plantations, Western Ghats, Kerala. Endless rolling mountain slopes covered in meticulously sculpted bright green tea bushes, morning mist flowing like waves through the mountain valleys, warm gentle sunrise glow, photorealistic, serene luxury nature retreat'
    }
  },
  'madhya-pradesh': {
    name: 'Madhya Pradesh',
    slug: 'madhya-pradesh',
    type: 'state',
    geography: 'Heart of India, Vindhya and Satpura mountain ranges, Narmada river valley, marble rock gorges, dense teak and sal tiger reserves',
    culture: 'Chandela dynasty temple art, Sanchi Buddhist stupa, Gwalior royal fort, Malwa cultural heritage, Khajuraho sculptures',
    primary: {
      subject: 'Kandariya Mahadeva Temple at Khajuraho',
      composition: 'Towering 10th-century carved sandstone Hindu temple with soaring shikhara spires resembling mountain peaks, covered in thousands of intricate sculptures',
      lighting: 'Warm late-afternoon sun raking across the carved friezes, creating dramatic sculptural depth and shadow',
      colors: 'Warm golden-buff sandstone, lush green temple lawns, deep shadows in stone relief, clear azure sky',
      searchQueries: ['Kandariya Mahadeva temple Khajuraho Madhya Pradesh', 'Khajuraho temple complex sandstone carvings cinematic'],
      prompt: 'Cinematic architectural travel photograph of Kandariya Mahadeva Temple, Khajuraho, Madhya Pradesh. Towering ancient sandstone temple with majestic soaring spires covered in thousands of exquisite sculptures and reliefs, bathed in warm golden afternoon sunlight, manicured green lawns, photorealistic, UNESCO World Heritage masterpiece'
    },
    hero: {
      subject: 'Bhedaghat Marble Rocks Gorge and Dhuandhar Waterfall on Narmada River',
      composition: 'Towering sheer 100-foot pure white and cream marble cliffs flanking the emerald green Narmada River with a traditional rowboat navigating the gorge',
      lighting: 'Soft morning light casting delicate pastel reflections on the gleaming white marble walls and calm water',
      colors: 'Pristine white marble with subtle grey and pink veining, deep emerald green river, pastel blue morning sky',
      searchQueries: ['Bhedaghat Marble Rocks Narmada river Madhya Pradesh', 'Bhedaghat marble rock gorge sunrise boat landscape'],
      prompt: 'Epic panoramic travel photograph of Bhedaghat Marble Rocks along the Narmada River, Madhya Pradesh. Soaring 100-foot white and cream marble cliffs flanking a serene emerald green river canyon, traditional wooden boat gliding through the narrow gorge, soft morning light illuminating the marble textures, photorealistic, natural geological wonder'
    }
  },
  'maharashtra': {
    name: 'Maharashtra',
    slug: 'maharashtra',
    type: 'state',
    geography: 'Deccan volcanic basalt plateau, towering Western Ghats (Sahyadri), Konkan Arabian Sea coast, Godavari river valley',
    culture: 'Maratha fort architecture, rock-cut cave temples of Ellora and Ajanta, Mumbai financial and cultural capital, Ganesh festival',
    primary: {
      subject: 'Kailasa Monolithic Rock-Cut Temple (Cave 16) at Ellora',
      composition: 'Dramatic high-angle view looking down into the colossal multi-story temple carved from a single solid basalt cliff face with giant stone elephants',
      lighting: 'Crisp morning sunlight illuminating the deep rock-cut courtyard and detailed monolithic carvings',
      colors: 'Dark volcanic basalt stone, warm highlights on carved pillars, deep atmospheric rock-cut shadows',
      searchQueries: ['Kailasa temple Ellora caves Maharashtra monolithic', 'Ellora cave 16 Kailasa temple rock-cut cinematic'],
      prompt: 'Cinematic architectural photograph of the Kailasa Temple at Ellora Caves, Maharashtra. Colossal monolithic Hindu temple carved top-down from a single solid basalt mountain cliff, multi-story pavilions, carved stone elephants, dramatic perspective showing the sheer depth of the rock excavation, photorealistic, ancient engineering miracle'
    },
    hero: {
      subject: 'Marine Drive "Queen\'s Necklace" Promenade at Sunset in Mumbai',
      composition: 'Sweeping curved coastal panoramic view of Marine Drive promenade looking across the Arabian Sea bay with art deco towers and sparkling streetlamps',
      lighting: 'Vibrant sunset twilight as the glowing streetlamps illuminate along the curved arc of the bay',
      colors: 'Deep twilight blue sea, warm golden glow of promenade lights, coral and violet sunset sky, modern city silhouette',
      searchQueries: ['Marine Drive Mumbai Queen necklace sunset panoramic', 'Mumbai Marine Drive twilight Arabian sea coast'],
      prompt: 'Stunning panoramic cinematic photograph of Marine Drive ("The Queen\'s Necklace"), Mumbai, Maharashtra. Sweeping curved coastal boulevard hugging the Arabian Sea, glowing string of golden streetlights lighting up at dusk, historic Art Deco buildings, crashing ocean waves against tetrapods, vibrant twilight sky, photorealistic urban tourism'
    }
  },
  'manipur': {
    name: 'Manipur',
    slug: 'manipur',
    type: 'state',
    geography: 'Manipur valley surrounded by blue hills, pristine freshwater Loktak Lake with circular floating islands (phumdis), Barak river basin',
    culture: 'Meitei traditions, classical Manipuri Raas Leela dance, Kangla Fort, polo birthplace, handloom silk weaving',
    primary: {
      subject: 'Loktak Lake Floating Circular Phumdis (Islands)',
      composition: 'High-angle wide landscape showing the unique geometric circular floating biomass islands (phumdis) dotting the calm reflective waters of Loktak Lake',
      lighting: 'Soft morning sunrise light with gentle mist rising off the lake and green hills surrounding the basin',
      colors: 'Vivid green floating vegetation rings, mirror-like tranquil blue water, purple-blue distant hills, golden dawn rays',
      searchQueries: ['Loktak Lake phumdis circular floating islands Manipur', 'Loktak Lake floating islands landscape morning'],
      prompt: 'Cinematic travel photograph of Loktak Lake, Manipur. The world\'s only floating lake featuring unique circular green biomass islands (phumdis) floating on crystal calm waters, traditional wooden canoe fisherman, surrounded by rolling misty green hills in the soft morning sunrise, photorealistic, unique geographical wonder'
    },
    hero: {
      subject: 'Sendra Island Panoramic Vista over Loktak Lake and Hills',
      composition: 'Elevated panoramic perspective from Sendra Island looking across the vast expanse of Loktak Lake with dotted fishing settlements and mountain horizon',
      lighting: 'Warm golden sunset turning the lake surface into a sheet of liquid bronze and gold',
      colors: 'Liquid gold and bronze water reflections, dark emerald floating phumdis, dramatic sunset cloudscape',
      searchQueries: ['Sendra Island Loktak Lake aerial view Manipur', 'Loktak lake sunset panoramic Manipur hills'],
      prompt: 'Breathtaking panoramic landscape of Loktak Lake from Sendra Island, Manipur. Vast peaceful freshwater lake reflecting golden sunset clouds, traditional fishing huts and circular phumdis scattered across the water, lush green mountain ridges encircling the horizon, photorealistic, serene northeast India travel imagery'
    }
  },
  'meghalaya': {
    name: 'Meghalaya',
    slug: 'meghalaya',
    type: 'state',
    geography: 'Khasi, Jaintia, and Garo hills plateau, world\'s wettest rainfall region (Cherrapunji/Mawsynram), deep limestone gorges, crystal clear rivers',
    culture: 'Khasi matrilineal society, indigenous bio-engineering of living root bridges, sacred forest groves, vibrant tribal heritage',
    primary: {
      subject: 'Double Decker Living Root Bridge at Nongriat',
      composition: 'Famous two-tiered living suspension bridge grown from intertwined Ficus elastica tree roots spanning a pristine mountain stream in dense rainforest',
      lighting: 'Dappled jungle sunlight filtering through misty canopy with sunbeams illuminating the moss-covered roots and clear stream',
      colors: 'Deep mossy green, rich woody brown tree roots, crystal clear turquoise river water, jungle mist',
      searchQueries: ['Double decker living root bridge Nongriat Meghalaya', 'Cherrapunji living root bridge rainforest stream cinematic'],
      prompt: 'Cinematic travel photograph of the Double Decker Living Root Bridge in Nongriat, Cherrapunji, Meghalaya. Incredible ancient two-tiered living suspension bridge hand-guided from living ficus tree roots spanning across a crystal turquoise jungle stream, lush subtropical rainforest, dappled misty sunbeams, photorealistic, living bio-architecture marvel'
    },
    hero: {
      subject: 'Dawki (Umngot River) with Crystal Clear Transparent Water',
      composition: 'Panoramic view of the Umngot River at Dawki where the emerald water is so transparent that traditional wooden boats appear to float in mid-air',
      lighting: 'Bright clear morning sunlight illuminating smooth river stones deep under the glass-like water',
      colors: 'Crystal clear transparent emerald-turquoise water, smooth grey riverbed stones, lush green forested hills',
      searchQueries: ['Dawki Umngot river transparent crystal clear water Meghalaya', 'Dawki river boats floating transparent water landscape'],
      prompt: 'Stunning panoramic photograph of the Umngot River in Dawki, Meghalaya. Glass-like crystal-clear transparent turquoise water where wooden fishing boats appear suspended in air, smooth colorful pebbles visible on the riverbed meters below, steep verdant jungle-clad cliffs, photorealistic, world-famous natural spectacle'
    }
  },
  'mizoram': {
    name: 'Mizoram',
    slug: 'mizoram',
    type: 'state',
    geography: 'Lush mountain ridges running north-south, deep valleys, bamboo forests, high peaks like Phawngpui (Blue Mountain), misty highland climate',
    culture: 'Mizo community traditions, Cheraw bamboo dance, vibrant hill settlements, peaceful village life, rich weaving crafts',
    primary: {
      subject: 'Aizawl Mountain City Clinging to Steep Green Ridges',
      composition: 'Spectacular elevated view of colorful houses of Aizawl city cascading down sheer knife-edge mountain ridges surrounded by deep forested valleys',
      lighting: 'Crisp morning mountain daylight with ribbons of white clouds resting in the valleys below the city',
      colors: 'Pastel and colorful house rooftops, deep lush emerald green mountain slopes, white sea of clouds, clear blue sky',
      searchQueries: ['Aizawl city on green mountain ridges Mizoram', 'Aizawl hill city landscape clouds sunrise'],
      prompt: 'Cinematic travel photograph of Aizawl city, Mizoram. Vibrant hill capital perched dramatically along the crest of steep emerald mountain ridges, colorful multi-level houses cascading down slopes, soft white clouds filling the deep valleys below, clear crisp mountain sky, photorealistic, distinctive northeast Indian mountain city'
    },
    hero: {
      subject: 'Reiek Peak Panoramic Summit over Endless Lush Mountain Valleys',
      composition: 'Expansive panoramic view from the rocky grassy promontory of Reiek Peak looking out across endless undulating blue and green mountain ranges',
      lighting: 'Dramatic sunset light casting long golden rays across the sea of rolling hills with golden grass on the summit',
      colors: 'Golden wild summit grass, layered blue and green mountain ridges fading into the horizon, warm amber sunset',
      searchQueries: ['Reiek mountain peak lush valley landscape Mizoram', 'Reiek Tlang summit sunset landscape panoramic'],
      prompt: 'Epic panoramic cinematic landscape from the summit of Reiek Peak, Mizoram. Grassy clifftop promontory overlooking endless waves of rolling green mountain ridges stretching into the misty horizon, warm golden sunset light bathing the hills, authentic pristine nature, photorealistic travel editorial'
    }
  },
  'nagaland': {
    name: 'Nagaland',
    slug: 'nagaland',
    type: 'state',
    geography: 'Rugged mountainous terrain, Saramati peak, Dzukou Valley rolling bamboo hills, pristine terraced valleys, temperate pine forests',
    culture: '16 recognized Naga tribes, Hornbill Festival heritage, traditional woodcarvings, morung architecture, warrior cultural heritage',
    primary: {
      subject: 'Dzukou Valley Rolling Green Hills and Meandering Stream',
      composition: 'Breathtaking landscape across the unique undulating dwarf bamboo hills of Dzukou Valley with a crystal-clear meandering stream and wild lilies',
      lighting: 'Soft morning light with gentle mountain mist hovering between the unique rolling hillocks',
      colors: 'Vibrant lime-green dwarf bamboo, dark green mountain backdrop, silvery winding stream, delicate seasonal wildflowers',
      searchQueries: ['Dzukou Valley rolling green hills Nagaland landscape', 'Dzukou valley landscape stream mist morning'],
      prompt: 'Cinematic landscape photograph of Dzukou Valley, Nagaland. Unique surreal rolling hills blanketed in vibrant green dwarf bamboo, crystal clear meandering mountain stream cutting through the valley floor, delicate wildflowers, misty blue mountain peaks in the background, photorealistic, untouched natural paradise'
    },
    hero: {
      subject: 'Khonoma Green Village and Ancient Terraced Rice Fields',
      composition: 'Panoramic view of Asia\'s first green village Khonoma with historic stone forts, traditional wooden houses, and carved step-terraced rice paddies',
      lighting: 'Warm late-afternoon sun illuminating the carved green terrace fields cascading down the mountain slopes',
      colors: 'Layered shades of rice paddy green, warm stone retaining walls, traditional wood tones, forested hilltops',
      searchQueries: ['Khonoma green village terrace fields Nagaland', 'Khonoma village landscape terraced paddy fields'],
      prompt: 'Magnificent panoramic travel photograph of Khonoma village, Nagaland. Historic eco-village nestled on a mountain ridge with centuries-old stepped agricultural rice terraces cascading down the lush hillside, traditional Naga stone monuments and wooden homes, golden afternoon sunlight, photorealistic, sustainable cultural heritage'
    }
  },
  'odisha': {
    name: 'Odisha',
    slug: 'odisha',
    type: 'state',
    geography: 'Eastern Ghats, coastal plains along the Bay of Bengal, Mahanadi river delta, Chilika brackish water lagoon, mangrove forests',
    culture: 'Kalinga temple architecture, Jagannath Puri pilgrimage, Konark Sun Temple chariot, Odissi classical dance, Pattachitra paintings',
    primary: {
      subject: 'Konark Sun Temple Monumental Stone Chariot Wheel',
      composition: 'Intricate close-medium perspective of one of the monumental 12-foot carved stone wheels of the 13th-century Konark Sun Temple chariot with ornate spokes and axle',
      lighting: 'Golden morning sunrise rays highlighting the exquisite stone carvings, deities, and filigree work in the sandstone',
      colors: 'Warm golden-khondalite stone, rich deep shadows in the relief carvings, soft blue morning sky',
      searchQueries: ['Konark Sun Temple stone wheel chariot Odisha', 'Konark sun temple carved wheel golden hour cinematic'],
      prompt: 'Cinematic architectural photograph of the monumental carved stone wheel of Konark Sun Temple, Odisha. 13th-century Kalinga masterpiece depicting the colossal stone chariot wheel with intricate carvings of dancers, musicians, and celestial beings, golden morning sunlight raking across the weathered stone, photorealistic, UNESCO World Heritage wonder'
    },
    hero: {
      subject: 'Chilika Lake Scenic Lagoon with Traditional Sailboats and Migratory Birds',
      composition: 'Sweeping panoramic vista across Asia\'s largest brackish lagoon Chilika Lake with traditional wooden sailboats, fishing nets, and flocks of flamingos',
      lighting: 'Serene sunrise over the lagoon with calm reflective water and soft pink and gold horizon',
      colors: 'Shimmering silvery-blue water, pink and gold dawn sky, soft green shoreline reeds, dark sailboat silhouettes',
      searchQueries: ['Chilika Lake lagoon sunset fishing boat Odisha', 'Chilika lake panoramic landscape sunrise birds'],
      prompt: 'Stunning panoramic landscape photograph of Chilika Lake, Odisha. Asia\'s largest coastal lagoon reflecting the soft colors of a peaceful sunrise, traditional wooden fishing boats gliding across calm waters, flocks of waterfowl taking flight, distant gentle blue hills, photorealistic, pristine wetland sanctuary'
    }
  },
  'punjab': {
    name: 'Punjab',
    slug: 'punjab',
    type: 'state',
    geography: 'Fertile five-river alluvial plains (Sutlej, Beas, Ravi), expansive golden wheat and yellow mustard fields, canal network',
    culture: 'Sikh spiritual heartland, Harmandir Sahib (Golden Temple), vibrant Bhangra folk traditions, warm Punjabi hospitality',
    primary: {
      subject: 'Harmandir Sahib (Golden Temple) and Sacred Amrit Sarovar at Amritsar',
      composition: 'Dazzling gilded gold temple sanctum standing serenely in the center of the vast reflective Amrit Sarovar pool, framed by the white marble parikrama walkway',
      lighting: 'Golden hour twilight with warm interior temple lights glowing and mirroring in the completely still holy waters',
      colors: 'Brilliant 24k gold, pure white marble, deep tranquil pool reflections, serene evening indigo sky',
      searchQueries: ['Harmandir Sahib Golden Temple Amritsar Punjab lake', 'Golden Temple Amritsar reflection twilight cinematic'],
      prompt: 'Cinematic travel photograph of the Golden Temple (Harmandir Sahib), Amritsar, Punjab. Gilded gold two-story sanctum glowing magnificently in the center of the sacred water tank (Amrit Sarovar), pristine white marble walkways, perfect mirror reflection on calm water at twilight, peaceful spiritual ambiance, photorealistic, world-renowned monument'
    },
    hero: {
      subject: 'Vibrant Yellow Mustard (Sarson) Fields under Clear Blue Skies',
      composition: 'Expansive panoramic landscape of blooming bright yellow mustard fields stretching to the horizon under a sunny North Indian winter sky with a rural pathway',
      lighting: 'Brilliant crisp winter morning sunshine illuminating the vibrant yellow blossoms and green stalks',
      colors: 'Radiant vibrant yellow, lush fresh foliage green, brilliant cobalt blue sky, warm earth',
      searchQueries: ['Punjab mustard fields sarson ke khet landscape yellow', 'Punjab agricultural fields yellow mustard blue sky'],
      prompt: 'Expansive panoramic cinematic landscape of blooming yellow mustard fields in rural Punjab. Sea of vibrant golden-yellow mustard flowers swaying under a brilliant clear blue winter sky, distant traditional farmhouse and eucalyptus trees, bright uplifting natural colors, photorealistic, iconic cultural landscape of Punjab'
    }
  },
  'rajasthan': {
    name: 'Rajasthan',
    slug: 'rajasthan',
    type: 'state',
    geography: 'Thar Great Indian Desert, rugged ancient Aravalli mountain range, desert sand dunes of Sam, oasis lakes of Udaipur',
    culture: 'Rajput royal fortresses, havelis, desert festivals, vibrant folk music, royal palaces, rich textile and handicraft traditions',
    primary: {
      subject: 'Amber Fort (Amer Fort) Reflected in Maota Lake',
      composition: 'Imposing honey-colored sandstone fortress with extensive ramparts crowning the rugged Aravalli hill, perfectly mirrored in the calm waters of Maota Lake below',
      lighting: 'Warm late-afternoon golden hour casting a rich amber glow over the fortress walls and watchtowers',
      colors: 'Rich amber and honey sandstone, deep lake reflections, dusty olive Aravalli hills, warm golden sky',
      searchQueries: ['Amber Fort Amer Jaipur Rajasthan Maota lake reflection', 'Amber fort sunset reflection lake cinematic'],
      prompt: 'Cinematic architectural travel photograph of Amber Fort, Jaipur, Rajasthan. Massive 16th-century Rajput sandstone fortress with winding battlements and grand courtyards perched on a rugged hill, mirrored perfectly in the calm waters of Maota Lake below, warm golden hour light casting a rich honey-amber glow, photorealistic, regal grandeur'
    },
    hero: {
      subject: 'Thar Desert Golden Sand Dunes of Sam near Jaisalmer at Sunset',
      composition: 'Sweeping panoramic view across wind-sculpted golden sand dunes of the Thar Desert with a camel silhouette on a distant crest',
      lighting: 'Dramatic desert sunset with warm orange and crimson light creating deep sculpted shadow ripples along the dune ridges',
      colors: 'Warm glowing golden-orange sand, deep purple-brown dune shadows, fiery desert sunset sky',
      searchQueries: ['Thar desert sand dunes Jaisalmer sunset camel panoramic', 'Sam sand dunes Jaisalmer golden sunset landscape'],
      prompt: 'Epic panoramic landscape photograph of the Thar Desert sand dunes near Jaisalmer, Rajasthan. Sweeping wind-carved golden sand dunes with delicate ripple patterns, long dramatic shadows in the dune troughs, silhouette of a camel on a distant dune crest against a magnificent orange and crimson sunset, photorealistic, iconic desert travel photography'
    }
  },
  'sikkim': {
    name: 'Sikkim',
    slug: 'sikkim',
    type: 'state',
    geography: 'Eastern Himalayas, Mt. Kangchenjunga (8,586m, 3rd highest peak), alpine glacial lakes, Teesta river gorge, rhododendron valleys',
    culture: 'Tibetan Buddhism, Lepcha and Bhutia heritage, hilltop monasteries (Rumtek, Pemayangtse), organic mountain agriculture',
    primary: {
      subject: 'Tsomgo (Changu) Glacial Lake at 12,300 Feet',
      composition: 'Breathtaking alpine view of the oval turquoise glacial lake surrounded by steep snow-dusted Himalayan slopes with colorful prayer flags in the foreground',
      lighting: 'Crisp high-altitude morning mountain sunlight with crystal clear reflections on the glacial lake',
      colors: 'Glacial turquoise-blue water, stark white snow, dark mountain rock, colorful prayer flag accents',
      searchQueries: ['Tsomgo Lake Changu Sikkim alpine snow mountains', 'Tsomgo lake prayer flags winter landscape cinematic'],
      prompt: 'Cinematic travel photograph of Tsomgo (Changu) Lake, Sikkim at 12,300 feet. Pristine oval glacial lake reflecting snow-dusted Eastern Himalayan mountain slopes, colorful Buddhist prayer flags along the rocky lakeshore, crystal clear mountain air, vibrant photorealistic alpine scenery, high visual impact'
    },
    hero: {
      subject: 'Majestic Mount Kangchenjunga Range Golden Sunrise over Valley',
      composition: 'Epic wide panoramic view of the towering jagged snow peaks of Kangchenjunga glowing golden with morning alpenglow above mist-filled valleys and green hills',
      lighting: 'Spectacular first light of dawn (alpenglow) turning the massive glaciated mountain summits into pure liquid gold',
      colors: 'Golden alpenglow snow, deep violet and blue mountain shadows, lush valley green in foreground, soft pink dawn sky',
      searchQueries: ['Kangchenjunga sunrise golden snow peaks Sikkim', 'Kanchenjunga mountain range panoramic sunrise alpenglow'],
      prompt: 'Magnificent panoramic landscape photograph of Mount Kangchenjunga from Sikkim. Towering glaciated Himalayan mountain summits glowing brilliantly in golden morning alpenglow, floating clouds and layered pine-covered ridges in the valley below, deep indigo shadows, photorealistic, awe-inspiring mountain majesty'
    }
  },
  'tamil-nadu': {
    name: 'Tamil Nadu',
    slug: 'tamil-nadu',
    type: 'state',
    geography: 'Coromandel coast, fertile Kaveri delta, Nilgiri and Anaimalai hill stations, Gulf of Mannar, Cape Comorin southernmost tip',
    culture: 'Dravidian temple architecture, soaring gopurams, Chola bronze heritage, Bharatanatyam classical dance, Carnatic music',
    primary: {
      subject: 'Meenakshi Amman Temple Towering Sculpted Gopuram at Madurai',
      composition: 'Magnificent view looking up at the towering multi-tiered Meenakshi temple gopuram adorned with thousands of intricately sculpted and painted figures',
      lighting: 'Late-afternoon golden sunshine bringing out the vibrant sculptural details against a clear blue South Indian sky',
      colors: 'Rich sculptural colors (vermilion, ochre, turquoise, gold), warm granite temple base, brilliant blue sky',
      searchQueries: ['Meenakshi Temple gopuram Madurai Tamil Nadu cinematic', 'Madurai Meenakshi temple tower carvings architecture'],
      prompt: 'Cinematic architectural travel photograph of Meenakshi Amman Temple, Madurai, Tamil Nadu. Towering multi-tiered Dravidian temple gateway (gopuram) covered in thousands of colorful intricately sculpted deities, celestial beings, and mythical creatures, golden late-afternoon sunlight illuminating the sculptural details, photorealistic, iconic spiritual marvel'
    },
    hero: {
      subject: 'Nilgiri Mountain Railway Toy Train Chugging through Lush Blue Mountains',
      composition: 'Panoramic landscape showing the blue and yellow heritage steam train crossing a stone arched bridge over a forested gorge in the tea-covered Nilgiri hills',
      lighting: 'Soft morning mountain sunlight with wisps of white steam from the vintage locomotive drifting over emerald tea slopes',
      colors: 'Rich tea garden green, deep blue mountain ridges, bright blue and cream heritage train, white steam plumes',
      searchQueries: ['Nilgiri mountain railway toy train Ooty Tamil Nadu bridge', 'Nilgiri hills tea garden heritage train panoramic'],
      prompt: 'Breathtaking panoramic travel photograph of the Nilgiri Mountain Railway heritage toy train in Tamil Nadu. Historic steam train crossing an arched stone viaduct bridge surrounded by rolling emerald tea estates and eucalyptus forests, soft mountain mist and puffs of white steam against the blue Nilgiri hills, photorealistic, UNESCO World Heritage nostalgia'
    }
  },
  'telangana': {
    name: 'Telangana',
    slug: 'telangana',
    type: 'state',
    geography: 'Deccan plateau, Godavari and Krishna river basins, rocky granite boulder hills, historic reservoirs (Hussain Sagar, Osmansagar)',
    culture: 'Qutb Shahi and Asaf Jahi (Nizam) heritage, Charminar, Golconda fort acoustics, Bidri metalcraft, Deccan culinary culture',
    primary: {
      subject: 'Charminar Monument in Old Hyderabad Bustle',
      composition: 'Grand symmetrical four-minaret monument with ornate stucco arches standing proudly at the center of historic Old Hyderabad',
      lighting: 'Warm dusk twilight with festive street lighting illuminating the monument arches against a rich evening sky',
      colors: 'Warm limestone and granite tones, glowing golden lantern lights, deep twilight blue sky',
      searchQueries: ['Charminar Hyderabad Telangana twilight cinematic', 'Charminar monument evening lights old city landscape'],
      prompt: 'Cinematic architectural photograph of the iconic Charminar, Hyderabad, Telangana. 16th-century grand monument with four soaring minarets and intricate stucco arches standing at the historic crossroads, warm evening lighting illuminating the granite and lime mortar facade, deep twilight sky, photorealistic, vibrant historic Deccan landmark'
    },
    hero: {
      subject: 'Golconda Fort Imposing Battlements and Royal Ruins at Sunset',
      composition: 'Panoramic view looking up at the colossal medieval citadel fortress of Golconda with massive granite ramparts, gateways, and the hilltop Bala Hissar',
      lighting: 'Dramatic sunset with golden rays streaming through the ancient arched gateways and across the rugged granite hill',
      colors: 'Rugged grey and golden-brown granite battlements, warm orange and crimson sunset sky, green terrace gardens',
      searchQueries: ['Golconda Fort Hyderabad sunset battlements landscape', 'Golconda fort panoramic sunset Deccan plateau'],
      prompt: 'Epic panoramic travel photograph of Golconda Fort, Hyderabad, Telangana. Colossal medieval citadel fortress with massive stone ramparts and battlements ascending a rugged granite hill, dramatic golden sunset casting long shadows through ancient arched gates, authentic Deccan historical landscape, photorealistic, cinematic majesty'
    }
  },
  'tripura': {
    name: 'Tripura',
    slug: 'tripura',
    type: 'state',
    geography: 'Rolling hill ranges (Jampui Hills), lush bamboo and rubber plantations, lakes and river basins, sub-tropical valleys',
    culture: 'Manikya royal dynasty heritage, blend of Bengali and indigenous Tripuri culture, Neermahal water palace, rock carvings of Unakoti',
    primary: {
      subject: 'Neermahal Water Palace in Rudrasagar Lake',
      composition: 'Enchanting white and red royal water palace floating in the middle of Rudrasagar Lake, reflected in calm waters with a traditional boat approaching',
      lighting: 'Golden hour late-afternoon sun illuminating the palace domes and arched windows with water reflections',
      colors: 'Pristine white and terracotta palace walls, serene blue lake, soft green aquatic plants, warm golden sunlight',
      searchQueries: ['Neermahal water palace Rudrasagar lake Tripura', 'Neermahal lake palace reflection sunset cinematic'],
      prompt: 'Cinematic travel photograph of Neermahal Water Palace, Rudrasagar Lake, Tripura. Magnificent 1930s royal water palace featuring Hindu-Islamic architectural domes and arched balconies rising gracefully from the calm reflective lake waters, traditional wooden rowboat in the foreground, golden hour sunlight, photorealistic, unique floating palace of Northeast India'
    },
    hero: {
      subject: 'Ujjayanta Palace Grand Royal Facade and Mughal Gardens in Agartala',
      composition: 'Sweeping panoramic front view of the magnificent neoclassical white royal palace with central dome, grand stone staircases, and symmetrical water fountains in front',
      lighting: 'Bright clear daytime sunlight highlighting the pristine whitewashed facade against manicured lawns and blue sky',
      colors: 'Brilliant white palace facade, lush emerald lawn green, sparkling fountain blue, bright cobalt sky',
      searchQueries: ['Ujjayanta Palace Agartala Tripura front facade landscape', 'Ujjayanta palace royal gardens panoramic Agartala'],
      prompt: 'Magnificent panoramic travel photograph of Ujjayanta Palace, Agartala, Tripura. Grand neoclassical royal palace with soaring central dome, sweeping white staircases, and formal symmetrical Mughal-style water fountains on expansive green lawns, brilliant daytime sunlight, photorealistic, majestic royal heritage of Tripura'
    }
  },
  'uttar-pradesh': {
    name: 'Uttar Pradesh',
    slug: 'uttar-pradesh',
    type: 'state',
    geography: 'Vast Gangetic plain, sacred Ganga and Yamuna river confluence (Sangam), Doab agricultural heartland, Dudhwa national park',
    culture: 'Mughal architectural wonders (Agra, Fatehpur Sikri), ancient spiritual capital Varanasi, Awadhi Nawabi culture of Lucknow',
    primary: {
      subject: 'Taj Mahal Monument of Love at Dawn from Across the Yamuna',
      composition: 'Unrivaled iconic symmetrical perspective of the pure white Makrana marble dome and minarets of the Taj Mahal reflected across the calm Yamuna River',
      lighting: 'Ethereal soft morning dawn light with delicate pink and pastel gold morning mist rising off the river',
      colors: 'Luminescent pearl-white marble, pastel pink and gold dawn sky, tranquil river reflections, soft green riverside gardens',
      searchQueries: ['Taj Mahal Agra dawn Yamuna river reflection cinematic', 'Taj Mahal sunrise mist peaceful travel photography'],
      prompt: 'Cinematic travel photograph of the Taj Mahal, Agra, Uttar Pradesh. The iconic pure white marble mausoleum with grand central dome and four minarets glowing softly in the pastel pink and golden dawn light, delicate morning river mist rising off the Yamuna, perfect mirror reflection on calm water, photorealistic, timeless wonder of the world'
    },
    hero: {
      subject: 'Varanasi Ancient Ghats and Sacred Ganga River at Sunset',
      composition: 'Panoramic perspective along the curve of the sacred Ganges River looking across ancient stone ghats, temples, and palaces during evening Ganga Aarti',
      lighting: 'Magical golden evening glow with hundreds of floating oil lamps (diyas) and incense smoke rising into the dusk sky',
      colors: 'Warm terracotta and ochre ancient stone palaces, glowing amber firelight, sacred river gold, deep twilight blue sky',
      searchQueries: ['Varanasi Ghats Ganga river sunset boats evening Aarti', 'Varanasi ghats panoramic sunset ancient temples Ganges'],
      prompt: 'Epic panoramic travel photograph of the ancient ghats of Varanasi along the sacred River Ganga, Uttar Pradesh. Miles of historic stone palaces and temple spires rising above stepped ghats, wooden boats floating on the sacred river, warm golden sunset with glowing oil lamps and soft incense smoke, photorealistic, oldest living spiritual city'
    }
  },
  'uttarakhand': {
    name: 'Uttarakhand',
    slug: 'uttarakhand',
    type: 'state',
    geography: 'Garhwal and Kumaon Himalayas, sacred headwaters of Ganga and Yamuna, glaciated peaks (Nanda Devi, Kedarnath), alpine meadows (Bugyals)',
    culture: 'Devbhoomi ("Land of the Gods"), Char Dham pilgrimage, yoga capital Rishikesh, mountain hill stations (Mussoorie, Nainital)',
    primary: {
      subject: 'Kedarnath Temple Standing Guard beneath Snow-Covered Himalayan Peaks',
      composition: 'Ancient 8th-century stone temple standing stoically on the Mandakini river valley floor with the colossal snow-covered Kedarnath massif looming directly behind',
      lighting: 'Crisp morning alpine sunlight illuminating the weathered grey stone temple and gleaming white glaciers',
      colors: 'Weathered grey and brown granite stone, brilliant glacial white, deep blue alpine sky, green valley floor',
      searchQueries: ['Kedarnath Temple Uttarakhand Himalayas snow peaks', 'Kedarnath temple morning landscape snow mountain cinematic'],
      prompt: 'Cinematic travel photograph of the sacred Kedarnath Temple, Uttarakhand. Ancient stone temple standing resolutely in the glacial Mandakini valley, colossal snow-covered Himalayan peaks rising directly behind, crisp mountain air, colorful pilgrims along the stone pathway, photorealistic, deeply spiritual Himalayan sanctuary'
    },
    hero: {
      subject: 'Valley of Flowers Alpine Meadow in Full Monsoon Bloom',
      composition: 'Sweeping panoramic vista across the UNESCO Valley of Flowers carpeted in millions of wild pink, blue, and yellow blossoms flanked by misty glaciers',
      lighting: 'Soft mountain daylight with gentle sunbeams breaking through dramatic monsoon mist clouds',
      colors: 'Vibrant wild floral pinks, purples, and yellows, lush alpine meadow green, dramatic grey and white glaciated peaks',
      searchQueries: ['Valley of Flowers Uttarakhand Himalayas landscape green bloom', 'Valley of Flowers national park wildflowers panoramic'],
      prompt: 'Breathtaking panoramic cinematic landscape of the Valley of Flowers National Park, Uttarakhand. Endless alpine meadow carpeted in thousands of vibrant blooming wildflowers, meandering mountain stream, flanked by rugged snow-capped Himalayan peaks with dramatic mist, photorealistic, pristine botanical paradise'
    }
  },
  'west-bengal': {
    name: 'West Bengal',
    slug: 'west-bengal',
    type: 'state',
    geography: 'From the Himalayas (Darjeeling) to the Bay of Bengal (Sundarbans), fertile Ganges delta, rolling tea hills, mangrove forests',
    culture: 'Colonial Kolkata architecture, Durga Puja, Rabindranath Tagore cultural renaissance, terracotta temples of Bishnupur, tea heritage',
    primary: {
      subject: 'Victoria Memorial Hall in White Marble and Reflection Pool, Kolkata',
      composition: 'Monumental white Makrana marble colonial palace with central Angel of Victory dome reflected in the serene lake waters of the surrounding gardens',
      lighting: 'Soft morning light casting delicate pastel reflections across the mirror-like lake with verdant palm trees framing the view',
      colors: 'Luminescent white marble, deep green manicured garden lawns, tranquil water reflections, clear morning sky',
      searchQueries: ['Victoria Memorial Kolkata West Bengal reflection cinematic', 'Victoria Memorial Hall Kolkata morning landscape'],
      prompt: 'Cinematic architectural travel photograph of Victoria Memorial Hall, Kolkata, West Bengal. Monumental white Makrana marble palace with central dome and grand colonnades reflected in a tranquil lake, surrounded by lush green landscaped gardens and tall royal palm trees, soft morning light, photorealistic, iconic cultural landmark of Bengal'
    },
    hero: {
      subject: 'Darjeeling Rolling Tea Gardens with Mount Kangchenjunga on Horizon',
      composition: 'Sweeping panoramic landscape of stepped emerald tea garden terraces tumbling down the misty Himalayan slopes with Kangchenjunga snow peaks on the horizon',
      lighting: 'Golden morning sunrise rays striking the dew-covered tea leaves with white mountain clouds floating in the valley',
      colors: 'Vibrant emerald green tea bushes, deep blue and purple mountain ridges, pristine white snow summits, golden sunrise glow',
      searchQueries: ['Darjeeling tea gardens Kangchenjunga view landscape', 'Darjeeling tea estate panoramic sunrise mountains'],
      prompt: 'Epic panoramic travel photograph of lush green Darjeeling tea gardens, West Bengal. Rolling mountain slopes carpeted with manicured emerald tea bushes, soft clouds floating in the valley, magnificent snow-covered peaks of Mount Kangchenjunga towering on the distant horizon under bright golden sunrise, photorealistic, world-famous tea capital'
    }
  },
  'andaman-and-nicobar-islands': {
    name: 'Andaman and Nicobar Islands',
    slug: 'andaman-and-nicobar-islands',
    type: 'union_territory',
    geography: 'Archipelago of 572 tropical islands, coral reefs, turquoise Andaman Sea, lush rainforests, pristine white sand beaches',
    culture: 'Indigenous tribal heritage, Cellular Jail historical freedom struggle, marine conservation, scuba diving paradise',
    primary: {
      subject: 'Radhanagar Beach (Beach No. 7) on Havelock Island at Sunset',
      composition: 'Crescent-shaped pristine powdery white sand beach fringed by ancient lush green mahua trees, turquoise waves gently washing the shore',
      lighting: 'Sensational tropical sunset with radiant gold and magenta sky casting vibrant reflections on the wet shoreline',
      colors: 'Pure white sand, translucent turquoise to deep indigo water, deep tropical rainforest green, brilliant sunset gold',
      searchQueries: ['Radhanagar Beach Havelock Island Andaman sunset', 'Radhanagar beach white sand turquoise water cinematic'],
      prompt: 'Cinematic travel photograph of Radhanagar Beach, Havelock Island, Andaman and Nicobar Islands. Pristine crescent of powdery white sand bordered by ancient lush mahua rainforest trees, gentle turquoise Andaman Sea waves washing the shore, breathtaking tropical sunset with golden and coral clouds, photorealistic luxury island paradise'
    },
    hero: {
      subject: 'Cellular Jail Historic Memorial and Coastal View in Port Blair',
      composition: 'Panoramic perspective showing the historic brick wings and central tower of the Cellular Jail overlooking the deep blue Andaman Sea',
      lighting: 'Warm late-afternoon sunlight illuminating the weathered red brick wings and central watchtower',
      colors: 'Historic weathered red brick, lush green courtyard lawns, deep azure sea, bright tropical sky',
      searchQueries: ['Cellular Jail Port Blair Andaman memorial landscape', 'Cellular jail Port Blair aerial coastal view'],
      prompt: 'Historic panoramic travel photograph of the Cellular Jail National Memorial in Port Blair, Andaman and Nicobar Islands. Iconic red-brick colonial prison wings radiating from the central watchtower, set against manicured green lawns and the deep blue expanse of the Andaman Sea, photorealistic, solemn national freedom heritage'
    }
  },
  'chandigarh': {
    name: 'Chandigarh',
    slug: 'chandigarh',
    type: 'union_territory',
    geography: 'Shivalik foothills, planned modern city grid designed by Le Corbusier, Sukhna Lake artificial reservoir, lush urban greenbelts',
    culture: 'Modernist architecture capital, Rock Garden recycled sculpture art of Nek Chand, Rose Garden, high quality urban life',
    primary: {
      subject: 'Rock Garden of Chandigarh Recycled Sculptures and Waterfalls',
      composition: 'Whimsical open-air amphitheater with curved stone walls and rows of colorful humanoid and animal sculptures crafted from discarded ceramic and glass tiles',
      lighting: 'Warm dappled morning sunlight filtering through trees onto the mosaic stone courtyards and waterfall',
      colors: 'Earthy stone and terracotta, colorful mosaic ceramic tile fragments, lush green overhanging foliage',
      searchQueries: ['Rock Garden Chandigarh Nek Chand sculptures landscape', 'Chandigarh Rock Garden mosaic sculptures cinematic'],
      prompt: 'Cinematic travel photograph of the Rock Garden of Chandigarh. Unique open-air sculpture labyrinth featuring winding stone pathways, cascading artificial waterfalls, and whimsical folk sculptures crafted from broken ceramic bangles, tiles, and stones, warm morning sunlight, photorealistic, world-famous visionary folk art environment'
    },
    hero: {
      subject: 'Sukhna Lake Peaceful Promenade and Shivalik Foothills at Sunset',
      composition: 'Expansive panoramic view across the tranquil waters of Sukhna Lake with paddleboats and the gentle silhouette of the Shivalik hills at sunset',
      lighting: 'Tranquil twilight hour with warm orange sunset sky reflecting on the mirror-smooth lake surface and lighted promenade',
      colors: 'Serene blue water with sunset orange sheen, soft purple mountain silhouettes, warm promenade lighting',
      searchQueries: ['Sukhna Lake sunset promenade Chandigarh Shivalik landscape', 'Sukhna lake Chandigarh panoramic evening boat'],
      prompt: 'Stunning panoramic landscape photograph of Sukhna Lake, Chandigarh. Wide peaceful water reservoir reflecting vibrant sunset hues of orange and soft purple, gentle silhouette of the Shivalik foothills on the horizon, picturesque promenade with leisure boats, photorealistic, serene urban oasis'
    }
  },
  'dadra-and-nagar-haveli-and-daman-and-diu': {
    name: 'Dadra and Nagar Haveli and Daman and Diu',
    slug: 'dadra-and-nagar-haveli-and-daman-and-diu',
    type: 'union_territory',
    geography: 'Arabian Sea coastline, rocky headlands, Daman Ganga river, tidal beaches, dense teak forests of Dadra and Nagar Haveli',
    culture: 'Portuguese colonial maritime heritage, 16th-century stone fortresses, cathedrals, Warli tribal art, coastal fishing life',
    primary: {
      subject: 'Historic Diu Fort Standing Guard over the Crashing Arabian Sea',
      composition: 'Massive 16th-century stone sea fortress with weathered battlements and historic cannons perched dramatically on rocky coastal cliffs against ocean waves',
      lighting: 'Late-afternoon golden sunshine highlighting the aged yellow-ochre stone battlements and churning white ocean spray',
      colors: 'Weathered stone ochre, deep ocean blue, foaming white spray, bright sunny sky',
      searchQueries: ['Diu Fort Arabian sea coastal fortress landscape', 'Diu Fort cannons ramparts sunset cinematic'],
      prompt: 'Cinematic architectural travel photograph of Diu Fort, Diu. Colossal 16th-century Portuguese coastal fortress with weathered stone ramparts, historic bronze cannons, and stone lighthouse standing against crashing Arabian Sea waves, golden afternoon light, photorealistic, dramatic maritime bastion'
    },
    hero: {
      subject: 'Moti Daman Fort Ramparts and Portuguese Heritage Streetscape',
      composition: 'Panoramic view along the stone ramparts of Moti Daman Fort looking across colonial baroque church towers and bougainvillea-lined streets',
      lighting: 'Warm golden sunset light illuminating the historic arched fortress gates and tree-shaded coastal avenue',
      colors: 'Aged stone grey and ochre, vibrant pink bougainvillea flowers, lush coastal greenery, warm sunset sky',
      searchQueries: ['Moti Daman fort Portuguese colonial streetscape Daman', 'Daman Moti Daman fort ramparts sunset panoramic'],
      prompt: 'Charming panoramic travel photograph of Moti Daman Fort, Daman. Ancient Portuguese colonial fortress walls overlooking quiet cobbled streets lined with historic churches, pastel colonial buildings, and blooming bougainvillea, warm sunset glow, photorealistic, tranquil coastal heritage'
    }
  },
  'delhi': {
    name: 'Delhi',
    slug: 'delhi',
    type: 'union_territory',
    geography: 'Yamuna river basin, northern Aravalli ridge (Delhi Ridge), sprawling national capital metropolis with immense historical monuments',
    culture: 'Seat of power across dynasties (Tomara, Sultanate, Mughal, British, Modern India), monumental red sandstone and marble heritage',
    primary: {
      subject: 'India Gate Monumental Memorial and Lawns at Twilight',
      composition: 'Majestic 42-meter triumphal arch of India Gate standing proudly on the Rajpath axis, illuminated against an evening dusk sky with reflecting fountains',
      lighting: 'Dramatic evening floodlights illuminating the sandstone arch in warm golden light with the tricolor beam overhead',
      colors: 'Warm glowing red-and-buff sandstone, rich indigo twilight sky, lush green ceremonial lawns, illuminated water fountain spray',
      searchQueries: ['India Gate New Delhi monument evening lights cinematic', 'India Gate New Delhi twilight illuminated fountain'],
      prompt: 'Cinematic travel photograph of India Gate, New Delhi. Majestic 42-meter sandstone triumphal arch monument brilliantly illuminated by warm golden lights at twilight, symmetrical ceremonial lawns with reflecting water fountains, deep blue evening sky, photorealistic, proud national landmark of India'
    },
    hero: {
      subject: 'Humayun\'s Tomb Mughal Garden Tomb and Water Channels',
      composition: 'Grand symmetrical panoramic view of the 16th-century red sandstone and white marble dome of Humayun\'s Tomb across the formal Charbagh garden pools',
      lighting: 'Warm late-afternoon golden hour sunlight casting sharp architectural shadows and rich colors onto the sandstone facade',
      colors: 'Deep red sandstone, gleaming white marble dome accents, emerald garden grass, clear azure sky',
      searchQueries: ['Humayuns Tomb Delhi Mughal garden reflection sunset', 'Humayun tomb red sandstone dome panoramic cinematic'],
      prompt: 'Spectacular panoramic architectural photograph of Humayun\'s Tomb, New Delhi. Grand 16th-century Mughal red sandstone mausoleum crowned by a soaring white marble dome, reflected in geometric water channels of formal Charbagh gardens, bathed in warm golden hour sunset light, photorealistic, UNESCO World Heritage masterpiece'
    }
  },
  'jammu-and-kashmir': {
    name: 'Jammu and Kashmir',
    slug: 'jammu-and-kashmir',
    type: 'union_territory',
    geography: 'Kashmir Valley ("Paradise on Earth"), Pir Panjal and Zabarwan mountain ranges, Dal and Nigeen lakes, Jhelum river, Chenab valley in Jammu',
    culture: 'Kashmiri handicrafts (Pashmina, walnut wood, papier-mâché), traditional wooden houseboats, shikara lifestyle, Sufi shrines',
    primary: {
      subject: 'Traditional Shikara Boat Gliding on Calm Dal Lake with Water Lilies',
      composition: 'Close-medium perspective of an ornate cushioned wooden shikara boat with colorful canopy gliding through the floating lotus gardens of Dal Lake',
      lighting: 'Soft morning sunrise light with gentle mist rising off the lake and reflection of the snow-dusted Zabarwan mountains',
      colors: 'Vibrant embroidered shikara cushions (crimson, gold), mirror-like water, lush green lotus leaves, soft mountain mist',
      searchQueries: ['Dal Lake shikara boats floating Srinagar Kashmir reflection', 'Dal Lake Srinagar morning mist shikara cinematic'],
      prompt: 'Cinematic travel photograph of Dal Lake in Srinagar, Jammu and Kashmir. An ornate traditional wooden shikara boat with colorful embroidered canopy gliding across mirror-smooth water dotted with water lilies, snow-capped Zabarwan mountains reflecting in the lake through morning mist, photorealistic, iconic Kashmiri romance and beauty'
    },
    hero: {
      subject: 'Gulmarg Alpine Meadow and Snow-Covered Pir Panjal Range',
      composition: 'Expansive panoramic view over the emerald pine-fringed bowl of Gulmarg meadow rising to towering jagged snow-covered summits with the gondola route',
      lighting: 'Bright crisp mountain sunshine illuminating pristine alpine snow ridges and verdant rolling meadows',
      colors: 'Lush meadow green, crisp white mountain snow, deep green coniferous pine and fir forests, bright cobalt sky',
      searchQueries: ['Gulmarg meadow alpine snow mountains Kashmir landscape', 'Gulmarg winter snow landscape Pir Panjal panoramic'],
      prompt: 'Breathtaking panoramic cinematic landscape of Gulmarg, Jammu and Kashmir. Vast rolling alpine green meadow encircled by dense dark green pine forests, towering snow-covered peaks of the Pir Panjal range glistening under bright clear mountain sunlight, photorealistic, premier Himalayan luxury travel destination'
    }
  },
  'ladakh': {
    name: 'Ladakh',
    slug: 'ladakh',
    type: 'union_territory',
    geography: 'High-altitude cold desert, Karakoram and Ladakh ranges, Indus and Zanskar rivers, crystal alpine lakes (Pangong, Tso Moriri), barren moonscapes',
    culture: 'Tibetan Buddhist gompas (Thiksey, Hemis), prayer wheels, stupas, ancient silk route history, Ladakhi stone and mud-brick architecture',
    primary: {
      subject: 'Thiksey Monastery Perched on Desert Mountain Hillside',
      composition: 'Spectacular multi-tiered whitewashed and red Buddhist monastery complex cascading dramatically down a rocky desert hill resembling the Potala Palace',
      lighting: 'Crisp morning high-altitude Himalayan sun casting bold architectural shadows across the desert slope',
      colors: 'Whitewashed and red ochre monastery buildings, golden prayer wheels, rugged brown barren desert mountains, deep blue sky',
      searchQueries: ['Thiksey Monastery Ladakh mountain hill landscape cinematic', 'Thiksey monastery Indus valley morning photography'],
      prompt: 'Cinematic architectural travel photograph of Thiksey Monastery, Ladakh. Majestic twelve-story whitewashed and red-ochre Tibetan Buddhist monastery cascading down a barren desert mountain hill in the Indus Valley, prayer flags fluttering against deep cobalt blue high-altitude sky, photorealistic, iconic spiritual fortress'
    },
    hero: {
      subject: 'Pangong Tso High-Altitude Salt Lake and Blue Mountain Reflections',
      composition: 'Sweeping panoramic vista across the surreal multi-hued blue and turquoise waters of Pangong Tso at 14,270 feet flanked by barren brown mountain slopes',
      lighting: 'Brilliant daytime alpine sunlight creating vivid shifting shades of aquamarine, turquoise, and deep indigo across the lake',
      colors: 'Electric turquoise, aquamarine, and deep sapphire water, warm golden-brown desert mountains, crisp white clouds',
      searchQueries: ['Pangong Tso lake blue mountains Ladakh landscape', 'Pangong Lake turquoise water desert mountains panoramic'],
      prompt: 'Epic panoramic landscape photograph of Pangong Tso Lake, Ladakh at 14,270 feet. Vast high-altitude lake displaying mesmerizing bands of vivid turquoise, aquamarine, and deep cobalt water, framed by rugged barren brown mountain slopes and bright white clouds, photorealistic, world-famous Himalayan wonder'
    }
  },
  'lakshadweep': {
    name: 'Lakshadweep',
    slug: 'lakshadweep',
    type: 'union_territory',
    geography: 'Archipelago of 36 coral atolls and islands, expansive shallow turquoise lagoons, coral reefs, white coral sand beaches, coconut palm groves',
    culture: 'Island life, tuna fishing, coir and copra industry, Arabic-influenced coastal culture, pristine marine bio-reserve',
    primary: {
      subject: 'Agatti Island Turquoise Lagoon and Coral Sand Spit',
      composition: 'Aerial-angled travel view of the slender coral island of Agatti with crystal clear shallow turquoise lagoon water, vibrant coral heads, and coconut palms',
      lighting: 'Bright midday tropical sun illuminating the incredible gradient of transparent water from pale cyan to deep ocean sapphire',
      colors: 'Luminescent turquoise, electric cyan, pure white coral sand, vibrant palm green, deep navy open sea',
      searchQueries: ['Agatti Island lagoon turquoise water Lakshadweep palm', 'Agatti island aerial turquoise lagoon coral beach'],
      prompt: 'Cinematic aerial travel photograph of Agatti Island, Lakshadweep. A narrow tropical coral island fringed by blindingly white sand beaches and lush coconut palms, surrounded by vast glowing turquoise and aquamarine shallow lagoons revealing coral reefs beneath, photorealistic luxury tropical island escape'
    },
    hero: {
      subject: 'Bangaram Atoll Pristine Beach and Coral Sandbar at Sunset',
      composition: 'Sweeping panoramic perspective from a secluded coral sandbar looking across the calm lagoon of Bangaram atoll under a warm tropical sunset',
      lighting: 'Warm tropical golden hour sunset casting amber reflections across the glassy calm lagoon surface',
      colors: 'Soft pink and golden sunset sky, glowing turquoise water with golden highlights, pure white sandbar',
      searchQueries: ['Bangaram Island lagoon turquoise water Lakshadweep palm', 'Bangaram atoll sandbar sunset panoramic Lakshadweep'],
      prompt: 'Breathtaking panoramic photograph of Bangaram Atoll, Lakshadweep. Pristine white coral sandbar surrounded by calm, warm turquoise lagoon waters reflecting the soft pastel colors of a tropical sunset, silhouette of distant palm trees, photorealistic, untouched marine paradise'
    }
  },
  'puducherry': {
    name: 'Puducherry',
    slug: 'puducherry',
    type: 'union_territory',
    geography: 'Coromandel coast along the Bay of Bengal, flat coastal plain, French grid town layout, rocky promenade, sandy beaches',
    culture: 'French colonial heritage (White Town), pastel mustard-yellow villas, bougainvillea gates, Auroville universal township, Sri Aurobindo Ashram',
    primary: {
      subject: 'French Quarter (White Town) Mustard-Yellow Villa and Bougainvillea',
      composition: 'Eye-level street perspective of a historic colonial French villa with vibrant mustard-yellow walls, arched louvred windows, and cascading magenta bougainvillea',
      lighting: 'Warm soft morning coastal sunlight illuminating the vibrant colors of the quiet street and colonial architecture',
      colors: 'Vibrant mustard yellow, bright magenta bougainvillea, crisp white stucco trim, dark wooden shutters, clean street',
      searchQueries: ['French Quarter Pondicherry colonial yellow street colorful', 'Pondicherry White Town French villa bougainvillea cinematic'],
      prompt: 'Cinematic travel photograph of the French Quarter (White Town), Puducherry. Charming historic colonial street lined with iconic mustard-yellow villas, arched white-trimmed windows, cascading bright magenta bougainvillea flowers spilling over stone walls, quiet paved avenue under warm morning coastal light, photorealistic, European-Indian coastal elegance'
    },
    hero: {
      subject: 'Matrimandir Golden Dome Pavilion at Auroville',
      composition: 'Sweeping panoramic view of the golden disc-covered spherical dome of Matrimandir set amidst lush landscaped peace gardens and banyan trees',
      lighting: 'Golden afternoon sunlight glinting off hundreds of convex golden mirror discs covering the golden sphere',
      colors: 'Brilliant reflective gold, lush emerald garden lawns, deep green banyan canopy, clear cobalt blue sky',
      searchQueries: ['Matrimandir Auroville golden globe dome Puducherry landscape', 'Matrimandir Auroville golden sphere gardens panoramic'],
      prompt: 'Spectacular panoramic photograph of the Matrimandir at Auroville, Puducherry. Monumental golden spherical meditation dome clad in hundreds of shimmering golden discs, surrounded by pristine green amphitheater lawns and gardens with majestic banyan trees, brilliant afternoon sunshine, photorealistic, unique architectural and spiritual symbol'
    }
  }
};

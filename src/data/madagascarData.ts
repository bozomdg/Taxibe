export interface BusStopData {
  id: string;
  name: string;
  malagasyCall: string;
  distanceMeters: number; // Position along the 2400m loop/route
  waitingCount: number;
  landmark: string;
  gpsCoords: string;
  biomeNote: string;
}

export interface TaxibeLine {
  id: string;
  number: string;
  name: string;
  subtitle: string;
  bannerColor: string;
  bannerHex: string;
  fareAriary: number;
  difficulty: 'Urbain Dense' | 'Collines & Pavés' | 'Route Nationale RN7' | 'Longue Ligne & Voie Rapide';
  skyTopHex: string;
  skyHorizonHex: string;
  groundHex: string;
  roadHex: string;
  hasJacarandas: boolean;
  hasRicePaddies: boolean;
  hasLakeAnosy: boolean;
  hilliness: number;
  potholeDensity: number;
  trafficDensity: number;
  gpsCenter: string;
  description: string;
  stops: BusStopData[];
}

export interface TaxibeVehicleSpec {
  id: string;
  name: string;
  model: string;
  nickname: string;
  bodyHex: string;
  stripeHex: string;
  roofRackItems: boolean;
  maxSpeedKmh: number;
  acceleration: number;
  handling: number;
  suspension: number;
  capacity: number;
  windshieldMotto: string;
  description: string;
}

export interface GoogleMapsInspirationSpot {
  id: string;
  title: string;
  location: string;
  gps: string;
  altitude: string;
  googleMapsUrl: string;
  streetViewElements: string[];
  colorPalette: { name: string; hex: string }[];
  gameDesignUsage: string;
  osmTags: string[];
  biomeType: 'urban-arcades' | 'lake-jacaranda' | 'highland-terraces' | 'haute-ville-cobble';
}

export interface TechStackOption {
  id: string;
  title: string;
  badge: string;
  target: string;
  difficulty: string;
  engine: string;
  gisPipeline: string;
  modeling3D: string;
  audioStack: string;
  whyChoose: string;
  stepsToImportMadagascar: string[];
  pros: string[];
}

export const TAXIBE_LINES: TaxibeLine[] = [
  {
    id: 'ligne-119',
    number: '119',
    name: '67 Ha Nord ↔ Anosy ↔ Ankatso',
    subtitle: 'Des 67 Ha au campus d’Ankatso, via Ampefiloha, le Lac Anosy & Ambohijatovo',
    bannerColor: 'Rouge Coquelicot',
    bannerHex: '#E05A2B',
    fareAriary: 600,
    difficulty: 'Urbain Dense',
    skyTopHex: '#2563EB',
    skyHorizonHex: '#FDBA74',
    groundHex: '#9A3B26',
    roadHex: '#5A5956',
    hasJacarandas: true,
    hasRicePaddies: false,
    hasLakeAnosy: true,
    hilliness: 0.45,
    potholeDensity: 0.5,
    trafficDensity: 0.85,
    gpsCenter: '-18.9146° S, 47.5300° E',
    description:
      'Partez du quartier commerçant des 67 Ha, longez le Lac Anosy bordé de jacarandas en fleurs violettes, franchissez Ambohijatovo puis l’Ambanidia et grimpez jusqu’au campus universitaire d’Ankatso par les lacets d’Antsahabe.',
    stops: [
      {
        id: 'stop-67ha',
        name: '67 Ha Nord (Terminus)',
        malagasyCall: '67 Ha Nord e! Mijanona eto ny maro!',
        distanceMeters: 120,
        waitingCount: 8,
        landmark: 'Rond-point 67 Ha & Marché populaire',
        gpsCoords: '-18.902582, 47.511157',
        biomeNote: 'Quartier commerçant dense, gargotes Hotely et kiosques jaune/orange'
      },
      {
        id: 'stop-ampefiloha',
        name: 'Ampefiloha (RNM & Immeuble FIARO)',
        malagasyCall: 'Ampefiloha RNM e! Misy toerana malalaka!',
        distanceMeters: 1655,
        waitingCount: 6,
        landmark: 'Place d’Ampefiloha & grand immeuble FIARO',
        gpsCoords: '-18.913187, 47.517080',
        biomeNote: 'Bâtiments administratifs, RNM et carrefour très fréquenté'
      },
      {
        id: 'stop-anosy',
        name: 'Lac Anosy & Monument de l’Ange Noir',
        malagasyCall: 'Anosy Carlton e! Miala eto ve? 600 Ariary ny saran-dalana!',
        distanceMeters: 2572,
        waitingCount: 7,
        landmark: 'Lac Anosy en forme de cœur & Jacarandas violets',
        gpsCoords: '-18.916331, 47.519524',
        biomeNote: 'Allée de jacarandas mauves se reflétant dans le lac'
      },
      {
        id: 'stop-ambohijatovo',
        name: 'Ambohijatovo / Tunnel Ralaimongo',
        malagasyCall: 'Ambohijatovo! Mandrosoa any aoriana tompoko ô!',
        distanceMeters: 4223,
        waitingCount: 5,
        landmark: 'Tunnel Ralaimongo & escaliers en pierre',
        gpsCoords: '-18.911399, 47.528401',
        biomeNote: 'Falaise granitique et maisons Trano Gasy perchées'
      },
      {
        id: 'stop-ambanidia',
        name: 'Ambanidia (Paositra)',
        malagasyCall: 'Ambanidia Paositra e! Mandrosoa!',
        distanceMeters: 6754,
        waitingCount: 6,
        landmark: 'Bureau de poste d’Ambanidia & marché de quartier',
        gpsCoords: '-18.918831, 47.539220',
        biomeNote: 'Bord de route animé, ateliers et commerces de briques rouges'
      },
      {
        id: 'stop-antsahabe',
        name: 'Antsahabe',
        malagasyCall: 'Antsahabe! Manakaiky ny oniversite!',
        distanceMeters: 7332,
        waitingCount: 5,
        landmark: 'Lacets d’Antsahabe & vue sur la Haute-Ville',
        gpsCoords: '-18.920643, 47.542308',
        biomeNote: 'Ruelles en pente, villas et murets de pierre du flanc de colline'
      },
      {
        id: 'stop-ankatso',
        name: 'Campus Universitaire d’Ankatso',
        malagasyCall: 'Ankatso Oniversite e! Terminus, samia mitandrina ny entana!',
        distanceMeters: 11281,
        waitingCount: 9,
        landmark: 'Université d’Antananarivo (campus d’Ankatso)',
        gpsCoords: '-18.914594, 47.554800',
        biomeNote: 'Grand campus arboré, amphis et résidences étudiantes sur la crête'
      }
    ]
  },
  {
    id: 'ligne-194',
    number: '194',
    name: 'Haute-Ville Andohalo ↔ Ankatso',
    subtitle: 'Montées abruptes en pavés, Rova de Tana & Maisons Trano Gasy',
    bannerColor: 'Vert Ravinala',
    bannerHex: '#2E8B57',
    fareAriary: 600,
    difficulty: 'Collines & Pavés',
    skyTopHex: '#1E3A8A',
    skyHorizonHex: '#F97316',
    groundHex: '#8C321E',
    roadHex: '#5F5954',
    hasJacarandas: true,
    hasRicePaddies: false,
    hasLakeAnosy: false,
    hilliness: 1.0,
    potholeDensity: 0.75,
    trafficDensity: 0.65,
    gpsCenter: '-18.9203° S, 47.5324° E',
    description:
      'Défiez les côtes vertigineuses de la Haute-Ville sous l’ombre du Palais de la Reine (Rova Manjakamiadana). Gérez l’élan de votre Taxibe sur les pavés anciens tout en évitant les nids-de-poule (lavaka).',
    stops: [
      {
        id: 'stop-mahamasina',
        name: 'Stade Barea Mahamasina',
        malagasyCall: 'Mahamasina Stade e! Miakatra Andohalo izao!',
        distanceMeters: 280,
        waitingCount: 6,
        landmark: 'Grand Stade Barea & Marché du Jeudi',
        gpsCoords: '-18.9195, 47.5252',
        biomeNote: 'Plaine au pied de la colline sacrée d’Analamanga'
      },
      {
        id: 'stop-andohalo',
        name: 'Cathédrale d’Andohalo & Haute-Ville',
        malagasyCall: 'Andohalo Rova! Tazony mafy fa miakatra be ny lalana!',
        distanceMeters: 920,
        waitingCount: 5,
        landmark: 'Cathédrale sur falaise & Panorama 360°',
        gpsCoords: '-18.9211, 47.5318',
        biomeNote: 'Architecture royale et maisons en briques à varangues sculptées'
      },
      {
        id: 'stop-ambanidia',
        name: 'Faliarivo Ambanidia',
        malagasyCall: 'Ambanidia Faliarivo! Mijanona eo anoloana Ra-Chauffeur!',
        distanceMeters: 1480,
        waitingCount: 6,
        landmark: 'Virages en épingle et ruelles en escaliers',
        gpsCoords: '-18.9182, 47.5376',
        biomeNote: 'Collines de latérite rouge vif et toits en tuiles d’argile'
      },
      {
        id: 'stop-ankatso',
        name: 'Université d’Ankatso Terminus',
        malagasyCall: 'Ankatso Oniversite! Mpianatra rehetra mivoaka amin’izay!',
        distanceMeters: 2020,
        waitingCount: 9,
        landmark: 'Campus Universitaire d’Antananarivo',
        gpsCoords: '-18.9158, 47.5529',
        biomeNote: 'Colline estudiantine avec vue sur les rizières de l’Ikopa'
      }
    ]
  },
  {
    id: 'ligne-d',
    number: 'D',
    name: 'Soarano ↔ Talatamaty ↔ Aéroport d’Ivato',
    subtitle: 'La plus longue ligne : 18 km, des embouteillages d’Andraharo à la voie rapide dans les rizières',
    bannerColor: 'Bleu Aéroport',
    bannerHex: '#2563EB',
    fareAriary: 1000,
    difficulty: 'Longue Ligne & Voie Rapide',
    skyTopHex: '#2563EB',
    skyHorizonHex: '#FCD9A8',
    groundHex: '#9A3B26',
    roadHex: '#57575A',
    hasJacarandas: false,
    hasRicePaddies: true,
    hasLakeAnosy: false,
    hilliness: 0.35,
    potholeDensity: 0.45,
    trafficDensity: 0.65,
    gpsCenter: '-18.8506° S, 47.5000° E',
    description:
      'Quittez la gare de Soarano, traversez Antanimena et Andraharo, montez à Antanety, passez Ambohibao et Talatamaty, puis filez sur la voie rapide au milieu des rizières jusqu’à l’aéroport d’Ivato. 18 km : billet plus cher, mais trois contrôles de police, des zébus sur la route et du gasoil à prévoir.',
    stops: [
      {
        id: 'stop-soarano',
        name: 'Soarano (Terminus)',
        malagasyCall: 'Ivato e! Ivato seranam-piaramanidina! Mbola misy toerana!',
        distanceMeters: 0,
        waitingCount: 8,
        landmark: 'Gare de Soarano',
        gpsCoords: '-18.901958, 47.5222',
        biomeNote: 'Ville basse, au bout de l’avenue de l’Indépendance'
      },
      {
        id: 'stop-antanimena',
        name: 'Antanimena',
        malagasyCall: 'Antanimena e! Mandrosoa any aoriana tompoko ô!',
        distanceMeters: 999,
        waitingCount: 6,
        landmark: 'Carrefour d’Antanimena',
        gpsCoords: '-18.894567, 47.521809',
        biomeNote: 'Bureaux, commerces et rues serrées'
      },
      {
        id: 'stop-andraharo',
        name: 'Andraharo (Zone industrielle)',
        malagasyCall: 'Andraharo e! Misy miala eto ve?',
        distanceMeters: 2958,
        waitingCount: 7,
        landmark: 'Usines et entrepôts d’Andraharo',
        gpsCoords: '-18.886182, 47.510174',
        biomeNote: 'Longue ligne droite très chargée'
      },
      {
        id: 'stop-antanety',
        name: 'Antanety',
        malagasyCall: 'Antanety! Tazony mafy fa miakatra ny lalana!',
        distanceMeters: 4857,
        waitingCount: 5,
        landmark: 'Début de la montée d’Antanety',
        gpsCoords: '-18.873058, 47.499339',
        biomeNote: 'La route grimpe de 20 m vers Ambohimanandray'
      },
      {
        id: 'stop-avaratetezana',
        name: 'Avaratetezana',
        malagasyCall: 'Avaratetezana! Misy toerana malalaka!',
        distanceMeters: 6932,
        waitingCount: 5,
        landmark: 'Bas de la descente',
        gpsCoords: '-18.863096, 47.48556',
        biomeNote: 'Creux entre deux collines'
      },
      {
        id: 'stop-ambohibao',
        name: 'Ambohibao',
        malagasyCall: 'Ambohibao e! Mijanona eto ny maro!',
        distanceMeters: 8896,
        waitingCount: 7,
        landmark: 'Carrefour d’Ambohibao',
        gpsCoords: '-18.848328, 47.47751',
        biomeNote: 'Banlieue nord, villas et marchands de bord de route'
      },
      {
        id: 'stop-talatamaty',
        name: 'Talatamaty',
        malagasyCall: 'Talatamaty! Mandrosoa, mbola misy toerana!',
        distanceMeters: 10814,
        waitingCount: 7,
        landmark: 'Carrefour de Talatamaty',
        gpsCoords: '-18.840297, 47.461768',
        biomeNote: 'Dernier grand quartier avant la plaine'
      },
      {
        id: 'stop-mandriambero',
        name: 'Mandriambero (Voie rapide)',
        malagasyCall: 'Mandriambero! Hiditra ny lalam-be mankany Ivato isika izao!',
        distanceMeters: 12901,
        waitingCount: 5,
        landmark: 'Entrée de la voie rapide d’Ivato',
        gpsCoords: '-18.828525, 47.451089',
        biomeNote: 'La ville s’arrête, les rizières commencent'
      },
      {
        id: 'stop-soamanandray',
        name: 'Soamanandray',
        malagasyCall: 'Soamanandray! Misy miala eto amin’ny tanimbary ve?',
        distanceMeters: 15089,
        waitingCount: 3,
        landmark: 'Arrêt au milieu des rizières',
        gpsCoords: '-18.81218, 47.462454',
        biomeNote: 'Plaine ouverte, zébus et paysans au travail'
      },
      {
        id: 'stop-ivato',
        name: 'Aéroport d’Ivato (Terminus)',
        malagasyCall: 'Ivato seranam-piaramanidina! Terminus, aza adino ny entana!',
        distanceMeters: 17882,
        waitingCount: 9,
        landmark: 'Aérogare internationale d’Ivato',
        gpsCoords: '-18.799256, 47.478276',
        biomeNote: 'Aérogare, tour de contrôle et avions sur le tarmac'
      }
    ]
  },
  {
    id: 'kofmad-rn7',
    number: 'RN7',
    name: 'KOFMAD : Tana ↔ Ambatolampy ↔ Antsirabe',
    subtitle: 'Hauts Plateaux, Rizières en Terrasses, Terre Rouge & Zébus',
    bannerColor: 'Jaune Or Taxi-Brousse',
    bannerHex: '#F4A236',
    fareAriary: 1000,
    difficulty: 'Route Nationale RN7',
    skyTopHex: '#1D4ED8',
    skyHorizonHex: '#FDE047',
    groundHex: '#A83820',
    roadHex: '#565350',
    hasJacarandas: false,
    hasRicePaddies: true,
    hasLakeAnosy: false,
    hilliness: 0.78,
    potholeDensity: 0.85,
    trafficDensity: 0.55,
    gpsCenter: '-19.3833° S, 47.4167° E',
    description:
      'Sortez de la capitale sur la mythique Route Nationale 7 ! Paysages inspirés de Google Street View entre Iavoloha, Behenjy et Antsirabe : rizières en gradins vert émeraude, collines de latérite rouge, fabrication de marmites à Ambatolampy et camions brousse.',
    stops: [
      {
        id: 'stop-fasan-karana',
        name: 'Gare Routière Fasan’ny Karana (Sortie Sud)',
        malagasyCall: 'RN7 Behenjy - Ambatolampy - Antsirabe! Mbola misy toerana roa!',
        distanceMeters: 260,
        waitingCount: 7,
        landmark: 'Pont de l’Ikopa & Briqueteries artisanales',
        gpsCoords: '-18.9482, 47.5290',
        biomeNote: 'Fours à briques fumants le long du fleuve Ikopa et rizières'
      },
      {
        id: 'stop-behenjy',
        name: 'Behenjy (Capitale du Foie Gras & Rizières)',
        malagasyCall: 'Behenjy e! Mividy menakely sy koba mafana!',
        distanceMeters: 860,
        waitingCount: 6,
        landmark: 'Rizières en terrasses & Vendeurs de Koba',
        gpsCoords: '-19.2089, 47.4847',
        biomeNote: 'Vallées encaissées avec rizières en escalier et eucalyptus'
      },
      {
        id: 'stop-ambatolampy',
        name: 'Ambatolampy (Pied du Massif de l’Ankaratra)',
        malagasyCall: 'Ambatolampy! Kokoty vilany vy sy mofo gasy mafana e!',
        distanceMeters: 1460,
        waitingCount: 7,
        landmark: 'Ateliers de fonderie d’aluminium & Pins',
        gpsCoords: '-19.3833, 47.4167',
        biomeNote: 'Hauts plateaux volcaniques, terre ocre et forêts de pins'
      },
      {
        id: 'stop-antsirabe',
        name: 'Antsirabe Gare (Ville d’Eau & Pousse-Pousse)',
        malagasyCall: 'Antsirabe Terminus! Tonga soa aman-tsara daholo e!',
        distanceMeters: 2040,
        waitingCount: 8,
        landmark: 'Grande Avenue d’Antsirabe & Pousse-Pousse colorés',
        gpsCoords: '-19.8659, 47.0333',
        biomeNote: 'Large avenue bordée de chênes et thermes de Ranomafana'
      }
    ]
  }
];

export const TAXIBE_VEHICLES: TaxibeVehicleSpec[] = [
  {
    id: 'sprinter-312d',
    name: 'Mercedes Sprinter 312D',
    model: 'Sprinter Phase 1 "Manga sy Fotsy"',
    nickname: 'Ny Mpanjakan’Analakely',
    bodyHex: '#F4F2EC',
    stripeHex: '#1D7EC2',
    roofRackItems: true,
    maxSpeedKmh: 92,
    acceleration: 1.0,
    handling: 0.92,
    suspension: 0.88,
    capacity: 18,
    windshieldMotto: '« JESOA NO MPAMONJY »',
    description:
      'Le grand classique des lignes 119 et 147 à Antananarivo. Robuste, grande capacité (18 places avec strapontins dans l’allée) et moteur 5 cylindres turbo-diesel sonore.'
  },
  {
    id: 'mazda-bongo',
    name: 'Mazda Bongo E2200',
    model: 'Minibus Cab-Over "67Ha Express"',
    nickname: 'Tselatra Gasy',
    bodyHex: '#FAF6F0',
    stripeHex: '#2E8B57',
    roofRackItems: false,
    maxSpeedKmh: 86,
    acceleration: 1.18,
    handling: 1.15,
    suspension: 0.82,
    capacity: 15,
    windshieldMotto: '« TSY KIVY FA Miasa »',
    description:
      'Compact et ultra-maniable pour se faufiler entre les Renault 4L et les nids-de-poule d’Ambanidia. Rayon de braquage idéal pour les ruelles étroites.'
  },
  {
    id: 'mercedes-307d',
    name: 'Mercedes-Benz 307D / 407D',
    model: 'Fourgon Légendaire "KOFMAD"',
    nickname: 'Omby Mazoto',
    bodyHex: '#EFE2C8',
    stripeHex: '#F4A236',
    roofRackItems: true,
    maxSpeedKmh: 80,
    acceleration: 0.88,
    handling: 0.85,
    suspension: 1.2,
    capacity: 22,
    windshieldMotto: '« NY FAHARETANA NOela »',
    description:
      'L’indestructible 307D à carrosserie carrée, équipé d’une galerie de toit chargée de sacs de riz, matelas et paniers de volailles. Amortisseurs renforcés pour les lavaka !'
  }
];

export const GOOGLE_MAPS_INSPIRATION_ATLAS: GoogleMapsInspirationSpot[] = [
  {
    id: 'spot-analakely',
    title: '1. Avenue de l’Indépendance & Escaliers d’Analakely',
    location: 'Centre-ville d’Antananarivo',
    gps: '-18.9070° S, 47.5255° E',
    altitude: '1 265 m',
    googleMapsUrl: 'https://www.google.com/maps/@-18.9070,47.5255,17z',
    streetViewElements: [
      'Arcades coloniales en brique rouge-ocre à deux étages le long du boulevard',
      'Pavillons du marché d’Analakely aux toits en pagode et parasols multicolores',
      'Taxis urbains historiques : Citroën 2CV et Renault 4L peints en beige crème',
      'Escaliers monumentaux grimpant vers Ambondrona sur les flancs de la colline',
      'Bandeaux peints sur les flancs des Taxibe (rouge, vert ou jaune selon la coopérative)'
    ],
    colorPalette: [
      { name: 'Brique Analakely', hex: '#B84A2C' },
      { name: 'Crème 2CV / Taxibe', hex: '#F3EAD8' },
      { name: 'Pavé Granit Gris', hex: '#4B4E58' },
      { name: 'Vert Ravinala', hex: '#2E8B57' }
    ],
    gameDesignUsage:
      'Hub central du jeu : double voie séparée par un terre-plein fleuri, arrêts bondés où le receveur doit charger les passagers en moins de 10 secondes avant que la Police Municipale ne siffle.',
    osmTags: ['highway=primary', 'surface=asphalt', 'building:material=brick', 'arcade=yes'],
    biomeType: 'urban-arcades'
  },
  {
    id: 'spot-lac-anosy',
    title: '2. Lac Anosy & Allée des Jacarandas en Fleurs',
    location: 'Anosy, Antananarivo (Octobre - Novembre)',
    gps: '-18.9154° S, 47.5198° E',
    altitude: '1 252 m',
    googleMapsUrl: 'https://www.google.com/maps/@-18.9154,47.5198,16z',
    streetViewElements: [
      'Lac artificiel en forme de cœur avec l’îlot central et le Monument aux Morts (Ange Noir)',
      'Rangées de Jacarandas géants aux fleurs violettes/mauves tapissant le bitume',
      'Vue en contre-plongée sur la colline d’Analamanga et le Palais de la Reine (Rova)',
      'Hôtel Carlton en brique et ministères entourant le rond-point très fréquenté'
    ],
    colorPalette: [
      { name: 'Violet Jacaranda', hex: '#8A5CF5' },
      { name: 'Reflet Lac Anosy', hex: '#2B5B84' },
      { name: 'Terre Cuite Colline', hex: '#C85232' },
      { name: 'Soleil Hautes-Terres', hex: '#F4A236' }
    ],
    gameDesignUsage:
      'Zone carte-postale iconique : particules de pétales violets qui volent au passage du Taxibe à pleine vitesse, reflets de la colline du Rova dans l’eau.',
    osmTags: ['natural=water', 'genus=Jacaranda', 'junction=roundabout', 'historic=monument'],
    biomeType: 'lake-jacaranda'
  },
  {
    id: 'spot-haute-ville',
    title: '3. Haute-Ville Andohalo & Architecture Trano Gasy',
    location: 'Colline d’Analamanga / Ambohipotsy',
    gps: '-18.9211° S, 47.5318° E',
    altitude: '1 430 m',
    googleMapsUrl: 'https://www.google.com/maps/@-18.9211,47.5318,17z',
    streetViewElements: [
      'Routes étroites en pavés de granit taillés à la main, pentes de 12% à 18%',
      'Maisons traditionnelles Merina (Trano Gasy) étroites et hautes à piliers en brique et varangues en bois ajouré',
      'Murs de soutènement en pierre sèche et bougainvilliers débordant sur la chaussée',
      'Vues plongeantes vertigineuses sur la plaine de Mahamasina et les rizières au loin'
    ],
    colorPalette: [
      { name: 'Latérite Rouge', hex: '#9E331E' },
      { name: 'Tuile d’Argile', hex: '#7A2E22' },
      { name: 'Varangue Bois Blanc', hex: '#FAF6F0' },
      { name: 'Granit Bleu-Gris', hex: '#525866' }
    ],
    gameDesignUsage:
      'Épreuve de conduite technique : gestion de l’embrayage/boîte de vitesse en côte, croisement millimétré avec un autre Taxibe dans un virage aveugle pavé.',
    osmTags: ['highway=residential', 'surface=sett', 'incline=15%', 'building=traditional_malagasy'],
    biomeType: 'haute-ville-cobble'
  },
  {
    id: 'spot-rn7-riziere',
    title: '4. Route Nationale 7 : Rizières en Terrasses & Tany Mena',
    location: 'Axe Behenjy - Ambatolampy - Antsirabe',
    gps: '-19.2089° S, 47.4847° E',
    altitude: '1 540 m',
    googleMapsUrl: 'https://www.google.com/maps/@-19.2089,47.4847,15z',
    streetViewElements: [
      'Contraste saisissant entre le vert fluo des jeunes pousses de riz et le rouge sang des collines érodées (lavaka géants)',
      'Fours à briques artisanaux fumants au bord des rizières et charrettes tirées par des zébus',
      'Gargotes de bord de route ("Hotely Gasy") et vendeurs de Koba, Menakely et paniers en raphia',
      'Virages sinueux à flanc de colline avec bornes kilométriques RN7 rouges et blanches'
    ],
    colorPalette: [
      { name: 'Rizière Émeraude', hex: '#34A853' },
      { name: 'Tany Mena (Terre Rouge)', hex: '#B9381E' },
      { name: 'Paille & Raphia', hex: '#EAB308' },
      { name: 'Bitume RN7', hex: '#272932' }
    ],
    gameDesignUsage:
      'Course longue distance interurbaine : dépassements risqués de camions lents, évitement de zébus traversant la route et gestion de la suspension chargée de sacs de riz.',
    osmTags: ['ref=RN 7', 'landuse=farmland', 'crop=rice', 'natural=erosion_gully'],
    biomeType: 'highland-terraces'
  }
];

export const TECH_STACK_RECOMMENDATIONS: TechStackOption[] = [
  {
    id: 'stack-web-threejs',
    title: 'Option 1 : Stack Web 3D Instantanée (Utilisée dans ce prototype)',
    badge: 'Jouable immédiatement dans le navigateur',
    target: 'Navigateur Web PC & Mobile (PWA sans téléchargement lourd)',
    difficulty: 'Intermédiaire — Idéal pour prototyper & partager vite à Madagascar',
    engine: 'React 19 + TypeScript + Three.js (WebGL 2.0) + Rapier3D Physics',
    gisPipeline: 'OpenStreetMap Overpass API (tracé des routes) + Mapbox Terrain-RGB (relief de Tana)',
    modeling3D: 'Blender 4.2 (Export glTF / GLB compressé Draco < 5 Mo)',
    audioStack: 'Web Audio API (Synthèse moteur diesel + Samples voix Receveur en .ogg)',
    whyChoose:
      'À Madagascar, la connexion data mobile (Telma / Orange / Airtel) est souvent limitée. Un jeu WebGL léger (< 10 Mo) ou PWA qui se lance sur n’importe quel smartphone ou PC sans installer 4 Go sur Steam garantit une viralité maximale !',
    stepsToImportMadagascar: [
      '1. Extraire les routes d’Antananarivo (Analakely, Anosy, RN7) via Overpass Turbo en GeoJSON.',
      '2. Convertir les coordonnées GPS (lat/lon) en splines 3D (THREE.CatmullRomCurve3).',
      '3. Générer le maillage des collines à partir d’une heightmap SRTM 30m de Madagascar.',
      '4. Instancier par lots (THREE.InstancedMesh) les maisons Trano Gasy, jacarandas et rizières pour maintenir 60 FPS.'
    ],
    pros: [
      'Zéro installation : partageable par un simple lien sur Facebook Madagascar',
      'Code TypeScript modulaire : UI HUD en React + Tailwind CSS ultra-propre',
      'Compatible manette, clavier (ZQSD/Flèches) et boutons tactiles mobile'
    ]
  },
  {
    id: 'stack-godot-indie',
    title: 'Option 2 : Stack Indie Native PC & Android (La plus recommandée)',
    badge: 'Meilleur rapport Performance / Poids APK',
    target: 'Android (.APK léger) + PC Windows/Linux (Steam / Itch.io)',
    difficulty: 'Accessible & Open-Source — Tourne même sur PC modeste',
    engine: 'Godot Engine 4.3 / 4.4 (GDScript ou C#) avec VehicleBody3D',
    gisPipeline: 'Blender + Addon gratuit BlenderGIS (Import direct Google Maps Satellite + SRTM DEM + OSM)',
    modeling3D: 'Blender 4.2 + Material Maker (textures procédurales de latérite rouge, pavés et briques)',
    audioStack: 'Godot AudioStreamPolyphonic + FMOD Studio (klaxon, sifflet receveur, radio Gasigasy)',
    whyChoose:
      'Godot 4 intègre nativement le nœud physique `VehicleBody3D` et `VehicleWheel3D` (parfait pour régler la suspension souple d’un Mercedes Sprinter chargé !). Avec BlenderGIS, vous pouvez littéralement découper un carré de 5 km × 5 km autour d’Analakely et du Lac Anosy en 3 clics.',
    stepsToImportMadagascar: [
      '1. Dans Blender, installer l’addon gratuit "BlenderGIS".',
      '2. Faire GIS > Web Geodata > BaseMap (Google Satellite) et zoomer sur Antananarivo (-18.91, 47.52).',
      '3. Appeler GIS > Get Elevation (SRTM) pour obtenir le vrai relief de la Haute-Ville (Rova) et d’Anosy.',
      '4. Importer les bâtiments et routes OSM 3D, appliquer une palette stylisée "Terre Cuite & Jacaranda" puis exporter en .GLB vers Godot 4.'
    ],
    pros: [
      'Physique de suspension de bus réaliste (roulis dans les virages et rebonds dans les lavaka)',
      'Export Android .APK très léger (< 80 Mo), crucial pour les joueurs malgaches sur mobile',
      '100% gratuit et sans royalties'
    ]
  },
  {
    id: 'stack-unreal-cesium',
    title: 'Option 3 : Stack Photoréaliste Google Maps 3D (AAA / Simulateur)',
    badge: 'Fidélité Géographique 1:1',
    target: 'PC Gamer (Steam) — Simulation poussée type Euro Truck Simulator',
    difficulty: 'Avancé — Nécessite un GPU dédié (RTX / RX)',
    engine: 'Unreal Engine 5.4 / 5.5 (Lumen + Nanite + Chaos Vehicles)',
    gisPipeline: 'Cesium for Unreal + Google Maps Platform Photorealistic 3D Tiles API',
    modeling3D: 'Blender + Quixel Megascans (végétation tropicale, roches granitiques, boue rouge)',
    audioStack: 'MetaSounds Unreal Engine 5 (simulation acoustique du moteur diesel OM602 Mercedes)',
    whyChoose:
      'Si votre objectif est de rouler dans une réplique à l’échelle 1:1 de tout Madagascar (les 1 000 km de la RN7 de Tana jusqu’à Tuléar) en utilisant directement le globe 3D de Google Maps.',
    stepsToImportMadagascar: [
      '1. Installer le plugin gratuit "Cesium for Unreal" dans Unreal Engine 5.',
      '2. Connecter une clé API Google Maps Platform (Map Tiles API) ou Bing Maps Aerial + Cesium World Terrain.',
      '3. Placer le composant CesiumGeoreference aux coordonnées d’Analakely (-18.9082, 47.5256, altitude 1265m).',
      '4. Utiliser le système Landscape Splines d’UE5 par-dessus le terrain Google pour lisser les routes et ajouter les nids-de-poule.'
    ],
    pros: [
      'Tout Madagascar est automatiquement généré avec les vraies montagnes et vallées',
      'Éclairage atmosphérique Lumen sublime au coucher du soleil sur les rizières',
      'Physique Chaos Vehicle ultra-détaillée (boîte manuelle 5 rapports, usure des pneus)'
    ]
  }
];

export const GAMEPLAY_IDEAS_MALAGASY = [
  {
    title: 'Le Duo Chauffeur + Receveur ("Mpamily sy Mpanampy")',
    icon: 'users',
    description:
      'Le cœur d’un vrai jeu de Taxibe ! Le joueur conduit tout en gérant le Receveur qui crie la destination à la porte coulissante ("Analakely Anosy e!"). Il faut taper deux fois sur la carrosserie ("Kapoka roa : Mandeha!") pour redémarrer dès que le passager a un pied dedans.'
  },
  {
    title: 'Mécanique de Surcharge & "Seza Afovoany" (Strapontins)',
    icon: 'layers',
    description:
      'Plus vous prenez de passagers (en dépliant les petits bancs en bois au milieu de l’allée), plus vous gagnez d’Ariary pour payer le "Versement" du soir au propriétaire... mais plus le Taxibe devient lourd en montée à Andohalo et attire l’attention de la Police !'
  },
  {
    title: 'Les Défis de la Route Malgache : Lavaka, 2CV & Zébus',
    icon: 'alert',
    description:
      'Les routes inspirées de Google Street View combinent pavés glissants sous la pluie tropicale, nids-de-poule profonds ("lavaka") qui cassent les lames de ressort si on les prend trop vite, pousse-pousse, charrettes à zébus et embouteillages monstres à Anosy.'
  },
  {
    title: 'Économie en Ariary : Versement, Gasoil & Tuning Gasy',
    icon: 'coins',
    description:
      'Chaque course rapporte 600 Ar par passager. En fin de journée, payez le plein à la station Jovenna/Total et le versement patronal.Avec le surplus ("Sisa"), débloquez des enjoliveurs chromés, une galerie de toit, des rideaux à franges et des autocollants bibliques ou proverbes malgaches ("Tsy misy mafy tsy laitran’ny zoto").'
  }
];
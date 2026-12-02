/**
 * Feedback, Ratings v2, and Dev Note configuration.
 * Edit this file to update cards, progress, and copy without touching React components.
 */

export const FEEDBACK_COLUMNS = [
  { id: 'shipped', label: 'SHIPPED', description: 'Done & live in production' },
  { id: 'working', label: 'WORKING ON', description: 'Actively in progress' },
];

export const FEEDBACK_ITEMS = [
  // ── WORKING ON ──
  {
    id: 'fb-10',
    status: 'working',
    title: 'New Features & Gameplay Modes',
    note: 'Actively building brand new features and enhancements based on community ideas.',
    tag: 'ROADMAP',
    detail: 'Currently working on new auction formats, custom league settings, and advanced post-auction tactical tools requested by users.',
  },

  // ── SHIPPED ──
  // replace with real fixes
  {
    id: 'fb-11',
    status: 'shipped',
    title: 'Official IPL Player Trading (Solo Mode)',
    note: 'Pre- & post-auction All-Cash and Player-Swap trades with AI GMs.',
    tag: 'TRADING',
    detail: 'Trade players before or after Solo auctions with real salary-cap, squad, and overseas quota validation. AI GMs evaluate career stats, role needs, and purse impact with human-like negotiation responses and trade-back protection.',
  },
  {
    id: 'fb-9',
    status: 'shipped',
    title: 'AI Squad Ratings & Scout Winner (0–100)',
    note: 'Deep full-squad evaluation and AI Scout Winner badge powered by Groq LLM.',
    tag: 'AI SCOUT',
    detail: 'Evaluates playing XI balance, death bowling, and bench depth tailored to each game mode (Mega, 11-Classic, 5-Sprint). Includes host-only generation controls, 60s room cooldown anti-spam protection, and edge D1 caching.',
  },
  {
    id: 'fb-5',
    status: 'shipped',
    title: 'Pass button: Solo vs. Bots & Cloud Multiplayer',
    note: 'Instant pass in Solo vs. Bots, and unanimous consensus pass in Cloud Multiplayer rooms.',
    tag: 'AUCTION FLOW',
    detail: 'Fast-pass unwanted lots directly to bots or skip celebrations early. In multiplayer cloud auctions, passing requires consent from all human managers (including the highest bidder) to ensure 100% fair play.',
  },
  {
    id: 'fb-8',
    status: 'shipped',
    title: '100% Local Solo vs. Bots (No Server Needed)',
    note: 'Run full solo auctions locally in your browser with zero server connection or RTDB quota usage.',
    tag: 'OFFLINE SOLO',
    detail: 'Solo vs 9 AI bots runs entirely on your device with offline state persistence, zero Firebase RTDB socket usage, and instant local simulation.',
  },
];

export const RATINGS_V2_CONFIG = {
  // Edit this progress percentage (0 - 100)
  progress: 100,
  title: 'Ratings v2 live',
  prompt: 'Think a player is rated wrong?',
  buttonText: 'Suggest a rating',
  beforeAfter: [
    {
      id: 'p1',
      name: 'Jasprit Bumrah',
      role: 'Pace Spearhead',
      oldRating: 82,
      newRating: 94,
    },
    {
      id: 'p2',
      name: 'Suryakumar Yadav',
      role: 'Batsman',
      oldRating: 81,
      newRating: 88,
    },
  ],
};

export const DEV_NOTE_CONFIG = {
  name: 'Shaurya',
  role: 'Creator & Developer',
  avatarUrl: 'https://github.com/Shaurya01836.png',
  heading: 'NOTE FROM THE DEV',
  copy: "Hey, I'm Shaurya, a B.Tech student building CrickAuction between classes. We've upgraded to paid servers and services to keep auctions fast and reliable - and the ads you see help cover those hosting bills so the game stays 100% free for everyone. I read every piece of feedback and keep improving things one by one. Thanks for playing!",
  chips: [
    'Ad-supported servers',
    'Solo dev',
    '100% free to play',
  ],
  feedbackBtnText: 'Send feedback',
};

export const SKIP_EXPLAINER_CONFIG = {
  title: "Why There's No Skip Button",
  tagline: "Admin could skip key players and rig the auction. Here's what would happen:",
  honestLine: 'Thinking about: vote-to-skip by majority of franchise owners. Want it? Tell me.',
  feedbackBtnText: 'Vote for Vote-to-Skip',
};


/**
 * Feedback, Ratings v2, and Dev Note configuration.
 * Edit this file to update cards, progress, and copy without touching React components.
 */

export const FEEDBACK_COLUMNS = [
  { id: 'shipped', label: 'SHIPPED', description: 'Done & live in production' },
  { id: 'working', label: 'WORKING ON', description: 'Actively in progress' },
  { id: 'heard', label: 'HEARD', description: 'Raw complaints & suggestions' },
];

export const FEEDBACK_ITEMS = [
  // ── HEARD ──
  {
    id: 'fb-1',
    status: 'heard',
    title: 'Server lag during busy auctions',
    note: 'When 8+ managers bid simultaneously, countdowns occasionally desync.',
    tag: 'INFRA',
    detail: 'Investigating WebSocket connection drops and free-tier socket exhaustion limits during peak tournament hours.',
  },

  // ── WORKING ON ──
  {
    id: 'fb-10',
    status: 'working',
    title: 'New Features & Gameplay Modes',
    note: 'Actively building brand new features and enhancements based on community ideas.',
    tag: 'ROADMAP',
    detail: 'Currently working on new auction formats, custom league settings, and advanced post-auction tactical tools requested by users.',
  },
  {
    id: 'fb-4',
    status: 'working',
    title: 'Server performance on a student budget',
    note: 'Optimizing Supabase egress and multi-server failover so free tiers don’t choke.',
    tag: 'SCALE',
    detail: 'Migrating lobby listings to cached edge snapshots and deduplicating real-time database socket subscriptions.',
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
  progress: 40,
  title: 'Ratings v2 in progress',
  prompt: 'Think a player is rated wrong?',
  buttonText: 'Suggest a rating',
  // Placeholder before/after player comparisons (replace with real updates as needed)
  beforeAfter: [
    {
      id: 'p1',
      name: 'Rinku Singh',
      role: 'Finisher',
      oldRating: 84,
      newRating: 88,
    },
    {
      id: 'p2',
      name: 'Mayank Yadav',
      role: 'Fast Bowler',
      oldRating: 78,
      newRating: 85,
    },
  ],
};

export const DEV_NOTE_CONFIG = {
  name: 'Shaurya',
  role: 'Creator & Developer',
  avatarUrl: 'https://github.com/Shaurya01836.png',
  heading: 'NOTE FROM THE DEV',
  copy: "Hey, I'm Shaurya, a B.Tech student building CrickAuction between classes. It runs on a student budget (free tiers), so yes, sometimes it lags. I read every piece of feedback, even the angry ones, and I'm fixing things one by one. Thanks for sticking around.",
  chips: [
    'Free-tier hosting',
    'Solo dev',
    'Community feedback',
  ],
  feedbackBtnText: 'Send feedback',
};

export const SKIP_EXPLAINER_CONFIG = {
  title: "Why There's No Skip Button",
  tagline: "Admin could skip key players and rig the auction. Here's what would happen:",
  honestLine: 'Thinking about: vote-to-skip by majority of franchise owners. Want it? Tell me.',
  feedbackBtnText: 'Vote for Vote-to-Skip',
};


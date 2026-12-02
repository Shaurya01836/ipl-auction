import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Check, ChevronRight, Crown, Flame, Home, Lock, Medal, Trophy } from 'lucide-react';
import PageBackground from '../components/PageBackground';
import { useAuth } from '../contexts/AuthContext';
import { fetchUserHistory } from '../lib/directoryApi';
import { buildUserProfileStats, LEAGUE_TIERS } from '../lib/profileStats';
import { findTeamById } from '../data/teams';
import useDocumentTitle from '../hooks/useDocumentTitle';

const MODE_LABELS = {
  mega: 'Mega Auction',
  mini: 'Mini Auction',
  sprint11: 'Playing 11',
  sprint5: 'Fab 5',
  hundred: 'The Hundred',
};

const TIER_VISUALS = {
  Rookie: { start: '#2dd4bf', mid: '#38bdf8', end: '#3b82f6', accent: '#fde047', bg: 'rgba(56,189,248,0.20)', chevrons: 1 },
  Contender: { start: '#22d3ee', mid: '#3b82f6', end: '#818cf8', accent: '#67e8f9', bg: 'rgba(59,130,246,0.22)', chevrons: 2 },
  Tactician: { start: '#34d399', mid: '#a3e635', end: '#14b8a6', accent: '#fde047', bg: 'rgba(52,211,153,0.22)', chevrons: 3 },
  'Franchise Pro': { start: '#a855f7', mid: '#ec4899', end: '#f43f5e', accent: '#fde047', bg: 'rgba(236,72,153,0.22)', chevrons: 3, crown: true },
  'Hall of Fame': { start: '#fde047', mid: '#f59e0b', end: '#ef4444', accent: '#fef08a', bg: 'rgba(245,158,11,0.24)', chevrons: 3, crown: true, laurels: true },
};

function TierCrestSvg({ tierName = 'Rookie', className = 'w-12 h-12' }) {
  const v = TIER_VISUALS[tierName] || TIER_VISUALS.Rookie;
  const gradId = `tierGrad-${tierName.replace(/\s+/g, '')}`;
  const fillId = `tierFill-${tierName.replace(/\s+/g, '')}`;
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="10" y1="6" x2="54" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={v.start} />
          <stop offset="52%" stopColor={v.mid} />
          <stop offset="100%" stopColor={v.end} />
        </linearGradient>
        <linearGradient id={fillId} x1="12" y1="6" x2="52" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={v.start} stopOpacity="0.30" />
          <stop offset="100%" stopColor={v.end} stopOpacity="0.14" />
        </linearGradient>
      </defs>
      {/* Outer shield */}
      <path
        d="M32 5L53 14V31C53 44.5 43.8 54.2 32 59C20.2 54.2 11 44.5 11 31V14L32 5Z"
        fill={`url(#${fillId})`}
        stroke={`url(#${gradId})`}
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      {/* Inner facet */}
      <path
        d="M32 10.5L48 17.5V30.8C48 41.3 40.9 49.1 32 53.2C23.1 49.1 16 41.3 16 30.8V17.5L32 10.5Z"
        stroke={`url(#${gradId})`}
        strokeOpacity="0.45"
        strokeWidth="1.1"
      />
      {/* Optional laurels for Hall of Fame */}
      {v.laurels && (
        <path
          d="M19 37C17 31 18 24 22 20M45 37C47 31 46 24 42 20"
          stroke={v.accent}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeDasharray="2 3"
        />
      )}
      {/* Crown or Star */}
      {v.crown ? (
        <path
          d="M22 28L25 20L32 25L39 20L42 28H22Z"
          fill={v.accent}
          stroke={`url(#${gradId})`}
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M32 17L34.4 22.2L40 22.9L35.9 26.8L37 32.4L32 29.6L27 32.4L28.1 26.8L24 22.9L29.6 22.2L32 17Z"
          fill={v.accent}
          stroke={`url(#${gradId})`}
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
      )}
      {/* Rank Chevrons */}
      {Array.from({ length: v.chevrons }).map((_, idx) => {
        const y = 35 + idx * 5;
        return (
          <path
            key={idx}
            d={`M23 ${y}L32 ${y + 4.5}L41 ${y}`}
            stroke={`url(#${gradId})`}
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      })}
    </svg>
  );
}

function DisplayNameEditor({ user }) {
  const { changeDisplayName } = useAuth();
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setMessage('');
    try {
      await changeDisplayName(draft);
      setDraft(null);
      setMessage('Display name saved.');
    } catch (error) {
      setMessage(error.code ? 'Could not save your name. Please try again.' : error.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="text-xs text-slate-300">
      {draft === null ? (
        <button type="button" className="underline hover:text-white" onClick={() => { setDraft(user.displayName || ''); setMessage(''); }}>
          Edit display name
        </button>
      ) : (
        <form onSubmit={save} className="space-y-2 rounded-xl border border-white/10 bg-[#0c0d10] p-3">
          <label htmlFor="profile-name" className="block font-pixel text-xs">Display name</label>
          <input id="profile-name" className="w-full rounded border border-white/10 bg-black/40 px-2 py-1.5 text-white" value={draft} onChange={e => setDraft(e.target.value)} disabled={saving} required aria-describedby="profile-name-help" autoFocus />
          <p id="profile-name-help">Use 2–24 characters. Your name applies to future lobbies and auctions. You can edit it once every 7 days on this browser.</p>
          <div className="flex gap-3">
            <button type="submit" disabled={saving} className="rounded bg-white px-3 py-1 text-black disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
            <button type="button" disabled={saving} onClick={() => { setDraft(null); setMessage(''); }}>Cancel</button>
          </div>
        </form>
      )}
      <span role="status" className="block">{message}</span>
    </div>
  );
}

export default function Profile() {
  useDocumentTitle('Manager Profile & League Stats | CrickAuction');
  const { user } = useAuth();
  const [filter, setFilter] = useState('all');
  const [remoteHistory, setRemoteHistory] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!user?.uid) {
      setRemoteHistory([]);
      return;
    }
    setLoading(true);
    fetchUserHistory(user.uid)
      .then((list) => {
        if (!cancelled) setRemoteHistory(Array.isArray(list) ? list : []);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  const stats = useMemo(
    () => buildUserProfileStats(user?.uid, remoteHistory, filter),
    [user?.uid, remoteHistory, filter],
  );

  const tier = stats.tier;

  return (
    <div className="relative min-h-screen bg-transparent text-white overflow-x-hidden">
      <PageBackground showArt={false} />

      {/* Atmospheric ambient glows (THEME.md Section 3) */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden z-0">
        <div className="absolute -top-24 left-1/4 w-96 h-96 bg-white/[0.02] blur-[120px] rounded-full" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-slate-500/[0.02] blur-[120px] rounded-full" />
      </div>

      {/* Sticky Navbar (consistent with GameGuide & Legal pages) */}
      <header className="sticky top-0 z-50 bg-black/70 backdrop-blur-md border-b border-white/10 px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-medium tracking-wide min-w-0">
          <Link to="/" className="text-gray-400 hover:text-white transition-colors flex items-center gap-1.5 shrink-0">
            <Home size={14} />
            <span>Home</span>
          </Link>
          <ChevronRight size={14} className="text-gray-600 shrink-0" />
          <span className="hidden sm:inline text-gray-500 shrink-0">Account</span>
          <ChevronRight size={14} className="hidden sm:inline text-gray-600 shrink-0" />
          <span className="text-white truncate">Manager Profile</span>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/10 shrink-0">
          {[
            { id: 'all', label: 'All' },
            { id: 'solo', label: 'Solo' },
            { id: 'cloud', label: 'Cloud' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-2.5 sm:px-3 py-1 rounded-lg text-[9px] font-pixel uppercase tracking-wider transition-all cursor-pointer active:scale-[0.98] ${
                filter === tab.id
                  ? 'bg-white text-black shadow-[0_2px_10px_rgba(255,255,255,0.12)]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </header>

      <div className="relative z-10 max-w-6xl mx-auto px-3 sm:px-6 py-5 sm:py-8 space-y-4 sm:space-y-6">

        {/* Hero Manager Dossier (Level 1 Main Container) */}
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="relative overflow-hidden transform-gpu rounded-[1.75rem] sm:rounded-[2.2rem] lg:rounded-[2.5rem] bg-[#0c0d10] border border-white/10 p-4 sm:p-7 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)]"
        >
          {/* Subtle top-right atmospheric sheen */}
          <div className="pointer-events-none absolute -top-20 -right-20 w-72 h-72 rounded-full bg-white/[0.025] blur-3xl" />

          <div className="relative grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
            {/* Left (7 cols): Franchise Pass Identity + Avatar with Overlapping Tier Medallion */}
            <div className="lg:col-span-7 flex items-center gap-4 sm:gap-5 min-w-0">
              <div className="relative shrink-0">
                {user?.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Manager'}
                    className="w-16 h-16 sm:w-22 sm:h-22 rounded-2xl border border-white/20 object-cover shadow-[0_12px_30px_rgba(0,0,0,0.7)]"
                  />
                ) : (
                  <div className="w-16 h-16 sm:w-22 sm:h-22 rounded-2xl bg-white/[0.04] border border-white/15 flex items-center justify-center font-pixel text-xl sm:text-2xl text-white shadow-[0_12px_30px_rgba(0,0,0,0.7)]">
                    {(user?.displayName || 'M').slice(0, 2).toUpperCase()}
                  </div>
                )}
                {/* Overlapping Tier Crest Medallion */}
                <div
                  title={`${tier.name} Tier`}
                  className="absolute -bottom-2 -right-2 w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-[#0c0d10] border border-white/15 flex items-center justify-center shadow-lg"
                >
                  <TierCrestSvg tierName={tier.name} className="w-6 h-6 sm:w-7 sm:h-7" />
                </div>
              </div>

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <span className="font-pixel text-[8px] uppercase tracking-wider px-2 py-0.5 rounded bg-white/5 border border-white/10 text-slate-400">
                    {user?.isAnonymous ? 'Guest Pass' : user ? 'Verified Manager' : 'Solo Pass'}
                  </span>
                  <span className={`font-pixel text-[8px] sm:text-[9px] uppercase tracking-wider px-2 py-0.5 rounded border ${tier.badgeBg}`}>
                    {tier.name}
                  </span>
                </div>

                <h1 className="font-pixel text-[clamp(1.15rem,3.1vw,1.95rem)] uppercase tracking-tight text-white truncate drop-shadow-[0_2px_12px_rgba(255,255,255,0.08)]">
                  {user?.displayName || 'Local Manager'}
                </h1>
                {user?.providerData?.some(p => p.providerId === 'google.com') && <DisplayNameEditor key={user.uid} user={user} />}

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-400">
                  <span>{stats.rankedCount} ranked auctions</span>
                </div>
              </div>
            </div>

            {/* Right (5 cols): League Points & Next Tier Meter */}
            <div className="lg:col-span-5 w-full rounded-2xl bg-black/45 border border-white/10 p-3.5 sm:p-4">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <div className="font-pixel text-[8px] sm:text-[9px] uppercase tracking-wider text-slate-400">
                    League Points
                  </div>
                  <div className="text-[11px] text-slate-300 mt-0.5">
                    {tier.nextTierName
                      ? <>Next: <span className="text-white font-semibold">{tier.nextTierName}</span></>
                      : 'Max Tier Reached'}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-xl sm:text-2xl font-black text-white font-mono leading-none">
                    {stats.leaguePoints}
                    <span className="text-[11px] font-normal text-slate-400 ml-1">
                      {tier.nextTierPoints ? `/ ${tier.nextTierPoints}` : 'PTS'}
                    </span>
                  </div>
                  <div className="text-[10px] font-mono text-emerald-400 mt-0.5">
                    {tier.progressPct}% {tier.nextTierPoints ? `• ${Math.max(0, tier.nextTierPoints - stats.leaguePoints)} left` : 'complete'}
                  </div>
                </div>
              </div>

              <div className="mt-2.5 w-full h-2.5 rounded-full bg-white/[0.06] border border-white/10 overflow-hidden p-[2px]">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-slate-300 via-white to-emerald-400 shadow-[0_0_12px_rgba(255,255,255,0.28)] transition-all duration-500"
                  style={{ width: `${stats.leaguePoints > 0 ? Math.max(4, tier.progressPct) : 0}%` }}
                />
              </div>

              <div className="text-[10px] text-slate-500 mt-2 font-mono">
                1st +25 • 2nd +18 • 3rd +15 • 4th +12 • 5th+ +5 pts
              </div>
            </div>
          </div>

          {/* All Badges (Unlocked & Locked) */}
          <div className="mt-5 pt-4 border-t border-white/10">
            <div className="flex items-center justify-between mb-2.5">
              <span className="font-pixel text-[9px] uppercase tracking-wider text-slate-300">
                League Badges
              </span>
              <span className="font-mono text-[10px] text-slate-400">
                {LEAGUE_TIERS.filter((t) => stats.leaguePoints >= t.min).length} / {LEAGUE_TIERS.length} unlocked
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 sm:gap-2.5">
              {LEAGUE_TIERS.map((t) => {
                const unlocked = stats.leaguePoints >= t.min;
                const isCurrent = tier.name === t.name;
                return (
                  <div
                    key={t.name}
                    className={`relative rounded-xl p-2.5 sm:p-3 border flex flex-col items-center text-center transition-all ${
                      isCurrent
                        ? 'bg-white/[0.07] border-white/25 shadow-[0_4px_20px_rgba(0,0,0,0.45)]'
                        : unlocked
                        ? 'bg-[#0e1015]/95 border-white/10'
                        : 'bg-black/35 border-white/[0.05] opacity-55'
                    }`}
                  >
                    <span className="absolute top-2 right-2">
                      {unlocked ? (
                        <Check size={11} className="text-emerald-400" />
                      ) : (
                        <Lock size={11} className="text-slate-500" />
                      )}
                    </span>
                    <TierCrestSvg
                      tierName={t.name}
                      className={`w-10 h-10 sm:w-11 sm:h-11 ${unlocked ? '' : 'grayscale opacity-70'}`}
                    />
                    <div className="mt-1.5 font-pixel text-[8px] sm:text-[9px] uppercase tracking-wider text-white truncate max-w-full">
                      {t.name}
                    </div>
                    <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                      {isCurrent ? 'Active' : unlocked ? 'Unlocked' : `${t.min} pts`}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 4-Card KPI Strip (Level 2 Elevated Tickets) */}
          <div className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5">
            {[
              {
                eyebrow: 'Titles (1st)',
                value: stats.wins1st,
                sub: `of ${stats.rankedCount} ranked`,
                icon: Crown,
                barPct: stats.rankedCount > 0 ? Math.round((stats.wins1st / stats.rankedCount) * 100) : 0,
                tilt: 'lg:hover:-rotate-1',
              },
              {
                eyebrow: 'Top 3 Podium',
                value: stats.top3Finishes,
                sub: `${stats.rankedCount > 0 ? Math.round((stats.top3Finishes / stats.rankedCount) * 100) : 0}% podium rate`,
                icon: Trophy,
                barPct: stats.rankedCount > 0 ? Math.round((stats.top3Finishes / stats.rankedCount) * 100) : 0,
                tilt: 'lg:hover:rotate-1',
              },
              {
                eyebrow: 'Top 4 Playoffs',
                value: stats.top4Finishes,
                sub: `${stats.top4Rate}% playoff rate`,
                icon: Medal,
                barPct: stats.top4Rate,
                tilt: 'lg:hover:-rotate-1',
              },
              {
                eyebrow: 'Peak Rating',
                value: stats.bestRating > 0 ? stats.bestRating : '—',
                sub: `Avg: ${stats.avgRating > 0 ? stats.avgRating : '—'}`,
                icon: Flame,
                barPct: stats.bestRating,
                tilt: 'lg:hover:rotate-1',
              },
            ].map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.eyebrow}
                  className={`group rounded-2xl bg-[#0e1015]/95 border border-white/[0.06] hover:bg-white/[0.05] hover:border-white/15 p-3.5 sm:p-4 transform-gpu transition-all duration-200 active:scale-[0.98] lg:hover:-translate-y-0.5 ${card.tilt}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-pixel text-[8px] sm:text-[9px] uppercase tracking-wider px-2 py-0.5 rounded bg-white/5 border border-white/10 text-slate-300">
                      {card.eyebrow}
                    </span>
                    <Icon size={14} className="text-slate-400 group-hover:text-white transition-colors shrink-0" />
                  </div>
                  <div className="mt-2.5 text-2xl sm:text-3xl font-black font-mono text-white tracking-tight">
                    {card.value}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{card.sub}</div>
                  <div className="mt-2.5 h-1 w-full rounded-full bg-white/[0.05] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-white/70 transition-all duration-500"
                      style={{ width: `${Math.min(100, Math.max(0, card.barPct))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </motion.section>

        {/* 12-Column Split Section (THEME.md Section 6) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
          {/* Mode Breakdown (Left 5 cols) */}
          <section className="lg:col-span-5 rounded-[1.75rem] sm:rounded-[2.2rem] bg-[#0c0d10] border border-white/10 p-4 sm:p-6 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)] space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="font-pixel text-[10px] sm:text-xs uppercase tracking-wider text-white">
                Mode Mastery
              </h2>
              <span className="font-pixel text-[8px] uppercase tracking-wider px-2 py-0.5 rounded bg-white/5 border border-white/10 text-slate-400">
                {stats.modeBreakdown.length} Active
              </span>
            </div>

            {stats.modeBreakdown.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                Play any auction mode to unlock per-format stats.
              </div>
            ) : (
              <div className="space-y-2.5">
                {stats.modeBreakdown.map((m) => {
                  const rate = m.completed > 0 ? Math.round((m.top4 / m.completed) * 100) : 0;
                  return (
                    <div
                      key={m.mode}
                      className="rounded-xl bg-[#0e1015]/95 border border-white/[0.05] hover:bg-white/[0.05] hover:border-white/10 p-3.5 transform-gpu transition-all duration-200 active:scale-[0.98]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white">{MODE_LABELS[m.mode] || m.mode}</span>
                        <span className="font-mono text-[10px] text-slate-400">{m.played} played</span>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] font-mono">
                        <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-slate-200">
                          1st: <strong>{m.wins1st}</strong>
                        </span>
                        <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-emerald-300">
                          Top 3: <strong>{m.top3}</strong>
                        </span>
                        <span className="px-2 py-0.5 rounded bg-white/5 border border-white/10 text-slate-300">
                          Top 4: <strong>{m.top4}</strong>
                        </span>
                      </div>
                      <div className="mt-2.5 h-1 w-full rounded-full bg-white/[0.05] overflow-hidden">
                        <div className="h-full rounded-full bg-emerald-400/80" style={{ width: `${rate}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Recent Completed Finishes (Right 7 cols) */}
          <section className="lg:col-span-7 rounded-[1.75rem] sm:rounded-[2.2rem] bg-[#0c0d10] border border-white/10 p-4 sm:p-6 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)] space-y-3.5">
            <div className="flex items-center justify-between">
              <h2 className="font-pixel text-[10px] sm:text-xs uppercase tracking-wider text-white">
                Recent Finishes
              </h2>
              <span className="font-pixel text-[8px] uppercase tracking-wider px-2 py-0.5 rounded bg-white/5 border border-white/10 text-slate-400">
                Last {stats.recentFinishes.length}
              </span>
            </div>

            {stats.recentFinishes.length === 0 ? (
              <div className="py-12 text-center space-y-3">
                <p className="text-xs text-slate-400">
                  Complete an auction in Solo or Multiplayer to record your league finishes here.
                </p>
                <Link
                  to="/"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white text-black hover:bg-slate-200 font-pixel text-[10px] uppercase tracking-wider shadow-[0_10px_30px_rgba(255,255,255,0.08)] active:scale-[0.98] transition-all"
                >
                  Start an Auction
                </Link>
              </div>
            ) : (
              <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1 custom-scrollbar">
                {stats.recentFinishes.map((item) => {
                  const meta = findTeamById(item.teamId);
                  return (
                    <Link
                      key={item.roomId}
                      to={item.isLocal ? `/summary/${item.roomId}?server=local` : `/summary/${item.roomId}`}
                      className="group flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl bg-[#0e1015]/95 hover:bg-white/[0.06] border border-white/[0.05] hover:border-white/15 transform-gpu transition-all duration-200 active:scale-[0.98]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="w-9 h-9 rounded-xl flex items-center justify-center text-[10px] font-black shrink-0 border border-white/15 text-white"
                          style={{ backgroundColor: meta?.color ? `${meta.color}2e` : 'rgba(255,255,255,0.06)' }}
                        >
                          {item.teamId || 'TM'}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">
                            {item.teamName || item.teamId} • {MODE_LABELS[item.mode] || item.mode}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {item.isLocal ? 'Solo' : 'Cloud'} • {item.squadCount} players • Rating {item.rating}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <div className="text-right">
                          <div className={`text-[10px] sm:text-xs font-pixel ${
                            item.rank === 1 ? 'text-white' : item.rank && item.rank <= 3 ? 'text-emerald-300' : 'text-slate-300'
                          }`}>
                            {item.rank ? `#${item.rank} / ${item.totalTeams}` : 'Done'}
                          </div>
                          {item.leaguePoints > 0 && (
                            <div className="text-[10px] font-mono text-emerald-400">+{item.leaguePoints} pts</div>
                          )}
                        </div>
                        <ChevronRight size={14} className="text-slate-600 group-hover:text-white group-hover:translate-x-0.5 transition-all" />
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

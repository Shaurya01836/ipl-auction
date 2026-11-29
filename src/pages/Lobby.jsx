import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useAuction } from '../contexts/AuctionContext';
import {
  Loader2,
  Users,
  Crown,
  UserMinus,
  Home,
  ShieldAlert,
  Copy,
  MessageSquare,
  CheckCircle2,
  Check,
  Zap,
  Bot,
  Info,
  X,
  Eye,
  AlertTriangle,
  Clock,
  Wallet
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

import { TEAMS, getTeamsForMode, findTeamById } from '../data/teams';
import { IPL_2027_RETENTIONS } from '../data/retentions';
import { countAuctionTeams, MIN_TEAMS_TO_START } from '../lib/auctionRules';
import { formatCrores, formatPurse, toFiniteNumber } from '../lib/auctionDisplay';
import TextChat from '../components/TextChat';
import Footer from '../components/Footer';
import PageLoader from '../components/PageLoader';
import PageBackground from '../components/PageBackground';
import useRoomServer from '../hooks/useRoomServer';
import { SERVER_LOCAL, withServerParam } from '../lib/auctionServers';
import useDocumentTitle from '../hooks/useDocumentTitle';
import { ref, set, update as updateRtdb } from 'firebase/database';
import { getRtdb } from '../lib/firebase';
import { isSoloBotRoom } from '../lib/botSimulation';
import { convertLobbyToSolo } from '../lib/lobbyConversion';
import { updateAuctionRecord } from '../lib/directoryApi';

// Small-screen detection (matches the 767px breakpoint used in index.css).
// Framer-motion elements render without any animation when this is true.
const MOBILE_QUERY = '(max-width: 767px)';

const useIsMobile = () => {
  const [isMobile, setIsMobile] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches
  );

  useEffect(() => {
    const mql = window.matchMedia(MOBILE_QUERY);
    const onChange = (event) => setIsMobile(event.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  return isMobile;
};

const Lobby = () => {
  const { id } = useParams();
  useDocumentTitle(`Lobby ${id ? `#${id}` : ''} | CrickAuction`, 'Live franchise team selection and auction hub.', true);
  const { server, ready: serverReady } = useRoomServer(id);
  const { user, loginWithGoogle, loginAsGuest, loading: authLoading } = useAuth();
  const { joinAuction, currentAuction, loading: auctionLoading, messages, kickPlayer, updatePlayerTeam, startAuction, resetMatchmakingTimer, joinRoomDb, addBotTeam, removeBotTeam, fillEmptyTeamsWithBots } = useAuction();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState('players');
  const [copied, setCopied] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isSelectingTeam, setIsSelectingTeam] = useState(null);
  const [isUpdatingSettings, setIsUpdatingSettings] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [isGuestMode, setIsGuestMode] = useState(false);
  const [banError, setBanError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [showBotInfo, setShowBotInfo] = useState(false);
  const [inspectingRetentionsTeam, setInspectingRetentionsTeam] = useState(null);

  const [spectateMode, setSpectateMode] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('spectate') === 'true';
  });

  const isAdmin = currentAuction?.hostId === user?.uid;
  const [showExitConfirm, setShowExitConfirm] = useState(false);
  const [matchmakingSecondsLeft, setMatchmakingSecondsLeft] = useState(null);

  const handleExitRequest = () => {
    if (isAdmin && currentAuction?.status === 'waiting') {
      setShowExitConfirm(true);
    } else {
      navigate('/');
    }
  };

  const handleConfirmExitAndCancel = async () => {
    setShowExitConfirm(false);
    try {
      localStorage.setItem('crickauction_room_cooldown_until', String(Date.now() + 30000));
      const rtdbInstance = getRtdb(server);
      await updateRtdb(ref(rtdbInstance, `auctions/${id}/room`), { status: 'cancelled' }).catch(() => {});
      await updateAuctionRecord(id, { status: 'cancelled', host_online: 0 }).catch(() => {});
    } finally {
      navigate('/');
    }
  };

  useEffect(() => {
    if (!isAdmin || currentAuction?.status !== 'waiting') return;

    window.history.pushState({ inLobby: true }, '');

    const handlePopState = () => {
      window.history.pushState({ inLobby: true }, '');
      setShowExitConfirm(true);
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [isAdmin, currentAuction?.status]);

  const players = currentAuction?.players || [];
  const teamCount = countAuctionTeams(players);
  const canStartAuction = teamCount >= MIN_TEAMS_TO_START;
  const isMatchmakingLobby = Boolean(currentAuction?.isMatchmaking && currentAuction?.status === 'waiting');
  const isOnlineWaitingLobby = Boolean(
    currentAuction?.status === 'waiting' && server !== 'local' && !String(id || '').startsWith('SOLO'),
  );
  const humanPlayersCount = players.filter(
    (p) => p && !p.isBot && !String(p.id || '').startsWith('bot_'),
  ).length;
  const playersRef = useRef(players);
  playersRef.current = players;
  const removedBotCooldownRef = useRef(new Map());
  const addingBotRef = useRef(false);

  // Automatic staggered bot filling (5-10s) for all online waiting lobbies when >= 1 human is present
  useEffect(() => {
    if (!isOnlineWaitingLobby || !isAdmin || humanPlayersCount < 1) return;

    let cancelled = false;
    let timeoutId = null;

    const scheduleNext = () => {
      if (cancelled) return;
      const delay = 5000 + Math.floor(Math.random() * 5001);
      timeoutId = setTimeout(async () => {
        if (cancelled) return;
        const currentList = playersRef.current || [];
        const humans = currentList.filter(
          (p) => p && !p.isBot && !String(p.id || '').startsWith('bot_'),
        );
        if (humans.length < 1) return;

        const now = Date.now();
        const taken = new Set(currentList.map((p) => p.team).filter(Boolean));
        const freeTeams = getTeamsForMode(currentAuction?.auctionType).filter((t) => {
          if (taken.has(t.id)) return false;
          const cooldownUntil = removedBotCooldownRef.current.get(t.id) || 0;
          return now >= cooldownUntil;
        });

        if (freeTeams.length > 0 && !addingBotRef.current) {
          addingBotRef.current = true;
          try {
            const pick = freeTeams[Math.floor(Math.random() * freeTeams.length)];
            await addBotTeam(id, pick.id);
          } catch {
            // Best-effort; RTDB transaction aborts on conflicts
          } finally {
            addingBotRef.current = false;
          }
        }

        // Stop scheduling once all mode franchises are occupied (unless a bot is on cooldown)
        const updatedList = playersRef.current || [];
        const allOccupied = getTeamsForMode(currentAuction?.auctionType).every((t) =>
          updatedList.some((p) => p.team === t.id),
        );
        if (!cancelled && !allOccupied) {
          scheduleNext();
        }
      }, delay);
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [isOnlineWaitingLobby, isAdmin, humanPlayersCount, teamCount, currentAuction?.auctionType, id, addBotTeam]);

  useEffect(() => {
    if (!isMatchmakingLobby || !currentAuction?.matchmakingEndsAt) {
      setMatchmakingSecondsLeft(null);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((currentAuction.matchmakingEndsAt - Date.now()) / 1000));
      setMatchmakingSecondsLeft(rem);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [isMatchmakingLobby, currentAuction?.matchmakingEndsAt]);

  const teamAssignments = players.reduce((acc, p) => {
    if (p.team) acc[p.team] = p.name;
    return acc;
  }, {});

  const humanAssignments = players.reduce((acc, p) => {
    if (p.team && !p.isBot && !String(p.id || '').startsWith('bot_')) acc[p.team] = p.name;
    return acc;
  }, {});

  const currentUserPlayer = players.find(p => p.id === user?.uid);

  const isJoined = players.some(p => p.id === user?.uid);

  // ─── Chat unread indicator ───
  // Purely client-side: it reuses the `messages` array already streamed into
  // AuctionContext (limitToLast(10)). No extra RTDB reads/writes, no extra
  // Supabase calls — the only storage is one small localStorage key per room.
  const chatMessages = useMemo(
    () => (messages || []).filter(m => m.type === 'text' || m.type === 'gif' || !m.type),
    [messages]
  );

  const [unreadChat, setUnreadChat] = useState(0);
  const [windowFocused, setWindowFocused] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible'
  );
  const chatReadRef = useRef(null); // id of the last chat message the user has seen
  const chatInitRef = useRef(false); // whether we've synced the first batch for this room

  // Only mark messages read while the tab is actually visible.
  useEffect(() => {
    const onFocus = () => setWindowFocused(true);
    const onBlur = () => setWindowFocused(false);
    const onVisibility = () => setWindowFocused(document.visibilityState === 'visible');
    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Restore the read marker when switching rooms.
  useEffect(() => {
    chatInitRef.current = false;
    chatReadRef.current = id
      ? window.localStorage.getItem(`lobby_chat_read_${id}`)
      : null;
    setUnreadChat(0);
  }, [id]);

  // Recompute the badge; clear it live while the chat tab is open & focused.
  useEffect(() => {
    const latest = chatMessages[chatMessages.length - 1];
    if (!latest) return;

    // First sight of messages for this room with no prior marker → history is read.
    if (!chatInitRef.current && !chatReadRef.current) {
      chatInitRef.current = true;
      chatReadRef.current = latest.id;
      try { window.localStorage.setItem(`lobby_chat_read_${id}`, latest.id); } catch { /* storage disabled */ }
      setUnreadChat(0);
      return;
    }
    chatInitRef.current = true;

    if (activeTab === 'chat' && windowFocused) {
      if (chatReadRef.current !== latest.id) {
        chatReadRef.current = latest.id;
        try { window.localStorage.setItem(`lobby_chat_read_${id}`, latest.id); } catch { /* storage disabled */ }
      }
      setUnreadChat(0);
      return;
    }

    // Count messages newer than the read marker that aren't mine. If the marker
    // has rotated out of the last-10 window, every retained message counts.
    let count = 0;
    for (let i = chatMessages.length - 1; i >= 0; i--) {
      if (chatMessages[i].id === chatReadRef.current) break;
      if (chatMessages[i].userId !== user?.uid) count++;
    }
    setUnreadChat(count);
  }, [chatMessages, activeTab, windowFocused, id, user?.uid]);


  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    if (!serverReady || !id || !user?.uid) return;
    const unsub = joinAuction(id, user.uid, server);
    return () => unsub();
  }, [id, user?.uid, joinAuction, server, serverReady]);

  useEffect(() => {
    if (!serverReady) return;
    if (currentAuction?.status === 'active') {
      navigate(withServerParam(`/auction/${id}`, server), { replace: true });
    } else if (currentAuction?.status === 'completed') {
      navigate(withServerParam(`/summary/${id}`, server), { replace: true });
    }
  }, [currentAuction?.status, id, navigate, server, serverReady]);

  useEffect(() => {
    if (currentAuction && user) {
      const isUserBanned = currentAuction.bannedPlayers?.includes(user.uid);
      if (isUserBanned) {
        setBanError("You have been kicked from this room and cannot rejoin.");
      }
    }
  }, [currentAuction, user]);

  const isMobile = useIsMobile();

  // Mobile: jump straight to the settled state (no enter/exit motion).
  // Desktop: keep the original enter/exit animations.
  const SETTLED = { opacity: 1, x: 0, y: 0, scale: 1 };
  const enterProps = (from, extra = {}) =>
    isMobile ? { initial: false, animate: SETTLED } : { initial: from, animate: SETTLED, ...extra };
  const exitProps = (exit) => (isMobile ? {} : { exit });

  if (currentAuction?.status === 'completed' || currentAuction?.status === 'active') return null;

  // ─── Handlers ───
  const handleStartAuction = async () => {
    if (isAdmin && canStartAuction) {
      setIsStarting(true);
      setActionError(null);
      try {
        const isSolo = isSoloBotRoom(currentAuction?.players || []);
        if (isSolo) {
          await convertLobbyToSolo({
            roomId: id,
            user,
            currentUserPlayer,
            currentAuction,
            server,
            rtdbInstance: getRtdb(server),
            navigate,
          });
          return;
        }

        await startAuction(id);
        navigate(withServerParam(`/auction/${id}`, server));
      } catch (error) {
        console.error('[lobby] Failed to start auction', error);
        setActionError('Could not start the auction. Please try again.');
        setIsStarting(false);
      }
    }
  };

  const handleKickPlayer = async (playerObj) => {
    if (!isAdmin) return;
    try {
      await kickPlayer(id, playerObj);
    } catch (error) {
      console.error('[lobby] Failed to kick player', error);
      setActionError('Could not remove that manager. Please try again.');
    }
  };

  const handleTeamSelect = async (teamId) => {
    if (teamAssignments[teamId] && teamId !== currentUserPlayer?.team) return;
    setIsSelectingTeam(teamId);
    setActionError(null);
    try {
      if (!isJoined) {
        await joinRoomDb(id, user.uid, { name: user.displayName || 'Manager', team: teamId }, server);
      } else {
        await updatePlayerTeam(id, user.uid, teamId);
      }
    } catch (e) {
      if (e?.message?.includes("kicked")) {
        setBanError(e.message);
      } else {
        console.error('[lobby] Failed to select team', e);
        setActionError('Could not join that team. Please try again.');
      }
    } finally {
      setIsSelectingTeam(null);
    }
  };

  const handleGoogleSignIn = async () => {
    setIsUpdatingSettings(true);
    setActionError(null);
    try {
      await loginWithGoogle();
    } catch (error) {
      console.error('[lobby] Google sign-in failed', error);
      setActionError('Sign-in failed. Please try again.');
    } finally {
      setIsUpdatingSettings(false);
    }
  };

  const handleGuestSignIn = async (e) => {
    e.preventDefault();
    if (!guestName.trim()) return;
    setIsUpdatingSettings(true);
    setActionError(null);
    try {
      await loginAsGuest(guestName);
    } catch (error) {
      console.error('[lobby] Guest sign-in failed', error);
      setActionError('Could not join as a guest. Please try again.');
    } finally {
      setIsUpdatingSettings(false);
    }
  };

  const copyLink = () => {
    const link = `${window.location.origin}${withServerParam(`/lobby/${id}`, server)}`;
    navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const shareWhatsApp = () => {
    const text = `Join my IPL Auction room! Code: ${id}\n${window.location.href}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  };

  // ─── Unauthenticated State: Show Login Gateway ───
  if (banError) {
    return (
      <div className="relative min-h-screen bg-transparent flex items-center justify-center p-6 font-primary text-white overflow-x-hidden">
        <PageBackground />
        <motion.div
          {...enterProps({ opacity: 0, scale: 0.9 })}
          className="max-w-md w-full bg-[#0c0d10] border border-white/10 border-t-white/20 p-12 rounded-[3.5rem] text-center relative z-10 overflow-hidden"
        >
          <div className="absolute top-0 right-0 p-8 w-32 h-32 bg-red-500/10 rounded-full -mr-16 -mt-16 blur-3xl" />
          <div className="absolute bottom-0 left-0 p-8 w-32 h-32 bg-red-500/10 rounded-full -ml-16 -mb-16 blur-3xl" />

          <div className="w-24 h-24 bg-red-500/10 border border-red-500/20 rounded-[2.5rem] flex items-center justify-center mx-auto mb-10 shadow-2xl shadow-red-500/20 relative group">
            <ShieldAlert size={48} className="text-red-500 group-hover:scale-110 transition-transform duration-500" />
          </div>

          <h1 className="text-4xl font-black mb-4 uppercase tracking-tighter">BANNED FROM ROOM</h1>
          <p className="text-gray-400 font-bold text-sm leading-relaxed uppercase tracking-widest mb-10 opacity-70">
            {banError}
          </p>

          <button
            onClick={() => navigate('/')}
            className="w-full py-6 bg-white text-black font-black uppercase tracking-widest rounded-[2rem] hover:bg-gray-100 transition-all active:scale-95 flex items-center justify-center gap-3"
          >
            <Home size={20} />
            BACK TO HOME
          </button>
        </motion.div>
      </div>
    );
  }

  if (authLoading) {
    return <PageLoader text="Authenticating..." />;
  }

  if (!user) {
    return (
      <div className="relative min-h-screen bg-transparent flex flex-col items-center justify-center py-12 px-4 font-sans text-white overflow-x-hidden">
        <PageBackground />

        <motion.div
          {...enterProps({ opacity: 0, y: 20 })}
          className="relative z-10 w-full md:w-xl max-md bg-white/[0.015] border border-white/10 rounded-[2rem] p-2.5 sm:p-3 shadow-2xl"
        >
          <div className="bg-[#0c0d10] rounded-[1.75rem] p-6 sm:p-8 border border-white/10 flex flex-col items-center text-center">

            <h2 className="text-2xl sm:text-3xl font-pixel uppercase tracking-tight text-white mb-2 drop-shadow-[0_2px_12px_rgba(255,255,255,0.08)]">Joining Arena</h2>
            <p className="text-slate-400 text-[10px] font-black uppercase tracking-[0.25em] mb-6 sm:mb-8">Room ID: <span className="text-white font-mono font-bold">{id}</span></p>

            {!isGuestMode ? (
              <div className="w-full space-y-3.5">
                <button
                  onClick={handleGoogleSignIn}
                  disabled={isUpdatingSettings}
                  className="w-full h-12 sm:h-14 bg-white text-black hover:bg-slate-200 rounded-xl flex items-center justify-center gap-3 transition-all font-black uppercase tracking-widest text-xs cursor-pointer active:scale-95 disabled:opacity-50 shadow-[0_10px_30px_rgba(255,255,255,0.08)]"
                >
                  {isUpdatingSettings ? <Loader2 size={18} className="animate-spin text-black" /> : (
                    <>
                      <svg viewBox="0 0 24 24" width="18" height="18" className="mr-1">
                        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                        <path fill="#FBBC05" d="M5.84 14.1c-.22-.66-.35-1.36-.35-2.1s.13-1.44.35-2.1V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.83z" />
                        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.83c.87-2.6 3.3-4.52 6.16-4.52z" />
                      </svg>
                      Continue with Google
                    </>
                  )}
                </button>

                <div className="relative py-2 flex items-center justify-center">
                  <div className="absolute inset-0 flex items-center"><div className="w-full border-t border-white/5" /></div>
                  <span className="relative bg-[#0c0d10] px-4 text-[9px] font-black text-slate-500 uppercase tracking-widest">Or enter as temporary guest</span>
                </div>

                <button
                  onClick={() => setIsGuestMode(true)}
                  className="w-full h-12 sm:h-14 bg-white/5 border border-white/10 rounded-xl flex items-center justify-center gap-3 text-slate-300 hover:text-white hover:bg-white/10 hover:border-white/20 transition-all font-black uppercase tracking-widest text-xs cursor-pointer active:scale-95"
                >
                  <Users size={18} /> Join as Guest
                </button>
              </div>
            ) : (
              <form onSubmit={handleGuestSignIn} className="w-full space-y-4">
                <div className="space-y-2 text-left">
                  <label className="block text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Manager Identity</label>
                  <input
                    type="text"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    placeholder="e.g. THALA"
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3.5 text-white font-black uppercase text-sm tracking-[0.2em] placeholder:text-gray-700 focus:outline-none focus:border-white/30 transition-all"
                    autoFocus
                  />
                </div>

                <button
                  type="submit"
                  disabled={isUpdatingSettings || !guestName.trim()}
                  className="w-full h-12 sm:h-14 bg-white hover:bg-slate-200 text-black rounded-xl flex items-center justify-center gap-3 font-black uppercase tracking-widest text-xs shadow-[0_10px_30px_rgba(255,255,255,0.08)] transition-all cursor-pointer active:scale-[0.98] disabled:opacity-50"
                >
                  {isUpdatingSettings ? <Loader2 size={18} className="animate-spin text-black" /> : <span>Step into Hub</span>}
                </button>

                <button
                  type="button"
                  onClick={() => setIsGuestMode(false)}
                  className="w-full text-[9px] font-black text-slate-500 hover:text-white uppercase tracking-[0.3em] transition-colors pt-1 cursor-pointer"
                >
                  ← Use Google Account
                </button>
              </form>
            )}
          </div>
        </motion.div>

        <button onClick={() => navigate('/')} className="mt-8 text-[10px] font-black text-slate-500 hover:text-white uppercase tracking-[0.3em] transition-all flex items-center gap-2 cursor-pointer">
          <Home size={14} /> Back to Base
        </button>
      </div>
    );
  }

  if (!serverReady || auctionLoading) {
    return <PageLoader text="Connecting to Lobby..." />;
  }

  if (!currentAuction || currentAuction.status === 'cancelled') {
    const isCancelled = currentAuction?.status === 'cancelled';
    return (
      <div className="relative min-h-screen bg-transparent flex items-center justify-center p-6 text-white font-sans overflow-x-hidden">
        <PageBackground />
        <motion.div
          {...enterProps({ opacity: 0, scale: 0.9 })}
          className="max-w-md w-full bg-[#0c0d10] border border-white/10 p-8 rounded-[2rem] text-center relative z-10 shadow-2xl overflow-hidden"
        >
          <div className="w-16 h-16 bg-white/5 border border-white/10 rounded-2xl flex items-center justify-center mx-auto mb-5 text-slate-300 shadow-xl">
            <ShieldAlert size={32} />
          </div>
          <h2 className="text-2xl font-pixel uppercase tracking-tight text-white mb-2">
            {isCancelled ? 'Room Closed' : 'Room Not Found'}
          </h2>
          <p className="text-slate-400 text-xs font-medium mb-6 leading-relaxed">
            {isCancelled
              ? `The host closed auction room #${id}. Return to home to join or create an auction.`
              : `This auction room code (${id}) does not exist, has expired, or was closed by the host.`}
          </p>
          <button
            onClick={() => navigate('/')}
            className="w-full py-3.5 bg-white hover:bg-slate-200 text-black font-black uppercase tracking-widest text-xs rounded-xl transition-all flex items-center justify-center gap-2 active:scale-95 cursor-pointer shadow-[0_10px_30px_rgba(255,255,255,0.08)]"
          >
            <Home size={16} /> Back to Base
          </button>
        </motion.div>
      </div>
    );
  }

  if (!spectateMode && (!isJoined || !currentUserPlayer?.team)) {
    // ═══ TEAM SELECTION OVERLAY ═══
    return (
      <div className="relative min-h-screen bg-transparent flex flex-col items-center py-12 px-4 font-sans text-white overflow-x-hidden">
        <PageBackground />

        <motion.div
          {...enterProps({ opacity: 0, y: 20 })}
          className="w-full max-w-4xl z-10"
        >
          <div className="text-center mb-12 sm:mb-16">
            <h1 className="text-3xl sm:text-5xl md:text-6xl font-pixel uppercase tracking-tight text-white mb-3 drop-shadow-[0_2px_12px_rgba(255,255,255,0.08)]">Select Your Squad</h1>
            <p className="text-slate-400 font-bold text-xs uppercase tracking-[0.25em]">Choose a vacant franchise to enter the auction hub</p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3.5 sm:gap-4">
            {getTeamsForMode(currentAuction?.auctionType).map((team) => {
              const isTaken = teamAssignments[team.id];
              const miniMeta = currentAuction?.auctionType === 'mini' ? IPL_2027_RETENTIONS[team.id] : null;
              return (
                <button
                  key={team.id}
                  onClick={() => !isTaken && handleTeamSelect(team.id)}
                  disabled={!!isTaken}
                  className={`relative group/sel p-5 sm:p-6 rounded-2xl sm:rounded-[1.75rem] border transition-all duration-300 flex flex-col items-center gap-3.5 sm:gap-4 ${isTaken
                    ? 'bg-white/[0.01] border-white/5 opacity-20 grayscale cursor-not-allowed'
                    : 'bg-[#0e1015]/90 border-white/5 hover:bg-white/[0.04] hover:border-white/15 hover:scale-[1.03] active:scale-95 shadow-xl cursor-pointer'
                    }`}
                >
                  <div className="w-16 h-16 sm:w-20 sm:h-20 bg-white/5 border border-white/5 rounded-2xl p-2 flex items-center justify-center">
                    {isSelectingTeam === team.id ? <Loader2 className="animate-spin text-slate-200" /> : <img src={team.logo} alt={`${team.name || team.id} Logo`} className="w-full h-full object-contain" />}
                  </div>
                  <div className="text-center w-full">
                    <p className="text-[10px] sm:text-xs font-black uppercase tracking-widest text-white">{team.id}</p>
                    <p className="text-[8px] font-bold uppercase tracking-widest text-slate-400 mt-0.5">{isTaken ? (isTaken.split(' ')[0]) : 'Available'}</p>
                    {miniMeta && (
                      <div className="mt-2 pt-1.5 border-t border-white/5 flex flex-col items-center gap-0.5">
                        <span className="text-[9px] font-mono font-bold text-emerald-400">₹{formatCrores(miniMeta.remainingPurse, 1)} Cr</span>
                        <span className="text-[7.5px] font-bold uppercase tracking-wider text-slate-400">{miniMeta.players?.length || 0} Retained</span>
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3.5 mt-10 sm:mt-12">
            <button
              onClick={() => setSpectateMode(true)}
              className="px-5 py-2.5 bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white font-black text-xs uppercase tracking-widest rounded-xl transition-all cursor-pointer flex items-center gap-2 active:scale-95"
            >
              <Eye size={15} /> Spectate Room Only
            </button>
            <button
              onClick={handleExitRequest}
              className="px-5 py-2.5 text-[10px] font-black text-slate-500 hover:text-white uppercase tracking-[0.3em] transition-all cursor-pointer"
            >
              ← Cancel & Exit
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  // ─── Authenticated State ───
  return (
    <div className="relative min-h-screen bg-transparent flex flex-col items-center pt-8 px-4 font-sans text-white overflow-x-hidden">

      {actionError && (
        <div
          role="alert"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-red-500/15 border border-red-500/30 text-red-300 text-[9px] sm:text-[10px] font-black uppercase tracking-widest shadow-2xl"
        >
          {actionError}
        </div>
      )}

      <PageBackground />

      {/* Top Navigation */}
      <div className="w-full max-w-6xl flex flex-nowrap items-center justify-between gap-1.5 sm:gap-2 md:gap-4 mb-6 md:mb-10 z-20 px-2 sm:px-4 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="flex items-center gap-1.5 sm:gap-3 md:gap-4 min-w-0">
          <button
            onClick={handleExitRequest}
            className="shrink-0 p-2 sm:p-2.5 md:p-3 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl sm:rounded-2xl transition-all group flex items-center gap-1.5 sm:gap-2 cursor-pointer active:scale-95"
            title="Exit Hub"
          >
            <Home size={16} className="group-hover:scale-110 transition-transform shrink-0" />
            <span className="text-[9px] sm:text-[10px] font-black uppercase tracking-widest hidden sm:block whitespace-nowrap">Exit Hub</span>
          </button>
          <div className="h-6 sm:h-8 md:h-10 w-px bg-white/10 shrink-0" />
          <div className="flex flex-col min-w-0">
            <span className="text-[7px] sm:text-[9px] font-black text-slate-500 uppercase tracking-widest leading-none mb-0.5 sm:mb-1 whitespace-nowrap">Room ID</span>
            <span className="text-sm sm:text-base md:text-lg font-mono font-bold text-white tracking-tight leading-none truncate">{id}</span>
          </div>
          {spectateMode && (
            <div className="flex items-center gap-1 px-2.5 py-1 bg-white/5 border border-white/10 rounded-full text-slate-300 font-black text-[8px] sm:text-[9px] uppercase tracking-widest whitespace-nowrap shrink-0">
              <Eye size={11} className="sm:w-3 sm:h-3" />
              <span>SPECTATING</span>
            </div>
          )}
        </div>

        {isAdmin && (
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              onClick={() => fillEmptyTeamsWithBots(id)}
              className="shrink-0 px-2.5 sm:px-3 md:px-4 py-2 sm:py-2.5 md:py-3 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl sm:rounded-2xl font-black text-[9px] sm:text-[10px] md:text-xs uppercase tracking-wider text-slate-300 hover:text-white transition-all flex items-center gap-1.5 sm:gap-2 cursor-pointer active:scale-95 whitespace-nowrap"
              title="Add AI Bots to unassigned franchises"
            >
              <Zap size={12} className="text-slate-400 shrink-0 sm:w-[14px] sm:h-[14px]" />
              <span>Fill Bots</span>
            </button>
            <button
              onClick={handleStartAuction}
              disabled={isStarting || !canStartAuction}
              title={!canStartAuction ? `Add at least ${MIN_TEAMS_TO_START} teams to start` : undefined}
              className="shrink-0 px-3.5 sm:px-5 md:px-8 py-2 sm:py-2.5 md:py-3 bg-white hover:bg-slate-200 text-black rounded-xl sm:rounded-2xl font-black text-[9px] sm:text-[10px] md:text-xs uppercase tracking-wider md:tracking-widest shadow-[0_10px_30px_rgba(255,255,255,0.08)] disabled:opacity-50 transition-all active:scale-95 cursor-pointer whitespace-nowrap"
            >
              <div className="flex items-center gap-1 sm:gap-1.5 md:gap-2">
                {isStarting && <Loader2 size={14} className="animate-spin text-black shrink-0 md:w-4 md:h-4" />}
                <span>{isStarting ? 'Igniting...' : 'Start Auction'}</span>
              </div>
            </button>
          </div>
        )}
      </div>

      {/* Matchmaking Countdown / Unavailable Banner */}
      {isMatchmakingLobby && matchmakingSecondsLeft !== null && (
        <div className="w-full max-w-6xl z-10 mb-3">
          {matchmakingSecondsLeft > 0 ? (
            <div className="rounded-2xl bg-[#0c0d10] border border-white/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 shadow-lg">
              <div className="flex items-center gap-2.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span className="font-pixel text-[9px] sm:text-[10px] uppercase tracking-wider text-white">
                  Finding Online Players • {humanPlayersCount}/{currentAuction?.auctionType === 'hundred' ? 8 : 10} Joined
                </span>
              </div>
              <div className="flex items-center gap-3 text-xs font-mono">
                <span className="text-slate-400 hidden sm:inline">AI managers may fill open seats</span>
                <span className="px-2.5 py-1 rounded-lg bg-white/10 text-white font-bold">
                  0:{String(matchmakingSecondsLeft).padStart(2, '0')}
                </span>
              </div>
            </div>
          ) : humanPlayersCount < 2 ? (
            <div className="rounded-2xl bg-[#0c0d10] border border-amber-500/30 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-lg">
              <div>
                <div className="font-pixel text-[10px] uppercase tracking-wider text-amber-300">
                  No Online Players Available Right Now
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  No other managers joined this matchmaking window within 60 seconds.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => resetMatchmakingTimer(id)}
                    className="px-3.5 py-2 rounded-xl bg-white text-black hover:bg-slate-200 font-pixel text-[9px] uppercase tracking-wider cursor-pointer active:scale-95 transition-all"
                  >
                    Retry (60s)
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleConfirmExitAndCancel}
                  className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-200 font-pixel text-[9px] uppercase tracking-wider cursor-pointer active:scale-95 transition-all"
                >
                  Back to Home
                </button>
              </div>
            </div>
          ) : null}
        </div>
      )}

      <motion.div
        {...enterProps({ opacity: 0, y: 30 }, { transition: { delay: 0.1 } })}
        className="w-full max-w-6xl bg-white/[0.015] border border-white/10 rounded-[2rem] p-2 sm:p-3 shadow-2xl z-10 relative mt-2"
      >
        <div className="bg-[#0c0d10] rounded-[1.75rem] border border-white/10 grid grid-cols-1 lg:grid-cols-12 gap-0 items-stretch divide-y lg:divide-y-0 lg:divide-x divide-white/10 overflow-hidden">

          {/* Left Column: Management Hub */}
          <div className="lg:col-span-5 w-full flex flex-col p-5 sm:p-6 md:p-8 relative gap-5 sm:gap-6">
            {/* Auction Rules Section */}
            <div>
              <div className="flex items-center gap-2 mb-3 sm:mb-4">
                <h3 className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">Auction Rules</h3>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                <div className="p-3 bg-white/[0.02] rounded-xl border border-white/5">
                  <span className="text-[8px] font-black text-slate-500 uppercase tracking-widest block mb-1">Auction Mode</span>
                  <span className="text-[11px] font-black text-white uppercase tracking-tight">
                    {currentAuction?.auctionType === 'sprint5' ? '5-Player Sprint' :
                      currentAuction?.auctionType === 'sprint11' ? '11-Player Classic' :
                      currentAuction?.auctionType === 'legends' ? 'All-Time Legends XI' :
                      currentAuction?.auctionType === 'hundred' ? 'The Hundred (UK)' :
                      currentAuction?.auctionType === 'mini' ? 'TATA IPL 2027 Mini' :
                        'Mega Auction'}
                  </span>
                </div>
                <div className="p-3 bg-white/[0.02] rounded-xl border border-white/5">
                  <span className="text-[8px] font-black text-slate-500 uppercase tracking-widest block mb-1">
                    {currentAuction?.auctionType === 'mini' ? 'Purse Cap' : 'Initial Budget'}
                  </span>
                  <span className="text-[11px] font-black text-slate-100 uppercase tracking-tight">
                    {currentAuction?.auctionType === 'mini' && currentUserPlayer?.team && IPL_2027_RETENTIONS[currentUserPlayer.team]
                      ? `₹${formatCrores(IPL_2027_RETENTIONS[currentUserPlayer.team].remainingPurse, 1)} Cr`
                      : currentAuction?.auctionType === 'mini'
                        ? '₹8.75 - 47.45 Cr'
                        : formatPurse(toFiniteNumber(currentAuction?.settings?.budget, 120), currentAuction?.auctionType, currentAuction?.auctionType === 'hundred' ? 2 : 1)}
                  </span>
                </div>
                <div className="p-3 bg-white/[0.02] rounded-xl border border-white/5">
                  <span className="text-[8px] font-black text-slate-500 uppercase tracking-widest block mb-1">Squad Capacity</span>
                  <span className="text-[11px] font-black text-slate-100 uppercase tracking-tight">
                    {toFiniteNumber(currentAuction?.squadLimit, 25)} Players
                  </span>
                </div>
                <div className="p-3 bg-white/[0.02] rounded-xl border border-white/5">
                  <span className="text-[8px] font-black text-slate-500 uppercase tracking-widest block mb-1">Overseas Quota</span>
                  <span className="text-[11px] font-black text-purple-400 uppercase tracking-tight">
                    Max {toFiniteNumber(currentAuction?.overseasLimit, 8)}
                  </span>
                </div>
              </div>
            </div>

            {/* Divider */}
            <div className="w-full h-px bg-white/5" />

            {/* Franchise Selector */}
            <div>
              <div className="flex items-center justify-between mb-3 sm:mb-4">
                <div className="flex items-center gap-2">
                  <h3 className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">Claim Franchise</h3>
                </div>
                {currentUserPlayer?.team && (
                  <div className="text-[9px] font-black text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded uppercase tracking-wider">Locked In</div>
                )}
              </div>

              <div className="grid grid-cols-5 gap-2 sm:gap-2.5">
                {getTeamsForMode(currentAuction?.auctionType).map((team) => {
                  const isTaken = teamAssignments[team.id];
                  const isHumanTaken = humanAssignments[team.id];
                  const isMine = currentUserPlayer?.team === team.id;
                  const miniMeta = currentAuction?.auctionType === 'mini' ? IPL_2027_RETENTIONS[team.id] : null;

                  return (
                    <button
                      key={team.id}
                      onClick={() => handleTeamSelect(team.id)}
                      disabled={!!isHumanTaken && !isMine}
                      className={`relative group/team flex flex-col items-center justify-center p-2 rounded-xl transition-all duration-200 border cursor-pointer ${isMine
                        ? 'bg-white/10 border-white/25 scale-[1.02] shadow-lg'
                        : isTaken
                          ? isHumanTaken
                            ? 'border-transparent opacity-20 grayscale cursor-not-allowed'
                            : 'border-transparent opacity-45 grayscale hover:opacity-80 hover:grayscale-0'
                          : 'border-transparent hover:bg-white/[0.04]'
                        }`}
                    >
                      {isMine && (
                        <div className="absolute top-1.5 right-1.5 text-white z-20">
                          <Check size={10} strokeWidth={3} />
                        </div>
                      )}

                      <div className={`w-9 h-9 rounded-xl bg-white/5 border border-white/5 p-1.5 flex items-center justify-center mb-1.5 transition-all duration-300 ${isMine ? 'scale-105 border-white/20 shadow-md' : 'group-hover/team:scale-105'}`}>
                        {isSelectingTeam === team.id ? <Loader2 size={14} className="animate-spin text-white" /> : <img src={team.logo} alt={`${team.name || team.id} Logo`} className="w-full h-full object-contain" />}
                      </div>

                      <span className={`text-[8px] font-black uppercase text-center tracking-tighter truncate w-full ${isMine ? 'text-white' : 'text-slate-500'}`}>
                        {isTaken ? isTaken.split(' ')[0] : team.id}
                      </span>
                      {miniMeta && (
                        <span className="text-[7.5px] font-mono font-bold text-emerald-400 leading-tight mt-0.5">
                          ₹{formatCrores(miniMeta.remainingPurse, 1)}Cr
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {currentAuction?.auctionType === 'mini' && currentUserPlayer?.team && IPL_2027_RETENTIONS[currentUserPlayer.team] && (
                <div className="p-3.5 bg-white/[0.02] rounded-xl border border-white/10 mt-3.5">
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="text-[10px] font-black uppercase tracking-[0.15em] text-white flex items-center gap-1.5">
                      <Wallet size={12} className="text-emerald-400" /> My Retained Core
                    </h4>
                    <button
                      type="button"
                      onClick={() => setInspectingRetentionsTeam(currentUserPlayer.team)}
                      className="text-[9px] font-bold text-emerald-400 hover:text-emerald-300 underline uppercase tracking-wider cursor-pointer"
                    >
                      View Squad ({IPL_2027_RETENTIONS[currentUserPlayer.team].players?.length || 0})
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center pt-1">
                    <div className="bg-black/30 p-2 rounded-lg border border-white/5">
                      <span className="text-[7.5px] font-black text-slate-500 uppercase tracking-widest block">Purse Left</span>
                      <span className="text-[11px] font-mono font-bold text-emerald-400">₹{formatCrores(IPL_2027_RETENTIONS[currentUserPlayer.team].remainingPurse, 1)} Cr</span>
                    </div>
                    <div className="bg-black/30 p-2 rounded-lg border border-white/5">
                      <span className="text-[7.5px] font-black text-slate-500 uppercase tracking-widest block">Retained</span>
                      <span className="text-[11px] font-mono font-bold text-white">{IPL_2027_RETENTIONS[currentUserPlayer.team].players?.length || 0}</span>
                    </div>
                    <div className="bg-black/30 p-2 rounded-lg border border-white/5">
                      <span className="text-[7.5px] font-black text-slate-500 uppercase tracking-widest block">Open Slots</span>
                      <span className="text-[11px] font-mono font-bold text-amber-400">{Math.max(0, 25 - (IPL_2027_RETENTIONS[currentUserPlayer.team].players?.length || 0))}</span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Divider */}
            <div className="w-full h-px bg-white/5" />

            {/* Share Section */}
            <div>
              <div className="flex items-center gap-2 mb-3 sm:mb-4">
                <h3 className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-400">Invite Players</h3>
              </div>

              <div className="flex gap-2 sm:gap-3">
                <div className="flex-1 bg-black/40 border border-white/10 rounded-xl px-3 sm:px-4 py-2 sm:py-2.5 text-[11px] sm:text-xs text-slate-400 font-mono font-medium truncate flex items-center">
                  {window.location.href}
                </div>
                <button onClick={copyLink} className="p-2.5 sm:p-3 bg-white/5 hover:bg-white/10 rounded-xl transition-all border border-white/5 relative group/copy cursor-pointer text-slate-300 hover:text-white" title="Copy Link">
                  {copied ? <CheckCircle2 size={16} className="text-emerald-400 sm:w-[18px] sm:h-[18px]" /> : <Copy size={16} className="group-hover/copy:scale-110 transition-transform sm:w-[18px] sm:h-[18px]" />}
                </button>
                <button
                  onClick={shareWhatsApp}
                  className="p-2.5 sm:p-3 bg-[#25D366]/5 hover:bg-[#25D366]/10 rounded-xl transition-all border border-[#25D366]/10 text-[#25D366] group/wa cursor-pointer"
                  title="Share to WhatsApp"
                >
                  <MessageSquare size={16} className="group-hover/wa:scale-110 transition-transform sm:w-[18px] sm:h-[18px]" />
                </button>
              </div>
            </div>

            {/* Divider */}
            <div className="w-full h-px bg-white/5" />

            {/* ─── Bot Education Card (Modal Trigger) ─── */}
            <div>
              <button
                onClick={() => setShowBotInfo(true)}
                className="w-full flex items-center justify-between p-3 sm:p-3.5 bg-white/[0.02] hover:bg-white/[0.05] border border-white/5 hover:border-white/15 rounded-xl sm:rounded-2xl transition-all duration-300 group cursor-pointer text-left"
              >
                <div className="flex items-center gap-2.5">
                  <div>
                    <h3 className="text-[11px] font-black uppercase tracking-[0.15em] text-white flex items-center gap-1.5">
                      About AI Bots
                    </h3>
                    <p className="text-[9px] text-slate-400 font-medium mt-0.5">Online lobbies may include AI managers; incoming humans replace them</p>
                  </div>
                </div>
                <Info size={16} className="text-slate-400 group-hover:text-white transition-colors" />
              </button>
            </div>

          </div>

          {/* Right Column: Engagement Hub */}
          <div className="lg:col-span-7 w-full p-5 sm:p-6 md:p-8 flex flex-col justify-start">
            {/* Tabs Header */}
            <div className="flex bg-white/[0.02] p-1 gap-1 rounded-xl mb-5 sm:mb-6 border border-white/5">
              {[
                { id: 'players', icon: Users, label: `Players` },
                { id: 'chat', icon: MessageSquare, label: 'Chat' }
              ].map(tab => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex-1 py-2.5 sm:py-3 flex flex-col items-center justify-center gap-1 sm:gap-1.5 transition-all rounded-lg cursor-pointer ${activeTab === tab.id
                    ? 'bg-white text-black shadow-md'
                    : 'text-slate-400 hover:text-white hover:bg-white/[0.04]'
                    }`}
                >
                  <span className="relative">
                    <tab.icon size={16} strokeWidth={activeTab === tab.id ? 2.5 : 2} />
                    {tab.id === 'chat' && unreadChat > 0 && (
                      <span className="absolute -top-1.5 -right-2.5 flex items-center justify-center">
                        <span className="absolute inline-flex h-3.5 w-3.5 rounded-full bg-red-500 opacity-75 animate-ping" />
                        <span className="relative flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-red-500 px-1 text-[7px] font-black text-white shadow-md">
                          {unreadChat > 9 ? '9+' : unreadChat}
                        </span>
                      </span>
                    )}
                  </span>
                  <span className="text-[9px] font-black uppercase tracking-widest">{tab.id === 'players' ? `${tab.label} (${players.length})` : tab.label}</span>
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto max-h-[500px] custom-scrollbar pr-1">
              <AnimatePresence mode="wait">
                {activeTab === 'players' && (
                  <motion.div
                    key="p-list"
                    {...enterProps({ opacity: 0, y: 10 })}
                    {...exitProps({ opacity: 0, y: -10 })}
                    className="space-y-3 sm:space-y-3.5"
                  >
                    {players.map((player, idx) => {
                      const playerTeam = findTeamById(player.team);
                      return (
                        <motion.div
                          key={`${player.id}-${idx}`}
                          {...enterProps({ opacity: 0, x: -10 }, { transition: { delay: idx * 0.05 } })}
                          className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 sm:gap-3 bg-white/[0.015] border border-white/5 p-3 sm:p-3.5 rounded-xl group transition-all hover:bg-white/[0.04] hover:border-white/10"
                        >
                          <div className="flex items-center gap-3 min-w-0 w-full sm:w-auto">
                            <div className="w-10 h-10 sm:w-11 sm:h-11 shrink-0 rounded-xl border border-white/10 flex items-center justify-center shadow-lg relative overflow-hidden bg-white/5 p-1.5">
                              <div className="absolute inset-x-0 bottom-0 top-1/2 bg-black/5 pointer-events-none" />
                              {playerTeam ? (
                                <img src={playerTeam.logo} alt={`${playerTeam.name || playerTeam.id} Logo`} className="w-full h-full object-contain relative z-10" />
                              ) : (
                                <span className="text-slate-500 relative z-10 text-xs">?</span>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="font-black text-xs sm:text-sm text-white uppercase tracking-tight truncate max-w-[160px] sm:max-w-none">{player.name}</p>
                                {player.isHost && <Crown size={13} className="text-amber-300 fill-amber-300 shrink-0" />}
                                {player.id === user?.uid && <span className="text-[8px] font-black bg-white/10 px-1.5 py-0.5 rounded text-slate-400 shrink-0">YOU</span>}
                              </div>
                              <p className="text-[9px] text-slate-500 font-bold uppercase tracking-[0.15em] sm:tracking-[0.2em] mt-0.5 truncate">
                                {playerTeam?.name || (player.team === '' ? 'CALIBRATING...' : player.team)}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center justify-between sm:justify-end w-full sm:w-auto pt-2 sm:pt-0 border-t border-white/5 sm:border-0 gap-3">
                            <div className="flex items-center gap-1.5 sm:flex-col sm:items-end">
                              <div className={`w-1.5 h-1.5 rounded-full ${player.isBot || player.isOnline ? 'bg-emerald-400' : 'bg-gray-700'}`} />
                              <span className={`text-[8px] font-black uppercase tracking-wider ${player.isBot || player.isOnline ? 'text-emerald-400' : 'text-gray-600'}`}>
                                {player.isBot || player.isOnline ? 'ONLINE' : 'OFFLINE'}
                              </span>
                            </div>

                            {isAdmin && (player.isBot || player.id.startsWith('bot_')) && (
                              <button
                                onClick={() => {
                                  if (player.team) {
                                    removedBotCooldownRef.current.set(player.team, Date.now() + 30000);
                                  }
                                  removeBotTeam(id, player.id);
                                }}
                                className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-all border border-transparent hover:border-red-500/20 cursor-pointer"
                                title="Remove AI Bot"
                              >
                                <UserMinus size={14} />
                              </button>
                            )}
                            {isAdmin && !player.isHost && !(player.isBot || player.id.startsWith('bot_')) && (
                              <button
                                onClick={() => handleKickPlayer(player)}
                                className="sm:opacity-0 group-hover:opacity-100 p-1.5 text-slate-400 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-all cursor-pointer"
                                title="Remove Player"
                              >
                                <UserMinus size={15} />
                              </button>
                            )}
                          </div>
                        </motion.div>
                      );
                    })}
                  </motion.div>
                )}

                {activeTab === 'chat' && (
                  <motion.div
                    key="chat"
                    {...enterProps({ opacity: 0, y: 10 })}
                    {...exitProps({ opacity: 0, y: -10 })}
                    className="h-[400px]"
                  >
                    <TextChat roomId={id} />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </motion.div>

      {/* ─── AI Bots Info Modal ─── */}
      <AnimatePresence>
        {showBotInfo && (
          <div className="fixed inset-0 z-[999] flex items-center justify-center p-3 sm:p-4 md:p-6">
            {/* Backdrop */}
            <motion.div
              {...enterProps({ opacity: 0 })}
              {...exitProps({ opacity: 0 })}
              onClick={() => setShowBotInfo(false)}
              className="fixed inset-0 bg-black/80 backdrop-blur-md"
            />

            {/* Modal Card */}
            <motion.div
              {...enterProps({ opacity: 0, scale: 0.95, y: 20 }, { transition: { type: 'spring', damping: 25, stiffness: 300 } })}
              {...exitProps({ opacity: 0, scale: 0.95, y: 20 })}
              className="relative w-full max-w-lg max-h-[85vh] sm:max-h-[90vh] bg-[#0c0d10] border border-white/10 rounded-3xl sm:rounded-[2rem] p-5 sm:p-6 md:p-7 shadow-[0_25px_60px_rgba(0,0,0,0.85)] z-10 flex flex-col my-auto overflow-hidden"
            >

              {/* Close Button */}
              <button
                onClick={() => setShowBotInfo(false)}
                className="absolute top-4 right-4 sm:top-5 sm:right-5 p-2 rounded-xl bg-white/5 border border-white/10 text-slate-400 hover:text-white hover:bg-white/10 transition-all cursor-pointer z-20"
              >
                <X size={16} className="sm:w-[18px] sm:h-[18px]" />
              </button>

              {/* Modal Header */}
              <div className="flex items-center gap-3 sm:gap-3.5 mb-4 sm:mb-5 pr-10 shrink-0">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <h2 className="text-base sm:text-xl font-pixel uppercase tracking-tight text-white">AI Bidding Bots</h2>
                  </div>
                  <p className="text-[10px] sm:text-xs text-slate-400 font-medium mt-0.5">Automated franchise strategies & behavior</p>
                </div>
              </div>

              {/* Modal Body (Scrollable for smaller screens) */}
              <div className="space-y-3 sm:space-y-3.5 overflow-y-auto pr-1 custom-scrollbar flex-1">
                <p className="text-[11px] sm:text-xs text-slate-300 font-medium leading-relaxed bg-white/[0.02] border border-white/5 rounded-xl sm:rounded-2xl p-3 sm:p-3.5">
                  AI Bots act as autonomous franchise managers during the auction. They analyze player stats, manage purse budget, build balanced squads, and execute team-specific buying strategies.
                </p>

                {/* Feature Cards Grid */}
                <div className="grid grid-cols-1 gap-2.5 sm:gap-3">
                  {/* Tile 1 */}
                  <div className="flex items-start gap-2.5 sm:gap-3.5 p-3 sm:p-3.5 bg-white/[0.02] border border-white/5 rounded-xl hover:border-white/10 transition-colors">
                    <div>
                      <h4 className="text-[11px] sm:text-xs font-black uppercase tracking-widest text-white mb-0.5">Smart Bidding Engine</h4>
                      <p className="text-[10px] sm:text-[11px] text-slate-400 leading-relaxed">
                        Bots evaluate players using base price, star tier, role demand, and team bias — e.g., <span className="text-slate-200 font-bold">MI</span> chases pace bowlers, <span className="text-slate-200 font-bold">CSK</span> prioritizes all-rounders, and <span className="text-slate-200 font-bold">RCB</span> bids aggressively on marquee batsmen.
                      </p>
                    </div>
                  </div>

                  {/* Tile 2 */}
                  <div className="flex items-start gap-2.5 sm:gap-3.5 p-3 sm:p-3.5 bg-white/[0.02] border border-white/5 rounded-xl hover:border-white/10 transition-colors">
                    <div>
                      <h4 className="text-[11px] sm:text-xs font-black uppercase tracking-widest text-white mb-0.5">Purse & Slot Protection</h4>
                      <p className="text-[10px] sm:text-[11px] text-slate-400 leading-relaxed">
                        Bots calculate remaining budget dynamically, reserving <span className="text-white font-semibold">₹0.40 Cr</span> per required squad slot so they never get priced out prematurely.
                      </p>
                    </div>
                  </div>

                  {/* Tile 3 */}
                  <div className="flex items-start gap-2.5 sm:gap-3.5 p-3 sm:p-3.5 bg-white/[0.02] border border-white/5 rounded-xl hover:border-white/10 transition-colors">
                    <div>
                      <h4 className="text-[11px] sm:text-xs font-black uppercase tracking-widest text-white mb-0.5">Roster Balance Controls</h4>
                      <p className="text-[10px] sm:text-[11px] text-slate-400 leading-relaxed">
                        Bots strictly enforce overseas limit (max 8 per squad) and role caps to maintain authentic, realistic IPL team compositions.
                      </p>
                    </div>
                  </div>
                </div>

                {/* How to add box */}
                <div className="p-3.5 sm:p-4 bg-white/[0.02] border border-white/10 rounded-xl sm:rounded-2xl">
                  <div className="flex items-center gap-1.5 sm:gap-2 mb-1 sm:mb-1.5">
                    <Zap size={13} className="text-slate-300 sm:w-[14px] sm:h-[14px]" />
                    <h5 className="text-[11px] sm:text-xs font-black uppercase tracking-widest text-white">How to Add Bots</h5>
                  </div>
                  {isAdmin ? (
                    <p className="text-[10px] sm:text-xs text-slate-300 font-medium leading-relaxed">
                      As host, click <span className="text-white font-bold bg-white/10 px-1.5 py-0.5 rounded border border-white/15">Fill Bots</span> in the top header. This fills all unassigned franchise teams with AI managers so your auction runs at full capacity!
                    </p>
                  ) : (
                    <p className="text-[10px] sm:text-xs text-slate-300 font-medium leading-relaxed">
                      The room host can click <span className="text-white font-bold bg-white/10 px-1.5 py-0.5 rounded border border-white/15">Fill Bots</span> to assign AI managers to empty teams, allowing the auction to run smoothly even without 10 human players.
                    </p>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Host Exit Confirmation Dialog */}
      <AnimatePresence>
        {showExitConfirm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="w-full max-w-md bg-[#0c0d10] border border-white/10 p-6 sm:p-7 rounded-[1.75rem] shadow-2xl relative overflow-hidden text-left"
            >
              

              <h3 className="text-base sm:text-lg font-pixel uppercase tracking-wide text-white mb-2">
                Close Room & Exit?
              </h3>

              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed mb-4">
                Leaving will close and cancel this auction room for all waiting players.
              </p>

              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/5 mb-6 flex items-center gap-2.5 text-xs text-amber-300/90 font-medium">
                <Clock size={16} className="shrink-0 text-amber-400" />
                <span>You cannot create another auction for <strong>30 seconds</strong>.</span>
              </div>

              <div className="flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowExitConfirm(false)}
                  className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white font-bold text-xs uppercase tracking-wider transition-all cursor-pointer active:scale-95"
                >
                  Keep Room Open
                </button>
                <button
                  type="button"
                  onClick={handleConfirmExitAndCancel}
                  className="px-5 py-2.5 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-500/40 text-red-300 hover:text-red-200 font-bold text-xs uppercase tracking-wider transition-all cursor-pointer shadow-lg active:scale-95"
                >
                  Close & Exit
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Retained Squad Inspection Dialog */}
      <AnimatePresence>
        {inspectingRetentionsTeam && IPL_2027_RETENTIONS[inspectingRetentionsTeam] && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="w-full max-w-2xl bg-[#0c0d10] border border-white/10 p-5 sm:p-6 rounded-[1.75rem] shadow-2xl relative overflow-hidden text-left flex flex-col max-h-[85vh]"
            >
              {/* Header */}
              <div className="flex items-center justify-between pb-4 border-b border-white/10 shrink-0">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white/5 border border-white/10 p-1.5 flex items-center justify-center">
                    <img
                      src={TEAMS.find(t => t.id === inspectingRetentionsTeam)?.logo}
                      alt={inspectingRetentionsTeam}
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div>
                    <h3 className="text-sm sm:text-base font-pixel uppercase tracking-wide text-white">
                      {TEAMS.find(t => t.id === inspectingRetentionsTeam)?.name || inspectingRetentionsTeam}
                    </h3>
                    <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">
                      TATA IPL 2027 Official Retentions
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setInspectingRetentionsTeam(null)}
                  className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-white/5 transition-colors cursor-pointer"
                  title="Close"
                >
                  <X size={18} />
                </button>
              </div>

              {/* Stats overview */}
              <div className="grid grid-cols-3 gap-2 py-3.5 border-b border-white/5 shrink-0">
                <div className="bg-white/[0.02] p-2.5 rounded-xl border border-white/5 text-center">
                  <span className="text-[7.5px] font-black text-slate-500 uppercase tracking-widest block mb-0.5">Remaining Purse</span>
                  <span className="text-xs sm:text-sm font-mono font-bold text-emerald-400">
                    ₹{formatCrores(IPL_2027_RETENTIONS[inspectingRetentionsTeam].remainingPurse, 2)} Cr
                  </span>
                </div>
                <div className="bg-white/[0.02] p-2.5 rounded-xl border border-white/5 text-center">
                  <span className="text-[7.5px] font-black text-slate-500 uppercase tracking-widest block mb-0.5">Committed Spent</span>
                  <span className="text-xs sm:text-sm font-mono font-bold text-slate-300">
                    ₹{formatCrores(IPL_2027_RETENTIONS[inspectingRetentionsTeam].totalSpent, 2)} Cr
                  </span>
                </div>
                <div className="bg-white/[0.02] p-2.5 rounded-xl border border-white/5 text-center">
                  <span className="text-[7.5px] font-black text-slate-500 uppercase tracking-widest block mb-0.5">Retained Players</span>
                  <span className="text-xs sm:text-sm font-mono font-bold text-white">
                    {IPL_2027_RETENTIONS[inspectingRetentionsTeam].players?.length || 0} / 25
                  </span>
                </div>
              </div>

              {/* Roster List */}
              <div className="overflow-y-auto pr-1 py-3 space-y-2 flex-1">
                {IPL_2027_RETENTIONS[inspectingRetentionsTeam].players?.map((player) => (
                  <div
                    key={player.id}
                    className="flex items-center justify-between p-2.5 sm:p-3 bg-white/[0.02] border border-white/5 rounded-xl hover:border-white/10 transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="truncate">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-bold text-white tracking-tight">{player.name}</span>
                          {player.isOverseas && (
                            <span className="text-[8px] font-black bg-purple-500/20 text-purple-300 border border-purple-500/30 px-1 py-0.2 rounded uppercase">
                              Overseas
                            </span>
                          )}
                          {player.isTraded && (
                            <span className="text-[8px] font-black bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 px-1 py-0.2 rounded uppercase">
                              Traded
                            </span>
                          )}
                        </div>
                        <span className="text-[9px] font-medium text-slate-400 uppercase tracking-wider block mt-0.5">
                          {player.role}
                        </span>
                      </div>
                    </div>
                    <div className="text-right shrink-0 pl-2">
                      <span className="text-xs sm:text-sm font-mono font-bold text-emerald-400">
                        ₹{formatCrores(player.price, 2)} Cr
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {/* Footer */}
              <div className="pt-3 border-t border-white/10 flex items-center justify-end shrink-0">
                <button
                  type="button"
                  onClick={() => setInspectingRetentionsTeam(null)}
                  className="px-5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white font-bold text-xs uppercase tracking-wider transition-all cursor-pointer active:scale-95"
                >
                  Close Roster
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <Footer />
    </div>
  );
};

export default Lobby;
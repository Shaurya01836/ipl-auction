import React, { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { toPng } from 'html-to-image';
import BidPaddleSvg from '../components/BidPaddleSvg';
import { TEAM_SLOGANS } from '../data/slogans';
import confetti from 'canvas-confetti';
import { useParams, useNavigate, Navigate } from 'react-router-dom';
import { useAuction } from '../contexts/AuctionContext';
import { useAuth } from '../contexts/AuthContext';
import { IPL_PLAYERS } from '../data/players';
import { computeExtendedTimerEndsAt } from '../lib/auctionTransactions';
import {
   History,
   AlertCircle,
   Timer,
   Copy,
   MessageSquare,
   Settings as SettingsIcon,
   Home,
   Pause,
   XCircle,
   Users,
   List,
   Download,
   Gavel,
   X,
   CheckCircle2,
   PlayCircle,
   ChevronDown,
   ShieldAlert,
   Eye,
   FastForward,
   SkipForward,
   Loader2
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

import { TEAMS, getTeamsForMode, findTeamById } from '../data/teams';
import TextChat from '../components/TextChat';
import PageLoader from '../components/PageLoader';
import PageBackground from '../components/PageBackground';
import ConfirmDialog from '../components/ConfirmDialog';
import AuctionCountdown from '../components/AuctionCountdown';
import { AuctionRoomAd, AuctionTeamsInFeedAd, AuctionSidebarActivityAd, DEFAULT_AUCTION_ROOM_SLOT } from '../components/AdSlot';
import useRoomServer from '../hooks/useRoomServer';
import { SERVER_LOCAL, withServerParam } from '../lib/auctionServers';
import { joinOnFirstSnapshot } from '../lib/roomSocket';
import { isLocalRoom, loadLocalSoloRoom } from '../lib/localAuctionEngine';
import useDocumentTitle from '../hooks/useDocumentTitle';
import { ALL_PLAYERS, auctionPlayerById, bandSetLabel, getNextBidAmount, generatePlayerOrder, getPlayerByOrderIndex, getPlayerPoolForMode, modernSetIndex, modernSetNames } from '../lib/auctionRules';
import {
   computeTeamSpent,
   countOverseas,
   formatCrores,
   formatPurse,
   getPlayerAvatar,
   getActivityResultPlayer,
   isOverseasPlayer,
   r2,
   toFiniteNumber,
} from '../lib/auctionDisplay';

const ROLE_THEMES = {
   'Batsman': { border: 'border-amber-500/30', badge: 'text-amber-300 bg-amber-500/10 border-amber-500/20' },
   'Bowler': { border: 'border-emerald-500/30', badge: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/20' },
   'All-Rounder': { border: 'border-purple-500/30', badge: 'text-purple-300 bg-purple-500/10 border-purple-500/20' },
   'Wicket-Keeper': { border: 'border-sky-500/30', badge: 'text-sky-300 bg-sky-500/10 border-sky-500/20' },
};

const AuctionRoom = () => {
   const { id } = useParams();
   useDocumentTitle(`Auction Room #${id || ''} | CrickAuction`, 'Live multiplayer IPL Auction bidding arena.', true);
   const navigate = useNavigate();
   const { server, ready: serverReady } = useRoomServer(id);
   const {
      currentAuction,
      team: contextTeam,
      roomTeams,
      loading,
      placeBid,
      joinAuction,
      joinRoomDb,
      endPlayerAuction,
      pauseAuction,
      resumeAuction,
      endAuction,
      messages,
      updateRoomSettings,
      kickPlayer,
      passCurrentLot,
      votePassLot,
      skipCurrentPlayerSolo,
      fastForwardAuctionSolo,
      getSyncedTime,
      soloLockStatus,
      takeOverSoloAuction
   } = useAuction();
   const { user } = useAuth();
   const [error, setError] = useState('');
   const [copied, setCopied] = useState(false);
   const [showPlayersOverlay, setShowPlayersOverlay] = useState(false);
   const [activeOverlayTab, setActiveOverlayTab] = useState('pool');
   const [searchQuery] = useState('');
   const [selectedTeamId, setSelectedTeamId] = useState(null);
   const [mobileTab, setMobileTab] = useState('arena'); // arena, squad, activity, chat
   const [showSettings, setShowSettings] = useState(false);
   const [showParticipantsOverlay, setShowParticipantsOverlay] = useState(false);
   const [showEndConfirm, setShowEndConfirm] = useState(false);
   const [isEnding, setIsEnding] = useState(false);
   const [sidebarTab, setSidebarTab] = useState('activity'); // activity or chat

   // ─── Chat unread indicator (100% client-side from existing WebSocket messages) ───
   const chatMessages = useMemo(
      () => (messages || []).filter(m => m.type === 'text' || m.type === 'gif' || !m.type),
      [messages]
   );
   const [unreadChat, setUnreadChat] = useState(0);
   const [windowFocused, setWindowFocused] = useState(() =>
      typeof document === 'undefined' ? true : document.visibilityState === 'visible'
   );
   const chatReadRef = useRef(null);
   const chatInitRef = useRef(false);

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

   useEffect(() => {
      chatInitRef.current = false;
      try {
         chatReadRef.current = id ? window.localStorage.getItem(`auction_chat_read_${id}`) : null;
      } catch {
         chatReadRef.current = null;
      }
      setUnreadChat(0);
   }, [id]);

   useEffect(() => {
      const latest = chatMessages[chatMessages.length - 1];
      if (!latest) return;

      if (!chatInitRef.current && !chatReadRef.current) {
         chatInitRef.current = true;
         chatReadRef.current = latest.id;
         try { window.localStorage.setItem(`auction_chat_read_${id}`, latest.id); } catch { /* storage disabled */ }
         setUnreadChat(0);
         return;
      }
      chatInitRef.current = true;

      const isDesktop = typeof window === 'undefined' || window.matchMedia('(min-width: 768px)').matches;
      const isChatVisible = isDesktop ? sidebarTab === 'chat' : mobileTab === 'chat';

      if (isChatVisible && windowFocused) {
         if (chatReadRef.current !== latest.id) {
            chatReadRef.current = latest.id;
            try { window.localStorage.setItem(`auction_chat_read_${id}`, latest.id); } catch { /* storage disabled */ }
         }
         setUnreadChat(0);
         return;
      }

      let count = 0;
      for (let i = chatMessages.length - 1; i >= 0; i--) {
         if (chatMessages[i].id === chatReadRef.current) break;
         if (chatMessages[i].userId !== user?.uid) count++;
      }
      setUnreadChat(count);
   }, [chatMessages, sidebarTab, mobileTab, windowFocused, id, user?.uid]);
   const celebrationAudioRef = useRef(null);
   const fallbackAudioRef = useRef(null);
   const redirectedToLobbyRef = useRef(false);
   const roomShellCleanupRef = useRef(null);

   // On laptops 100dvh can stay stale after a refresh or a DevTools emulation
   // switch, which makes the panels taller than their content and leaves nothing
   // to scroll. Pin the desktop shell to the live height; on mobile the shell is
   // `fixed inset-0`, so the viewport itself sizes it.
   const bindRoomShell = useCallback((node) => {
      roomShellCleanupRef.current?.();
      roomShellCleanupRef.current = null;
      if (!node) return;

      const syncHeight = () => {
         const mobile = !window.matchMedia('(min-width: 768px)').matches;
         node.style.height = mobile && window.innerHeight ? `${window.innerHeight}px` : '';
      };

      syncHeight();
      window.addEventListener('resize', syncHeight);
      window.addEventListener('orientationchange', syncHeight);
      roomShellCleanupRef.current = () => {
         node.style.height = '';
         window.removeEventListener('resize', syncHeight);
         window.removeEventListener('orientationchange', syncHeight);
      };
   }, []);
   const [newTimerValue, setNewTimerValue] = useState(currentAuction?.settings?.bidTimer || 10);
   const [optimisticState, setOptimisticState] = useState(null);
   const [joiningTeam, setJoiningTeam] = useState(null);
   const [banError, setBanError] = useState(null);
   const [isBiddingInFlight, setIsBiddingInFlight] = useState(false);
   const [spectateMode, setSpectateMode] = useState(() => {
      const params = new URLSearchParams(window.location.search);
      return params.get('spectate') === 'true';
   });

   // Clear optimistic state when DB catches up, player changes, or lot finalizes
   useEffect(() => {
      if (!optimisticState) return;
      const dbLive = currentAuction?.currentAuction;
      if (!dbLive) return;

      const shouldClear =
         dbLive.playerId !== optimisticState.playerId ||
         dbLive.currentBid >= optimisticState.currentBid ||
         dbLive.status !== 'bidding' ||
         dbLive.highBidderId === user?.uid;

      if (shouldClear) {
         setOptimisticState(null);
      }
   }, [
      currentAuction?.currentAuction?.currentBid,
      currentAuction?.currentAuction?.playerId,
      currentAuction?.currentAuction?.status,
      currentAuction?.currentAuction?.highBidderId,
      optimisticState,
      user?.uid
   ]);

   const displayAuctionState = optimisticState || currentAuction?.currentAuction || currentAuction?.currentLot;

   // Solo vs AI bots detection: strictly device-local rooms
   const isSoloVsBots = useMemo(() => {
      return server === SERVER_LOCAL || isLocalRoom(id, server);
   }, [server, id]);

   // Effective team: use context team, or in solo rooms derive the human team from roomTeams/currentAuction
   const team = useMemo(() => {
      const t = contextTeam || (isSoloVsBots ? (roomTeams || []).find(doc => doc.userId === user?.uid || !String(doc.userId).startsWith('bot_')) : null);
      if (!t) return null;
      return {
         ...t,
         id: t.teamId || t.id,
         teamId: t.teamId || t.id,
         team: t.teamId || t.id,
      };
   }, [contextTeam, isSoloVsBots, roomTeams, user?.uid]);

   const [isSkippingLot, setIsSkippingLot] = useState(false);
   const [isFastForwarding, setIsFastForwarding] = useState(false);
   const [showFastForwardConfirm, setShowFastForwardConfirm] = useState(false);

   // Multiplayer consensus pass tracking
   const activeHumans = useMemo(() => {
      return (currentAuction?.players || []).filter(p => p.team && !p.isBot && !String(p.id).startsWith('bot_'));
   }, [currentAuction?.players]);

   const requiredPassHumans = activeHumans;

   const currentPasses = displayAuctionState?.passes || {};
   const passedCount = requiredPassHumans.filter(p => currentPasses[p.id]).length;
   const totalRequired = Math.max(1, requiredPassHumans.length);
   const hasUserPassed = Boolean(currentPasses[user?.uid]);

   const handleSoloSkip = async () => {
      if (isSkippingLot) return;
      const status = displayAuctionState?.status;
      if (status !== 'bidding' && status !== 'sold' && status !== 'unsold') return;
      setIsSkippingLot(true);
      try {
         await votePassLot(id, user?.uid);
      } catch (err) {
         console.warn('[auction] Pass lot error', err);
      } finally {
         setTimeout(() => setIsSkippingLot(false), 400);
      }
   };

   const handleSoloFastForward = async () => {
      if (isFastForwarding) return;
      setIsFastForwarding(true);
      try {
         await fastForwardAuctionSolo(id);
         navigate(withServerParam(`/summary/${id}`, server));
      } catch (err) {
         console.warn('[auction] Fast-forward error', err);
         setIsFastForwarding(false);
      }
   };

   const configuredBidTimer = toFiniteNumber(currentAuction?.settings?.bidTimer, 10);
   const isTimerPaused = displayAuctionState?.status === 'paused';

   const roomMode = currentAuction?.auctionType || currentAuction?.type || 'mega';
   const modeTeams = useMemo(() => getTeamsForMode(roomMode), [roomMode]);

   // Real-time team ratings calculated entirely in browser memory (0 DB / infra cost)
   const liveTeamRatings = useMemo(() => {
      const ratingMap = {};
      const minPlayersForRating = toFiniteNumber(currentAuction?.squadLimit, 25) <= 5 ? 2 : 3;

      modeTeams.forEach(team => {
         const teamDoc = roomTeams.find(doc => doc.teamId === team.id);
         const squad = teamDoc?.squad || [];

         let totalRating = 0;
         let ratedPlayersCount = 0;

         squad.forEach(member => {
            const pid = typeof member === 'string' ? member : member.id;
            const pInfo = auctionPlayerById(pid, currentAuction);
            if (pInfo?.rating) {
               totalRating += pInfo.rating;
               ratedPlayersCount += 1;
            }
         });

         const avgRating = ratedPlayersCount > 0 ? (totalRating / ratedPlayersCount).toFixed(1) : null;

         ratingMap[team.id] = {
            totalRating,
            avgRating,
            showRating: ratedPlayersCount >= minPlayersForRating,
            minPlayersForRating,
            playerCount: squad.length
         };
      });

      // Sorted ranking descending by avgRating, then totalRating, then team name
      const rankedTeams = [...modeTeams].sort((a, b) => {
         const rA = ratingMap[a.id]?.avgRating ? parseFloat(ratingMap[a.id].avgRating) : 0;
         const rB = ratingMap[b.id]?.avgRating ? parseFloat(ratingMap[b.id].avgRating) : 0;
         if (rB !== rA) return rB - rA;

         const tA = ratingMap[a.id]?.totalRating || 0;
         const tB = ratingMap[b.id]?.totalRating || 0;
         if (tB !== tA) return tB - tA;

         return a.name.localeCompare(b.name);
      });

      return { ratingMap, rankedTeams };
   }, [roomTeams, modeTeams, currentAuction?.squadLimit, currentAuction?.settings?.miniRoster]);

   // Audio unlocker for mobile devices
   useEffect(() => {
      if (!celebrationAudioRef.current) {
         celebrationAudioRef.current = new Audio();
      }
      const unlockAudio = () => {
         if (celebrationAudioRef.current) {
            celebrationAudioRef.current.src = "data:audio/mp3;base64,//NExAAAAANIAAAAAExBTUUzLjEwMKqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq";
            celebrationAudioRef.current.play().then(() => {
               celebrationAudioRef.current.pause();
               celebrationAudioRef.current.currentTime = 0;
            }).catch(() => { });
         }
      };

      window.addEventListener('click', unlockAudio, { once: true });
      window.addEventListener('touchstart', unlockAudio, { once: true });

      return () => {
         window.removeEventListener('click', unlockAudio);
         window.removeEventListener('touchstart', unlockAudio);
      };
   }, []);


   // Sync room status (redirect if waiting or completed)
   useEffect(() => {
      if (!serverReady) return;
      if (currentAuction?.status === 'completed') {
         navigate(withServerParam(`/summary/${id}`, server), { replace: true });
      } else if (currentAuction?.status === 'waiting') {
         navigate(withServerParam(`/lobby/${id}`, server), { replace: true });
      }
   }, [currentAuction?.status, id, navigate, server, serverReady]);

   // Missing-auth redirects must happen in an effect, never during render.
   useEffect(() => {
      if (!serverReady) return;
      if (!user && !loading && !redirectedToLobbyRef.current) {
         redirectedToLobbyRef.current = true;
         navigate(withServerParam(`/lobby/${id}`, server), { replace: true });
      }
   }, [user, loading, id, navigate, server, serverReady]);

   const TEAM_SONGS = {
      'csk': '/CSK.mp3',
      'mi': '/MI.mp3',
      'rcb': '/RCB.mp3',
      'kkr': '/KKR.mp3',
      'dc': '/DC.mp3',
      'pbks': '/PBKS.mp3',
      'rr': '/RR.mp3',
      'srh': '/SRH.mp3',
      'lsg': '/LSG.mp3',
      'gt': '/GT.mp3',
   };

   useEffect(() => {
      if (user) setSelectedTeamId(user.uid);
   }, [user]);


   const currentPlayer = useMemo(() => {
      const pool = getPlayerPoolForMode(roomMode);
      const id = displayAuctionState?.playerId;
      return auctionPlayerById(id, currentAuction) || pool[0];
   }, [displayAuctionState?.playerId, currentAuction?.settings?.miniRoster, roomMode]);

   const loadSavedVoiceSettings = () => {
      if (typeof window === 'undefined') return null;
      try {
         const raw = window.localStorage.getItem('crickauction_voice_settings');
         return raw ? JSON.parse(raw) : null;
      } catch {
         return null;
      }
   };

   const [isTtsEnabled, setIsTtsEnabled] = useState(() => {
      const saved = loadSavedVoiceSettings();
      return saved?.enabled !== undefined ? Boolean(saved.enabled) : true;
   });
   const [ttsSpeed, setTtsSpeed] = useState(() => {
      const saved = loadSavedVoiceSettings();
      return typeof saved?.speed === 'number' ? saved.speed : 1.15;
   });
   const [ttsPitch, setTtsPitch] = useState(() => {
      const saved = loadSavedVoiceSettings();
      return typeof saved?.pitch === 'number' ? saved.pitch : 0.95;
   });
   const [availableVoices, setAvailableVoices] = useState([]);
   const [selectedVoiceName, setSelectedVoiceName] = useState(() => {
      const saved = loadSavedVoiceSettings();
      return typeof saved?.voiceName === 'string' ? saved.voiceName : '';
   });

   // Persist voice settings to localStorage whenever changed
   useEffect(() => {
      if (typeof window === 'undefined') return;
      try {
         window.localStorage.setItem('crickauction_voice_settings', JSON.stringify({
            enabled: isTtsEnabled,
            speed: ttsSpeed,
            pitch: ttsPitch,
            voiceName: selectedVoiceName,
         }));
      } catch {
         // Storage disabled / private mode
      }
   }, [isTtsEnabled, ttsSpeed, ttsPitch, selectedVoiceName]);

   const lastSpokenPlayerIdRef = useRef(null);
   const lastSpokenBidRef = useRef(0);
   const lastSpokenStatusRef = useRef(null);

   // Indian currency speech formatter
   const formatPriceForSpeech = (amount) => {
      if (amount === 0) return "zero crores";
      if (amount < 1) {
         const lakhs = Math.round(amount * 100);
         return `${lakhs} lakh${lakhs !== 1 ? 's' : ''}`;
      } else {
         const crores = Math.floor(amount);
         const lakhs = Math.round((amount - crores) * 100);
         if (lakhs === 0) {
            return `${crores} crore${crores !== 1 ? 's' : ''}`;
         }
         return `${crores} crore${crores !== 1 ? 's' : ''} ${lakhs} lakh${lakhs !== 1 ? 's' : ''}`;
      }
   };

   // Curated list of high-quality, natural-sounding English voice patterns
   const getVoiceLabel = (name) => {
      const cleanName = name.toLowerCase();
      if (cleanName.includes("neerja")) return "Neerja (Authentic Indian Female)";
      if (cleanName.includes("rishi")) return "Rishi (Authentic Indian Male)";
      if (cleanName.includes("daniel")) return "Daniel (Classic UK Auctioneer)";
      if (cleanName.includes("david")) return "David (Professional Deep Male)";
      if (cleanName.includes("samantha")) return "Samantha (Natural US Female)";
      if (cleanName.includes("google us")) return "Google US English (Clear)";
      if (cleanName.includes("google uk male")) return "Google UK Male (Sleek)";
      if (cleanName.includes("google uk female")) return "Google UK Female (Refined)";

      return name.replace("Microsoft", "").replace("Google", "").replace("Desktop", "").replace("Natural", "").trim();
   };

   // Fetch browser English voices (curated list of 3-5 real-sounding voices)
   useEffect(() => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
         const updateVoices = () => {
            const voices = window.speechSynthesis.getVoices();

            const targetPatterns = [
               "Microsoft David",
               "David",
               "Google US English",
               "Google UK English Male",
               "Google UK English Female",
               "Neerja",
               "Daniel",
               "Samantha",
               "Rishi"
            ];

            let filtered = voices.filter(v =>
               v.lang.startsWith('en') &&
               targetPatterns.some(pattern => v.name.toLowerCase().includes(pattern.toLowerCase()))
            );

            // Deduplicate by display label, preferring "Online" or "Natural" high-quality voice versions
            const uniqueMap = new Map();
            filtered.forEach(v => {
               const label = getVoiceLabel(v.name);
               const cleanName = v.name.toLowerCase();
               if (!uniqueMap.has(label) || cleanName.includes("online") || cleanName.includes("natural")) {
                  uniqueMap.set(label, v);
               }
            });
            filtered = Array.from(uniqueMap.values());

            // Prioritize David at the top
            filtered.sort((a, b) => {
               const aDavid = a.name.toLowerCase().includes("david");
               const bDavid = b.name.toLowerCase().includes("david");
               if (aDavid && !bDavid) return -1;
               if (!aDavid && bDavid) return 1;
               return 0;
            });

            if (filtered.length === 0) {
               filtered = voices.filter(v => v.lang.startsWith('en')).slice(0, 5);
            } else {
               filtered = filtered.slice(0, 5);
            }

            // Include user's saved voice if present on device
            if (selectedVoiceName) {
               const savedMatch = voices.find(v => v.name === selectedVoiceName);
               if (savedMatch && !filtered.some(v => v.name === selectedVoiceName)) {
                  filtered.unshift(savedMatch);
               }
            } else if (filtered.length > 0) {
               const defaultVoice = filtered.find(v => v.name.toLowerCase().includes("david")) ||
                  filtered.find(v =>
                     v.name.includes("Neerja") ||
                     v.name.includes("Daniel") ||
                     v.name.includes("Rishi") ||
                     v.name.includes("Google US")
                  ) || filtered[0];

               if (defaultVoice) {
                  setSelectedVoiceName(defaultVoice.name);
               }
            }

            setAvailableVoices(filtered);
         };

         updateVoices();
         if (window.speechSynthesis.onvoiceschanged !== undefined) {
            window.speechSynthesis.onvoiceschanged = updateVoices;
         }
      }
   }, [selectedVoiceName]);

   // Core Text-to-Speech call
   const speak = (text) => {
      if (!isTtsEnabled) return;
      if ('speechSynthesis' in window) {
         window.speechSynthesis.cancel(); // cancel any active or queued speech immediately
         const utterance = new SpeechSynthesisUtterance(text);
         const voices = window.speechSynthesis.getVoices();

         const chosenVoice = voices.find(v => v.name === selectedVoiceName) || voices.find(v => v.name.toLowerCase().includes("david")) || voices.find(v => v.lang.startsWith('en')) || voices[0];
         if (chosenVoice) {
            utterance.voice = chosenVoice;
         }
         utterance.rate = ttsSpeed;
         utterance.pitch = ttsPitch;
         window.speechSynthesis.speak(utterance);
      }
   };

   // TTS Live Auctioneer Sync Hook
   useEffect(() => {
      if (currentAuction?.status !== 'active' || !displayAuctionState) return;

      const playerId = displayAuctionState.playerId;
      const currentBid = displayAuctionState.currentBid || 0;
      const status = displayAuctionState.status;
      const highBidderTeamId = displayAuctionState.highBidderTeamId;

      if (status === 'paused') {
         if (lastSpokenStatusRef.current !== 'paused') {
            lastSpokenStatusRef.current = 'paused';
            if ('speechSynthesis' in window) {
               window.speechSynthesis.cancel();
            }
            speak("Auction paused by Admin.");
         }
         return;
      }

      if (status === 'bidding') {
         // Resuming from pause
         if (lastSpokenStatusRef.current === 'paused') {
            lastSpokenStatusRef.current = 'bidding';
            speak("Auction resumed. Bidding is open.");
            return;
         }

         // 1. A new player is up for bidding
         if (lastSpokenPlayerIdRef.current !== playerId) {
            lastSpokenPlayerIdRef.current = playerId;
            lastSpokenBidRef.current = 0;
            lastSpokenStatusRef.current = 'bidding';

            const pName = currentPlayer?.name || "Player";
            const pRole = currentPlayer?.role || "";
            const baseValStr = formatPriceForSpeech(currentPlayer?.basePrice || 0);
            speak(`Now up for auction: ${pName}, a ${pRole}. Starting with a base price of ${baseValStr}. Do I see a bid?`);
         }
         // 2. A new bid is placed
         else if (currentBid > lastSpokenBidRef.current) {
            lastSpokenBidRef.current = currentBid;
            const teamName = findTeamById(highBidderTeamId)?.name || highBidderTeamId || "a manager";
            const bidValStr = formatPriceForSpeech(currentBid);

            const bidPhrases = [
               `We have ${bidValStr} from ${teamName}!`,
               `Bid is ${bidValStr} with ${teamName}!`,
               `${teamName} bids ${bidValStr}!`,
               `${bidValStr} is bid by ${teamName}!`
            ];
            const chosenPhrase = bidPhrases[Math.floor(Math.random() * bidPhrases.length)];
            speak(chosenPhrase);
         }
      } else if (status === 'sold' && lastSpokenStatusRef.current !== 'sold') {
         lastSpokenStatusRef.current = 'sold';
         const teamName = findTeamById(highBidderTeamId)?.name || highBidderTeamId || "a franchise";
         const bidValStr = formatPriceForSpeech(currentBid);
         speak(`Sold! ${currentPlayer?.name || "Player"} goes to ${teamName} for ${bidValStr}!`);
      } else if (status === 'unsold' && lastSpokenStatusRef.current !== 'unsold') {
         lastSpokenStatusRef.current = 'unsold';
         speak(`${currentPlayer?.name || "Player"} is unsold.`);
      }
   }, [displayAuctionState?.playerId, displayAuctionState?.currentBid, displayAuctionState?.status, currentAuction?.status, isTtsEnabled, currentPlayer]);

   // Cancel all TTS speech when room is unmounted (cleanup)
   useEffect(() => {
      return () => {
         if ('speechSynthesis' in window) {
            window.speechSynthesis.cancel();
         }
      };
   }, []);

   const isAdmin = isSoloVsBots || currentAuction?.hostId === user?.uid;
   const currentBid = displayAuctionState?.currentBid || 0;
   const nextBidAmount = getNextBidAmount(currentPlayer, currentBid);
   const isMini = currentAuction?.auctionType === 'mini' || currentAuction?.type === 'mini';

   const playerCategories = useMemo(() => {
      const soldIds = new Set();
      const soldWithBids = {};
      roomTeams.forEach(t => {
         (t.squad || []).forEach(p => {
            soldIds.add(p.id);
            soldWithBids[p.id] = { bid: p.bid, teamId: t.teamId };
         });
      });

      const rawOrder = currentAuction?.playerOrder;
      const parsedOrder = Array.isArray(rawOrder)
         ? rawOrder
         : (rawOrder && typeof rawOrder === 'object')
           ? Object.keys(rawOrder).sort((a, b) => Number(a) - Number(b)).map(k => rawOrder[k])
           : [];
      const playerOrder = parsedOrder.length > 0
         ? parsedOrder
         : generatePlayerOrder(currentAuction?.auctionType || 'mega');

      const currentPlayerId = displayAuctionState?.playerId;
      const modePool = getPlayerPoolForMode(roomMode);
      const currentPlayerIndexInOrder = playerOrder.findIndex(idx => modePool[idx]?.id === currentPlayerId);

      const upcoming = [];
      const sold = [];
      const unsold = [];

      playerOrder.forEach((idx, i) => {
         const p = getPlayerByOrderIndex(idx, roomMode);
         if (!p) return;
         if (soldIds.has(p.id)) {
            sold.push({ ...p, ...soldWithBids[p.id] });
         } else if (currentPlayerIndexInOrder !== -1 && i < currentPlayerIndexInOrder) {
            unsold.push(p);
         } else {
            upcoming.push(p);
         }
      });

      const grouped = ['mega', 'sprint5', 'sprint11'].includes(roomMode);
      // Rooms created before rating-based sets retain their original draw.
      const setIndices = grouped ? playerOrder.filter(i => modePool[i]).map(i => modernSetIndex(modePool[i])) : [];
      const legacy = setIndices.some((set, i) => i > 0 && set < setIndices[i - 1]);
      const officialMini = roomMode === 'mini' && playerOrder.some(i => modePool[i]?.miniSetNumber);
      const poolSet = p => grouped
         ? (legacy ? p.set : modernSetNames[modernSetIndex(p)])
         : officialMini
            ? (p.miniSetNumber ? `Set ${p.miniSetNumber} · ${p.set}` : 'Custom releases')
         : ['mini', 'legends'].includes(roomMode)
            ? bandSetLabel(p)
            : '';
      return { upcoming, sold, unsold, poolSet };
   }, [currentAuction?.playerOrder, currentAuction?.auctionType, currentAuction?.type, displayAuctionState?.playerId, roomTeams]);

   const playerSections = useMemo(() => {
      let players = [];
      if (activeOverlayTab === 'pool') {
         players = playerCategories.upcoming;
      }
      else if (activeOverlayTab === 'sold') players = playerCategories.sold;
      else if (activeOverlayTab === 'unsold') players = playerCategories.unsold;
      else if (activeOverlayTab === 'leaderboard') {
         players = [...playerCategories.sold].sort((a, b) => b.bid - a.bid);
      }

      const query = searchQuery.toLowerCase();
      const matches = players.filter(p => {
         const set = activeOverlayTab === 'pool' ? playerCategories.poolSet(p) || p.set : !isMini && p.set;
         return p.name.toLowerCase().includes(query) ||
            p.role.toLowerCase().includes(query) ||
            (set || '').toLowerCase().includes(query);
      });
      const groups = new Map();
      for (const player of matches) {
         const label = activeOverlayTab === 'pool' ? playerCategories.poolSet(player) : '';
         if (!groups.has(label)) groups.set(label, []);
         groups.get(label).push(player);
      }
      if (activeOverlayTab === 'pool') {
         for (const group of groups.values()) group.sort((a, b) => a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id));
      }
      return [...groups.entries()];
   }, [activeOverlayTab, isMini, playerCategories, searchQuery]);

   useEffect(() => {
      if (!serverReady || !id || !user?.uid) return;
      return joinAuction(id, user.uid, server, joinOnFirstSnapshot(user.uid, async () => {
         try {
            await joinRoomDb(id, user.uid, { name: user.displayName || 'Manager' }, server);
         } catch (e) {
            if (e?.message?.includes("kicked")) {
               setBanError(e.message);
            } else {
               // Non-blocking: the live subscription still connects the user.
               console.warn('[auction] Auto-join failed', e);
            }
         }
      }));
   }, [id, user?.uid, user?.displayName, joinAuction, joinRoomDb, server, serverReady]);

   useEffect(() => {
      if (currentAuction && user) {
         const isUserBanned = currentAuction.bannedPlayers?.includes(user.uid);
         if (isUserBanned) {
            setBanError("You have been kicked from this room and cannot rejoin.");
         }
      }
   }, [currentAuction, user]);

   const audioCtxRef = useRef(null);
   const hasUserGestureRef = useRef(false);

   useEffect(() => {
      if (typeof window === 'undefined') return;
      const unlockAudio = () => {
         hasUserGestureRef.current = true;
         if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
            audioCtxRef.current.resume().catch(() => {});
         }
      };
      window.addEventListener('pointerdown', unlockAudio, { passive: true });
      window.addEventListener('keydown', unlockAudio, { passive: true });
      return () => {
         window.removeEventListener('pointerdown', unlockAudio);
         window.removeEventListener('keydown', unlockAudio);
      };
   }, []);

   const playBeep = useCallback((freq = 440, duration = 0.1) => {
      if (displayAuctionState?.status === 'paused') return;
      const canPlay = hasUserGestureRef.current || (typeof navigator !== 'undefined' && navigator.userActivation?.hasBeenActive);
      if (!canPlay) return;
      try {
         if (!audioCtxRef.current) {
            audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)();
         }
         const audioCtx = audioCtxRef.current;
         if (audioCtx.state === 'suspended') {
            audioCtx.resume().catch(() => {});
         }
         if (audioCtx.state !== 'running') return;
         const oscillator = audioCtx.createOscillator();
         const gainNode = audioCtx.createGain();

         oscillator.type = 'sine';
         oscillator.frequency.setValueAtTime(freq, audioCtx.currentTime);
         gainNode.gain.setValueAtTime(0.1, audioCtx.currentTime);
         gainNode.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + duration);

         oscillator.connect(gainNode);
         gainNode.connect(audioCtx.destination);

         oscillator.start();
         oscillator.stop(audioCtx.currentTime + duration);
      } catch {
         // AudioContext can be unavailable or blocked; beeps are non-critical.
      }
   }, [displayAuctionState?.status]);

   // Release only resources owned by this component when it unmounts.
   useEffect(() => {
      return () => {
         const audio = celebrationAudioRef.current;
         if (audio) {
            try {
               audio.pause();
               audio.currentTime = 0;
               audio.removeAttribute('src');
               audio.load();
            } catch (e) {
               console.warn('[auction audio] Failed to release celebration audio', e);
            }
         }

         const fallback = fallbackAudioRef.current;
         if (fallback) {
            try {
               fallback.pause();
               fallback.currentTime = 0;
               fallback.removeAttribute('src');
               fallback.load();
            } catch (e) {
               console.warn('[auction audio] Failed to release fallback audio', e);
            }
            fallbackAudioRef.current = null;
         }

         const ctx = audioCtxRef.current;
         if (ctx && ctx.state !== 'closed') {
            ctx.close().catch(() => {
               // The context may already be closing; nothing else to release.
            });
         }

         if ('speechSynthesis' in window) {
            window.speechSynthesis.cancel();
            window.speechSynthesis.onvoiceschanged = null;
         }
      };
   }, []);


   const lastHandledSoundStatusRef = useRef(null);

   useEffect(() => {
      const status = displayAuctionState?.status;
      let rafId;

      if (status === 'sold') {
         const currentKey = `sold_${displayAuctionState?.highBidderTeamId}_${displayAuctionState?.currentBid}`;
         if (lastHandledSoundStatusRef.current !== currentKey) {
            lastHandledSoundStatusRef.current = currentKey;

            const teamId = displayAuctionState?.highBidderTeamId;
            const colorMap = {
               'MI': ['#004BA0', '#FFFFFF', '#0080FF'],
               'CSK': ['#FFFF00', '#0000FF', '#FDB913'],
               'RCB': ['#EC1C24', '#2c30a7ff', '#FFD700'],
               'KKR': ['#3A225D', '#B38B2D', '#D1AB3E'],
               'DC': ['#000080', '#FF0000', '#0000CD'],
               'PBKS': ['#ED1B24', '#FFFFFF', '#D71921'],
               'RR': ['#EA1A85', '#004B8D', '#254AA5'],
               'SRH': ['#FF8228', '#000000', '#F26522'],
               'GT': ['#1B2133', '#C1AA77', '#0B132B'],
               'LSG': ['#0057E7', '#D11D55', '#01153E'],
               // The Hundred (UK) franchises
               'BPH': ['#F97316', '#09090B', '#FDBA74'],
               'LSP': ['#002BFF', '#FFFFFF', '#60A5FA'],
               'MOR': ['#09090B', '#FFFFFF', '#94A3B8'],
               'NSC': ['#3B0764', '#F43F5E', '#FFFFFF'],
               'OIN': ['#00F59B', '#09090B', '#34D399'],
               'SBR': ['#B8D91C', '#09090B', '#ECFCCB'],
               'TRT': ['#FACC15', '#EA580C', '#09090B'],
               'WFR': ['#FF2A85', '#09090B', '#F9A8D4'],
            };
            const colors = teamId && colorMap[teamId] ? colorMap[teamId] : ['#FFD700', '#FFA500', '#FF4500'];

            // High-performance smooth confetti bursts (avoids frame drops on mobile/laptop)
            confetti({
               particleCount: 50,
               spread: 70,
               origin: { y: 0.6 },
               colors: colors,
               scalar: 1.1,
               disableForReducedMotion: true
            });
            const t1 = setTimeout(() => {
               confetti({
                  particleCount: 35,
                  angle: 60,
                  spread: 50,
                  origin: { x: 0.05, y: 0.65 },
                  colors: colors,
                  disableForReducedMotion: true
               });
               confetti({
                  particleCount: 35,
                  angle: 120,
                  spread: 50,
                  origin: { x: 0.95, y: 0.65 },
                  colors: colors,
                  disableForReducedMotion: true
               });
            }, 200);

            const celebrationSong = (teamId && TEAM_SONGS[teamId.toLowerCase()]) || (roomMode === 'hundred' ? '/sold-celebration.mp3' : null);
            if (celebrationSong) {
               if (!celebrationAudioRef.current) celebrationAudioRef.current = new Audio();
               const audio = celebrationAudioRef.current;
               try {
                  audio.pause();
                  audio.src = celebrationSong;
                  audio.volume = 0.5;
                  audio.play().catch(() => {
                     // Autoplay can be blocked until a user gesture; non-fatal.
                  });
               } catch (e) {
                  console.warn('[auction audio] Celebration playback failed', e);
               }
            }
         }
      } else if (status === 'unsold') {
         const currentKey = `unsold_${displayAuctionState?.playerId}`;
         if (lastHandledSoundStatusRef.current !== currentKey) {
            lastHandledSoundStatusRef.current = currentKey;

            const unsoldAudios = ['/unsold1.mpeg'];
            const randomAudio = unsoldAudios[Math.floor(Math.random() * unsoldAudios.length)];
            const audio = celebrationAudioRef.current;

            if (audio) {
               try {
                  audio.pause();
                  audio.src = randomAudio;
                  audio.volume = 0.7;
                  const playPromise = audio.play();
                  if (playPromise !== undefined) {
                     playPromise.catch(() => {
                        // Mobile fallback Audio object
                        if (fallbackAudioRef.current) {
                           fallbackAudioRef.current.pause();
                        }
                        const fallbackAudio = new Audio(randomAudio);
                        fallbackAudio.volume = 0.7;
                        fallbackAudioRef.current = fallbackAudio;
                        fallbackAudio.play().catch(() => {
                           // Autoplay can be blocked until a user gesture; non-fatal.
                        });
                     });
                  }
               } catch (e) {
                  console.warn('[auction audio] Unsold playback failed', e);
               }
            }
         }
      } else {
         lastHandledSoundStatusRef.current = null;
         const audio = celebrationAudioRef.current;
         if (audio) {
            audio.pause();
            audio.currentTime = 0;
         }
      }

      return () => {
         if (rafId) cancelAnimationFrame(rafId);
      };
   }, [displayAuctionState?.status, displayAuctionState?.highBidderTeamId, displayAuctionState?.playerId, displayAuctionState?.currentBid]);





   const handleBid = async (targetAmount = null) => {
      if (isBiddingInFlight) return;
      if (displayAuctionState?.highBidderId === user?.uid) return;

      const bidToPlace = typeof targetAmount === 'number' && Number.isFinite(targetAmount)
         ? targetAmount
         : nextBidAmount;

      // Budget Guard
      if ((team?.budgetRemaining || 0) < bidToPlace) {
         setError('Insufficient Budget');
         playBeep(220, 0.3);
         setTimeout(() => setError(''), 3000);
         return;
      }

      // Squad Size Guard
      const squadLimit = toFiniteNumber(currentAuction?.squadLimit, 25);
      if ((team?.squad?.length || 0) >= squadLimit) {
         setError(`Squad Full (Max ${squadLimit} Players)`);
         playBeep(220, 0.3);
         setTimeout(() => setError(''), 3000);
         return;
      }

      // Overseas Limit Check
      const isOverseas = isOverseasPlayer(currentPlayer, roomMode);
      const overseasLimit = toFiniteNumber(currentAuction?.overseasLimit, 8);
      if (isOverseas) {
         const overseasCount = countOverseas(team?.squad, ALL_PLAYERS, roomMode);

         if (overseasCount >= overseasLimit) {
            setError(`Overseas Player Limit Reached (Max ${overseasLimit})`);
            playBeep(220, 0.3); // Low error beep
            setTimeout(() => setError(''), 3000);
            return;
         }
      }

      playBeep(660, 0.1);
      setError('');
      setIsBiddingInFlight(true);

      setOptimisticState({
         ...displayAuctionState,
         currentBid: bidToPlace,
         highBidderId: user?.uid,
         highBidderName: user?.displayName || 'Manager',
         highBidderTeamId: team?.teamId,
         timerEndsAt: computeExtendedTimerEndsAt(
            displayAuctionState?.timerEndsAt,
            getSyncedTime(),
            (currentAuction?.settings?.bidTimer || 10) * 1000
         )
      });

      try {
         await placeBid(bidToPlace);
      } catch (err) {
         setOptimisticState(null);
         setError(err?.message || 'Bid failed');
         playBeep(220, 0.3);
         setTimeout(() => setError(''), 3000);
      } finally {
         setIsBiddingInFlight(false);
         // Safety: ensure optimistic state never outlives the bid request
         setTimeout(() => setOptimisticState(null), 1000);
      }
   };

   const copyRoomId = () => {
      navigator.clipboard.writeText(id);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
   };

   if (currentAuction?.id === id && currentAuction?.status === 'completed') {
      return <Navigate to={withServerParam(`/summary/${id}`, server)} replace />;
   }

   if (banError) {
      return (
         <div className="min-h-screen bg-[#000000] flex items-center justify-center p-6 font-primary text-white relative overflow-hidden">
            <PageBackground showArt={false} />
            <motion.div
               initial={{ opacity: 0, scale: 0.9 }}
               animate={{ opacity: 1, scale: 1 }}
               className="max-w-md w-full bg-[#0c0d10] border border-white/10 p-8 sm:p-12 rounded-[2.5rem] text-center backdrop-blur-3xl relative z-10 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)] overflow-hidden"
            >
               <div className="absolute top-0 right-0 p-8 w-32 h-32 bg-red-500/10 rounded-full -mr-16 -mt-16 blur-3xl" />
               <div className="absolute bottom-0 left-0 p-8 w-32 h-32 bg-red-500/10 rounded-full -ml-16 -mb-16 blur-3xl" />

               <div className="w-24 h-24 bg-red-500/10 border border-red-500/20 rounded-[2.5rem] flex items-center justify-center mx-auto mb-10 shadow-2xl shadow-red-500/20 relative group">
                  <ShieldAlert size={48} className="text-red-500 group-hover:scale-110 transition-transform duration-500" />
               </div>

               <h1 className="text-4xl font-black mb-4 uppercase tracking-tighter text-red-500">BANNED FROM ROOM</h1>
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

   if (!user && !loading) {
      return <PageLoader text="Authenticating..." />;
   }

   if (!serverReady || loading || !currentAuction || currentAuction.id !== id) {
      const isLocalAuction = server === SERVER_LOCAL || isLocalRoom(id, server) || (typeof id === 'string' && id.startsWith('SOLO-'));
      if (serverReady && !loading && isLocalAuction && (!currentAuction || currentAuction.id !== id) && !loadLocalSoloRoom(id)) {
         return (
            <div className="h-screen-safe bg-[#000000] text-white flex flex-col items-center justify-center p-4 sm:p-6 text-center relative overflow-hidden">
               <PageBackground showArt={false} />
               <div className="relative z-10 flex flex-col items-center w-full max-w-md bg-[#0c0d10] border border-white/10 rounded-[2rem] p-6 sm:p-8 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)]">
                  <div className="w-12 h-12 rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center mb-4 text-gray-300">
                     <AlertCircle size={24} />
                  </div>
                  <h2 className="text-base font-black uppercase tracking-wider mb-2">Local Solo Auction</h2>
                  <p className="text-xs text-gray-400 font-medium leading-relaxed mb-6">
                     This solo auction lives on the device where it started. No saved data was found in this browser for room <span className="font-mono text-white font-bold">{id}</span>.
                  </p>
                  <button
                     onClick={() => navigate('/')}
                     className="px-6 py-2.5 rounded-xl bg-white hover:bg-slate-200 text-black font-black text-xs uppercase tracking-wider transition-all cursor-pointer"
                  >
                     Back to Home
                  </button>
               </div>
            </div>
         );
      }
      return <PageLoader text="Entering Auction Room..." />;
   }

   if (currentAuction?.status === 'completed') {
      return <Navigate to={withServerParam(`/summary/${id}`, server)} replace />;
   }

   // Manual team selection for late joiners

   const handleQuickJoin = async (selectedTeam) => {
      if (joiningTeam) return;
      setJoiningTeam(selectedTeam.id);
      try {
         await joinRoomDb(id, user.uid, {
            name: user.displayName || 'Manager',
            team: selectedTeam.id
         }, server);
      } catch (err) {
         console.error('[auction] Failed to join selected team', err);
         setError('Failed to join that team. Please try again.');
         setTimeout(() => setError(''), 3000);
         setJoiningTeam(null);
      }
   };

   // Team Selection Guard — show team picker or "room full" error (unless in Spectate Mode or Local Solo Room)
   if (!spectateMode && !team && !loading && user && !isSoloVsBots) {
      const takenTeamIds = new Set(roomTeams.map(t => t.teamId));
      (currentAuction?.players || []).forEach(p => { if (p.team) takenTeamIds.add(p.team); });
      const availableTeams = modeTeams.filter(t => !takenTeamIds.has(t.id));

      return (
         <div className="h-screen-safe bg-[#000000] text-white flex flex-col items-center justify-center p-4 sm:p-6 text-center relative overflow-hidden">
            <PageBackground showArt={false} />
            <div className="relative z-10 flex flex-col items-center w-full max-w-xl bg-[#0c0d10] border border-white/10 rounded-[2rem] p-6 sm:p-8 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)] backdrop-blur-xl">
               {availableTeams.length > 0 ? (
                  <>
                     <div className="w-16 h-16 bg-white/5 border border-white/10 rounded-2xl flex items-center justify-center text-slate-300 mb-5 shadow-xl">
                        <Gavel size={32} strokeWidth={2.5} />
                     </div>
                     <h2 className="text-3xl md:text-4xl font-pixel uppercase tracking-tight text-white mb-2 drop-shadow-[0_2px_12px_rgba(255,255,255,0.08)]">Claim Your Franchise</h2>
                     <p className="text-slate-400 text-xs sm:text-sm font-medium leading-relaxed mb-8">The auction is live! Pick a team to jump straight in.</p>

                     <div className="grid grid-cols-5 gap-3 md:gap-4 w-full max-w-xl">
                        {modeTeams.map((t) => {
                           const isTaken = takenTeamIds.has(t.id);
                           const isJoining = joiningTeam === t.id;

                           return (
                              <button
                                 key={t.id}
                                 onClick={() => !isTaken && handleQuickJoin(t)}
                                 disabled={isTaken || !!joiningTeam}
                                 className={`relative group flex flex-col items-center justify-center p-3 md:p-4 rounded-2xl transition-all duration-300 border cursor-pointer ${isJoining
                                    ? 'border-white/30 bg-white/10 shadow-lg scale-105'
                                    : isTaken
                                       ? 'border-white/5 opacity-25 grayscale cursor-not-allowed bg-transparent'
                                       : 'border-white/5 bg-[#0e1015]/90 hover:border-white/20 hover:bg-white/[0.05] hover:scale-105 active:scale-95'
                                    }`}
                              >
                                 <div className={`w-12 h-12 md:w-14 md:h-14 rounded-2xl bg-white/5 border border-white/10 p-1.5 flex items-center justify-center ${isJoining ? 'animate-pulse' : ''}`}>
                                    <img src={t.logo} alt={`${t.name} Logo`} className="w-full h-full object-contain" />
                                 </div>
                                 <span className={`text-[9px] md:text-[10px] font-black uppercase tracking-tight ${isJoining ? 'text-white' : isTaken ? 'text-slate-600' : 'text-slate-400 group-hover:text-white'}`}>
                                    {isJoining ? 'Joining...' : isTaken ? 'Taken' : t.id}
                                 </span>
                              </button>
                           );
                        })}
                     </div>

                     <div className="flex flex-col sm:flex-row items-center justify-center gap-3 sm:gap-4 mt-8 w-full">
                        <button
                           onClick={() => setSpectateMode(true)}
                           className="w-full sm:w-auto px-5 py-2.5 bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white font-black text-xs uppercase tracking-widest rounded-xl transition-all cursor-pointer flex items-center justify-center gap-2 active:scale-95"
                        >
                           <Eye size={15} /> Spectate Room
                        </button>
                        <button
                           onClick={() => navigate('/')}
                           className="w-full sm:w-auto px-5 py-2.5 text-[10px] text-slate-500 hover:text-white font-bold uppercase tracking-widest cursor-pointer text-center"
                        >
                           Home
                        </button>
                     </div>
                  </>
               ) : (
                  <>
                     <div className="w-16 h-16 md:w-20 md:h-20 bg-red-500/10 border border-red-500/20 rounded-2xl flex items-center justify-center text-red-400 mb-5 shadow-xl">
                        <ShieldAlert size={36} strokeWidth={2.5} />
                     </div>
                     <h2 className="text-3xl sm:text-4xl font-pixel uppercase tracking-tight text-white mb-3">Room Full</h2>
                     <p className="text-slate-400 text-xs sm:text-sm font-medium mb-8 leading-relaxed max-w-md">
                        All 10 IPL franchises have been claimed. You can spectate the live auction stream!
                     </p>
                     <div className="flex flex-col sm:flex-row items-center justify-center gap-3 sm:gap-4 w-full">
                        <button
                           onClick={() => setSpectateMode(true)}
                           className="w-full sm:w-auto px-6 py-3 bg-white hover:bg-slate-200 text-black font-black text-xs rounded-xl hover:scale-105 transition-all active:scale-95 uppercase tracking-widest cursor-pointer flex items-center justify-center gap-2 shadow-[0_10px_30px_rgba(255,255,255,0.08)]"
                        >
                           <Eye size={16} /> Spectate Live Auction
                        </button>
                        <button
                           onClick={() => navigate('/')}
                           className="w-full sm:w-auto px-6 py-3 bg-white/5 border border-white/10 text-slate-400 font-black text-xs rounded-xl hover:bg-white/10 hover:text-white transition-all active:scale-95 uppercase tracking-widest cursor-pointer text-center"
                        >
                           Home
                        </button>
                     </div>
                  </>
               )}
            </div>
         </div>
      );
   }

   return (
      <div ref={bindRoomShell} className="auction-room-shell fixed inset-0 bg-[#000000] text-white font-sans flex flex-col items-center overflow-hidden selection:bg-white/20 selection:text-white">
         <PageBackground showArt={false} />

         <header className="w-full h-14 compact:h-12 bg-[#0c0d10] backdrop-blur-md border-b border-white/10 flex flex-row items-center justify-between px-2.5 sm:px-4 md:px-6 z-50 gap-2 shrink-0">
            <div className="flex items-center gap-1.5 sm:gap-4 shrink-0">
               <div className={`${isSoloVsBots ? 'hidden sm:flex' : 'flex'} items-center gap-1`}>
                  <span className="text-slate-500 text-[8px] sm:text-[10px] compact:text-[9px] font-black uppercase tracking-widest hidden sm:inline">ID:</span>
                  <span className="text-white font-mono font-bold tracking-widest text-[10px] sm:text-sm compact:text-xs">{id}</span>
                  {spectateMode && (
                     <div className="flex items-center gap-1 px-2 py-0.5 bg-white/5 border border-white/10 rounded-full text-slate-300 font-black text-[8px] sm:text-[9px] compact:text-[8px] uppercase tracking-widest ml-1 shrink-0">
                        <Eye size={10} />
                        <span>SPECTATING</span>
                     </div>
                  )}
               </div>
               <div className={`${isSoloVsBots ? 'hidden sm:flex' : 'flex'} items-center gap-1.5 bg-white/5 border border-white/10 px-2 py-0.5 rounded-full`} title="Active Team Managers">
                  <div className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse shrink-0" />
                  <span className="text-[9px] compact:text-[8px] font-black text-slate-300">
                     {currentAuction?.players?.filter(p => p.team).length || 0}/{getTeamsForMode(roomMode).length}
                  </span>
               </div>
               <div className={`${isSoloVsBots ? 'hidden sm:flex' : 'flex'} items-center border-l border-white/10 pl-1.5 sm:pl-3`}>
                  <button onClick={copyRoomId} className="p-1 sm:p-1.5 bg-white/5 text-slate-400 rounded-lg hover:text-white hover:bg-white/10 transition-colors cursor-pointer" title="Copy Room ID">
                     {copied ? <CheckCircle2 size={13} className="text-emerald-400" /> : <Copy size={13} />}
                  </button>
               </div>
            </div>

            <div className="flex items-center gap-1 sm:gap-3 shrink-0">
               {/* Solo vs AI Bots Fast Forward / Finish Button */}
               {isSoloVsBots && !spectateMode && (
                  <button
                     onClick={() => setShowFastForwardConfirm(true)}
                     disabled={isFastForwarding}
                     className="p-1 sm:px-2.5 sm:py-1.5 bg-white/5 border border-white/10 rounded-lg text-slate-300 text-[10px] compact:text-[9px] font-black uppercase tracking-widest hover:bg-white/10 hover:text-white transition-all cursor-pointer flex items-center gap-1"
                     title="Simulate all remaining rounds and finish auction"
                  >
                     {isFastForwarding ? (
                        <Loader2 size={13} className="animate-spin text-slate-400" />
                     ) : (
                        <FastForward size={13} />
                     )}
                     <span className="hidden sm:inline">Fast Forward</span>
                  </button>
               )}

               {isAdmin && (
                  <div className="flex items-center gap-1 sm:gap-2">
                     {displayAuctionState?.status === 'paused' ? (
                        <button
                           onClick={() => {
                              if ('speechSynthesis' in window) window.speechSynthesis.cancel();
                              resumeAuction(id);
                           }}
                           className="p-1 sm:px-2.5 sm:py-1.5 bg-white/5 border border-white/10 rounded-lg text-slate-300 text-[10px] compact:text-[9px] font-black uppercase tracking-widest hover:bg-white/10 hover:text-white transition-all cursor-pointer flex items-center gap-1"
                           title="Resume Auction"
                        >
                           <PlayCircle size={13} /> <span className="hidden md:inline">Resume</span>
                        </button>
                     ) : (
                        <button
                           disabled={displayAuctionState?.status !== 'bidding'}
                           onClick={() => {
                              const remainingMs = (displayAuctionState?.timerEndsAt || 0) - getSyncedTime();
                              if (displayAuctionState?.status !== 'bidding' || remainingMs < 2000) return;
                              if ('speechSynthesis' in window) window.speechSynthesis.cancel();
                              pauseAuction(id);
                           }}
                           className="p-1 sm:px-2.5 sm:py-1.5 bg-white/5 border border-white/10 rounded-lg text-slate-300 text-[10px] compact:text-[9px] font-black uppercase tracking-widest hover:bg-white/10 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer flex items-center gap-1"
                           title={displayAuctionState?.status !== 'bidding' ? "Cannot pause outside bidding" : "Pause Auction"}
                        >
                           <Pause size={13} /> <span className="hidden md:inline">Pause</span>
                        </button>
                     )}
                     <button
                        onClick={() => setShowEndConfirm(true)}
                        className="p-1 sm:px-2.5 sm:py-1.5 bg-white/5 border border-white/10 rounded-lg text-slate-300 text-[10px] compact:text-[9px] font-black uppercase tracking-widest hover:bg-red-500/20 hover:text-red-400 hover:border-red-500/20 transition-all cursor-pointer flex items-center gap-1"
                        title="End Auction"
                     >
                        <XCircle size={13} /> <span className="hidden md:inline">End</span>
                     </button>
                     <button
                        onClick={() => setShowParticipantsOverlay(true)}
                        className="p-1 sm:px-2.5 sm:py-1.5 bg-white/5 border border-white/10 rounded-lg text-slate-300 text-[10px] compact:text-[9px] font-black uppercase tracking-widest hover:bg-white/10 hover:text-white transition-all cursor-pointer flex items-center gap-1"
                        title="Active Participants"
                     >
                        <Users size={13} /> <span className="hidden md:inline">Participants</span>
                     </button>
                  </div>
               )}
               <div className="flex items-center gap-1 border-l border-white/10 pl-1.5 sm:pl-3">
                  <button
                     onClick={() => setShowSettings(!showSettings)}
                     className={`p-1 sm:p-1.5 rounded-lg border transition-all cursor-pointer ${showSettings ? 'bg-white/10 border-white/20 text-white shadow-sm' : 'bg-white/5 border-white/10 text-slate-400 hover:bg-white/10 hover:text-white'}`}
                     title="Local & Room Settings"
                  >
                     <SettingsIcon size={14} />
                  </button>
                  <button onClick={() => navigate('/')} className="p-1 sm:p-1.5 hover:bg-white/5 rounded-lg text-slate-400 hover:text-white transition-colors cursor-pointer" title="Back to Home"><Home size={14} /></button>
               </div>
            </div>
         </header>

         <div className="w-full flex flex-col md:flex-row flex-1 min-h-0 overflow-hidden relative pb-[max(4.5rem,calc(3.75rem+env(safe-area-inset-bottom)))] md:pb-0">
            <aside className={`${mobileTab === 'squad' ? 'flex' : 'hidden'} md:flex flex-1 md:flex-none md:shrink-0 w-full md:w-56 lg:w-64 xl:w-80 bg-[#0c0d10]/90 backdrop-blur-xl border-r border-white/10 flex-col h-full overflow-hidden relative z-10`}>
               <div className="h-14 compact:h-12 border-b border-white/10 bg-[#0c0d10] flex items-center px-6 shrink-0">
                  <span className="text-[10px] compact:text-[9px] font-pixel text-slate-400 uppercase tracking-widest leading-none">Auction Teams</span>
               </div>

               <div className="flex-1 overflow-y-auto p-4 compact:p-3 pb-28 sm:pb-8 md:pb-12 custom-scrollbar touch-pan-y min-h-0">
                  {(liveTeamRatings?.rankedTeams || modeTeams).map((t, idx) => {
                     const teamDoc = roomTeams.find(doc => doc.teamId === t.id);
                     const manager = currentAuction?.players?.find(p => p.id === teamDoc?.userId);
                     const isMyTeam = manager?.id === user?.uid;
                     const isSelected = selectedTeamId === (manager?.id || t.id);
                     const ratingInfo = liveTeamRatings?.ratingMap[t.id];

                     return (
                        <React.Fragment key={t.id}>
                           <div className="mb-2 last:mb-0">
                              <button
                              onClick={() => setSelectedTeamId(isSelected ? null : (manager?.id || t.id))}
                              className={`w-full text-left py-2.5 compact:py-2 px-3 rounded-xl border transition-all flex items-center justify-between group cursor-pointer ${isSelected ? 'bg-[#0e1015] border-white/20 shadow-[0_4px_24px_rgba(0,0,0,0.5)]' : 'bg-[#0e1015]/90 border-white/5 hover:bg-white/[0.05] hover:border-white/10'}`}
                           >
                              <div className="flex items-center gap-2">
                                 <span className="font-pixel text-[10px] compact:text-[9px] text-slate-400 font-bold w-3.5 text-center shrink-0">
                                    {idx + 1}
                                 </span>
                                 <div className="w-8 h-8 compact:w-7 compact:h-7 rounded-lg bg-white/5 p-1 flex items-center justify-center shrink-0">
                                    <img src={t.logo} alt={`${t.name} Logo`} className="w-full h-full object-contain" />
                                 </div>
                                 <div className="overflow-hidden">
                                    <h5 className="text-[11px] compact:text-[10px] font-bold text-white leading-tight truncate max-w-[110px]">{t.name}</h5>
                                    <div className="flex items-center gap-1.5 mt-0.5">
                                       {manager ? (
                                          <>
                                             <div className={`w-1.5 h-1.5 rounded-full ${manager.isOnline ? 'bg-green-500 shadow-[0_0_6px_rgba(34,197,94,0.4)] animate-pulse' : 'bg-gray-600'}`} />
                                             <span className="text-[9px] compact:text-[8px] font-semibold text-gray-400 truncate max-w-[110px]">
                                                {manager.name} {isMyTeam ? '(You)' : ''}
                                             </span>
                                          </>
                                       ) : (
                                          <span className="text-[8px] compact:text-[7px] font-bold text-gray-500 uppercase tracking-wider">
                                             Available
                                          </span>
                                       )}
                                    </div>
                                 </div>
                              </div>
                              <div className="flex items-center gap-4">
                                 <div className="text-right">
                                    <span className="text-[10px] compact:text-[9px] font-bold block leading-none text-gray-200">
                                       {formatPurse(teamDoc?.budgetRemaining ?? toFiniteNumber(currentAuction?.settings?.budget, 120), roomMode)}
                                    </span>
                                    <span className="text-[8px] compact:text-[7px] font-bold text-gray-500 uppercase tracking-widest mt-0.5 block">
                                       {teamDoc?.squad?.length || 0}/{toFiniteNumber(currentAuction?.squadLimit, 25)}
                                    </span>
                                 </div>
                                 <ChevronDown size={12} className={`text-gray-500 transition-transform duration-300 ${isSelected ? 'rotate-180' : ''}`} />
                              </div>
                           </button>

                           <AnimatePresence>
                              {isSelected && (
                                 <motion.div
                                    initial={{ height: 0, opacity: 0 }}
                                    animate={{ height: 'auto', opacity: 1 }}
                                    exit={{ height: 0, opacity: 0 }}
                                    className="overflow-hidden px-3 pb-3"
                                 >
                                    <div className="space-y-3 pt-2 px-2 pb-2 bg-black/40 border border-white/5 rounded-xl mt-1.5">
                                       {/* Header Stats */}
                                       <div className="flex items-center justify-between text-[9px] compact:text-[8px] font-bold text-gray-500 uppercase tracking-wider border-b border-white/5 pb-2">
                                          <span>Spent: <span className="text-slate-300 font-bold">{(() => {
                                             const spent = computeTeamSpent({
                                                budget: toFiniteNumber(currentAuction?.settings?.budget, 120),
                                                budgetRemaining: teamDoc?.budgetRemaining,
                                                spent: teamDoc?.spent,
                                             });
                                             return spent === null ? '—' : formatPurse(spent, roomMode, 2);
                                          })()}</span></span>
                                          <span>Rating: <span className="text-slate-300 font-extrabold">{ratingInfo?.showRating && ratingInfo?.avgRating ? ratingInfo.avgRating : `— (${ratingInfo?.playerCount || 0}/${ratingInfo?.minPlayersForRating || 3})`}</span></span>
                                          <span>Overseas: <span className="text-slate-300 font-bold">{countOverseas(teamDoc?.squad, ALL_PLAYERS, roomMode)}/{toFiniteNumber(currentAuction?.overseasLimit, 8)}</span></span>
                                       </div>

                                       {teamDoc?.squad?.length > 0 ? (
                                          <div className="space-y-3">
                                             {['Batsman', 'Wicket-Keeper', 'All-Rounder', 'Bowler'].map(role => {
                                                const squadWithDisplayData = teamDoc.squad.map(s => {
                                                   const pid = typeof s === 'string' ? s : s.id;
                                                   const bidVal = typeof s === 'string' ? null : s.bid;
                                                   const isRetained = typeof s === 'object' ? Boolean(s.isRetained) : false;
                                                   const isTraded = typeof s === 'object' ? Boolean(s.isTraded) : false;
                                                   const pInfo = auctionPlayerById(pid, currentAuction);
                                                   return { ...pInfo, bidVal, isRetained, isTraded };
                                                });

                                                const playersInRole = squadWithDisplayData.filter(p => p?.role === role);

                                                if (playersInRole.length === 0) return null;

                                                return (
                                                   <div key={role} className="space-y-1.5">
                                                      <div className="flex items-center justify-between border-b border-white/5 pb-1">
                                                         <span className="text-[8px] compact:text-[7px] font-bold text-gray-500 uppercase tracking-widest">{role}</span>
                                                         <span className="text-[9px] compact:text-[8px] font-bold text-gray-400">{playersInRole.length}</span>
                                                      </div>

                                                      <div className="space-y-1">
                                                         {playersInRole.map((p, sidx) => (
                                                            <div key={sidx} className="py-1 flex items-center justify-between group hover:bg-white/[0.01] rounded-lg px-1 transition-all">
                                                               <div className="flex items-center gap-2">
                                                                  <img src={p?.image || getPlayerAvatar(p?.name)} alt={p?.name || 'Player'} className="w-5 h-5 object-contain rounded bg-white/5" onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = getPlayerAvatar(p?.name); }} />
                                                                  <div className="overflow-hidden">
                                                                     <div className="flex items-center gap-1">
                                                                        <h5 className="text-[10px] compact:text-[9px] font-semibold text-gray-200 truncate max-w-[80px]">{p?.name}</h5>
                                                                     </div>
                                                                  </div>
                                                               </div>
                                                               <span className="text-[9px] compact:text-[8px] font-bold text-slate-300 flex items-center gap-1">
                                                                  {p?.isRetained && (
                                                                     <span className="font-pixel text-[8px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/5 text-slate-300 border border-white/10">
                                                                        Retained
                                                                     </span>
                                                                  )}
                                                                  {p?.isTraded && (
                                                                     <span className="font-pixel text-[8px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                                                        Traded
                                                                     </span>
                                                                  )}
                                                                  {p?.bidVal == null ? '—' : formatPurse(p.bidVal, roomMode)}
                                                               </span>
                                                            </div>
                                                         ))}
                                                      </div>
                                                   </div>
                                                );
                                             })}
                                          </div>
                                       ) : (
                                          <div className="py-3 text-center opacity-30">
                                             <p className="text-[9px] compact:text-[8px] font-medium text-gray-500 uppercase tracking-wider">No players joined yet</p>
                                          </div>
                                       )}
                                    </div>
                                 </motion.div>
                              )}
                           </AnimatePresence>
                        </div>

                        {/* In-Feed Display Ad after Team 2 (idx === 1) */}
                        {idx === 1 && (
                           <AuctionTeamsInFeedAd key="teams-infeed-ad" />
                        )}
                     </React.Fragment>
                  );
               })}
               </div>
            </aside>

            <div className={`${mobileTab === 'arena' ? 'flex' : 'hidden'} md:flex flex-col flex-1 h-full overflow-hidden relative z-10`}>
               {/* Center Scrollable Main Body */}
               <main className="flex-1 min-h-0 overflow-y-auto p-2.5 sm:p-4 md:p-5 lg:p-6 compact:p-3 pb-20 sm:pb-8 md:pb-6 flex flex-col items-center custom-scrollbar touch-pan-y">
                  <div className="w-full max-w-4xl flex flex-col gap-2.5 sm:gap-3.5 md:gap-4">
                     <AnimatePresence mode="wait">
                        {(displayAuctionState?.status === 'sold' || displayAuctionState?.status === 'unsold') ? (() => {
                            const isSold = displayAuctionState.status === 'sold';
                            const buyerTeam = isSold ? findTeamById(displayAuctionState.highBidderTeamId) : null;
                            const slogan = isSold
                               ? (TEAM_SLOGANS[buyerTeam?.id] || (roomMode === 'hundred'
                                  ? { slogan: 'The Hundred!', hashtag: '#TheHundred' }
                                  : { slogan: 'IPL 2027!', hashtag: '#IPL' }))
                               : null;

                            return (
                               <motion.div
                                  key="celebration"
                                  initial={{ opacity: 0, scale: 0.98 }}
                                  animate={{ opacity: 1, scale: 1 }}
                                  exit={{ opacity: 0, scale: 0.98 }}
                                  transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
                                  className="w-full flex-col gap-4 md:gap-6 flex will-change-transform"
                               >
                                  <div className="relative w-full rounded-2xl sm:rounded-3xl overflow-hidden bg-[#0c0d10] border border-white/10 shadow-[0_24px_80px_rgba(0,0,0,0.6)]">
                                     {/* Top status bar in buyer team color (or red for unsold) */}
                                     <div className={`h-1.5 w-full ${isSold && buyerTeam ? buyerTeam.color : isSold ? 'bg-emerald-500' : 'bg-red-500'}`} />

                                     {/* Franchise Ambient Glow Background */}
                                     <div className={`absolute inset-0 opacity-25 bg-gradient-to-br ${isSold && buyerTeam ? buyerTeam.color.replace('bg-', 'from-') : 'from-red-600'} via-transparent to-black pointer-events-none`} />
                                     <div className="absolute inset-0 bg-[radial-gradient(rgba(255,255,255,0.15)_1px,transparent_1px)] [background-size:12px_12px] opacity-15 pointer-events-none" />

                                     <div className="p-2.5 sm:p-4 md:p-4 lg:p-5 flex flex-row items-stretch gap-3 sm:gap-4 md:gap-4 lg:gap-5 relative z-10">
                                        {/* 1. Left Portrait: fixed height across all breakpoints */}
                                        <div className="relative w-24 sm:w-44 md:w-48 lg:w-52 h-[136px] sm:h-[215px] md:h-[225px] lg:h-[235px] bg-[#0c0d10] rounded-xl sm:rounded-2xl overflow-hidden border border-white/10 z-10 sm:shadow-[0_12px_40px_rgba(0,0,0,0.4)] shrink-0">
                                           <div className={`absolute inset-0 opacity-25 blur-2xl ${isSold && buyerTeam ? buyerTeam.color : 'bg-red-500'}`} />
                                           <motion.img
                                              initial={{ scale: 0.92, opacity: 0 }}
                                              animate={{ scale: 1, opacity: 1 }}
                                              transition={{ duration: 0.3, delay: 0.04, ease: [0.16, 1, 0.3, 1] }}
                                              src={currentPlayer?.image || getPlayerAvatar(currentPlayer?.name, currentPlayer?.country)}
                                              className="relative w-full h-full object-cover object-top z-10"
                                              alt={currentPlayer?.name || 'Player'}
                                              onError={(e) => {
                                                 e.currentTarget.onerror = null;
                                                 e.currentTarget.src = getPlayerAvatar(currentPlayer?.name, currentPlayer?.country);
                                              }}
                                           />
                                           <div className="hidden sm:block absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/80 to-transparent pointer-events-none z-10" />
                                           {/* Distressed Rubber-Stamp Overlay */}
                                           <motion.div
                                              initial={{ scale: 1.65, opacity: 0, rotate: -24 }}
                                              animate={{ scale: 1, opacity: 0.94, rotate: -14 }}
                                              transition={{ type: 'spring', stiffness: 320, damping: 20, delay: 0.12 }}
                                              className="absolute bottom-2 right-1.5 sm:bottom-3 sm:right-2.5 z-20 pointer-events-none select-none drop-shadow-[0_4px_12px_rgba(0,0,0,0.85)]"
                                           >
                                              <svg
                                                 viewBox="0 0 180 76"
                                                 className="w-16 sm:w-28 md:w-32 h-auto"
                                                 aria-hidden="true"
                                              >
                                                 <defs>
                                                    <mask id="sold-stamp-grunge">
                                                       <rect width="180" height="76" fill="white" />
                                                       {/* Subtle stencil/rubber-stamp distress speckles */}
                                                       <circle cx="22" cy="14" r="1.4" fill="black" />
                                                       <circle cx="58" cy="11" r="1.1" fill="black" />
                                                       <circle cx="118" cy="9" r="1.5" fill="black" />
                                                       <circle cx="154" cy="16" r="1.2" fill="black" />
                                                       <circle cx="38" cy="63" r="1.5" fill="black" />
                                                       <circle cx="94" cy="66" r="1.2" fill="black" />
                                                       <circle cx="142" cy="61" r="1.4" fill="black" />
                                                       <rect x="44" y="18" width="2.2" height="40" fill="black" opacity="0.65" />
                                                       <rect x="88" y="18" width="2.2" height="40" fill="black" opacity="0.65" />
                                                       <rect x="131" y="18" width="2.2" height="40" fill="black" opacity="0.65" />
                                                       <path d="M12 42 L168 36" stroke="black" strokeWidth="1.2" strokeDasharray="4 7" opacity="0.55" />
                                                    </mask>
                                                 </defs>
                                                 <g mask="url(#sold-stamp-grunge)">
                                                    <rect
                                                       x="5"
                                                       y="5"
                                                       width="170"
                                                       height="66"
                                                       rx="14"
                                                       fill="rgba(12, 13, 16, 0.55)"
                                                       stroke="#ef4444"
                                                       strokeWidth="6"
                                                    />
                                                    <text
                                                       x="90"
                                                       y="51"
                                                       textAnchor="middle"
                                                       fill="#ef4444"
                                                       fontFamily="Impact, 'Arial Black', sans-serif"
                                                       fontWeight="900"
                                                       fontSize={isSold ? '42' : '31'}
                                                       letterSpacing={isSold ? '4' : '2'}
                                                    >
                                                       {isSold ? 'SOLD' : 'UNSOLD'}
                                                    </text>
                                                 </g>
                                              </svg>
                                           </motion.div>
                                        </div>

                                        {/* 2. Right Details Column: mirrors main card structure */}
                                        <div className="flex-1 min-w-0 flex flex-col justify-between text-left">
                                           {/* Top Row: Status + League Pill & Buyer Team Logo */}
                                           <div className="flex items-start justify-between gap-2">
                                              <div className="flex flex-wrap items-center gap-1 sm:gap-2">
                                                 <span className={`inline-flex items-center leading-none text-[6.5px] sm:text-[9px] font-pixel px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-full uppercase tracking-widest border ${isSold ? 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30' : 'text-red-300 bg-red-500/15 border-red-500/30'}`}>
                                                    {isSold ? 'SOLD' : 'UNSOLD'}
                                                 </span>
                                                 <span className="inline-flex items-center leading-none bg-white/5 border border-white/10 text-slate-300 text-[6.5px] sm:text-[9px] font-pixel px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-full uppercase tracking-widest">
                                                    {roomMode === 'hundred' ? 'The Hundred' : 'IPL 2027'}
                                                 </span>
                                              </div>
                                              {isSold && buyerTeam && (
                                                 <div className="w-8 h-8 sm:w-11 sm:h-11 bg-white/10 backdrop-blur-md rounded-xl p-1.5 border border-white/15 shadow-lg shrink-0">
                                                    <img src={buyerTeam.logo} alt={`${buyerTeam.name} Logo`} className="w-full h-full object-contain" />
                                                 </div>
                                              )}
                                           </div>

                                           {/* Middle: Player Name, Role/Country & Slogan */}
                                           <div className="my-1 sm:my-2 min-w-0">
                                              <h2
                                                 className="text-base sm:text-2xl md:text-3xl lg:text-4xl font-pixel tracking-tight text-white leading-tight truncate drop-shadow-[0_2px_12px_rgba(255,255,255,0.08)]"
                                                 title={currentPlayer?.name}
                                              >
                                                 {currentPlayer?.name}
                                              </h2>
                                              <p className="text-[9px] sm:text-[10.5px] font-bold text-gray-400 uppercase tracking-[0.18em] sm:tracking-[0.25em] mt-0.5 truncate">
                                                 {currentPlayer?.role} • {currentPlayer?.country}
                                              </p>
                                              {isSold && slogan && (
                                                 <p className="hidden sm:block text-xs font-pixel italic uppercase tracking-wider text-slate-300/90 mt-1.5 truncate">
                                                    #{slogan.slogan}
                                                 </p>
                                              )}
                                           </div>

                                           {/* Bottom: Sold-To + Final Price Summary Bar */}
                                           <motion.div
                                              initial={{ scale: 0.96, opacity: 0, y: 4 }}
                                              animate={{ scale: 1, opacity: 1, y: 0 }}
                                              transition={{ duration: 0.25, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
                                              className={`backdrop-blur-md border px-3 py-2 sm:px-4 sm:py-3 rounded-xl sm:rounded-2xl flex items-center justify-between gap-2 ${isSold ? 'bg-white/[0.04] border-white/10 shadow-[0_4px_20px_rgba(0,0,0,0.4)]' : 'bg-red-500/10 border-red-500/20'}`}
                                           >
                                              <div className="flex items-stretch gap-2.5 min-w-0">
                                                 {isSold && buyerTeam && (
                                                    <div className={`w-1.5 rounded-full shrink-0 ${buyerTeam.color}`} />
                                                 )}
                                                 <div className="min-w-0">
                                                    <span className="text-[8px] sm:text-[9px] font-pixel uppercase tracking-widest text-slate-400 block leading-none">
                                                       {isSold ? 'Sold To' : 'Status'}
                                                    </span>
                                                    <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                                                       {isSold && buyerTeam && (
                                                          <span className={`text-[8px] sm:text-[9px] font-black px-1.5 py-0.5 rounded uppercase tracking-wider shrink-0 ${buyerTeam.color} ${buyerTeam.textColor}`}>
                                                             {buyerTeam.shortName}
                                                          </span>
                                                       )}
                                                       <span className={`text-xs sm:text-sm md:text-base font-black truncate ${isSold ? 'text-white' : 'text-red-300'}`}>
                                                          {isSold ? (displayAuctionState.highBidderName || buyerTeam?.name) : 'No Bids Placed'}
                                                       </span>
                                                    </div>
                                                 </div>
                                              </div>
                                              <div className="text-right shrink-0">
                                                 {isSold ? (
                                                    <p className="text-base sm:text-2xl md:text-3xl font-black text-emerald-400 leading-none">
                                                       {displayAuctionState?.currentBid == null ? '—' : formatPurse(displayAuctionState.currentBid, roomMode)}
                                                    </p>
                                                 ) : (
                                                    <p className="text-sm sm:text-xl font-black text-red-400 uppercase tracking-widest leading-none">
                                                       UNSOLD
                                                    </p>
                                                 )}
                                              </div>
                                           </motion.div>
                                        </div>
                                     </div>
                                  </div>
                               </motion.div>
                            );
                         })() : (
                           <motion.div
                              key="player-card"
                              initial={{ opacity: 0, scale: 0.98 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, scale: 0.98 }}
                              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                              className="w-full flex-col gap-4 md:gap-6 flex will-change-transform"
                           >
                              {(() => {
                                 const roleTheme = ROLE_THEMES[currentPlayer?.role] || ROLE_THEMES['Batsman'];
                                 return (
                                    <div className="bg-[#0c0d10] border border-white/10 rounded-2xl sm:rounded-3xl overflow-hidden shadow-[0_24px_80px_rgba(0,0,0,0.6)] relative min-h-0">
                                       {/* Top-of-card progress bar across the flat top edge */}
                                       <AuctionCountdown
                                          variant="bar"
                                          displayAuctionState={displayAuctionState}
                                          configuredBidTimer={configuredBidTimer}
                                          getSyncedTime={getSyncedTime}
                                       />

                                       <div className="p-2.5 sm:p-4 md:p-4 lg:p-5 flex flex-row items-stretch gap-3 sm:gap-4 md:gap-4 lg:gap-5 relative z-10">
                                          {/* 1. Hero image: fixed-height portrait on left (mobile & desktop/tablet) */}
                                          <div className="relative w-24 sm:w-44 md:w-48 lg:w-52 h-[136px] sm:h-[215px] md:h-[225px] lg:h-[235px] bg-[#0c0d10] rounded-xl sm:rounded-2xl overflow-hidden border border-white/10 z-10 sm:shadow-[0_12px_40px_rgba(0,0,0,0.4)] group shrink-0">
                                             <img
                                                src={currentPlayer.image}
                                                alt={currentPlayer.name}
                                                decoding="async"
                                                className="w-full h-full object-cover object-top sm:group-hover:scale-105 transition-transform duration-500"
                                                onError={(e) => {
                                                   e.currentTarget.onerror = null;
                                                   e.currentTarget.src = getPlayerAvatar(currentPlayer?.name, currentPlayer?.country);
                                                }}
                                             />
                                             {/* Subtle inner bottom-shadow on desktop for studio portrait depth */}
                                             <div className="hidden sm:block absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/80 to-transparent pointer-events-none" />
                                          </div>

                                          {/* 2. Details Column */}
                                          <div className="flex-1 min-w-0 flex flex-col justify-between w-full text-left p-0">
                                             {/* Top Section: Badges & Name */}
                                             <div>
                                                <div className="flex flex-wrap items-center justify-start gap-1 sm:gap-2 mb-1 sm:mb-2">
                                                   <span className={`inline-flex items-center leading-none text-[6.5px] sm:text-[9px] font-pixel px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-full uppercase tracking-widest border ${roleTheme.badge}`}>
                                                      {currentPlayer.role}
                                                   </span>
                                                   <span className="inline-flex items-center leading-none bg-white/5 border border-white/10 text-slate-300 text-[6.5px] sm:text-[9px] font-pixel px-1.5 sm:px-2.5 py-0.5 sm:py-1 rounded-full uppercase tracking-widest">
                                                      {currentPlayer.type}
                                                   </span>
                                                </div>
                                                <h2 
                                                   className="text-base sm:text-2xl md:text-3xl lg:text-4xl font-pixel tracking-tight text-white leading-tight truncate drop-shadow-[0_2px_12px_rgba(255,255,255,0.08)]" 
                                                   title={currentPlayer.name}
                                                >
                                                   {currentPlayer.name}
                                                </h2>
                                             </div>

                                             {/* Middle Section: Dynamic Role-aware stats */}
                                             {(() => {
                                                const s = currentPlayer.stats || {};
                                                const entries = Object.entries(s).slice(0, 4); // display up to 4 stats
                                                
                                                const labelMap = {
                                                   matches: 'Matches', runs: 'Runs', wickets: 'Wickets',
                                                   econ: 'Economy', sr: 'SR', avg: 'Avg',
                                                   hs: 'HS', bb: 'BBI'
                                                };

                                                return (
                                                   <>
                                                      {/* 3. Mobile Stats: 1 row of 4 columns */}
                                                      <div className="grid grid-cols-4 gap-1 py-1.5 border-y border-white/5 my-1 sm:hidden">
                                                         {entries.map(([key, value]) => {
                                                            const label = labelMap[key] || key;
                                                            return (
                                                               <div key={key} className="text-center">
                                                                  <span className="block text-[7px] font-pixel text-slate-400 uppercase tracking-widest mb-0.5 truncate">{label}</span>
                                                                  <span className="text-xs font-bold text-slate-100">{value}</span>
                                                               </div>
                                                            );
                                                         })}
                                                      </div>

                                                      {/* Desktop / Tablet Stats: Sleek integrated broadcast bar */}
                                                      <div className="hidden sm:grid grid-cols-4 gap-1.5 md:gap-2 bg-white/[0.02] p-2 sm:p-2 md:p-2.5 rounded-xl sm:rounded-2xl border border-white/10 backdrop-blur-md my-1.5 sm:my-2">
                                                         {entries.map(([key, value], index) => {
                                                            const desktopLabelMap = {
                                                               matches: 'Matches', runs: 'Runs', wickets: 'Wickets',
                                                               econ: 'Economy', sr: 'SR', avg: 'Average',
                                                               hs: 'Highest', bb: 'Best'
                                                            };
                                                            const label = desktopLabelMap[key] || key;
                                                            
                                                            return (
                                                               <div key={key} className={`text-center ${index > 0 ? 'border-l border-white/5' : ''}`}>
                                                                  <span className="block text-[7.5px] sm:text-[8px] md:text-[8.5px] font-pixel text-slate-400 uppercase tracking-widest mb-0.5 truncate">{label}</span>
                                                                  <span className="text-sm sm:text-base md:text-lg font-bold text-white tracking-wide">{value}</span>
                                                               </div>
                                                            );
                                                         })}
                                                      </div>
                                                   </>
                                                );
                                             })()}

                                             {/* 4. Current Bid & Timer Row */}
                                             <div className="flex items-center justify-between gap-2 sm:gap-3 mt-0.5 sm:mt-1.5 xl:mt-2 sm:pt-2 sm:border-t sm:border-white/5">
                                                <div className="text-left min-w-0 flex-1">
                                                   <span className="text-[7.5px] sm:text-[9px] xl:text-[10px] font-black text-gray-500 uppercase tracking-widest block mb-0.5 sm:mb-1">
                                                      Current Bid
                                                   </span>
                                                   <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                                                      <span className="text-lg xs:text-xl sm:text-xl xl:text-3xl font-extrabold text-white leading-none whitespace-nowrap shrink-0">
                                                         {displayAuctionState?.currentBid == null ? '—' : formatPurse(displayAuctionState.currentBid, roomMode)}
                                                      </span>
                                                      {displayAuctionState?.highBidderTeamId ? (() => {
                                                         const bidderTeam = findTeamById(displayAuctionState.highBidderTeamId);
                                                         const shortName = bidderTeam?.id || displayAuctionState.highBidderTeamId;
                                                         const fullName = bidderTeam?.name || shortName;
                                                         const rawBidderName = displayAuctionState?.highBidderName || shortName;

                                                         return (
                                                            <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1">
                                                               {/* Fixed-size paddle stage: never shifts with name length */}
                                                               <div className="w-11 h-11 sm:w-14 sm:h-14 shrink-0 flex items-center justify-center overflow-visible">
                                                                  <motion.div
                                                                     key={`${shortName}-${displayAuctionState?.currentBid}`}
                                                                     initial={{ y: 14, rotate: -14, scale: 0.78, opacity: 0.35 }}
                                                                     animate={{ y: 0, rotate: 0, scale: 1, opacity: 1 }}
                                                                     transition={{ type: 'spring', stiffness: 420, damping: 20, mass: 0.7 }}
                                                                     className="origin-bottom transform-gpu"
                                                                  >
                                                                     <BidPaddleSvg
                                                                        teamId={shortName}
                                                                        teamColor={bidderTeam?.color || '#2563eb'}
                                                                        logoSrc={bidderTeam?.logo}
                                                                        className="w-11 h-11 sm:w-14 sm:h-14 drop-shadow-[0_6px_14px_rgba(0,0,0,0.7)]"
                                                                     />
                                                                  </motion.div>
                                                               </div>

                                                               {/* Separate truncated franchise + bidder pill */}
                                                               <div
                                                                  className="min-w-0 flex-1 max-w-[125px] xs:max-w-[165px] sm:max-w-[210px] md:max-w-[250px] bg-white/5 border border-white/10 px-2 sm:px-3 py-1 sm:py-1.5 rounded-xl flex flex-col justify-center overflow-hidden"
                                                                  style={{ borderColor: bidderTeam?.color ? `${bidderTeam.color}55` : undefined }}
                                                                  title={`${rawBidderName} (${fullName})`}
                                                               >
                                                                  <span className="text-[7px] sm:text-[8.5px] font-pixel text-slate-300 uppercase tracking-widest truncate leading-tight">
                                                                     <span className="sm:hidden">{shortName}</span>
                                                                     <span className="hidden sm:inline">{fullName}</span>
                                                                  </span>
                                                                  <span className="text-[9px] sm:text-[10px] md:text-[11px] font-black text-white uppercase tracking-wider truncate leading-tight mt-0.5">
                                                                     {rawBidderName}
                                                                  </span>
                                                               </div>
                                                            </div>
                                                         );
                                                      })() : (
                                                         <span className="text-[8px] sm:text-[9px] font-bold text-gray-500 uppercase tracking-widest bg-white/[0.02] border border-white/5 px-2 py-0.5 sm:py-1 rounded-lg shrink-0">
                                                            No Bids
                                                         </span>
                                                      )}
                                                   </div>
                                                </div>

                                                {/* Timer ring: inline with the bid row */}
                                                <div className="shrink-0">
                                                   <AuctionCountdown
                                                      variant="badge"
                                                      displayAuctionState={displayAuctionState}
                                                      configuredBidTimer={configuredBidTimer}
                                                      isAdmin={isAdmin}
                                                      roomId={id}
                                                      endPlayerAuction={endPlayerAuction}
                                                      getSyncedTime={getSyncedTime}
                                                      playBeep={playBeep}
                                                   />
                                                </div>
                                             </div>
                                          </div>
                                       </div>

                                       {/* 5. Squad / OS / Purse & 6. Sticky Action bar - INSIDE the card */}
                                       <div className="bg-[#0a0b0e]/95 backdrop-blur-md border-t border-white/10 p-2 sm:p-2.5 md:p-3 flex flex-col gap-1.5 sm:gap-2 sticky bottom-0 z-20">
                                          {/* Franchise Quick Stats Bar right above Bid button (Mobile view only) */}
                                          {team && (() => {
                                             const osCount = countOverseas(team.squad, ALL_PLAYERS, roomMode);
                                             const totalBudget = toFiniteNumber(currentAuction?.settings?.budget, 120);

                                             return (
                                                <div className="flex md:hidden items-center justify-between bg-[#0e1015] border border-white/10 px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-xl text-[9px] sm:text-xs font-bold text-gray-300">
                                                   <div className="flex items-center gap-1" title="Squad Count">
                                                      <span className="text-gray-500 uppercase font-black text-[8px] sm:text-[10px]">Squad:</span>
                                                      <span className="text-slate-200 font-extrabold">{team.squad?.length || 0}/{toFiniteNumber(currentAuction?.squadLimit, 25)}</span>
                                                   </div>
                                                   <div className="w-px h-3 bg-white/10" />
                                                   <div className="flex items-center gap-1" title="Overseas Players">
                                                      <span className="text-gray-500 uppercase font-black text-[8px] sm:text-[10px]">OS:</span>
                                                      <span className="text-slate-200 font-extrabold">{osCount}/{toFiniteNumber(currentAuction?.overseasLimit, 8)}</span>
                                                   </div>
                                                   <div className="w-px h-3 bg-white/10" />
                                                   <div className="flex items-center gap-1" title="Purse Left out of Total Budget">
                                                      <span className="text-gray-500 uppercase font-black text-[8px] sm:text-[10px]">Purse:</span>
                                                      <span className="text-slate-200 font-extrabold">{formatPurse(team.budgetRemaining ?? totalBudget, roomMode)}/{formatPurse(totalBudget, roomMode, roomMode === 'hundred' ? 2 : 0)}</span>
                                                   </div>
                                                   <div className="w-px h-3 bg-white/10 hidden xs:block" />
                                                   <div className="items-center gap-1 hidden xs:flex" title="Total Spent">
                                                      <span className="text-gray-500 uppercase font-black text-[8px] sm:text-[10px]">Spent:</span>
                                                      <span className="text-slate-200 font-extrabold">{formatPurse(team.spent, roomMode, roomMode === 'hundred' ? 2 : 1)}</span>
                                                   </div>
                                                </div>
                                             );
                                          })()}

                                          <div className="flex gap-2 sm:gap-3 md:gap-3">
                                             {/* Pass / Next Lot Button (Every Human Manager during bidding; Host during celebration) */}
                                             {!spectateMode && (displayAuctionState?.status === 'bidding' || isAdmin) && (
                                                <button
                                                   type="button"
                                                   onClick={handleSoloSkip}
                                                   disabled={isSkippingLot || (displayAuctionState?.status !== 'bidding' && displayAuctionState?.status !== 'sold' && displayAuctionState?.status !== 'unsold')}
                                                   className={`px-2.5 sm:px-4 md:px-3.5 h-10 sm:h-12 md:h-11 lg:h-12 border rounded-xl md:rounded-2xl flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed font-pixel text-[10px] sm:text-xs tracking-wider cursor-pointer shrink-0 ${
                                                      hasUserPassed && displayAuctionState?.status === 'bidding'
                                                         ? 'bg-amber-500/20 border-amber-500/40 text-amber-300 hover:bg-amber-500/30 shadow-[0_0_15px_rgba(245,158,11,0.2)]'
                                                         : 'bg-white/5 hover:bg-white/10 border-white/10 hover:border-white/20 text-slate-300 hover:text-white'
                                                   }`}
                                                   title={
                                                      displayAuctionState?.status === 'sold' || displayAuctionState?.status === 'unsold'
                                                         ? 'Advance to next lot immediately'
                                                         : totalRequired > 1
                                                         ? hasUserPassed
                                                            ? `You agreed to pass (${passedCount}/${totalRequired} agreed). Click to undo.`
                                                            : `Vote to pass this player (${passedCount}/${totalRequired} agreed)`
                                                         : 'Pass / unsold current player'
                                                   }
                                                >
                                                   {isSkippingLot ? (
                                                      <Loader2 size={16} className="animate-spin text-slate-400" />
                                                   ) : (
                                                      <>
                                                         <SkipForward size={14} />
                                                         <span>
                                                            {displayAuctionState?.status === 'sold' || displayAuctionState?.status === 'unsold'
                                                               ? 'NEXT'
                                                               : totalRequired > 1
                                                               ? hasUserPassed
                                                                  ? `PASSED (${passedCount}/${totalRequired})`
                                                                  : `PASS (${passedCount}/${totalRequired})`
                                                               : 'PASS'}
                                                         </span>
                                                      </>
                                                   )}
                                                </button>
                                             )}

                                             <button
                                                onClick={() => handleBid()}
                                                disabled={spectateMode || !team || displayAuctionState?.status !== 'bidding' || displayAuctionState?.highBidderId === user?.uid}
                                                className={`flex-1 h-10 sm:h-12 md:h-11 lg:h-12 font-black text-xs sm:text-sm md:text-sm lg:text-base rounded-xl md:rounded-2xl flex items-center justify-center gap-2 sm:gap-3 transition-all active:scale-[0.98] disabled:opacity-50 disabled:grayscale cursor-pointer ${spectateMode
                                                   ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20'
                                                   : displayAuctionState?.highBidderId === user?.uid
                                                      ? 'bg-white/5 text-green-500 border border-green-500/20 shadow-inner'
                                                      : 'bg-emerald-500 hover:bg-emerald-400 text-black font-black uppercase tracking-wider shadow-[0_10px_30px_rgba(16,185,129,0.2)]'
                                                   }`}
                                             >
                                                {spectateMode ? (
                                                   <span className="flex items-center gap-2 text-xs xl:text-sm font-black uppercase tracking-widest text-blue-400">
                                                      <Eye size={16} /> Spectator View (Read Only)
                                                   </span>
                                                ) : displayAuctionState?.status === 'paused' ? 'PAUSED' : displayAuctionState?.highBidderId === user?.uid ? "LEADING BIDDER" : `PLACE BID: ${formatPurse(nextBidAmount, roomMode)}`}
                                             </button>
                                             <button onClick={() => setShowPlayersOverlay(true)} className="w-10 h-10 sm:w-12 sm:h-12 md:w-11 md:h-11 lg:w-12 lg:h-12 bg-white/5 border border-white/10 rounded-xl md:rounded-2xl flex items-center justify-center text-gray-400 hover:bg-white/10 hover:text-white transition-all shrink-0"><List size={18} /></button>
                                          </div>
                                       </div>
                                    </div>
                                 );
                              })()}
                           </motion.div>
                        )}
                     </AnimatePresence>

                     {/* Arena Ad Slot (bottom half of mobile 50/50 split) */}
                     <AuctionRoomAd
                        slot={import.meta.env.VITE_ADSENSE_AUCTION_ROOM_SLOT || DEFAULT_AUCTION_ROOM_SLOT}
                        className="w-full mt-0 sm:mt-2 mb-2 sm:mb-6"
                     />
                  </div>
               </main>
            </div>

            <aside className={`${(mobileTab === 'activity' || mobileTab === 'chat') ? 'flex' : 'hidden'} md:flex flex-1 md:flex-none md:shrink-0 w-full md:w-64 lg:w-72 xl:w-96 bg-[#0c0d10]/90 backdrop-blur-xl border-l border-white/10 flex-col h-full overflow-hidden relative z-10`}>
               {/* Premium Tabs Header */}
               <div className="h-14 compact:h-12 bg-[#0c0d10] border-b border-white/10 flex items-center shrink-0 w-full">
                  <button
                     onClick={() => {
                        setSidebarTab('activity');
                        setMobileTab('activity');
                     }}
                     className={`h-full flex-1 flex items-center justify-center gap-2 transition-all cursor-pointer ${sidebarTab === 'activity'
                        ? 'bg-white/[0.08] text-white border-b-2 border-white font-black'
                        : 'text-slate-400 hover:text-white hover:bg-white/[0.02] border-b-2 border-transparent font-bold'
                        }`}
                  >
                     <History size={14} />
                     <span className="text-[10px] compact:text-[9px] uppercase tracking-widest">Live Activity</span>
                  </button>
                  {!isSoloVsBots && (
                     <button
                        onClick={() => {
                           setSidebarTab('chat');
                           setMobileTab('chat');
                        }}
                        className={`h-full flex-1 flex items-center justify-center gap-2 transition-all cursor-pointer ${sidebarTab === 'chat'
                           ? 'bg-white/[0.08] text-white border-b-2 border-white font-black'
                           : 'text-slate-400 hover:text-white hover:bg-white/[0.02] border-b-2 border-transparent font-bold'
                           }`}
                     >
                        <span className="relative">
                           <MessageSquare size={14} />
                           {unreadChat > 0 && (
                              <span className="absolute -top-1.5 -right-2.5 flex items-center justify-center">
                                 <span className="absolute inline-flex h-3.5 w-3.5 rounded-full bg-red-500 opacity-75 animate-ping" />
                                 <span className="relative flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-red-500 px-1 text-[7px] font-black text-white shadow-md">
                                    {unreadChat > 9 ? '9+' : unreadChat}
                                 </span>
                              </span>
                           )}
                        </span>
                        <span className="text-[10px] compact:text-[9px] uppercase tracking-widest">Chat</span>
                     </button>
                  )}
               </div>

               {/* Tab Panels */}
               <div className="flex-1 min-h-0 flex flex-col relative overflow-hidden">
                  <AnimatePresence mode="wait">
                     {sidebarTab === 'activity' || isSoloVsBots ? (
                        <motion.div
                           key="activity"
                           initial={{ opacity: 0, y: 10 }}
                           animate={{ opacity: 1, y: 0 }}
                           exit={{ opacity: 0, y: -10 }}
                           className="flex-1 flex flex-col min-h-0 overflow-hidden h-full"
                        >
                           {/* Always at the top of Live Activity for full visibility on laptop screen (hidden on mobile) */}
                           <AuctionSidebarActivityAd className="hidden md:flex" />

                           <div className="flex-1 overflow-y-auto p-3 sm:p-4 compact:p-3 custom-scrollbar relative touch-pan-y min-h-0 pb-28 sm:pb-8 md:pb-12">
                              {/* Timeline line */}
                              <div className="absolute left-6 sm:left-10 top-6 bottom-6 w-[1px] bg-white/5 pointer-events-none" />

                              <div className="space-y-3 sm:space-y-4 relative">
                                 {[...messages.filter(m => (m.type === 'log' || m.type === 'sold_card' || m.type === 'system' || m.type === 'sold' || m.type === 'unsold') && !(m.text || '').includes('New bid:'))]
                                    .sort((a, b) => {
                                       const ta = typeof a.timestamp === 'number' ? a.timestamp : (a.timestamp?.toDate ? a.timestamp.toDate().getTime() : 0);
                                       const tb = typeof b.timestamp === 'number' ? b.timestamp : (b.timestamp?.toDate ? b.timestamp.toDate().getTime() : 0);
                                       return tb - ta;
                                    })
                                    .map((msg, index) => {
                                    const resultPlayer = getActivityResultPlayer(msg, getPlayerPoolForMode(roomMode));

                                    // Relative timestamp
                                    let timeAgo = '';
                                    if (msg.timestamp) {
                                       const tsValue = typeof msg.timestamp === 'number' ? msg.timestamp : (msg.timestamp?.toDate ? msg.timestamp.toDate().getTime() : Date.now());

                                       // Prevent negative time due to clock drift
                                       let diffMs = Date.now() - tsValue;
                                       if (diffMs < 0) diffMs = 0;

                                       const diffSec = Math.floor(diffMs / 1000);
                                       if (diffSec < 60) timeAgo = `${diffSec}s ago`;
                                       else if (diffSec < 3600) timeAgo = `${Math.floor(diffSec / 60)}m ago`;
                                       else timeAgo = `${Math.floor(diffSec / 3600)}h ago`;
                                    }

                                    if (resultPlayer) {
                                       return (
                                          <motion.div
                                             key={`log-${msg.id || index}`}
                                             initial={index === 0 ? { opacity: 0, y: -10 } : false}
                                             animate={{ opacity: 1, y: 0 }}
                                             className="py-1 sm:py-2"
                                          >
                                             <ActivityResultCard msg={msg} player={resultPlayer} mode={roomMode} />
                                          </motion.div>
                                       );
                                    }

                                    const text = msg.text || '';
                                    let displayText = text;
                                    if (text.includes('PAUSED')) {
                                       displayText = 'Auction paused by Admin';
                                    } else if (text.includes('RESUMED')) {
                                       displayText = 'Auction resumed by Admin';
                                    } else if (text.endsWith('UNSOLD')) {
                                       const pName = text.replace('UNSOLD', '').trim();
                                       displayText = `${pName} went unsold`;
                                    } else if (text.includes('started')) {
                                       displayText = 'Auction started';
                                    }

                                    return (
                                       <motion.div
                                          key={`log-${msg.id || index}`}
                                          initial={index === 0 ? { opacity: 0, y: -10 } : false}
                                          animate={{ opacity: 1, y: 0 }}
                                          className="flex gap-2.5 sm:gap-3 items-start p-2.5 bg-[#0e1015]/90 border border-white/5 hover:border-white/10 rounded-xl transition-all relative group mb-2"
                                       >
                                          {/* Timeline tiny dot node */}
                                          <div className="relative z-10 flex items-center justify-center w-5 h-5 sm:w-6 sm:h-6 shrink-0">
                                             <div className="w-1.5 h-1.5 rounded-full bg-white/20 group-hover:bg-white/40 transition-colors" />
                                          </div>

                                          {/* Minimal Text content */}
                                          <div className="flex-1 min-w-0">
                                             <p className="text-[10px] sm:text-[11px] md:text-[12px] compact:text-[10px] font-medium leading-relaxed text-gray-300">
                                                {displayText}
                                             </p>
                                             {timeAgo && <span className="text-[8px] compact:text-[7px] font-bold text-gray-600 uppercase tracking-widest mt-0.5 block">{timeAgo}</span>}
                                          </div>
                                       </motion.div>
                                    );
                                 })}
                              </div>

                              {messages.filter(m => (m.type === 'log' || m.type === 'sold_card' || m.type === 'system' || m.type === 'sold' || m.type === 'unsold') && !(m.text || '').includes('New bid:')).length === 0 && (
                                 <div className="h-full flex flex-col items-center justify-center py-10 opacity-30">
                                    <History size={24} className="text-gray-700 mb-2" />
                                    <p className="text-[10px] compact:text-[9px] font-black text-gray-600 uppercase tracking-widest">No activity yet</p>
                                 </div>
                              )}
                           </div>
                        </motion.div>
                     ) : !isSoloVsBots ? (
                        <motion.div
                           key="chat"
                           initial={{ opacity: 0, y: 10 }}
                           animate={{ opacity: 1, y: 0 }}
                           exit={{ opacity: 0, y: -10 }}
                           className="flex-1 flex flex-col min-h-0 h-full w-full overflow-hidden"
                        >
                           <TextChat roomId={id} />
                        </motion.div>
                     ) : null}
                  </AnimatePresence>
               </div>
            </aside>
         </div>

         {/* Mobile Bottom Navigation Bar: fixed to bottom on mobile screens, hidden on laptop/desktop */}
         <div className="fixed bottom-0 inset-x-0 w-full bg-[#0c0d10]/95 backdrop-blur-2xl border-t border-white/10 flex md:hidden z-50 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="flex w-full h-14 items-center justify-around px-2 sm:px-4">
               <button onClick={() => setMobileTab('squad')} className={`flex flex-col items-center justify-center w-14 sm:w-16 gap-0.5 transition-all duration-300 ${mobileTab === 'squad' ? 'text-white translate-y-0' : 'text-gray-500 hover:text-gray-400 translate-y-0.5'}`}>
                  <div className={`p-1 rounded-lg transition-colors duration-300 ${mobileTab === 'squad' ? 'bg-white/10 text-white' : 'bg-transparent text-gray-400'}`}>
                     <Users size={16} strokeWidth={mobileTab === 'squad' ? 2.5 : 2} />
                  </div>
                  <span className={`text-[7px] font-black uppercase tracking-widest ${mobileTab === 'squad' ? 'text-slate-200 opacity-100' : 'text-gray-500 opacity-70'}`}>Squads</span>
               </button>

               <button onClick={() => setMobileTab('arena')} className={`flex flex-col items-center justify-center w-14 sm:w-16 gap-0.5 transition-all duration-300 ${mobileTab === 'arena' ? 'text-white translate-y-0' : 'text-gray-500 hover:text-gray-400 translate-y-0.5'}`}>
                  <div className={`p-1 rounded-lg transition-colors duration-300 ${mobileTab === 'arena' ? 'bg-white/10 text-white' : 'bg-transparent text-gray-400'}`}>
                     <Gavel size={16} strokeWidth={mobileTab === 'arena' ? 2.5 : 2} />
                  </div>
                  <span className={`text-[7px] font-black uppercase tracking-widest ${mobileTab === 'arena' ? 'text-slate-200 opacity-100' : 'text-gray-500 opacity-70'}`}>Arena</span>
               </button>

               <button onClick={() => { setMobileTab('activity'); setSidebarTab('activity'); }} className={`flex flex-col items-center justify-center w-14 sm:w-16 gap-0.5 transition-all duration-300 ${mobileTab === 'activity' ? 'text-white translate-y-0' : 'text-gray-500 hover:text-gray-400 translate-y-0.5'}`}>
                  <div className={`p-1 rounded-lg transition-colors duration-300 ${mobileTab === 'activity' ? 'bg-white/10 text-white' : 'bg-transparent text-gray-400'}`}>
                     <History size={16} strokeWidth={mobileTab === 'activity' ? 2.5 : 2} />
                  </div>
                  <span className={`text-[7px] font-black uppercase tracking-widest ${mobileTab === 'activity' ? 'text-slate-200 opacity-100' : 'text-gray-500 opacity-70'}`}>Logs</span>
               </button>

               {!isSoloVsBots && (
                  <button onClick={() => { setMobileTab('chat'); setSidebarTab('chat'); }} className={`flex flex-col items-center justify-center w-14 sm:w-16 gap-0.5 transition-all duration-300 ${mobileTab === 'chat' ? 'text-white translate-y-0' : 'text-gray-500 hover:text-gray-400 translate-y-0.5'}`}>
                     <div className={`relative p-1 rounded-lg transition-colors duration-300 ${mobileTab === 'chat' ? 'bg-white/10 text-white' : 'bg-transparent text-gray-400'}`}>
                        <MessageSquare size={16} strokeWidth={mobileTab === 'chat' ? 2.5 : 2} />
                        {unreadChat > 0 && (
                           <span className="absolute -top-1 -right-1.5 flex items-center justify-center">
                              <span className="absolute inline-flex h-3.5 w-3.5 rounded-full bg-red-500 opacity-75 animate-ping" />
                              <span className="relative flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-red-500 px-1 text-[7px] font-black text-white shadow-md">
                                 {unreadChat > 9 ? '9+' : unreadChat}
                              </span>
                           </span>
                        )}
                     </div>
                     <span className={`text-[7px] font-black uppercase tracking-widest ${mobileTab === 'chat' ? 'text-slate-200 opacity-100' : 'text-gray-500 opacity-70'}`}>Chat</span>
                  </button>
               )}
            </div>
         </div>

         <AnimatePresence>
            {showPlayersOverlay && (
               <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[100] bg-black/95 backdrop-blur-2xl p-4 md:p-8 flex flex-col items-center">
                  <div className="w-full max-w-7xl flex flex-col gap-6 h-full">
                     <div className="flex items-center justify-between">
                        <div className="flex items-center gap-4">
                           <div><h2 className="text-xl md:text-2xl font-pixel uppercase tracking-tight text-white drop-shadow-[0_2px_12px_rgba(255,255,255,0.08)]">{isMini ? 'Mini Auction Roster' : 'Mega Auction Roster'}</h2><p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest leading-none mt-1">{isMini ? 'Randomized Player Queue' : 'Complete Player Inventory'}</p></div>
                        </div>
                        <button onClick={() => setShowPlayersOverlay(false)} className="w-10 h-10 bg-white/5 border border-white/10 rounded-xl flex items-center justify-center text-gray-400 hover:bg-white/10 hover:text-white transition-all cursor-pointer"><X size={20} /></button>
                     </div>
                     <div className="flex items-center gap-2 overflow-x-auto pb-2 border-b border-white/5 no-scrollbar snap-x snap-mandatory shrink-0">
                        {[
                           { id: 'pool', label: 'Player Pool' },
                           { id: 'leaderboard', label: 'Leaderboard' },
                           { id: 'sold', label: 'Sold' },
                           { id: 'unsold', label: 'Unsold' },
                        ].map(({ id: tabId, label }) => (
                           <button
                              key={tabId}
                              onClick={() => setActiveOverlayTab(tabId)}
                              className={`px-4 sm:px-6 py-2.5 sm:py-3 rounded-full transition-all uppercase text-xs sm:text-sm font-black whitespace-nowrap snap-start cursor-pointer border ${activeOverlayTab === tabId
                                 ? 'bg-white/10 text-white border-white/20 shadow-sm'
                                 : 'bg-white/[0.02] text-slate-400 border-white/5 hover:text-white hover:bg-white/5'
                                 }`}
                           >
                              {label}
                           </button>
                        ))}
                     </div>
                     {activeOverlayTab === 'pool' && playerSections.length > 0 && (
                        <p className="text-[11px] font-bold uppercase tracking-wider text-amber-300/90 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3.5 py-2 shrink-0">
                           {playerSections[0][0] ? 'Auction sets in order · Players A–Z within each set' : 'Remaining players · A–Z'}
                        </p>
                     )}
                     <div className="flex-1 overflow-y-auto custom-scrollbar pr-1 sm:pr-2 pb-12">
                        {playerSections.length === 0 ? (
                           <div className="flex flex-col items-center justify-center py-20 text-center border border-dashed border-white/10 rounded-3xl bg-white/[0.02]">
                              <div className="w-16 h-16 bg-white/5 border border-white/10 rounded-2xl flex items-center justify-center text-gray-400 mb-4 shadow-xl">
                                 <Users size={32} className="opacity-50" />
                              </div>
                              <h4 className="text-base font-black uppercase tracking-wider text-gray-300 mb-1">
                                 No {activeOverlayTab === 'pool' ? 'remaining' : activeOverlayTab} players found
                              </h4>
                              <p className="text-xs text-gray-500 font-medium max-w-sm">
                                 {activeOverlayTab === 'unsold' && "No players have gone unsold in this auction yet."}
                                 {activeOverlayTab === 'sold' && "No players have been bought by any team yet."}
                                 {activeOverlayTab === 'leaderboard' && "Top sold players will appear here once bidding starts."}
                                 {activeOverlayTab === 'pool' && "No remaining players left in the pool."}
                              </p>
                           </div>
                        ) : (
                           <div className="space-y-5">
                              {playerSections.map(([label, players]) => (
                              <section key={label} aria-label={label || activeOverlayTab} className={label ? 'rounded-2xl border border-white/10 bg-[#0c0d10] p-3 sm:p-4' : undefined}>
                                 {label && <header className="mb-3 flex items-baseline justify-between gap-3 border-b border-white/10 pb-2">
                                    <h4 className="text-sm font-bold text-white">{label}</h4>
                                    <span className="shrink-0 text-xs text-slate-400">{players.length} {players.length === 1 ? 'player' : 'players'}</span>
                                 </header>}
                                 <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2.5 sm:gap-3 md:gap-4">
                                 {players.map(p => (
                                 <div key={p.id} className="bg-white/5 border border-white/5 p-2.5 sm:p-3 rounded-2xl hover:bg-white/10 transition-all group flex flex-col justify-between">
                                    <div>
                                       <div className="w-14 h-14 sm:w-16 sm:h-16 md:w-20 md:h-20 bg-white/10 rounded-xl sm:rounded-2xl overflow-hidden mb-2 sm:mb-3 border border-white/10 group-hover:scale-105 transition-transform mx-auto">
                                          <img src={p.image || getPlayerAvatar(p.name, p.country)} className="w-full h-full object-contain" alt={p.name} onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = getPlayerAvatar(p.name, p.country); }} />
                                       </div>
                                       <div className="text-center">
                                          <h5 className="text-[11px] sm:text-xs font-black truncate mb-0.5 leading-tight">{p.name}</h5>
                                          <div className="flex items-center justify-center gap-1.5 mb-2">
                                             <span className="text-[8px] font-bold text-gray-400 uppercase bg-white/5 px-1.5 py-0.5 rounded">{p.role}</span>
                                          </div>
                                       </div>
                                    </div>
                                    <div className="bg-black/40 px-2 py-1 rounded-lg border border-white/5 text-center">
                                       <span className="text-[9px] sm:text-[10px] font-pixel text-slate-300">
                                          {formatPurse(activeOverlayTab === 'sold' || activeOverlayTab === 'leaderboard' ? p.bid : p.basePrice, roomMode)}
                                       </span>
                                    </div>
                                 </div>
                                 ))}
                                 </div>
                              </section>
                              ))}
                           </div>
                        )}
                     </div>
                  </div>
               </motion.div>
            )}
         </AnimatePresence>

         <AnimatePresence>
            {error && (
               <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="fixed bottom-20 md:bottom-12 bg-red-500/20 border border-red-500/50 p-4 md:p-6 rounded-3xl flex items-center gap-4 text-red-500 font-black z-[110]">
                  <AlertCircle size={16} /><span className="text-xs md:text-base">{error}</span>
               </motion.div>
            )}
         </AnimatePresence>

         <AnimatePresence>
            {showSettings && (
               <>
                  {/* Backdrop scrim to close on tap/click outside and dim background */}
                  <motion.div
                     initial={{ opacity: 0 }}
                     animate={{ opacity: 1 }}
                     exit={{ opacity: 0 }}
                     transition={{ duration: 0.2 }}
                     onClick={() => setShowSettings(false)}
                     className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[95]"
                  />

                  {/* Settings Modal Container: centered on mobile, right-aligned on tablet/laptop */}
                  <div className="fixed inset-0 z-[100] flex items-start justify-center sm:justify-end p-3 sm:p-6 sm:pt-16 pointer-events-none">
                     <motion.div
                        initial={{ opacity: 0, scale: 0.94, y: -12 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.96, y: -8 }}
                        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                        className="pointer-events-auto relative w-full max-w-[calc(100vw-1.5rem)] sm:w-96 bg-[#0c0d10] border border-white/10 p-5 sm:p-6 rounded-2xl shadow-[0_24px_70px_rgba(0,0,0,0.85)] backdrop-blur-2xl will-change-transform"
                     >
                  <div className="flex items-center justify-between pb-4 mb-4 border-b border-white/10">
                     <div className="flex items-center gap-2.5">

                        <div>
                           <h3 className="text-xs font-pixel text-white uppercase tracking-wider">Room & Voice Settings</h3>
                           <p className="text-[9px] font-bold text-gray-500 uppercase tracking-widest leading-none">Customize Experience</p>
                        </div>
                     </div>
                     <button onClick={() => setShowSettings(false)} className="w-8 h-8 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-gray-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"><X size={15} /></button>
                  </div>

                  <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1 custom-scrollbar">
                     {/* Host Settings Section */}
                     {isAdmin && (
                        <div className="bg-gradient-to-b from-slate-500/10 to-transparent border border-slate-500/20 p-4 rounded-2xl relative overflow-hidden">
                           <div className="flex items-center justify-between mb-3">
                              <div className="flex items-center gap-1.5">
                                 <span className="text-[9px] font-black text-slate-300 uppercase tracking-widest">Bid Timer (Host)</span>
                              </div>
                              <span className="text-xs font-black text-slate-300 bg-slate-500/15 px-2 py-0.5 rounded-full border border-slate-500/30">
                                 {newTimerValue} Seconds
                              </span>
                           </div>

                           {/* Timer Choice Blocks (5s, 10s, 15s, 20s) */}
                           <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
                              {[
                                 { value: 5, label: '5s', tag: 'Fast' },
                                 { value: 10, label: '10s', tag: 'Standard' },
                                 { value: 15, label: '15s', tag: 'Relaxed' },
                                 { value: 20, label: '20s', tag: 'Chill' },
                              ].map((opt) => {
                                 const isSelected = newTimerValue === opt.value;
                                 return (
                                    <button
                                       key={opt.value}
                                       type="button"
                                       onClick={() => setNewTimerValue(opt.value)}
                                       className={`flex flex-col items-center justify-center py-2 sm:py-2.5 px-1 rounded-xl border transition-all cursor-pointer ${
                                          isSelected
                                             ? 'bg-white text-black border-white shadow-md shadow-white/10'
                                             : 'bg-white/5 text-gray-300 border-white/10 hover:bg-white/10 hover:border-white/20'
                                       }`}
                                    >
                                       <span className="text-xs sm:text-sm font-black leading-tight">{opt.label}</span>
                                       <span className={`text-[7px] sm:text-[8px] font-bold uppercase tracking-wider mt-0.5 ${
                                          isSelected ? 'text-black/70 font-black' : 'text-gray-500'
                                       }`}>
                                          {opt.tag}
                                       </span>
                                    </button>
                                 );
                              })}
                           </div>

                           <button
                              type="button"
                              onClick={async () => {
                                 await updateRoomSettings(id, { ...(currentAuction?.settings || {}), bidTimer: newTimerValue });
                              }}
                              className="w-full bg-white hover:bg-slate-200 text-black py-2.5 rounded-xl font-black text-[9px] uppercase tracking-wider transition-all mt-3 shadow-[0_10px_30px_rgba(255,255,255,0.08)] active:scale-95 cursor-pointer"
                           >
                              Apply Timer Settings
                           </button>
                        </div>
                     )}

                     {/* Voice Auctioneer Settings Section */}
                     <div className="bg-white/[0.02] border border-white/10 p-4 rounded-2xl space-y-4">
                        <div className="flex items-center justify-between pb-3 border-b border-white/5">
                           <div className="flex items-center gap-2">

                              <span className="text-[10px] font-black text-slate-300 uppercase tracking-wider">Voice Auctioneer</span>
                           </div>

                           {/* Toggle Switch */}
                           <button
                              onClick={() => {
                                 const newTtsVal = !isTtsEnabled;
                                 setIsTtsEnabled(newTtsVal);
                                 if (!newTtsVal) {
                                    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
                                 } else {
                                    speak("Voice Auctioneer enabled.");
                                 }
                              }}
                              className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors duration-300 cursor-pointer ${isTtsEnabled ? 'bg-slate-300' : 'bg-white/10'}`}
                           >
                              <motion.div
                                 layout
                                 transition={{ type: 'spring', stiffness: 500, damping: 30 }}
                                 className={`w-4 h-4 rounded-full bg-black shadow-md ${isTtsEnabled ? 'ml-5' : 'ml-0'}`}
                              />
                           </button>
                        </div>

                        {/* Speed Slider */}
                        <div className={isTtsEnabled ? 'opacity-100' : 'opacity-40 pointer-events-none'}>
                           <div className="flex justify-between items-center mb-1.5">
                              <label className="text-[8px] font-bold text-gray-400 uppercase tracking-widest">Speaking Speed</label>
                              <span className="text-[10px] font-black text-slate-300">{ttsSpeed.toFixed(2)}x</span>
                           </div>
                           <input type="range" min="0.70" max="1.80" step="0.05" value={ttsSpeed} onChange={(e) => setTtsSpeed(parseFloat(e.target.value))} className="w-full accent-slate-400 bg-white/10 h-1.5 rounded-lg cursor-pointer" />
                        </div>

                        {/* Pitch Slider */}
                        <div className={isTtsEnabled ? 'opacity-100' : 'opacity-40 pointer-events-none'}>
                           <div className="flex justify-between items-center mb-1.5">
                              <label className="text-[8px] font-bold text-gray-400 uppercase tracking-widest">Voice Pitch</label>
                              <span className="text-[10px] font-black text-slate-300">{ttsPitch.toFixed(2)}</span>
                           </div>
                           <input type="range" min="0.60" max="1.40" step="0.05" value={ttsPitch} onChange={(e) => setTtsPitch(parseFloat(e.target.value))} className="w-full accent-slate-400 bg-white/10 h-1.5 rounded-lg cursor-pointer" />
                        </div>

                        {/* Voice Selector */}
                        {availableVoices.length > 0 && (
                           <div className={isTtsEnabled ? 'opacity-100' : 'opacity-40 pointer-events-none'}>
                              <label className="block text-[8px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Select Voice</label>
                              <select
                                 value={selectedVoiceName}
                                 onChange={(e) => {
                                    const newVoiceName = e.target.value;
                                    setSelectedVoiceName(newVoiceName);
                                    setTimeout(() => {
                                       if ('speechSynthesis' in window) {
                                          window.speechSynthesis.cancel();
                                          const previewUtterance = new SpeechSynthesisUtterance("Voice selected.");
                                          const voices = window.speechSynthesis.getVoices();
                                          const vMatch = voices.find(v => v.name === newVoiceName);
                                          if (vMatch) previewUtterance.voice = vMatch;
                                          previewUtterance.rate = ttsSpeed;
                                          previewUtterance.pitch = ttsPitch;
                                          window.speechSynthesis.speak(previewUtterance);
                                       }
                                    }, 100);
                                 }}
                                 className="w-full bg-black/60 border border-white/10 rounded-xl px-3 py-2 text-[10px] text-gray-200 font-bold focus:outline-none focus:border-slate-400/50 transition-colors cursor-pointer"
                              >
                                 {availableVoices.map(v => (
                                    <option key={v.name} value={v.name} className="bg-[#0c0d12] text-white">
                                       {getVoiceLabel(v.name)}
                                    </option>
                                 ))}
                              </select>
                           </div>
                        )}
                     </div>
                  </div>
               </motion.div>
            </div>
         </>
      )}
   </AnimatePresence>

         <AnimatePresence>
            {showParticipantsOverlay && (
               <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[100] bg-black/95 backdrop-blur-2xl p-4 md:p-8 flex flex-col items-center overflow-y-auto">
                  <div className="w-full max-w-2xl flex flex-col gap-6 my-auto max-h-[90vh]">
                     <div className="flex items-center justify-between shrink-0">
                        <div className="flex items-center gap-4">
                           <div><h2 className="text-xl md:text-2xl font-pixel uppercase tracking-tight text-white drop-shadow-[0_2px_12px_rgba(255,255,255,0.08)]">Active Participants</h2><p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest leading-none">Manage Room Connectivity</p></div>
                        </div>
                        <button onClick={() => setShowParticipantsOverlay(false)} className="w-10 h-10 bg-white/5 rounded-xl flex items-center justify-center text-gray-400 hover:bg-red-500 transition-all cursor-pointer"><X size={20} /></button>
                     </div>
                     <div className="space-y-3 overflow-y-auto pr-1 custom-scrollbar max-h-[calc(90vh-100px)] touch-pan-y">
                        {(currentAuction.players || []).map((player) => (
                           <div key={player.id} className="bg-white/[0.02] border border-white/10 p-4 rounded-2xl flex items-center justify-between group">
                              <div className="flex items-center gap-4">
                                 <div className={`w-12 h-12 rounded-2xl bg-white/5 border border-white/10 p-1.5 flex items-center justify-center`}>
                                    <img src={findTeamById(player.team)?.logo} alt="Player Team Logo" className="w-full h-full object-contain" />
                                 </div>
                                 <div><h5 className="text-sm font-black uppercase flex items-center gap-2">{player.name}{player.isHost && <span className="px-1.5 py-0.5 bg-white/10 text-slate-300 border border-white/10 font-pixel text-[8px] rounded-md">HOST</span>}</h5><p className="text-[10px] font-bold text-gray-500 uppercase">{findTeamById(player.team)?.name || player.team || player.teamName}</p></div>
                              </div>
                              {!player.isHost && (
                                 <button onClick={async () => { if (window.confirm(`Are you sure you want to kick ${player.name}?`)) { try { await kickPlayer(id, player); } catch { setError('Failed to remove that manager. Please try again.'); setTimeout(() => setError(''), 3000); } } }} className="px-4 py-2 bg-red-500/10 hover:bg-red-500 text-red-500 hover:text-white rounded-xl text-[10px] font-black uppercase tracking-widest transition-all opacity-0 group-hover:opacity-100 cursor-pointer">Kick Player</button>
                              )}
                           </div>
                        ))}
                     </div>
                  </div>
               </motion.div>
            )}
         </AnimatePresence>

         {/* Two-Tab Lock: Blocked by another active window */}
         {isSoloVsBots && soloLockStatus === 'blocked' && (
            <div className="fixed inset-0 z-[200] bg-black/95 backdrop-blur-2xl p-4 sm:p-6 flex flex-col items-center justify-center text-center">
               <div className="relative z-10 flex flex-col items-center w-full max-w-md bg-[#0c0d10] border border-white/10 rounded-[2rem] p-6 sm:p-8 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)]">
                  <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center mb-4 text-amber-400">
                     <AlertCircle size={24} />
                  </div>
                  <h2 className="text-base font-black uppercase tracking-wider mb-2 text-white">Active in Another Window</h2>
                  <p className="text-xs text-gray-400 font-medium leading-relaxed mb-6">
                     This solo auction is currently running in another tab or window on this device. You can take over the session here.
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2 w-full">
                     <button
                        onClick={takeOverSoloAuction}
                        className="flex-1 py-2.5 px-4 rounded-xl bg-white hover:bg-slate-200 text-black font-black text-xs uppercase tracking-wider transition-all cursor-pointer shadow-lg"
                     >
                        Take Over Here
                     </button>
                     <button
                        onClick={() => navigate('/')}
                        className="py-2.5 px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 font-bold text-xs uppercase tracking-wider transition-all cursor-pointer"
                     >
                        Back to Home
                     </button>
                  </div>
               </div>
            </div>
         )}

         {/* Two-Tab Lock: Taken over by another window */}
         {isSoloVsBots && soloLockStatus === 'taken_over' && (
            <div className="fixed inset-0 z-[200] bg-black/95 backdrop-blur-2xl p-4 sm:p-6 flex flex-col items-center justify-center text-center">
               <div className="relative z-10 flex flex-col items-center w-full max-w-md bg-[#0c0d10] border border-white/10 rounded-[2rem] p-6 sm:p-8 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)]">
                  <div className="w-12 h-12 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center mb-4 text-red-400">
                     <AlertCircle size={24} />
                  </div>
                  <h2 className="text-base font-black uppercase tracking-wider mb-2 text-white">Session Taken Over</h2>
                  <p className="text-xs text-gray-400 font-medium leading-relaxed mb-6">
                     This solo auction was taken over by another window on this device. Bidding in this tab is paused.
                  </p>
                  <button
                     onClick={() => navigate('/')}
                     className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-slate-200 text-black font-black text-xs uppercase tracking-wider transition-all cursor-pointer"
                  >
                     Back to Home
                  </button>
               </div>
            </div>
         )}

         <ConfirmDialog
            isOpen={showFastForwardConfirm}
            title="Fast Forward to Finish?"
            description={
               (team?.squad?.length || 0) < toFiniteNumber(currentAuction?.squadLimit, 25)
                  ? `Your squad currently has ${team?.squad?.length || 0}/${toFiniteNumber(currentAuction?.squadLimit, 25)} players. The remaining lots will be simulated exclusively among the AI bots, and your squad will remain as-is. Finish and review final results?`
                  : "Simulate all remaining rounds for the AI bots and advance straight to the final review page?"
            }
            detail={`Room ${id}`}
            confirmLabel="Simulate & Finish"
            cancelLabel="Keep Playing"
            loading={isFastForwarding}
            onConfirm={async () => {
               setShowFastForwardConfirm(false);
               await handleSoloFastForward();
            }}
            onCancel={() => !isFastForwarding && setShowFastForwardConfirm(false)}
         />

         <ConfirmDialog
            isOpen={showEndConfirm}
            title="End This Auction?"
            description="This finalizes every squad, saves the results to history, and closes the live room for all participants. This action cannot be undone."
            detail={`Room ${id}`}
            confirmLabel="End Auction"
            cancelLabel="Cancel"
            loading={isEnding}
            onConfirm={async () => {
               setIsEnding(true);
               try {
                  await endAuction(id);
                  setShowEndConfirm(false);
               } catch {
                  setError('Failed to end the auction. Please try again.');
                  setTimeout(() => setError(''), 3000);
               } finally {
                  setIsEnding(false);
               }
            }}
            onCancel={() => !isEnding && setShowEndConfirm(false)}
         />
      </div>
   );
};

const ActivityResultCard = ({ msg, player, mode }) => {
   const cardRef = useRef(null);
   const sold = msg.type === 'sold_card' || msg.type === 'sold';
   const team = sold && findTeamById(msg.metadata.teamId);
   const result = sold ? 'Sold' : 'Unsold';

   const handleSave = async () => {
      if (cardRef.current === null) return;
      try {
         const dataUrl = await toPng(cardRef.current, {
            cacheBust: false,
            pixelRatio: 2,
            skipFonts: true,
            imagePlaceholder: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
         });
         const link = document.createElement('a');
         link.download = `${player.name}_${result}.png`;
         link.href = dataUrl;
         link.click();
      } catch (err) {
         console.error('Error saving image:', err);
      }
   };

   return (
      <div className="relative">
         <article ref={cardRef} className="overflow-hidden rounded-xl border border-white/10 bg-[#0e1015] text-white shadow-lg">
            <div className={`h-1 ${team?.color || 'bg-slate-500'}`} />
            <div className="flex items-stretch">
               <div className="relative w-[32%] shrink-0 overflow-hidden bg-gradient-to-t from-slate-800 to-[#242934]">
                  <img src={player.image || getPlayerAvatar(player.name, player.country)} alt=""
                     className={`absolute inset-0 h-full w-full object-cover object-[50%_25%] ${sold ? '' : 'grayscale'}`}
                     onError={e => { e.currentTarget.src = getPlayerAvatar(player.name, player.country); }} />
               </div>
               <div className="min-w-0 flex-1 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                     <span className={`font-pixel text-[9px] uppercase tracking-wider ${sold ? 'text-emerald-300' : 'text-slate-400'}`}>{result}</span>
                     {team && <span className="inline-flex items-center gap-1 text-[10px] font-black">
                        <img src={team.logo} alt="" className="size-4 object-contain" />{team.shortName}
                     </span>}
                  </div>
                  <h3 className="mt-2 break-words text-lg font-black leading-tight tracking-tight">{player.name}</h3>
                  <p className="mt-0.5 text-[10px] font-semibold text-slate-400">{[player.role, player.country].filter(Boolean).join(' · ')}</p>
                  {sold && <div className="mt-2 border-t border-white/10 pt-2">
                     <p className="text-xl font-black leading-none tracking-tight tabular-nums">{formatPurse(msg.metadata.bid, mode)}</p>
                     {msg.metadata.buyerName && <p className="mt-1 break-words text-[10px] text-slate-400">Sold to {msg.metadata.buyerName}</p>}
                  </div>}
               </div>
            </div>
            <footer className="flex h-9 items-center border-t border-white/10 bg-[#0c0d10] px-3 text-[10px] font-bold tracking-wide text-slate-400">
               crickauction.in
            </footer>
         </article>
         <button type="button" onClick={handleSave} aria-label={`Save ${player.name} result card`}
            className="absolute bottom-px right-px flex h-9 items-center gap-1.5 rounded-br-xl px-3 text-[10px] font-bold text-slate-300 hover:bg-white/5 hover:text-white focus-visible:outline-white">
            <Download size={13} /> Save
         </button>
      </div>
   );
};

export default AuctionRoom;

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useNavigate, Link } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useAuction } from "../contexts/AuctionContext";
import {
  getActiveServer,
  getRtdb,
  getAvailableServers,
  goOfflineServer,
  goOfflineAllServers,
  isServerAvailable,
} from "../lib/firebase";
import {
  fetchUserHistory,
  deleteUserHistoryEntry,
  deleteAuctionRecord,
  getPublicRooms,
  fetchPlatformStats,
} from "../lib/directoryApi";
import { generateRoomCode, normalizeRoomCode, generateSoloRoomCode } from "../lib/roomCodes";
import { ref, remove } from "firebase/database";
import {
  DEFAULT_AUCTION_SERVER,
  SERVER_LOCAL,
  getAuctionServer,
  getPreferredServer,
  getServerFromSearch,
  getServerMeta,
  normalizeServer,
  setPreferredServer,
  withServerParam,
} from "../lib/auctionServers";
import { localAuctionReducer, saveLocalSoloRoom, listLocalSoloRooms, deleteLocalSoloRoom } from "../lib/localAuctionEngine";
import { IPL_PLAYERS } from "../data/players";
import { TEAMS, getTeamsForMode, findTeamById } from "../data/teams";
import { ALL_PLAYERS } from "../lib/auctionRules";
import { formatPurse } from "../lib/auctionDisplay";
import {
  Zap,
  Loader2,
  Users,
  Trophy,
  Crown,
  ChevronRight,
  ChevronDown,
  Check,
  Star,
  Bot,
  Sparkles,
  Wifi,
  Globe,
  History,
  Trash2,
  RefreshCw,
  Clock,
  Plus,
  Cloud,
  Shield,
  ArrowLeftRight,
} from "lucide-react";
import { calculateCustomTeamState } from "../data/retentions";
import { applyTradeToTeams } from "../lib/tradeEngine";
import TradeModal from "../components/TradeModal";
import Navbar from "../components/Navbar";
import ConfirmDialog from "../components/ConfirmDialog";
import AuctionActivityFeed from "../components/AuctionActivityFeed";
import Footer from "../components/Footer";
import CommunitySection from "../components/community/CommunitySection";
import CommunityBanner from "../components/community/CommunityBanner";
import ServerSwitcher from "../components/ServerSwitcher";
import PageBackground from "../components/PageBackground";
import PanelSurface from "../components/PanelSurface";
import { AuctionMobileBannerAd } from "../components/AdSlot";
import useDocumentTitle from "../hooks/useDocumentTitle";
import {
  computeTeamSpent,
  countOverseas,
  formatCrores,
  isOverseasPlayer,
  toFiniteNumber,
} from "../lib/auctionDisplay";

/** Device-local solo saves shaped like the cloud history rows. */
const buildLocalHistorySessions = (userId) =>
  listLocalSoloRooms()
    .filter(({ state }) => {
      if (!state || !state.id) return false;
      if (!userId) return true;
      return (
        !state.hostId ||
        state.hostId === userId ||
        String(state.hostId).startsWith("guest_") ||
        (state.players || []).some((p) => p?.id === userId)
      );
    })
    .map(({ state, savedAt }) => {
      const teams = state.roomTeams || state.teams || [];
      const humanTeam =
        teams.find((t) => t.userId === state.hostId) ||
        teams.find((t) => !String(t.userId || "").startsWith("bot_")) ||
        teams[0];
      const totalBudget = toFiniteNumber(state.settings?.budget, 120);
      const squad = (humanTeam?.squad || [])
        .map((entry) => {
          const pid = typeof entry === "string" ? entry : entry.id;
          const info = ALL_PLAYERS.find((p) => p.id === pid);
          return {
            id: pid,
            name: info?.name || pid,
            role: info?.role || "Player",
            image: info?.image || "",
            country: info?.country,
            type: info?.type,
            bid: typeof entry === "string" ? null : (entry.bid ?? null),
          };
        })
        .filter((p) => p.id);

      return {
        id: `local_${state.id}`,
        roomId: state.id,
        server: SERVER_LOCAL,
        teamId: humanTeam?.teamId || "",
        teamName: humanTeam?.teamName || "Manager",
        mode: state.auctionType || "mega",
        status: state.status || "active",
        budgetRemaining: humanTeam?.budgetRemaining ?? null,
        spent: computeTeamSpent({
          budget: totalBudget,
          budgetRemaining: humanTeam?.budgetRemaining,
          spent: humanTeam?.spent,
        }),
        overseasLimit: toFiniteNumber(state.overseasLimit, 8),
        squadLimit: toFiniteNumber(state.squadLimit, 25),
        squad,
        date: new Date(savedAt || Date.now()).toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
        }),
        isLocal: true,
      };
    });

/** Local copy wins so an in-progress solo save stays resumable. */
const mergeHistorySessions = (localSessions, remoteSessions) => {
  const localRoomIds = new Set(localSessions.map((s) => s.roomId));
  return [
    ...localSessions,
    ...(remoteSessions || []).filter((s) => !localRoomIds.has(s.roomId)),
  ];
};

const isSessionLocal = (session) =>
  Boolean(
    session?.isLocal ||
    session?.server === SERVER_LOCAL ||
    normalizeServer(session?.server) === SERVER_LOCAL ||
    String(session?.id || "").startsWith("local_") ||
    String(session?.roomId || "").startsWith("SOLO-")
  );

const LEAGUE_CONFIG = [
  { id: "ipl", label: "IPL", sublabel: "10 Teams", defaultMode: "mini" },
  { id: "hundred", label: "The Hundred", sublabel: "8 UK Teams", badge: "NEW", defaultMode: "hundred" },
];

const AUCTION_MODE_CONFIG = [
  {
    id: "mini",
    league: "ipl",
    title: "Mini 2027",
    mobileTitle: "IPL 2027 Mini",
    tag: "OFFICIAL",
    icon: Shield,
    format: "106 Pool",
    budget: "₹130 Cr Cap",
    badgeLabel: "Official Retentions & Open Pool",
    summaryTitle: (team, purse) => `${team} 2027 Starting Purse: ₹${purse} Cr`,
    summarySubtitle: (retainedCount) =>
      `${retainedCount} Retained • ${25 - retainedCount} Open Slots • Max 8 Overseas • ₹130 Cr Cap`,
  },
  {
    id: "mega",
    league: "ipl",
    title: "Mega",
    mobileTitle: "Mega Auction",
    tag: "FULL SQUAD",
    icon: Trophy,
    format: "25 Players",
    budget: "₹120 Cr",
    badgeLabel: "Full Roster Auction",
    summaryTitle: () => "Full Franchise Mega Auction • ₹120.00 Cr Budget",
    summarySubtitle: () =>
      "25 Squad Limit • Max 8 Overseas • Full Modern Player Pool",
  },
  {
    id: "sprint11",
    league: "ipl",
    title: "Classic",
    mobileTitle: "11-Player Classic",
    tag: "PLAYING XI",
    icon: Star,
    format: "11 Players",
    budget: "₹90 Cr",
    badgeLabel: "Playing XI Format",
    summaryTitle: () => "11-Player Match XI Auction • ₹90.00 Cr Budget",
    summarySubtitle: () =>
      "11 Playing XI Limit • Max 4 Overseas • Standard Match Strategy",
  },
  {
    id: "sprint5",
    league: "ipl",
    title: "Sprint",
    mobileTitle: "5-Player Sprint",
    tag: "BLITZ",
    icon: Zap,
    format: "5 Players",
    budget: "₹60 Cr",
    badgeLabel: "Blitz Shootout",
    summaryTitle: () => "5-Player Blitz Shootout • ₹60.00 Cr Budget",
    summarySubtitle: () =>
      "5 Squad Limit • Max 2 Overseas • Quick 10-Minute High Stakes",
  },
  {
    id: "legends",
    league: "ipl",
    title: "Legends",
    mobileTitle: "All-Time Legends",
    tag: "RETRO",
    icon: Crown,
    format: "11 Players",
    budget: "₹100 Cr",
    badgeLabel: "Hall of Fame Pool",
    summaryTitle: () => "All-Time Legends Auction • ₹100.00 Cr Budget",
    summarySubtitle: () =>
      "11 Squad Limit • Iconic Hall of Famers • Classic IPL & International Greats",
  },
  {
    id: "hundred",
    league: "hundred",
    title: "The Hundred",
    mobileTitle: "The Hundred UK",
    tag: "UK 100",
    icon: Shield,
    format: "16 Players",
    budget: "£2.05M Cap",
    badgeLabel: "8 UK Franchises • Max 4 Overseas",
    summaryTitle: () => "The Hundred Auction • £2.05M Salary Cap",
    summarySubtitle: () =>
      "16 Squad Limit • Max 4 Overseas • 8 Official UK Franchises",
  },
];

const LandingPage = () => {
  useDocumentTitle(
    "CrickAuction - IPL 2027 & The Hundred Auction Game | Free Simulator",
    "Play the free online IPL 2027 & The Hundred auction game and cricket auction simulator. Host live multiplayer mock auctions with friends or AI, manage purses, and build your dream XI.",
  );

  const [selectedTeam, setSelectedTeam] = useState("MI");
  const [activeTab, setActiveTab] = useState("new");
  const [auctionType, setAuctionType] = useState("mini");
  const activeLeague = useMemo(
    () => AUCTION_MODE_CONFIG.find((m) => m.id === auctionType)?.league || "ipl",
    [auctionType],
  );
  const displayedTeams = useMemo(() => getTeamsForMode(auctionType), [auctionType]);
  const displayedModes = useMemo(
    () => AUCTION_MODE_CONFIG.filter((m) => m.league === activeLeague),
    [activeLeague],
  );
  const handleSelectMode = (modeId) => {
    setAuctionType(modeId);
    const nextTeams = getTeamsForMode(modeId);
    if (!nextTeams.some((t) => t.id === selectedTeam)) {
      setSelectedTeam(nextTeams[0].id);
    }
  };
  const handleSelectLeague = (leagueId) => {
    const cfg = LEAGUE_CONFIG.find((l) => l.id === leagueId);
    if (cfg) handleSelectMode(cfg.defaultMode);
  }; 
  const [preAuctionTeams, setPreAuctionTeams] = useState(null);
  const [showPreTradeModal, setShowPreTradeModal] = useState(false);

  const effectivePreAuctionTeams = useMemo(() => {
    if (preAuctionTeams) return preAuctionTeams;
    return TEAMS.map((t) => {
      const st = calculateCustomTeamState(t.id);
      return {
        teamId: t.id,
        teamName: t.name,
        userId: t.id === selectedTeam ? "human" : `bot_${t.id}`,
        budgetRemaining: st.remainingPurse,
        spent: st.totalSpent,
        squad: st.retainedSquad,
      };
    });
  }, [preAuctionTeams, selectedTeam]);

  const miniTeamState = useMemo(() => {
    const pre = effectivePreAuctionTeams.find((t) => t.teamId === selectedTeam);
    if (pre) {
      return {
        remainingPurse: pre.budgetRemaining,
        totalSpent: pre.spent,
        retainedSquad: pre.squad,
      };
    }
    return calculateCustomTeamState(selectedTeam);
  }, [effectivePreAuctionTeams, selectedTeam]); 
  const [playSolo, setPlaySolo] = useState(false);
  const [isPublicRoom, setIsPublicRoom] = useState(true);
  const [roomCode, setRoomCode] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [historyFilter, setHistoryFilter] = useState("all");

  const availableServers = useMemo(() => getAvailableServers(), []);
  const [selectedServer, setSelectedServer] = useState(() => {
    const hinted = getServerFromSearch(window.location.search);
    if (hinted && isServerAvailable(hinted)) return hinted;
    const preferred = getPreferredServer();
    return isServerAvailable(preferred) ? preferred : DEFAULT_AUCTION_SERVER;
  });

  const handleServerChange = (server) => {
    if (!isServerAvailable(server)) return;
    setSelectedServer(server);
    setNotice("");
    // Keep the URL in sync so a refresh does not snap back to an older hint.
    const url = new URL(window.location.href);
    url.searchParams.set("server", server);
    window.history.replaceState({}, "", url);
  };

  useEffect(() => {
    setPreferredServer(selectedServer);
  }, [selectedServer]);

  // Live Public Rooms state (Cloudflare D1 directory)
  const [publicRooms, setPublicRooms] = useState([]);
  const [publicRoomsLoading, setPublicRoomsLoading] = useState(false);
  const [publicRoomsError, setPublicRoomsError] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState("all");

  const filteredPublicRooms = useMemo(() => {
    return publicRooms.filter((room) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        (room.id && room.id.toLowerCase().includes(q)) ||
        (room.hostName && room.hostName.toLowerCase().includes(q));

      const matchesMode =
        filterMode === "all" ||
        (room.type || "mega").toLowerCase() === filterMode.toLowerCase();

      const matchesServer =
        normalizeServer(room.server) === normalizeServer(selectedServer);

      const matchesHostOnline = room.hostOnline !== false;

      return matchesSearch && matchesMode && matchesServer && matchesHostOnline;
    });
  }, [publicRooms, searchQuery, filterMode, selectedServer]);

  // Client-side active room count for the selected server
  const serverRoomsCount = useMemo(() => {
    return publicRooms.filter(
      (room) =>
        normalizeServer(room.server) === normalizeServer(selectedServer) &&
        room.hostOnline !== false
    ).length;
  }, [publicRooms, selectedServer]);

  // Aggregated platform stats (zero row egress — HEAD count query only)
  const [auctionStats, setAuctionStats] = useState({
    activeCount: 0,
    totalRecent: 0,
  });

  // History state
  const [historyData, setHistoryData] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(null);
  const [expandedSession, setExpandedSession] = useState(null);
  const [sessionToDelete, setSessionToDelete] = useState(null);

  const [isGuestMode, setIsGuestMode] = useState(false);
  const [guestName, setGuestName] = useState("");
  const [cooldownRemaining, setCooldownRemaining] = useState(0);

  useEffect(() => {
    const checkCooldown = () => {
      const cooldownUntil = parseInt(localStorage.getItem('crickauction_room_cooldown_until') || '0', 10);
      const rem = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
      setCooldownRemaining(rem);
    };
    checkCooldown();
    const interval = setInterval(checkCooldown, 1000);
    return () => clearInterval(interval);
  }, []);

  const { user, loginWithGoogle, loginAsGuest, logout } = useAuth();
  const { createRoom, joinRoomDb } = useAuction();
  const navigate = useNavigate();

  // Check for URL errors (e.g., from being kicked)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("error") === "kicked") {
      setError(
        "ACCESS DENIED: You have been removed from that hub by the host.",
      );
      // Clean up the error flag without losing the server hint.
      params.delete("error");
      const query = params.toString();
      window.history.replaceState(
        {},
        document.title,
        `${window.location.pathname}${query ? `?${query}` : ""}`,
      );
    }
  }, []);

  // Client-side cache for platform stats (5-minute TTL to eliminate egress)
  const statsCacheRef = useRef({ data: null, timestamp: 0 });

  const fetchAuctionStats = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && statsCacheRef.current.data && now - statsCacheRef.current.timestamp < 300000) {
      setAuctionStats(statsCacheRef.current.data);
      return;
    }

    try {
      const stats = await fetchPlatformStats(force);
      statsCacheRef.current = { data: stats, timestamp: Date.now() };
      setAuctionStats(stats);
    } catch {
      // Best-effort stats - UI falls back to animated activity indicator
    }
  }, []);

  // fetchAuctionStats is retained for manual refreshes; mount sync is handled by fetchPublicRoomsList

  // Fetch active public rooms & synced stats from Cloudflare D1
  const fetchPublicRoomsList = useCallback(async (force = false) => {
    setPublicRoomsLoading(true);
    setPublicRoomsError(null);
    try {
      const rooms = await getPublicRooms(force);
      setPublicRooms(rooms || []);
      // Sync activeCount without firing an extra request (reads from consolidated cache)
      const stats = await fetchPlatformStats(false);
      if (stats?.activeCount !== undefined) {
        setAuctionStats(stats);
      }
    } catch (err) {
      console.warn("[landing] Failed to load public rooms", err);
      setPublicRoomsError("Failed to load public rooms");
    } finally {
      setPublicRoomsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchPublicRoomsList();
  }, [fetchPublicRoomsList]);

  const handleJoinPublicRoom = async (room) => {
    if (!room?.id || isSubmitting) return;
    try {
      setIsSubmitting(true);
      setError("");
      const displayName = user?.displayName || "Manager";
      const resolvedServer = await joinRoomDb(room.id, user.uid, {
        name: displayName,
        team: "",
      });
      const actualServer = resolvedServer || room.server || selectedServer;
      setSelectedServer(actualServer);
      navigate(withServerParam(`/lobby/${room.id}`, actualServer));
    } catch (err) {
      console.error("[public-rooms] Failed to join:", err);
      setError(err.message || "Failed to join room. It might be full or closed.");
      setTimeout(() => setError(""), 4000);
      setIsSubmitting(false);
    }
  };

  // Fetch auction history directly from Directory API
  const historyRequestRef = useRef(false);
  const historyCacheRef = useRef(new Map());

  const fetchHistory = useCallback(async (force = false) => {
    const userId = user?.uid;
    const localSessions = buildLocalHistorySessions(userId);

    if (!userId) {
      setHistoryData(localSessions);
      setHistoryError(null);
      return;
    }

    const cached = historyCacheRef.current.get(userId);
    if (!force && cached && Date.now() - cached.timestamp < 45000) {
      setHistoryData(mergeHistorySessions(localSessions, cached.data));
      return;
    }

    // Guard against overlapping requests (and React StrictMode double effects).
    if (historyRequestRef.current) return;

    historyRequestRef.current = true;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const serverHistory = await fetchUserHistory(userId);
      const sessions = (serverHistory || []).map((t) => {
        return {
          id: t.id,
          roomId: t.roomId,
          server: t.server || "server-1",
          teamId: t.teamId,
          teamName: t.teamName,
          mode: t.mode || "mega",
          status: t.status || "waiting",
          budgetRemaining: t.budgetRemaining ?? null,
          spent: t.spent || 0,
          overseasLimit: toFiniteNumber(t.overseasLimit, 8),
          squadLimit: toFiniteNumber(t.squadLimit, 25),
          squad: (t.squad || [])
            .map((s) => {
              const pid = typeof s === "string" ? s : s.id;
              const bid = typeof s === "string" ? null : (s.bid ?? null);
              const playerInfo = ALL_PLAYERS.find((p) => p.id === pid);
              return {
                id: pid,
                name: playerInfo?.name || pid,
                role: playerInfo?.role || "Player",
                image: playerInfo?.image || "",
                country: playerInfo?.country,
                type: playerInfo?.type,
                bid,
              };
            })
            .filter((p) => p.id),
          date: t.createdAt
            ? new Date(t.createdAt).toLocaleDateString("en-IN", {
                day: "numeric",
                month: "short",
                year: "numeric",
              })
            : "Recent Session",
        };
      });

      historyCacheRef.current.set(userId, { data: sessions, timestamp: Date.now() });
      setHistoryData(mergeHistorySessions(localSessions, sessions));
    } catch (err) {
      console.error("[history] Failed to fetch session history:", err);
      setHistoryError("Could not load history. Showing offline sessions.");
      setHistoryData(localSessions);
    } finally {
      historyRequestRef.current = false;
      setHistoryLoading(false);
    }
  }, [user?.uid]);

  useEffect(() => {
    // Load once on mount or when user changes.
    fetchHistory();
  }, [user?.uid, fetchHistory]);

  const cloudSessionsCount = useMemo(
    () => historyData.filter((s) => !isSessionLocal(s)).length,
    [historyData],
  );
  const localSessionsCount = useMemo(
    () => historyData.filter((s) => isSessionLocal(s)).length,
    [historyData],
  );

  const filteredHistory = useMemo(() => {
    if (historyFilter === "all") return historyData;
    if (historyFilter === "cloud") return historyData.filter((s) => !isSessionLocal(s));
    if (historyFilter === "local") return historyData.filter((s) => isSessionLocal(s));
    return historyData.filter(
      (session) =>
        session.server === historyFilter ||
        normalizeServer(session.server) === historyFilter,
    );
  }, [historyData, historyFilter]);

  // Confirm + delete an individual session from history
  const handleDeleteHistory = async () => {
    const session = sessionToDelete;
    if (!session) return;

    const roomId = session.roomId;
    const teamDocId = session.id;

    // Optimistically update the UI immediately so no refresh is needed
    setHistoryData((prev) => prev.filter((item) => item.id !== teamDocId));
    if (expandedSession === teamDocId) setExpandedSession(null);
    setSessionToDelete(null);

    try {
      if (isSessionLocal(session)) {
        deleteLocalSoloRoom(roomId);
        await deleteAuctionRecord(roomId);
      } else {
        await deleteUserHistoryEntry(teamDocId);
        await deleteAuctionRecord(roomId);
      }
    } catch (err) {
      console.error("[history] Failed to delete auction session", err);
      // Roll back the optimistic removal if the server delete failed
      setHistoryData((prev) =>
        prev.some((item) => item.id === teamDocId) ? prev : [session, ...prev],
      );
      setError("Could not delete this room. Please try again.");
      setTimeout(() => setError(""), 3000);
      return;
    }

    // 3. Remove room from the room's own Realtime Database if still sitting in
    // waiting state. Never clean up the other server's namespace.
    if (isServerAvailable(session.server)) {
      try {
        await remove(ref(getRtdb(session.server), `auctions/${roomId}`));
      } catch (err) {
        // The Supabase rows are already gone; RTDB cleanup is best-effort.
        console.warn(
          "[history] Failed to remove deleted auction from RTDB",
          err,
        );
      } finally {
        // Deleting history must not leave a browse-time socket open.
        goOfflineServer(session.server);
      }
    }
  };

  const handleGoogleSignIn = async () => {
    try {
      await loginWithGoogle();
    } catch {
      setError("Sign-in failed. Please try again.");
      setTimeout(() => setError(""), 3000);
    }
  };

  const handleGuestSignIn = async (e) => {
    e.preventDefault();
    if (!guestName.trim()) {
      setError("Please enter a name");
      return;
    }
    setIsSubmitting(true);
    try {
      await loginAsGuest(guestName.trim());
      setIsSubmitting(false);
    } catch {
      setError("Guest login failed. Ensure Anonymous Auth is enabled.");
      setTimeout(() => setError(""), 3000);
      setIsSubmitting(false);
    }
  };

  const handleStartSoloAuction = async (e) => {
    e.preventDefault();
    if (!user) return;

    setIsSubmitting(true);
    try {
      // Disconnect all RTDB instances to guarantee zero open sockets
      goOfflineAllServers();

      const roomId = generateSoloRoomCode();
      const displayName = user.displayName || "Manager";
      const initialState = localAuctionReducer(null, {
        type: "INIT_AUCTION",
        roomId,
        humanUser: { uid: user.uid, displayName, team: selectedTeam },
        auctionType,
        preAuctionTeams: auctionType === "mini" ? preAuctionTeams : null,
        settings: { bidTimer: 10 },
        bidTimer: 10,
      });

      saveLocalSoloRoom(initialState);
      navigate(withServerParam(`/auction/${roomId}`, SERVER_LOCAL));
    } catch (err) {
      console.error("[solo] Failed to launch solo auction", err);
      setError("Failed to start solo auction. Please try again.");
      setIsSubmitting(false);
    }
  };

  const handleFormSubmit = async (e) => {
    e.preventDefault();
    if (!user) return;

    setIsSubmitting(true);
    try {
      const displayName = user.displayName || "Manager";

      if (activeTab === "new") {
        if (!playSolo) {
          const cooldownUntil = parseInt(localStorage.getItem('crickauction_room_cooldown_until') || '0', 10);
          const remainingSeconds = Math.ceil((cooldownUntil - Date.now()) / 1000);
          if (remainingSeconds > 0) {
            setError(`Please wait ${remainingSeconds}s before creating another auction room.`);
            setTimeout(() => setError(""), 4000);
            setIsSubmitting(false);
            return;
          }
        }

        let newRoomId = null;
        let result = null;

        // Collisions are rare but possible; retry with a fresh code instead of
        // letting an upsert overwrite an existing room.
        for (let attempt = 0; attempt < 4; attempt += 1) {
          const candidate = generateRoomCode();
          try {
            result = await createRoom(
              candidate,
              user.uid,
              { name: displayName, team: selectedTeam },
              auctionType,
              isPublicRoom,
              selectedServer,
            );
            newRoomId = candidate;
            break;
          } catch (createError) {
            if (
              createError?.code !== "ROOM_CODE_TAKEN" ||
              attempt === 3
            ) {
              throw createError;
            }
          }
        }

        if (!newRoomId) {
          throw new Error("Could not create a room code. Please try again.");
        }

        const actualServer = result?.server || selectedServer;
        setSelectedServer(actualServer);
        if (!playSolo) {
          localStorage.setItem('crickauction_room_cooldown_until', String(Date.now() + 30000));
        }
        if (result?.fellBack) {
          setNotice(
            `${getServerMeta(result.requestedServer).label} was full, so this room was created on ${getServerMeta(actualServer).label}.`,
          );
          setTimeout(() => setNotice(""), 6000);
        }
        navigate(withServerParam(`/lobby/${newRoomId}`, actualServer));
      } else if (activeTab === "join") {
        if (!roomCode) {
          setIsSubmitting(false);
          return;
        }
        const code = normalizeRoomCode(roomCode);
        const resolvedServer = await joinRoomDb(code, user.uid, {
          name: displayName,
          team: "",
        });
        const actualServer = resolvedServer || selectedServer;
        setSelectedServer(actualServer);
        navigate(withServerParam(`/lobby/${code}`, actualServer));
      }
    } catch (error) {
      // createRoom/joinRoomDb may have opened a probe socket before failing.
      // The landing page must stay browse-only; the room page will reconnect.
      goOfflineServer(getActiveServer());
      setError(
        error.message || "Failed to create/join room. Please try again.",
      );
      setTimeout(() => setError(""), 3000);
      setIsSubmitting(false);
    }
  };

  // ─── Not Signed In: Show Google / Guest Login ───
  if (!user) {
    return (
      <div className="relative min-h-screen bg-transparent flex flex-col font-sans text-white overflow-x-clip">
        <PageBackground />

        <div className="relative z-50 w-full">
          <CommunityBanner />
          <Navbar />
        </div>
        <main className="relative w-full flex-1 flex flex-col items-center justify-start pt-6 sm:pt-8 px-3 sm:px-4 z-10 pb-20 sm:pb-32">

        <div className="text-center mb-3 sm:mb-4 z-10 relative max-w-2xl px-2 sm:px-4 mt-1 sm:mt-2">
          <h1 className="sr-only">
            CrickAuction - Fan-Made Multiplayer T20 Cricket Auction Simulator
          </h1>

          <div className="text-[clamp(1.25rem,2.8vw,2.35rem)] font-pixel leading-none text-balance bg-clip-text text-transparent bg-gradient-to-b from-white via-white/90 to-white/60">
            CREATE YOUR
          </div>
          <div className="text-[clamp(2.1rem,5.6vw,3.85rem)] font-pixel leading-none uppercase text-balance mt-0.5 sm:mt-1 drop-shadow-[0_2px_12px_rgba(255,255,255,0.08)]">
            AUCTION ROOM
          </div>

          <p className="text-xs sm:text-[13px] text-slate-400 font-pixel max-w-lg mx-auto mt-2 leading-relaxed px-1">
            The ultimate multiplayer IPL auction simulator and game. Host live
            IPL mega auctions with friends in real-time, choose your favorite
            franchise, bid strategically, and build a championship T20 squad.
          </p>

          {/* Watermelon-style Micro Step Indicators */}
          <div className="inline-flex flex-wrap items-center justify-center gap-1.5 sm:gap-2.5 mt-2.5 sm:mt-3 px-3 py-1.5 rounded-xl bg-white/[0.02] border border-dashed border-white/10 text-[8.5px] sm:text-[9.5px] font-black tracking-wider sm:tracking-widest text-slate-400 uppercase select-none">
            <span className="hover:text-slate-200 transition-colors">
              ① Create Room
            </span>
            <span className="text-white/20">➔</span>
            <span className="hover:text-slate-200 transition-colors">
              ② Invite Friends
            </span>
            <span className="text-white/20">➔</span>
            <span className="hover:text-slate-200 transition-colors">
              ③ Start Bidding
            </span>
          </div>
        </div>

        <PanelSurface className="mt-2 sm:mt-3">
          <div className="bg-[#0c0d10] rounded-[2.2rem] border border-white/10 grid grid-cols-1 lg:grid-cols-12 gap-0 items-stretch divide-y lg:divide-y-0 lg:divide-x divide-white/10 overflow-hidden">
            {/* Left Side: Live Activity Feed */}
            <div className="lg:col-span-7 w-full flex flex-col p-6 md:p-8 relative">
              <AuctionActivityFeed stats={auctionStats} />
            </div>

            {/* Right Side: Welcome Login Form */}
            <div className="lg:col-span-5 w-full p-8 md:p-10 flex flex-col items-center justify-center">
              <h2 className="text-xl font-black uppercase tracking-tight mb-1">
                {isGuestMode ? "Guest Access" : "Welcome, Manager"}
              </h2>
              <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-8">
                {isGuestMode
                  ? "Enter a name to join"
                  : "Sign in to enter the auction hub"}
              </p>

              {!isGuestMode ? (
                <div className="w-full space-y-4">
                  <button
                    onClick={handleGoogleSignIn}
                    className="w-full h-12 sm:h-14 relative overflow-hidden group/submit rounded-xl bg-white hover:bg-slate-200 text-black shadow-[0_10px_30px_rgba(255,255,255,0.08)] cursor-pointer transition-all active:scale-[0.98]"
                  >
                    <div className="relative flex items-center justify-center gap-2.5 sm:gap-3 font-black uppercase tracking-[0.12em] sm:tracking-[0.2em] text-xs sm:text-sm">
                      <svg
                        viewBox="0 0 24 24"
                        width="16"
                        height="16"
                        className="fill-current sm:w-[18px] sm:h-[18px]"
                      >
                        <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" />
                        <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                        <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                        <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                      </svg>
                      <span>Continue with Google</span>
                    </div>
                  </button>

                  <div className="relative py-2 flex items-center justify-center">
                    <div className="absolute inset-0 flex items-center">
                      <div className="w-full border-t border-white/5" />
                    </div>
                    <span className="relative bg-[#0c0d10] px-4 text-[9px] font-black text-gray-400 uppercase tracking-widest italic">
                      Wait, I'm a guest
                    </span>
                  </div>

                  <button
                    onClick={() => setIsGuestMode(true)}
                    className="w-full h-14 bg-white/5 border border-white/10 rounded-xl flex items-center justify-center gap-3 text-gray-400 hover:text-white hover:bg-white/10 hover:border-white/20 transition-all font-black uppercase tracking-[0.2rem] text-xs cursor-pointer active:scale-[0.98]"
                  >
                    <Users size={18} /> Join as Guest
                  </button>
                </div>
              ) : (
                <form onSubmit={handleGuestSignIn} className="w-full space-y-4">
                  <div className="space-y-2">
                    <label className="block text-[9px] font-black text-gray-400 uppercase tracking-widest ml-1">
                      Your Manager Name
                    </label>
                    <input
                      type="text"
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      placeholder="e.g. MS Dhoni"
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-4 text-white font-black uppercase text-sm tracking-widest placeholder:text-gray-800 focus:outline-none focus:border-white/30 transition-all"
                      autoFocus
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full h-14 relative overflow-hidden group/submit rounded-xl bg-white hover:bg-slate-200 text-black shadow-[0_10px_30px_rgba(255,255,255,0.08)] cursor-pointer transition-all active:scale-[0.98]"
                  >
                    <div className="relative flex items-center justify-center gap-3 font-black uppercase tracking-[0.2em] text-sm">
                      {isSubmitting ? (
                        <Loader2 size={18} className="animate-spin" />
                      ) : (
                        <span>Start Auction Hub</span>
                      )}
                      {!isSubmitting && (
                        <ChevronRight
                          size={18}
                          className="group-hover/submit:translate-x-1 transition-transform"
                        />
                      )}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsGuestMode(false)}
                    className="w-full text-[9px] font-black text-gray-400 hover:text-white uppercase tracking-[0.3em] transition-colors mt-2"
                  >
                    ← Back to Google Login
                  </button>
                </form>
              )}

              {error && (
                <p className="mt-4 text-xs text-red-500 font-bold">{error}</p>
              )}
            </div>
          </div>
        </PanelSurface>

        <TradeModal
        isOpen={showPreTradeModal}
        onClose={() => setShowPreTradeModal(false)}
        teams={effectivePreAuctionTeams}
        humanTeamId={selectedTeam}
        squadLimit={25}
        overseasLimit={8}
        initialBudget={130}
        auctionType="mini"
        title="Pre-Auction Trade Window (Mini)"
        onExecuteTrade={({ fromTeamId, toTeamId, validation }) => {
          setPreAuctionTeams(
            applyTradeToTeams(effectivePreAuctionTeams, {
              fromTeamId,
              toTeamId,
              offerPlayers: validation.offerPlayers,
              requestPlayers: validation.requestPlayers,
              fromNetCost: validation.fromNetCost,
              auctionType: "mini",
            }),
          );
        }}
      />

      <CommunitySection />

        <Footer />
      </main>
    </div>
  );
}

  // ─── Signed In: Show Create / Join / History ───
  return (
    <div className="relative min-h-screen bg-transparent flex flex-col font-sans text-white overflow-x-clip">
      <PageBackground />

      <div className="relative z-50 w-full">
        <CommunityBanner />
        <Navbar />
      </div>
      <main className="relative w-full flex-1 flex flex-col items-center justify-start pt-6 sm:pt-8 px-3 sm:px-4 z-10 pb-20 sm:pb-32">

      {/* Hero */}
      <div className="text-center mb-3 sm:mb-4 z-10 relative max-w-2xl px-2 sm:px-4 mt-1 sm:mt-2">
        <h1 className="sr-only">
          CrickAuction - Fan-Made Multiplayer T20 Cricket Auction Simulator
        </h1>

        <div className="text-[clamp(1.25rem,2.8vw,2.35rem)] font-pixel leading-none text-balance bg-clip-text text-transparent bg-gradient-to-b from-white via-white/90 to-white/60">
          CREATE YOUR
        </div>
        <div className="text-[clamp(2.1rem,5.6vw,3.85rem)] font-pixel leading-none uppercase text-balance mt-0.5 sm:mt-1 drop-shadow-[0_2px_12px_rgba(255,255,255,0.08)]">
          AUCTION ROOM
        </div>

        <p className="text-xs sm:text-[13px] text-slate-400 font-pixel max-w-lg mx-auto mt-2 leading-relaxed px-1">
          The ultimate multiplayer IPL auction simulator and game. Host live IPL
          mega auctions with friends in real-time, choose your favorite
          franchise, bid strategically, and build a championship T20 squad.
        </p>

        {/* Watermelon-style Micro Step Indicators */}
        <div className="inline-flex flex-wrap items-center justify-center gap-1.5 sm:gap-2.5 mt-2.5 sm:mt-3 px-3 py-1.5 rounded-xl bg-white/[0.02] border border-dashed border-white/10 text-[8.5px] sm:text-[9.5px] font-black tracking-wider sm:tracking-widest text-slate-400 uppercase select-none">
          <span className="hover:text-slate-200 transition-colors">
            ① Create Room
          </span>
          <span className="text-white/20">➔</span>
          <span className="hover:text-slate-200 transition-colors">
            ② Invite Friends
          </span>
          <span className="text-white/20">➔</span>
          <span className="hover:text-slate-200 transition-colors">
            ③ Start Bidding
          </span>
        </div>
      </div>

      <PanelSurface className="mt-2 sm:mt-3">
        <div className="bg-[#0c0d10] rounded-[2.2rem] border border-white/10 grid grid-cols-1 lg:grid-cols-12 gap-0 items-stretch divide-y lg:divide-y-0 lg:divide-x divide-white/10 overflow-hidden">
          {/* Left Side: Live signings */}
          <div className="lg:col-span-5 w-full flex flex-col p-6 md:p-8 relative">
            <AuctionActivityFeed stats={auctionStats} />
          </div>

          {/* Right Side: Create/Join/History form */}
          <div className="lg:col-span-7 w-full p-4 sm:p-6 md:p-8 flex flex-col">
            {availableServers.length > 1 && !(activeTab === "new" && playSolo) && (
              <div className="flex items-center justify-between gap-3 mb-4 sm:mb-6">
                <div className="min-w-0">
                  <span className="text-[9px] sm:text-[10px] font-black text-gray-400 uppercase tracking-widest block">
                    Auction Server
                  </span>
                  <p className="text-[8px] sm:text-[9px] text-gray-500 font-medium mt-0.5">
                    Lobbies and history are separate per server.
                  </p>
                </div>
                <div className="shrink-0">
                  <ServerSwitcher
                    servers={availableServers}
                    value={selectedServer}
                    onChange={handleServerChange}
                  />
                </div>
              </div>
            )}
            {/* Flat Tab Bar Navigation: Create / Join / History */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-white/5 mb-5 sm:mb-8 gap-3 sm:gap-4">
              <div className="flex overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => setActiveTab("new")}
                  className={`pb-3 px-3 sm:pb-3.5 sm:px-5 font-black text-[11px] sm:text-xs uppercase tracking-wider transition-all duration-200 border-b-2 relative shrink-0 ${
                    activeTab === "new"
                      ? "border-slate-400/70 text-slate-100"
                      : "border-transparent text-gray-400 hover:text-gray-300"
                  }`}
                >
                  Create
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("join")}
                  className={`pb-3 px-3 sm:pb-3.5 sm:px-5 font-black text-[11px] sm:text-xs uppercase tracking-wider transition-all duration-200 border-b-2 relative shrink-0 flex items-center gap-1.5 ${
                    activeTab === "join"
                      ? "border-slate-400/70 text-slate-100"
                      : "border-transparent text-gray-400 hover:text-gray-300"
                  }`}
                >
                  <span>Join</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[9px] sm:text-[10px] font-bold leading-none transition-colors ${
                      activeTab === "join"
                        ? "bg-white/20 text-white"
                        : "bg-white/5 text-gray-400"
                    }`}
                  >
                    {serverRoomsCount}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("history")}
                  className={`pb-3 px-3 sm:pb-3.5 sm:px-5 font-black text-[11px] sm:text-xs uppercase tracking-wider transition-all duration-200 border-b-2 relative shrink-0 ${
                    activeTab === "history"
                      ? "border-slate-400/70 text-slate-100"
                      : "border-transparent text-gray-400 hover:text-gray-300"
                  }`}
                >
                  History
                </button>
              </div>

              {/* User Profile and Logout */}
              <div className="flex flex-wrap items-center gap-2 sm:gap-3 pb-3 px-4 sm:pb-3.5 sm:px-0 self-start sm:self-auto">
                {user.photoURL && (
                  <img
                    src={user.photoURL}
                    alt={user.displayName}
                    className="w-6 h-6 rounded-full border border-white/20"
                  />
                )}
                <span className="text-[10px] font-black text-gray-300 uppercase tracking-widest">
                  {user.displayName}
                </span>
                <Link
                  to="/profile"
                  className="px-2.5 py-1 bg-white/5 hover:bg-emerald-500/20 border border-white/10 hover:border-emerald-500/30 rounded-lg text-[9px] font-black text-emerald-300 uppercase tracking-widest transition-all"
                >
                  Profile
                </Link>
                <button
                  onClick={logout}
                  className="px-2.5 py-1 bg-white/5 hover:bg-red-500/20 border border-white/10 hover:border-red-500/30 rounded-lg text-[9px] font-black text-gray-400 hover:text-red-400 uppercase tracking-widest transition-all cursor-pointer"
                >
                  Logout
                </button>
              </div>
            </div>

            {/* ─── CREATE TAB ─── */}
            {activeTab === "new" && (
              <form
                key="create-tab"
                onSubmit={playSolo ? handleStartSoloAuction : handleFormSubmit}
                className="space-y-3.5 sm:space-y-4"
              >
                {/* 0. League Switcher: Immediate visibility for IPL vs The Hundred (and future leagues) */}
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white/[0.02] border border-white/5">
                  {LEAGUE_CONFIG.map((lg) => {
                    const isActive = activeLeague === lg.id;
                    return (
                      <button
                        key={lg.id}
                        type="button"
                        onClick={() => handleSelectLeague(lg.id)}
                        className={`relative flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg text-left transition-all cursor-pointer border ${
                          isActive
                            ? "bg-white/[0.12] border-white/25 text-white shadow-[0_4px_16px_rgba(0,0,0,0.5)]"
                            : "border-transparent text-gray-400 hover:bg-white/[0.05] hover:text-white"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider leading-tight truncate">
                            {lg.label}
                          </div>
                          <div className={`text-[8px] font-bold uppercase tracking-tight ${isActive ? "text-slate-300" : "text-gray-500"}`}>
                            {lg.sublabel}
                          </div>
                        </div>
                        {lg.badge && (
                          <span
                            className={`text-[7.5px] font-pixel uppercase tracking-widest px-1.5 py-0.5 rounded-full shrink-0 border ${
                              isActive
                                ? "bg-emerald-500/20 text-emerald-300 border-emerald-400/40"
                                : "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                            }`}
                          >
                            {lg.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* 1. Franchise Selector: 2 Rows of 5 (IPL) or 2 Rows of 4 (The Hundred) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5 ml-0.5">
                    <h2 className="text-[10px] sm:text-[11px] font-black uppercase text-gray-400 tracking-wider">
                      Select Franchise
                    </h2>
                    <span className="text-[9px] font-mono text-gray-500 uppercase">
                      {findTeamById(selectedTeam)?.name || selectedTeam}
                    </span>
                  </div>

                  <div className={`grid ${displayedTeams.length === 8 ? "grid-cols-4" : "grid-cols-5"} gap-1.5 sm:gap-2`}>
                    {displayedTeams.map((t) => {
                      const isSelected = selectedTeam === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setSelectedTeam(t.id)}
                          aria-label={`Select ${t.name}`}
                          className={`relative group/team flex flex-col items-center justify-center py-1.5 px-1 sm:py-2.5 rounded-xl transition-all duration-200 cursor-pointer ${
                            isSelected
                              ? "bg-white/[0.12] border border-white/25 scale-[1.02] shadow-[0_4px_16px_rgba(0,0,0,0.5)]"
                              : "bg-white/[0.02] border border-white/5 hover:bg-white/[0.06] hover:border-white/10"
                          }`}
                        >
                          {isSelected && (
                            <div className="absolute top-1 right-1 text-white z-10">
                              <Check size={9} strokeWidth={3} />
                            </div>
                          )}
                          <div
                            className={`w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-white/5 p-1 flex items-center justify-center mb-1 transition-transform ${
                              isSelected ? "scale-105" : "group-hover/team:scale-105"
                            }`}
                          >
                            <img
                              src={t.logo}
                              alt={`${t.name} Logo`}
                              className="w-full h-full object-contain"
                            />
                          </div>
                          <span
                            className={`text-[8px] sm:text-[9px] font-black uppercase tracking-tighter truncate w-full text-center ${
                              isSelected ? "text-white" : "text-gray-400"
                            }`}
                          >
                            {t.id}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Mobile Ad Banner: Shown before modes section on mobile for maximum visibility */}
                <div className="sm:hidden w-full my-1">
                  <AuctionMobileBannerAd />
                </div>

                {/* 2. Auction Modes: Balanced 5-Column Grid (1 Row on Desktop) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5 ml-0.5">
                    <h2 className="text-[10px] sm:text-[11px] font-black uppercase text-gray-400 tracking-wider">
                      Auction Mode
                    </h2>
                    {auctionType === "mini" && (
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[8.5px] sm:text-[9px] font-mono text-emerald-400 font-bold truncate">
                          {selectedTeam}: ₹{formatCrores(miniTeamState.remainingPurse)} Cr Left • {miniTeamState.retainedSquad.length} Retained
                        </span>
                        {playSolo && (
                          <button
                            type="button"
                            onClick={() => setShowPreTradeModal(true)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[9px] font-black uppercase tracking-wider shrink-0 cursor-pointer transition-colors"
                          >
                            <ArrowLeftRight size={10} /> Trade
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className={`grid ${displayedModes.length === 1 ? "grid-cols-1" : "grid-cols-2 sm:grid-cols-5"} gap-1.5 sm:gap-2`}>
                    {displayedModes.map((m) => {
                      const isSelected = auctionType === m.id;
                      const IconComponent = m.icon;

                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => handleSelectMode(m.id)}
                          className={`relative overflow-hidden group/mode rounded-xl p-2 sm:p-2.5 transition-all duration-200 text-left cursor-pointer active:scale-[0.98] ${
                            isSelected
                              ? "bg-white/[0.12] border border-white/25 scale-[1.02] shadow-[0_4px_16px_rgba(0,0,0,0.5)]"
                              : "bg-white/[0.02] border border-white/5 hover:bg-white/[0.06] hover:border-white/10"
                          }`}
                        >
                          {isSelected && (
                            <div className="absolute top-1.5 right-1.5 text-white z-10">
                              <Check size={9} strokeWidth={3} />
                            </div>
                          )}

                          <div className="flex items-center gap-1.5 mb-1">
                            <div
                              className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                                isSelected
                                  ? "bg-white/15 text-white"
                                  : "bg-white/5 text-gray-400 group-hover/mode:text-white"
                              }`}
                            >
                              <IconComponent
                                size={11}
                                fill={m.id === "sprint5" && isSelected ? "currentColor" : "none"}
                              />
                            </div>
                            <span
                              className={`text-[9.5px] sm:text-[10px] xl:text-[11px] font-black uppercase tracking-tight truncate ${
                                isSelected ? "text-white" : "text-gray-300"
                              }`}
                            >
                              {m.title}
                            </span>
                          </div>

                          <div className="flex items-center justify-between text-[7.5px] sm:text-[8px] font-bold text-gray-400 uppercase tracking-tight">
                            <span>{m.format}</span>
                            <span className={isSelected ? "text-slate-200" : "text-gray-500"}>
                              {m.budget}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 3. Room Settings: Compact 2-Column Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-2.5">
                  {/* Solo vs AI Bots */}
                  <div className="p-2.5 sm:p-3 bg-white/[0.02] border border-white/5 rounded-xl flex items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <h3 className="text-[10px] font-black uppercase text-white tracking-wider flex items-center gap-1.5">
                        <Bot size={13} className="text-slate-400" />
                        Solo vs AI Bots
                      </h3>
                      <p className="text-[8px] sm:text-[8.5px] text-gray-400 truncate">
                        {playSolo ? "Runs 100% on device • No room code" : `Play vs ${Math.max(1, displayedTeams.length - 1)} AI franchises offline`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPlaySolo(!playSolo)}
                      aria-label="Toggle solo vs AI bots"
                      className={`w-9 h-5 rounded-full transition-colors p-0.5 flex items-center cursor-pointer shrink-0 ${
                        playSolo ? "bg-emerald-400 justify-end" : "bg-white/10 justify-start"
                      }`}
                    >
                      <div className="w-3.5 h-3.5 rounded-full bg-slate-900 shadow-md" />
                    </button>
                  </div>

                  {/* Public Lobby or Local Offline Mode */}
                  {!playSolo ? (
                    <div className="p-2.5 sm:p-3 bg-white/[0.02] border border-white/5 rounded-xl flex items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <h3 className="text-[10px] font-black uppercase text-white tracking-wider flex items-center gap-1.5">
                          <Globe size={13} className="text-slate-400" />
                          Public Lobby
                        </h3>
                        <p className="text-[8px] sm:text-[8.5px] text-gray-400 truncate">
                          {isPublicRoom ? "Visible in directory for all players" : "Private room (code only)"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setIsPublicRoom(!isPublicRoom)}
                        aria-label="Toggle public lobby"
                        className={`w-9 h-5 rounded-full transition-colors p-0.5 flex items-center cursor-pointer shrink-0 ${
                          isPublicRoom ? "bg-emerald-400 justify-end" : "bg-white/10 justify-start"
                        }`}
                      >
                        <div className="w-3.5 h-3.5 rounded-full bg-slate-900 shadow-md" />
                      </button>
                    </div>
                  ) : (
                    <div className="p-2.5 sm:p-3 bg-emerald-500/[0.04] border border-emerald-500/20 rounded-xl flex items-center justify-between gap-2.5">
                      <div className="min-w-0">
                        <h3 className="text-[10px] font-black uppercase text-emerald-400 tracking-wider flex items-center gap-1.5">
                          <Zap size={13} />
                          Local Solo
                        </h3>
                        <p className="text-[8px] sm:text-[8.5px] text-gray-400 truncate">
                          Fast-forward & pause • Zero server load
                        </p>
                      </div>
                      <span className="font-pixel text-[7.5px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/30 shrink-0">
                        Offline
                      </span>
                    </div>
                  )}
                </div>

                {/* 4. Action Button */}
                <div className="pt-0.5 sm:pt-1">
                  <button
                    type="submit"
                    disabled={isSubmitting || (cooldownRemaining > 0 && !playSolo)}
                    className="w-full h-10 sm:h-11 relative overflow-hidden group/submit rounded-xl bg-white hover:bg-slate-200 text-black shadow-[0_10px_30px_rgba(255,255,255,0.08)] disabled:opacity-50 cursor-pointer transition-all active:scale-[0.98]"
                  >
                    <div className="relative flex items-center justify-center gap-2 font-black uppercase tracking-[0.16em] sm:tracking-[0.2em] text-[10px] sm:text-xs">
                      {isSubmitting ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : cooldownRemaining > 0 && !playSolo ? (
                        <span>Wait {cooldownRemaining}s to Create</span>
                      ) : (
                        <>
                          <span>{playSolo ? "Start Solo Auction" : "Start Auction"}</span>
                          <ChevronRight
                            size={15}
                            className="group-hover/submit:translate-x-1 transition-transform"
                          />
                        </>
                      )}
                    </div>
                  </button>
                </div>
              </form>
            )}

            {/* ─── JOIN TAB ─── */}
            {activeTab === "join" && (
              <div key="join-tab" className="space-y-4 sm:space-y-6">
                <form
                  onSubmit={handleFormSubmit}
                  className="space-y-3 sm:space-y-4"
                >
                  <div className="relative group">
                    <div className="flex items-center justify-between mb-1.5 sm:mb-2 ml-1">
                      <label className="block text-[8px] sm:text-[9px] font-black text-gray-400 uppercase tracking-[0.18em] sm:tracking-[0.2em]">
                        Room Code
                      </label>
                      <span className="text-[8px] font-mono text-gray-500 uppercase">
                        Cloud Room
                      </span>
                    </div>
                    <input
                      type="text"
                      value={roomCode}
                      onChange={(e) => setRoomCode(e.target.value)}
                      className="w-full bg-[#111] border border-white/10 rounded-xl px-3 sm:px-4 py-2.5 sm:py-3.5 focus:outline-none focus:border-white/30 transition-all text-white font-black uppercase tracking-[0.25em] sm:tracking-[0.4em] text-center text-sm sm:text-base placeholder:tracking-normal placeholder:text-[10px] sm:placeholder:text-xs placeholder:text-gray-500"
                      placeholder="e.g. AB12CD"
                    />
                  </div>

                  {roomCode.trim() ? (
                    <div className="p-2 sm:p-2.5 rounded-xl bg-blue-500/10 border border-blue-500/20 flex flex-wrap items-center justify-between gap-1.5 text-[8.5px] sm:text-[10px] font-mono text-blue-400">
                      <div className="flex items-center gap-1.5 font-bold min-w-0">
                        <Globe size={12} className="shrink-0" />
                        <span className="truncate">Cloud Room Format</span>
                      </div>
                      <span className="text-gray-400 font-bold uppercase shrink-0 text-[7.5px] sm:text-[9px]">
                        Firebase RTDB Server
                      </span>
                    </div>
                  ) : null}

                  <button
                    type="submit"
                    disabled={isSubmitting || !roomCode.trim()}
                    className="w-full h-10 sm:h-12 relative overflow-hidden group/submit rounded-xl bg-white hover:bg-slate-200 text-black shadow-[0_10px_30px_rgba(255,255,255,0.08)] disabled:opacity-50 cursor-pointer"
                  >
                    <div className="relative flex items-center justify-center gap-2 sm:gap-3 font-black uppercase tracking-[0.16em] sm:tracking-[0.2em] text-[10px] sm:text-xs">
                      {isSubmitting ? (
                        <Loader2 size={18} className="animate-spin" />
                      ) : (
                        <>
                          <span>Join by Code</span>
                          <ChevronRight
                            size={16}
                            className="group-hover/submit:translate-x-1 transition-transform"
                          />
                        </>
                      )}
                    </div>
                  </button>
                </form>

                {/* Public Lobbies Directory Section */}
                <div className="relative py-1 sm:py-2 flex items-center justify-center">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-white/5" />
                  </div>
                  <span className="relative bg-[#0c0d10] px-3 sm:px-4 text-[8px] sm:text-[9px] font-black text-gray-400 uppercase tracking-widest flex items-center gap-1.5">
                    Or join a public lobby ({serverRoomsCount})
                  </span>
                </div>

                <div className="space-y-2.5 sm:space-y-3 pt-0 sm:pt-1">
                  <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center justify-between">
                    <div className="relative w-full sm:flex-1 flex gap-2">
                      <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search room code or manager..."
                        className="w-full bg-white/[0.03] border border-white/10 focus:border-white/30 rounded-xl px-3 sm:px-3.5 py-1.5 sm:py-2 text-[10px] sm:text-xs text-white placeholder:text-gray-400 focus:outline-none transition-all font-medium"
                      />
                      <button
                        type="button"
                        onClick={fetchPublicRoomsList}
                        disabled={publicRoomsLoading}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[8px] sm:text-[9px] font-black uppercase tracking-widest text-gray-300 hover:text-white hover:bg-white/10 transition-all disabled:opacity-40 cursor-pointer shrink-0"
                        title="Refresh Lobbies"
                      >
                        <RefreshCw
                          size={10}
                          className={publicRoomsLoading ? "animate-spin text-emerald-400" : ""}
                        />
                        Refresh
                      </button>
                    </div>

                    <div className="flex items-center gap-1 w-full sm:w-auto overflow-x-auto custom-scrollbar no-scrollbar py-0.5">
                      {[
                        { id: "all", label: "All" },
                        { id: "mega", label: "Mega" },
                        { id: "mini", label: "Mini" },
                        { id: "sprint11", label: "11-Classic" },
                        { id: "sprint5", label: "5-Sprint" },
                        { id: "legends", label: "Legends" },
                        { id: "hundred", label: "The Hundred" },
                      ].map((mode) => (
                        <button
                          key={mode.id}
                          type="button"
                          onClick={() => setFilterMode(mode.id)}
                          className={`px-2 sm:px-3 py-1 sm:py-1.5 rounded-lg text-[8px] sm:text-[9px] font-bold uppercase tracking-wider transition-all cursor-pointer shrink-0 ${
                            filterMode === mode.id
                              ? "bg-white/10 text-white border border-white/20"
                              : "bg-transparent text-gray-400 hover:text-gray-300 border border-transparent"
                          }`}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {publicRoomsLoading ? (
                    <div className="flex flex-col items-center justify-center h-[280px] sm:h-[340px] text-gray-400">
                      <Loader2
                        size={20}
                        className="animate-spin mb-2 text-slate-400"
                      />
                      <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-widest text-gray-400">
                        Scanning active rooms...
                      </p>
                    </div>
                  ) : filteredPublicRooms.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-[280px] sm:h-[340px] text-center bg-white/[0.01] border border-white/5 rounded-xl sm:rounded-2xl p-4">
                      <p className="text-[10px] sm:text-xs font-bold text-gray-400 uppercase tracking-widest mb-1">
                        No Active Public Lobbies
                      </p>
                      <p className="text-[9px] sm:text-[10px] text-gray-400 font-medium max-w-xs">
                        No open public rooms on {getServerMeta(selectedServer).label} right now. Create one to get started!
                      </p>
                    </div>
                  ) : (
                    <div className="h-[280px] sm:h-[340px] overflow-y-auto custom-scrollbar pr-1 space-y-1.5 sm:space-y-2">
                      {filteredPublicRooms.map((room) => (
                        <div
                          key={room.id}
                          className="p-2 sm:p-3 bg-white/[0.02] hover:bg-white/[0.05] border border-white/5 hover:border-white/10 rounded-xl transition-all duration-200 flex flex-row items-center justify-between gap-2 sm:gap-3 group"
                        >
                          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <h2 className="text-[10px] sm:text-xs font-bold text-white tracking-tight truncate max-w-[96px] xs:max-w-[160px] sm:max-w-none">
                                  {room.hostName}'s Room -
                                </h2>
                                <span className="text-white font-mono font-bold text-[9px] sm:text-xs tracking-wider shrink-0">
                                  {room.id}
                                </span>
                              </div>

                              <div className="flex items-center gap-1 sm:gap-1.5 text-[8px] sm:text-[10px] text-gray-400 font-medium mt-0.5 truncate">
                                <span className="px-1.5 py-0.5 rounded font-black text-[7px] sm:text-[8px] uppercase tracking-wider bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 shrink-0">
                                  WAITING
                                </span>

                                <span className="shrink-0">•</span>
                                <span className="text-gray-400 truncate">
                                  {room.type === "legends"
                                    ? "Legends"
                                    : room.type === "hundred"
                                      ? "The Hundred"
                                    : room.type === "mini"
                                    ? "IPL 2027 Mini"
                                    : room.type === "sprint5"
                                    ? "5-Sprint"
                                    : room.type === "sprint11"
                                      ? "11-Classic"
                                      : "Mega"}
                                </span>
                                <span className="shrink-0">•</span>
                                <span className="text-gray-500 truncate">
                                  {getServerMeta(room.server).shortLabel}
                                </span>
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => handleJoinPublicRoom(room)}
                            className="px-2.5 sm:px-4 py-1.5 sm:py-2 bg-white/10 hover:bg-white/20 border border-white/10 text-white font-black text-[8px] sm:text-[10px] uppercase tracking-wider rounded-lg transition-all active:scale-95 flex items-center gap-1 shrink-0 cursor-pointer shadow-md disabled:opacity-50"
                          >
                            <span>Join</span>
                            <ChevronRight
                              size={12}
                              className="group-hover:translate-x-0.5 transition-transform"
                            />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ─── HISTORY TAB ─── */}
            {activeTab === "history" && (
              <div key="history-tab" className="space-y-3 sm:space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-[9px] sm:text-[10px] font-black text-gray-500 uppercase tracking-widest">
                    Auction History
                  </span>
                  <button
                    type="button"
                    onClick={fetchHistory}
                    disabled={historyLoading}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-[8px] sm:text-[9px] font-black uppercase tracking-widest text-gray-300 hover:text-white hover:bg-white/10 transition-all disabled:opacity-40 cursor-pointer"
                  >
                    <RefreshCw
                      size={10}
                      className={historyLoading ? "animate-spin" : ""}
                    />
                    Refresh
                  </button>
                </div>
                {historyData.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setHistoryFilter("all")}
                      className={`px-2.5 py-1 rounded-md text-[8px] sm:text-[9px] font-black uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap ${
                        historyFilter === "all"
                          ? "bg-blue-600 text-white shadow-sm"
                          : "bg-white/5 text-gray-400 hover:text-white hover:bg-white/10"
                      }`}
                    >
                      All ({historyData.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryFilter(historyFilter === "cloud" ? "all" : "cloud")}
                      className={`px-2.5 py-1 rounded-md text-[8px] sm:text-[9px] font-black uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                        historyFilter === "cloud"
                          ? "bg-blue-600 text-white shadow-sm"
                          : "bg-white/5 text-gray-400 hover:text-white hover:bg-white/10"
                      }`}
                    >
                      <Cloud size={11} />
                      Cloud ({cloudSessionsCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryFilter(historyFilter === "local" ? "all" : "local")}
                      className={`px-2.5 py-1 rounded-md text-[8px] sm:text-[9px] font-black uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                        historyFilter === "local"
                          ? "bg-blue-600 text-white shadow-sm"
                          : "bg-white/5 text-gray-400 hover:text-white hover:bg-white/10"
                      }`}
                    >
                      <Wifi size={11} className="rotate-90" />
                      Local ({localSessionsCount})
                    </button>

                    {availableServers.map((serverKey) => {
                      const count = historyData.filter(
                        (s) => !isSessionLocal(s) && normalizeServer(s.server) === serverKey,
                      ).length;
                      if (count === 0) return null;
                      return (
                        <button
                          key={serverKey}
                          type="button"
                          onClick={() => setHistoryFilter(historyFilter === serverKey ? "cloud" : serverKey)}
                          className={`px-2 py-1 rounded-md text-[8px] sm:text-[9px] font-bold uppercase tracking-wider transition-all cursor-pointer whitespace-nowrap ${
                            historyFilter === serverKey
                              ? "bg-indigo-600 text-white shadow-sm"
                              : "bg-white/[0.03] text-gray-400 hover:text-white hover:bg-white/10 border border-white/5"
                          }`}
                        >
                          {getServerMeta(serverKey).label} ({count})
                        </button>
                      );
                    })}
                  </div>
                )}
                {historyError && filteredHistory.length > 0 && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/20">
                    <span className="text-[9px] font-bold text-red-400">
                      {historyError}
                    </span>
                    <button
                      type="button"
                      onClick={fetchHistory}
                      className="text-[8px] font-black uppercase tracking-widest text-red-300 hover:text-white cursor-pointer"
                    >
                      Retry
                    </button>
                  </div>
                )}
                {historyLoading ? (
                  <div className="flex flex-col items-center justify-center py-10 sm:py-16">
                    <Loader2
                      size={26}
                      className="text-blue-500 animate-spin mb-3 sm:mb-4 sm:w-8 sm:h-8"
                    />
                    <p className="text-[9px] sm:text-[10px] font-black text-gray-400 uppercase tracking-widest mt-2 sm:mt-4">
                      Syncing Database...
                    </p>
                  </div>
                ) : historyError && filteredHistory.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 sm:py-16 text-center">
                    <div className="w-12 h-12 sm:w-16 sm:h-16 bg-red-500/10 border border-red-500/20 rounded-xl sm:rounded-2xl flex items-center justify-center mb-3 sm:mb-4">
                      <RefreshCw
                        size={22}
                        className="text-red-400 sm:w-7 sm:h-7"
                      />
                    </div>
                    <h2 className="text-xs sm:text-sm font-black text-red-400 uppercase tracking-widest mb-1">
                      History Unavailable
                    </h2>
                    <p className="text-[9px] sm:text-[10px] text-gray-400 font-bold uppercase tracking-widest mb-4">
                      {historyError}
                    </p>
                    <button
                      type="button"
                      onClick={fetchHistory}
                      className="px-4 py-2 rounded-lg bg-white/5 border border-white/10 text-[9px] font-black uppercase tracking-widest text-white hover:bg-white/10 transition-all cursor-pointer"
                    >
                      Try Again
                    </button>
                  </div>
                ) : filteredHistory.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 sm:py-16 text-center">
                    <div className="w-12 h-12 sm:w-16 sm:h-16 bg-white/5 border border-dashed border-white/10 rounded-xl sm:rounded-2xl flex items-center justify-center mb-3 sm:mb-4">
                      <History
                        size={22}
                        className="text-gray-400 sm:w-7 sm:h-7"
                      />
                    </div>
                    <h2 className="text-xs sm:text-sm font-black text-gray-400 uppercase tracking-widest mb-1">
                      {historyData.length > 0 ? "No Matching Auctions" : "No Auctions Yet"}
                    </h2>
                    <p className="text-[9px] sm:text-[10px] text-gray-400 font-bold uppercase tracking-widest mb-3">
                      {historyData.length > 0
                        ? "No auctions found for this filter tab."
                        : "Create or join a room to start bidding!"}
                    </p>
                    {historyData.length > 0 && historyFilter !== "all" && (
                      <button
                        type="button"
                        onClick={() => setHistoryFilter("all")}
                        className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-black text-[9px] uppercase tracking-wider transition-all cursor-pointer shadow-md"
                      >
                        Show All Auctions ({historyData.length})
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    {/* Session List */}
                    <div className="space-y-2 sm:space-y-3 max-h-[330px] sm:max-h-[400px] overflow-y-auto custom-scrollbar pr-0.5 sm:pr-1">
                      {filteredHistory.map((session) => {
                        const teamMeta = findTeamById(session.teamId);
                        const isExpanded = expandedSession === session.id;
                        const isCompleted = session.status === "completed";
                        const isActive = session.status === "active";
                        const overseasCount = countOverseas(
                          session.squad,
                          ALL_PLAYERS,
                        );

                        return (
                          <div key={session.id} className="space-y-1">
                            {/* Outer row: div acts as the expand toggle — avoids nested <button> HTML violation */}
                            <div
                              role="button"
                              tabIndex={0}
                              onClick={() =>
                                setExpandedSession(
                                  isExpanded ? null : session.id,
                                )
                              }
                              onKeyDown={(e) =>
                                (e.key === "Enter" || e.key === " ") &&
                                setExpandedSession(
                                  isExpanded ? null : session.id,
                                )
                              }
                              className={`w-full text-left p-2.5 sm:p-4 rounded-xl sm:rounded-2xl border transition-all flex items-center justify-between group cursor-pointer ${
                                isExpanded
                                  ? "bg-white/10 border-white/20 shadow-lg"
                                  : "bg-white/[0.03] border-white/5 hover:bg-white/5"
                              }`}
                            >
                              <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                                <div className="w-8 h-8 sm:w-12 sm:h-12 rounded-lg sm:rounded-2xl bg-white/5 border border-white/10 p-1 sm:p-1.5 flex items-center justify-center shrink-0">
                                  <img
                                    src={teamMeta?.logo}
                                    alt={`${teamMeta?.name || "Team"} Logo`}
                                    className="w-full h-full object-contain"
                                  />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <h3 className="text-[11px] sm:text-sm font-black uppercase tracking-tight truncate">
                                    {teamMeta?.name || session.teamName}
                                  </h3>
                                  <div className="flex flex-wrap items-center gap-1 sm:gap-1.5 mt-0.5">
                                    <span className="text-[7px] sm:text-[8px] font-bold text-gray-400 uppercase tracking-wider shrink-0">
                                      Room: {session.roomId}
                                    </span>
                                    <span className="text-[7px] sm:text-[8px] font-black uppercase px-1.5 py-0.5 rounded shrink-0 bg-blue-500/10 text-blue-400 border border-blue-500/20">
                                      {getServerMeta(session.server).label}
                                    </span>
                                    <span className="text-[7px] sm:text-[8px] font-black uppercase px-1.5 py-0.5 rounded shrink-0 bg-gray-500/10 text-gray-400">
                                      {session.mode}
                                    </span>
                                    <span
                                      className={`text-[7px] font-black uppercase px-1.5 py-0.5 rounded shrink-0 ${
                                        session.status === "completed"
                                          ? "bg-green-500/10 text-green-500"
                                          : session.status === "active"
                                            ? "bg-emerald-500/10 text-emerald-400"
                                            : session.status === "paused"
                                              ? "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                                              : "bg-gray-500/10 text-gray-400"
                                      }`}
                                    >
                                      {session.status}
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 sm:gap-4 shrink-0 ml-1.5 sm:ml-2">
                                <div className="text-right">
                                  <span className="text-[9px] sm:text-xs font-black italic text-yellow-500 block">
                                    {session.spent === null
                                      ? "—"
                                      : formatPurse(session.spent, session.mode, 1)}
                                  </span>
                                  <span className="block text-[7px] sm:text-[8px] font-bold text-gray-400">
                                    {session.squad.length} players
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation(); // Prevent accordion toggle
                                    setSessionToDelete(session);
                                  }}
                                  title="Delete History"
                                  aria-label="Delete history"
                                  className="p-1 sm:p-1.5 rounded-lg text-gray-400 hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                                >
                                  <Trash2
                                    size={12}
                                    className="sm:w-[13px] sm:h-[13px]"
                                  />
                                </button>
                                <ChevronDown
                                  size={12}
                                  className={`text-gray-400 transition-transform duration-300 sm:w-3.5 sm:h-3.5 ${isExpanded ? "rotate-180" : ""}`}
                                />
                              </div>
                            </div>

                            {/* Expanded Squad */}
                            {isExpanded && (
                              <div className="overflow-hidden">
                                <div className="bg-[#111] border border-white/5 rounded-xl sm:rounded-2xl p-2.5 sm:p-4 space-y-2 sm:space-y-3 mt-1">
                                  {isCompleted ? (
                                    <>
                                      {/* Quick Stats */}
                                      <div className="flex flex-wrap items-center justify-between gap-1 sm:gap-3 text-[7px] sm:text-[9px] font-black uppercase tracking-tight px-1.5 py-1 bg-white/[0.02] rounded-lg sm:rounded-xl border border-white/5">
                                        <span className="text-gray-400">
                                          Budget Left:{" "}
                                          <span className="text-green-400">
                                            {session.budgetRemaining == null
                                              ? "—"
                                              : formatPurse(session.budgetRemaining, session.mode)}
                                          </span>
                                        </span>
                                        <span className="text-gray-400">
                                          Overseas:{" "}
                                          <span className="text-purple-400">
                                            {overseasCount}/{session.overseasLimit}
                                          </span>
                                        </span>
                                        <span className="text-gray-400">
                                          Squad:{" "}
                                          <span className="text-white">
                                            {session.squad.length}/{session.squadLimit}
                                          </span>
                                        </span>
                                      </div>

                                      {/* Players by Role */}
                                      {[
                                        "Batsman",
                                        "Wicket-Keeper",
                                        "All-Rounder",
                                        "Bowler",
                                      ].map((role) => {
                                        const rolePlayers = session.squad.filter(
                                          (p) => p?.role === role,
                                        );
                                        if (rolePlayers.length === 0) return null;

                                        return (
                                          <div key={role}>
                                            <div className="flex items-center gap-2 px-1 mb-1">
                                              <span className="text-[7px] sm:text-[8px] font-black text-blue-500 uppercase tracking-widest">
                                                {role}s
                                              </span>
                                              <div className="flex-1 h-px bg-white/5" />
                                              <span className="text-[8px] font-black text-gray-400">
                                                {rolePlayers.length}
                                              </span>
                                            </div>
                                            <div className="space-y-1">
                                              {rolePlayers.map((p, idx) => (
                                                <div
                                                  key={idx}
                                                  className="flex items-center justify-between bg-white/[0.03] hover:bg-white/5 transition-all p-1.5 sm:p-2.5 rounded-lg sm:rounded-xl"
                                                >
                                                  <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 pr-2">
                                                    <img
                                                      src={p?.image || getPlayerAvatar(p?.name)}
                                                      alt={p?.name}
                                                      className="w-5 h-5 sm:w-7 sm:h-7 object-contain rounded-md bg-white/5 shrink-0"
                                                      onError={(e) => { e.currentTarget.onerror = null; e.currentTarget.src = getPlayerAvatar(p?.name); }}
                                                    />
                                                    <div className="min-w-0 flex-1">
                                                      <h4 className="text-[9px] sm:text-[11px] font-black leading-tight truncate">
                                                        {p?.name}
                                                      </h4>
                                                      <div className="flex items-center gap-1.5">
                                                        <span className="text-[7px] font-bold text-gray-400 uppercase">
                                                          {p?.type}
                                                        </span>
                                                        {isOverseasPlayer(p) && (
                                                          <Wifi
                                                            size={8}
                                                            className="text-purple-400 rotate-90 shrink-0"
                                                          />
                                                        )}
                                                      </div>
                                                    </div>
                                                  </div>
                                                  <span className="text-[8px] sm:text-[10px] font-black italic text-yellow-500 shrink-0">
                                                    {p?.bid == null
                                                      ? "—"
                                                      : formatPurse(p.bid, session.mode)}
                                                  </span>
                                                </div>
                                              ))}
                                            </div>
                                          </div>
                                        );
                                      })}

                                      {session.squad.length === 0 && (
                                        <p className="text-center text-[9px] sm:text-[10px] text-gray-400 font-bold py-3 sm:py-4 uppercase">
                                          No players acquired in this session
                                        </p>
                                      )}

                                      <Link
                                        to={withServerParam(
                                          `/summary/${session.roomId}`,
                                          session.server,
                                        )}
                                        className="w-full mt-1.5 sm:mt-2 py-2 sm:py-3 bg-blue-600/10 border border-blue-500/20 rounded-xl text-blue-500 text-[8px] sm:text-[10px] font-black uppercase tracking-widest hover:bg-blue-600/20 transition-all cursor-pointer flex items-center justify-center gap-2"
                                      >
                                        <Trophy size={12} /> View Full Summary
                                      </Link>
                                    </>
                                  ) : isActive ? (
                                    <>
                                      {/* Live auction info */}
                                      <div className="flex items-start gap-2.5 px-2.5 py-2.5 bg-yellow-500/[0.06] border border-yellow-500/15 rounded-xl">
                                        <div className="min-w-0">
                                          <p className="text-[8px] sm:text-[9px] font-black uppercase tracking-widest text-yellow-400">
                                            Auction In Progress
                                          </p>
                                          <p className="text-[8px] sm:text-[9px] text-gray-500 font-medium mt-0.5">
                                            {session.isLocal
                                              ? "Saved on this device — resume right where you left off."
                                              : "Bidding is live right now — jump back in to keep building your squad."}
                                          </p>
                                        </div>
                                      </div>

                                      <Link
                                        to={withServerParam(
                                          session.isLocal
                                            ? `/auction/${session.roomId}`
                                            : `/lobby/${session.roomId}`,
                                          session.server,
                                        )}
                                        className="w-full mt-1.5 sm:mt-2 py-2 sm:py-3 bg-white/5 border border-white/10 rounded-xl text-slate-200 text-[8px] sm:text-[10px] font-black uppercase tracking-widest hover:bg-white/10 hover:text-white transition-all cursor-pointer flex items-center justify-center gap-2"
                                      >
                                        <Zap size={12} /> Resume Auction
                                      </Link>
                                    </>
                                  ) : (
                                    <>
                                      {/* Waiting room info */}
                                      <div className="flex items-start gap-2.5 px-2.5 py-2.5 bg-white/[0.02] border border-white/10 rounded-xl">
                                        <Clock
                                          size={14}
                                          className="text-gray-400 mt-0.5 shrink-0"
                                        />
                                        <div className="min-w-0">
                                          <p className="text-[8px] sm:text-[9px] font-black uppercase tracking-widest text-gray-300">
                                            Auction Not Started
                                          </p>
                                          <p className="text-[8px] sm:text-[9px] text-gray-500 font-medium mt-0.5">
                                            This room is still waiting in the lobby for the host to start bidding.
                                          </p>
                                        </div>
                                      </div>

                                      <Link
                                        to={withServerParam(
                                          session.isLocal
                                            ? `/auction/${session.roomId}`
                                            : `/lobby/${session.roomId}`,
                                          session.server,
                                        )}
                                        className="w-full mt-1.5 sm:mt-2 py-2 sm:py-3 bg-white/5 border border-white/10 rounded-xl text-slate-200 text-[8px] sm:text-[10px] font-black uppercase tracking-widest hover:bg-white/10 hover:text-white transition-all cursor-pointer flex items-center justify-center gap-2"
                                      >
                                        <Zap size={12} /> Resume / Join Auction
                                      </Link>
                                    </>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}

            {notice && (
              <p className="mt-4 text-xs text-amber-400 font-bold text-center">
                {notice}
              </p>
            )}

            {error && (
              <p className="mt-4 text-xs text-red-500 font-bold text-center">
                {error}
              </p>
            )}
          </div>
        </div>
      </PanelSurface>



      <ConfirmDialog
        isOpen={!!sessionToDelete}
        title="Delete This Room?"
        description="This permanently removes the room and its squad history for everyone. This action cannot be undone."
        detail={sessionToDelete ? `Room ${sessionToDelete.roomId}` : ""}
        confirmLabel="Delete"
        cancelLabel="Cancel"
        onConfirm={handleDeleteHistory}
        onCancel={() => setSessionToDelete(null)}
      />

      <TradeModal
        isOpen={showPreTradeModal}
        onClose={() => setShowPreTradeModal(false)}
        teams={effectivePreAuctionTeams}
        humanTeamId={selectedTeam}
        squadLimit={25}
        overseasLimit={8}
        initialBudget={130}
        auctionType="mini"
        title="Pre-Auction Trade Window (Mini)"
        onExecuteTrade={({ fromTeamId, toTeamId, validation }) => {
          setPreAuctionTeams(
            applyTradeToTeams(effectivePreAuctionTeams, {
              fromTeamId,
              toTeamId,
              offerPlayers: validation.offerPlayers,
              requestPlayers: validation.requestPlayers,
              fromNetCost: validation.fromNetCost,
              auctionType: "mini",
            }),
          );
        }}
      />

      <CommunitySection />

      <Footer />
      </main>
    </div>
  );
};

export default LandingPage;

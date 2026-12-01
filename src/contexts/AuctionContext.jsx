import React, { createContext, useContext, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { useConnectionAlert } from './ConnectionAlertContext';
import { isLocalRoom, loadLocalSoloRoom, saveLocalSoloRoom, localAuctionReducer, acquireSoloRoomLock } from '../lib/localAuctionEngine';
import {
  createSoloBotLoop,
  createSoloStateManager,
  handleSoloEndAuction,
  handleSoloSendMessage,
} from '../lib/soloAuctionSession';
import { SERVER_LOCAL } from '../lib/auctionServers';
import { openRoom, roomRequest } from '../lib/roomSocket';
const AuctionContext = createContext();

export const useAuction = () => useContext(AuctionContext);

export const AuctionProvider = ({ children }) => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { reportConnectionTrouble, clearConnectionAlert } = useConnectionAlert();
  const [currentAuction, setCurrentAuction] = useState(null);
  const [team, setTeam] = useState(null);
  const [roomTeams, setRoomTeams] = useState([]);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [soloLockStatus, setSoloLockStatus] = useState('active'); // 'active' | 'blocked' | 'taken_over'
  const isSoloLockHeldRef = React.useRef(false);
  const soloBotLoopRef = React.useRef(null);
  const soloStateManagerRef = React.useRef(null);
  const localSoloStateRef = React.useRef(null);
  const localSoloLockReleaseRef = React.useRef(null);
  const localSoloStealFnRef = React.useRef(null);
  const socket = React.useRef(null);
  const getSyncedTime = useCallback(() => socket.current?.now() ?? Date.now(), []);
  const updateLocalSoloState = useCallback((action) => {
    if (soloStateManagerRef.current) {
      return soloStateManagerRef.current.updateState(action);
    }
    if (!isSoloLockHeldRef.current) {
      if (localSoloStateRef.current?.status !== 'completed') {
        console.warn('[solo] Refusing to update local solo state: lock is not held by this window.');
      }
      return null;
    }
    const prev = localSoloStateRef.current;
    if (!prev) return null;
    const next = localAuctionReducer(prev, action);
    localSoloStateRef.current = next;
    saveLocalSoloRoom(next);

    const liveLot = next.currentAuction || next.currentLot;
    setCurrentAuction({
      ...next,
      currentAuction: liveLot,
      currentLot: liveLot,
      isSoloBotRoom: true,
      server: SERVER_LOCAL,
    });
    const teamsList = next.roomTeams || next.teams || [];
    setRoomTeams(teamsList);
    setMessages(next.messages || []);
    const humanTeam = teamsList.find(
      (t) => t.userId === user?.uid || !String(t.userId).startsWith('bot_'),
    );
    if (humanTeam) {
      setTeam({
        ...humanTeam,
        id: humanTeam.teamId || humanTeam.id,
        teamId: humanTeam.teamId || humanTeam.id,
        team: humanTeam.teamId || humanTeam.id,
      });
    }
    return next;
  }, [user?.uid]);

  const takeOverSoloAuction = useCallback(async () => {
    if (localSoloStealFnRef.current) {
      try {
        const stolen = await localSoloStealFnRef.current();
        if (stolen?.acquired) {
          isSoloLockHeldRef.current = true;
          localSoloLockReleaseRef.current = stolen.release;
          setSoloLockStatus('active');
          soloBotLoopRef.current?.start();
        }
      } catch (err) {
        console.error('[solo] Failed to take over session lock', err);
      }
    }
  }, []);

  const joinLocalSoloAuction = useCallback((auctionId, userId) => {
    clearConnectionAlert();
    setLoading(true);

    const saved = loadLocalSoloRoom(auctionId);
    if (!saved) {
      setCurrentAuction(null);
      setLoading(false);
      return () => {};
    }

    localSoloStateRef.current = saved;
    const initialLot = saved.currentAuction || saved.currentLot;
    setCurrentAuction({
      ...saved,
      currentAuction: initialLot,
      currentLot: initialLot,
      isSoloBotRoom: true,
      server: SERVER_LOCAL,
    });
    const teamsList = saved.roomTeams || saved.teams || [];
    setRoomTeams(teamsList);
    setMessages(saved.messages || []);
    const humanTeam = teamsList.find(
      (t) => t.userId === userId || t.userId === user?.uid || !String(t.userId).startsWith('bot_'),
    );
    if (humanTeam) {
      setTeam({
        ...humanTeam,
        id: humanTeam.teamId || humanTeam.id,
        teamId: humanTeam.teamId || humanTeam.id,
        team: humanTeam.teamId || humanTeam.id,
      });
    }
    setLoading(false);

    let lockActive = true;
    isSoloLockHeldRef.current = false;

    // Use createSoloStateManager to manage local solo room transitions & lease verification
    const stateManager = createSoloStateManager({
      initialState: saved,
      isLockHeldRef: isSoloLockHeldRef,
      onSave: saveLocalSoloRoom,
      onStateChange: (next) => {
        localSoloStateRef.current = next;
        const activeLot = next.currentAuction || next.currentLot;
        setCurrentAuction({
          ...next,
          currentAuction: activeLot,
          currentLot: activeLot,
          isSoloBotRoom: true,
          server: SERVER_LOCAL,
        });
        const updatedTeamsList = next.roomTeams || next.teams || [];
        setRoomTeams(updatedTeamsList);
        setMessages(next.messages || []);
        const nextHumanTeam = updatedTeamsList.find(
          (t) => t.userId === userId || t.userId === user?.uid || !String(t.userId).startsWith('bot_'),
        );
        if (nextHumanTeam) {
          setTeam({
            ...nextHumanTeam,
            id: nextHumanTeam.teamId || nextHumanTeam.id,
            teamId: nextHumanTeam.teamId || nextHumanTeam.id,
            team: nextHumanTeam.teamId || nextHumanTeam.id,
          });
        }
      },
    });
    soloStateManagerRef.current = stateManager;

    // Use createSoloBotLoop for StrictMode safety and timestamp-driven bidding
    const botLoop = createSoloBotLoop({
      getState: () => soloStateManagerRef.current?.getState() || localSoloStateRef.current,
      updateState: (action) => updateLocalSoloState(action),
      intervalMs: 200,
      celebrate: true,
      pacing: true,
    });
    soloBotLoopRef.current = botLoop;

    const onStealCallback = () => {
      isSoloLockHeldRef.current = false;
      setSoloLockStatus('taken_over');
      soloBotLoopRef.current?.stop();
    };

    acquireSoloRoomLock(auctionId, undefined, onStealCallback).then((lockResult) => {
      if (!lockActive) {
        lockResult.release?.();
        return;
      }
      if (!lockResult.acquired) {
        isSoloLockHeldRef.current = false;
        setSoloLockStatus('blocked');
        localSoloStealFnRef.current = lockResult.steal;
        soloBotLoopRef.current?.stop();
        return;
      }
      isSoloLockHeldRef.current = true;
      localSoloLockReleaseRef.current = lockResult.release;
      setSoloLockStatus('active');
      soloBotLoopRef.current?.start();
    });

    return () => {
      lockActive = false;
      isSoloLockHeldRef.current = false;
      soloBotLoopRef.current?.stop();
      soloBotLoopRef.current = null;
      if (localSoloLockReleaseRef.current) {
        localSoloLockReleaseRef.current();
        localSoloLockReleaseRef.current = null;
      }
      localSoloStateRef.current = null;
      soloStateManagerRef.current = null;
    };

  }, [clearConnectionAlert, updateLocalSoloState, user?.uid]);

  const joinAuction = useCallback((id, uid, hint, onSnapshot) => {
    if (!uid) return () => {};
    if (isLocalRoom(id, hint, Boolean(loadLocalSoloRoom(id)))) return joinLocalSoloAuction(id, uid);
    setLoading(true);
    const connection = openRoom(id, room => {
      clearConnectionAlert();
      setCurrentAuction(room);
      setRoomTeams(room.roomTeams);
      setTeam(room.roomTeams.find(t => t.userId === uid) || null);
      setMessages(room.messages);
      setLoading(false);
    }, (reason, terminal) => {
      if (terminal) {
        setLoading(false);
        if (reason?.includes('Kicked')) setCurrentAuction(prev => ({ ...prev, id, bannedPlayers: [uid] }));
        else setCurrentAuction(null);
      } else reportConnectionTrouble();
    }, onSnapshot);
    socket.current = connection;
    return () => {
      connection.close();
      socket.current = null;
      setCurrentAuction(null);
      setRoomTeams([]);
      setTeam(null);
      setMessages([]);
    };
  }, [joinLocalSoloAuction, clearConnectionAlert, reportConnectionTrouble]);

  const createRoom = useCallback((id, uid, details, auctionType = 'mega', isPublic = true, server, options = {}) =>
    roomRequest(id, { type: 'create', ...details, auctionType, isPublic, isMatchmaking: options.isMatchmaking }), []);
  const joinRoomDb = useCallback(async (id, uid, details) => (await roomRequest(id, { type: 'join', ...details })).server, []);
  const send = useCallback((id, action) => {
    if (socket.current?.id !== id) return Promise.reject(new Error('Reconnecting to the auction.'));
    return socket.current.send(action);
  }, []);
  const local = id => isLocalRoom(id, currentAuction?.server);
  const live = currentAuction?.currentAuction;
  const placeBid = async (amount = null) => {
    if (local(currentAuction?.id)) return updateLocalSoloState({ type: 'PLACE_BID', bidderId: user.uid, targetBid: amount, now: Date.now() });
    return send(currentAuction.id, { type: 'bid', expectedPlayerId: live?.playerId, amount });
  };
  const passCurrentLot = async id => {
    if (local(id)) return updateLocalSoloState({ type: ['sold','unsold'].includes(live?.status) ? 'ADVANCE_LOT' : 'SKIP_LOT', now: Date.now() });
    return send(id, { type: 'pass', expectedPlayerId: live?.playerId, expectedStatus: live?.status });
  };
  const votePassLot = passCurrentLot;
  const skipCurrentPlayerSolo = passCurrentLot;
  const fastForwardAuctionSolo = id => local(id) && updateLocalSoloState({ type: 'FAST_FORWARD', now: Date.now() });
  const startAuction = id => send(id, { type: 'start' });
  const kickPlayer = (id, p) => send(id, { type: 'kick', target: p.id });
  const updatePlayerTeam = (id, uid, team) => send(id, { type: 'team', team });
  const addBotTeam = (id, team) => send(id, { type: 'addBot', team });
  const removeBotTeam = (id, target) => send(id, { type: 'removeBot', target });
  const fillEmptyTeamsWithBots = id => send(id, { type: 'fill' });
  const resetMatchmakingTimer = id => send(id, { type: 'reset' });
  const pauseAuction = id => local(id) ? updateLocalSoloState({ type: 'PAUSE_AUCTION', now: Date.now() }) : send(id, { type: 'pause' });
  const resumeAuction = id => local(id) ? updateLocalSoloState({ type: 'RESUME_AUCTION', now: Date.now() }) : send(id, { type: 'resume' });
  const updateRoomSettings = (id, settings) => local(id) ? updateLocalSoloState({ type: 'UPDATE_SETTINGS', settings }) : send(id, { type: 'settings', bidTimer: settings.bidTimer });
  const endPlayerAuction = useCallback(() => {}, []); // Online lot expiration belongs to the room alarm.
  const endAuction = async id => {
    if (local(id)) return handleSoloEndAuction({ roomId: id, server: SERVER_LOCAL, isHost: true, updateLocalSoloState, saveLocalSoloRoom, navigate });
    await send(id, { type: 'end' });
    navigate('/summary/' + id + '?server=server-1');
  };
  const sendMessage = (id, text, kind = 'text') => handleSoloSendMessage({ roomId: id, server: currentAuction?.server, user, text, type: kind, onCloudSend: () => send(id, { type: 'chat', text, kind }) });
  const value = {
    currentAuction,
    team,
    roomTeams,
    loading,
    createRoom,
    joinRoomDb,
    leaveLobby: id => send(id, { type: 'leave' }),
    kickPlayer,
    joinAuction,
    placeBid,
    updatePlayerTeam,
    updateRoomSettings,
    startAuction,
    resetMatchmakingTimer,
    endPlayerAuction,
    pauseAuction,
    resumeAuction,
    endAuction,
    sendMessage,
    messages,
    addBotTeam,
    removeBotTeam,
    fillEmptyTeamsWithBots,
    passCurrentLot,
    votePassLot,
    skipCurrentPlayerSolo,
    fastForwardAuctionSolo,
    getSyncedTime,
    soloLockStatus,
    takeOverSoloAuction
  };

  return (
    <AuctionContext.Provider value={value}>
      {children}
    </AuctionContext.Provider>
  );
};

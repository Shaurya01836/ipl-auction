import React, { useState, useMemo, useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { X, ArrowLeftRight, CheckCircle2, AlertCircle } from 'lucide-react';
import { findTeamById } from '../data/teams';
import { ALL_PLAYERS } from '../lib/auctionRules';
import { formatPurse, isOverseasPlayer, toFiniteNumber } from '../lib/auctionDisplay';
import { evaluateBotTradeOffer, formatPlayerStatSnippet, validateTradeOffer } from '../lib/tradeEngine';

const resolveDisplaySquad = (squad = []) =>
  squad.map((entry) => {
    const id = typeof entry === 'string' ? entry : entry?.id;
    const base = ALL_PLAYERS.find((p) => p.id === id);
    const obj = typeof entry === 'object' && entry ? entry : {};
    return {
      ...(base || {}),
      ...obj,
      id,
      name: obj.name || base?.name || id,
      role: obj.role || base?.role || 'Player',
      country: obj.country || base?.country || 'IND',
      bid: toFiniteNumber(obj.bid ?? obj.price ?? base?.basePrice, 0),
      isTraded: Boolean(obj.isTraded),
      tradedFrom: obj.tradedFrom || null,
    };
  });

export default function TradeModal({
  isOpen,
  onClose,
  teams = [],
  humanTeamId,
  squadLimit = 25,
  overseasLimit = 8,
  initialBudget = 120,
  auctionType = null,
  title = 'Official IPL Trade Window',
  onExecuteTrade,
}) {
  const otherTeams = useMemo(
    () => teams.filter((t) => t.teamId !== humanTeamId),
    [teams, humanTeamId],
  );
  const [targetTeamId, setTargetTeamId] = useState(otherTeams[0]?.teamId || '');
  const [offerIds, setOfferIds] = useState([]);
  const [requestIds, setRequestIds] = useState([]);
  const [feedback, setFeedback] = useState(null);
  const confettiTimerRef = useRef(null);
  const audioCtxRef = useRef(null);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('trade-modal-toggle', { detail: Boolean(isOpen) }));
    return () => {
      window.dispatchEvent(new CustomEvent('trade-modal-toggle', { detail: false }));
    };
  }, [isOpen]);

  const playTradeSound = (type) => {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new Ctx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const now = ctx.currentTime;
      const notes = type === 'success' ? [523.25, 659.25, 783.99] : [240, 180];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const start = now + idx * (type === 'success' ? 0.08 : 0.09);
        const dur = type === 'success' ? 0.18 : 0.12;
        osc.type = type === 'success' ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(type === 'success' ? 0.08 : 0.06, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + dur);
      });
    } catch {
      // Non-critical Web Audio feedback
    }
  };

  useEffect(() => {
    return () => {
      audioCtxRef.current?.close().catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setOfferIds([]);
    setRequestIds([]);
    setFeedback(null);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
      if (confettiTimerRef.current) clearTimeout(confettiTimerRef.current);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    if (!otherTeams.some((t) => t.teamId === targetTeamId)) {
      setTargetTeamId(otherTeams[0]?.teamId || '');
    }
  }, [isOpen, otherTeams, targetTeamId]);

  const humanTeam = useMemo(
    () => teams.find((t) => t.teamId === humanTeamId) || null,
    [teams, humanTeamId],
  );
  const targetTeam = useMemo(
    () => otherTeams.find((t) => t.teamId === targetTeamId) || otherTeams[0] || null,
    [otherTeams, targetTeamId],
  );

  const humanSquad = useMemo(() => resolveDisplaySquad(humanTeam?.squad), [humanTeam]);
  const targetSquad = useMemo(() => resolveDisplaySquad(targetTeam?.squad), [targetTeam]);

  const validation = useMemo(() => {
    if (!humanTeam || !targetTeam) return { valid: false, error: 'Select a franchise.' };
    if (requestIds.length === 0) return null;
    return validateTradeOffer({
      fromTeam: humanTeam,
      toTeam: targetTeam,
      offerPlayerIds: offerIds,
      requestPlayerIds: requestIds,
      squadLimit,
      overseasLimit,
      auctionType,
    });
  }, [humanTeam, targetTeam, offerIds, requestIds, squadLimit, overseasLimit, auctionType]);

  if (!isOpen || !humanTeam) return null;

  const toggleId = (list, setList, id) => {
    setFeedback(null);
    setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const handlePropose = () => {
    if (!targetTeam || !validation?.valid) return;
    const verdict = evaluateBotTradeOffer({
      botTeam: targetTeam,
      offerPlayers: validation.offerPlayers,
      requestPlayers: validation.requestPlayers,
      squadLimit,
      initialBudget,
    });

    if (!verdict.accepted) {
      playTradeSound('error');
      setFeedback({ type: 'error', text: verdict.reason });
      return;
    }

    onExecuteTrade?.({
      fromTeamId: humanTeam.teamId,
      toTeamId: targetTeam.teamId,
      offerPlayerIds: offerIds,
      requestPlayerIds: requestIds,
      validation,
      botVerdict: verdict,
    });
    playTradeSound('success');
    setOfferIds([]);
    setRequestIds([]);
    setFeedback({ type: 'success', text: verdict.reason });

    const colors = [humanMeta?.color, targetMeta?.color, '#10b981', '#facc15'].filter(Boolean);
    confetti({
      particleCount: 50,
      spread: 70,
      origin: { y: 0.6 },
      colors,
      scalar: 1.05,
      zIndex: 120,
      disableForReducedMotion: true,
    });
    if (confettiTimerRef.current) clearTimeout(confettiTimerRef.current);
    confettiTimerRef.current = setTimeout(() => {
      confetti({ particleCount: 30, angle: 60, spread: 50, origin: { x: 0.05, y: 0.65 }, colors, zIndex: 120, disableForReducedMotion: true });
      confetti({ particleCount: 30, angle: 120, spread: 50, origin: { x: 0.95, y: 0.65 }, colors, zIndex: 120, disableForReducedMotion: true });
    }, 180);
  };

  const humanMeta = findTeamById(humanTeam.teamId);
  const targetMeta = findTeamById(targetTeam?.teamId);
  const modeHint = auctionType === 'hundred' ? 'hundred' : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-3 sm:p-5 overscroll-contain">
      <div className="w-full max-w-4xl max-h-[90vh] bg-[#0c0d10] border border-white/15 rounded-2xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden text-white">
        {/* Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-white/10 flex items-center justify-between gap-3 bg-[#090a0d]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="min-w-0">
              <h2 className="font-pixel text-sm sm:text-base uppercase tracking-wider text-white truncate">
                {title}
              </h2>
              <p className="text-[10px] sm:text-xs text-slate-400 truncate">
                All-Cash or Player Swap • Official salary-cap rules apply
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-400 hover:text-white cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>

        {/* Two-column Squad Picker */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Your Squad */}
          <div className="bg-white/[0.02] border border-white/10 rounded-2xl p-3.5 flex flex-col gap-2.5 min-h-[240px] max-h-[380px]">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
              <div className="flex items-center gap-2 min-w-0">
                {humanMeta?.logo && <img src={humanMeta.logo} alt={humanTeam.teamId} className="w-6 h-6 object-contain" />}
                <span className="font-pixel text-xs text-white truncate">{humanTeam.teamId} (You)</span>
              </div>
              <span className="text-[11px] font-mono font-bold text-emerald-400">
                {formatPurse(humanTeam.budgetRemaining, auctionType)}
              </span>
            </div>
            <p className="text-[10px] text-slate-400">
              Optional: select players to offer (leave empty for an All-Cash buy)
            </p>
            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {humanSquad.map((p) => {
                const selected = offerIds.includes(p.id);
                const os = isOverseasPlayer(p, modeHint);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => toggleId(offerIds, setOfferIds, p.id)}
                    className={`w-full px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all cursor-pointer ${
                      selected
                        ? 'bg-amber-500/15 border-amber-400/50 text-white'
                        : 'bg-[#090a0d] border-white/5 hover:border-white/15 text-slate-300'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate flex items-center gap-1">
                        <span className="truncate">{p.name}</span>
                        {os && <span className="text-[9px] text-sky-400 font-pixel shrink-0">OS</span>}
                        {p.isTraded && (
                          <span className="text-[8px] font-pixel uppercase px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 shrink-0">
                            Traded{p.tradedFrom ? ` • ${p.tradedFrom}` : ''}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {p.role}{formatPlayerStatSnippet(p) ? ` • ${formatPlayerStatSnippet(p)}` : ''}
                      </div>
                    </div>
                    <span className="text-xs font-mono font-bold text-slate-200 shrink-0">
                      {formatPurse(p.bid, auctionType)}
                    </span>
                  </button>
                );
              })}
              {humanSquad.length === 0 && (
                <div className="text-xs text-slate-500 py-8 text-center">No players in squad yet.</div>
              )}
            </div>
          </div>

          {/* Target AI Squad */}
          <div className="bg-white/[0.02] border border-white/10 rounded-2xl p-3.5 flex flex-col gap-2.5 min-h-[240px] max-h-[380px]">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/10">
              <div className="flex items-center gap-2 min-w-0">
                {targetMeta?.logo && <img src={targetMeta.logo} alt={targetTeam?.teamId} className="w-6 h-6 object-contain" />}
                <select
                  value={targetTeam?.teamId || ''}
                  onChange={(e) => {
                    setTargetTeamId(e.target.value);
                    setRequestIds([]);
                    setFeedback(null);
                  }}
                  className="bg-[#090a0d] border border-white/15 rounded-lg px-2 py-1 text-xs font-pixel text-white cursor-pointer"
                >
                  {otherTeams.map((t) => (
                    <option key={t.teamId} value={t.teamId}>
                      {t.teamName && t.teamName !== t.teamId ? `${t.teamId} — ${t.teamName}` : t.teamId}
                    </option>
                  ))}
                </select>
              </div>
              {targetTeam && (
                <span className="text-[11px] font-mono font-bold text-emerald-400 shrink-0">
                  {formatPurse(targetTeam.budgetRemaining, auctionType)}
                </span>
              )}
            </div>
            <p className="text-[10px] text-slate-400">
              Select player(s) to acquire from {targetTeam?.teamId}
            </p>
            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {targetSquad.map((p) => {
                const selected = requestIds.includes(p.id);
                const os = isOverseasPlayer(p, modeHint);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => toggleId(requestIds, setRequestIds, p.id)}
                    className={`w-full px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all cursor-pointer ${
                      selected
                        ? 'bg-emerald-500/15 border-emerald-400/50 text-white'
                        : 'bg-[#090a0d] border-white/5 hover:border-white/15 text-slate-300'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate flex items-center gap-1">
                        <span className="truncate">{p.name}</span>
                        {os && <span className="text-[9px] text-sky-400 font-pixel shrink-0">OS</span>}
                        {p.isTraded && (
                          <span className="text-[8px] font-pixel uppercase px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 shrink-0">
                            Traded{p.tradedFrom ? ` • ${p.tradedFrom}` : ''}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {p.role}{formatPlayerStatSnippet(p) ? ` • ${formatPlayerStatSnippet(p)}` : ''}
                      </div>
                    </div>
                    <span className="text-xs font-mono font-bold text-slate-200 shrink-0">
                      {formatPurse(p.bid, auctionType)}
                    </span>
                  </button>
                );
              })}
              {targetSquad.length === 0 && (
                <div className="text-xs text-slate-500 py-8 text-center">No players available.</div>
              )}
            </div>
          </div>
        </div>

        {/* Footer: Validation, AI Feedback & Propose */}
        <div className="px-3.5 sm:px-6 py-2.5 sm:py-3.5 border-t border-white/10 bg-[#090a0d] space-y-2 sm:space-y-2.5">
          {feedback && (
            <div className={`px-3 py-2 sm:py-2.5 rounded-xl border text-[11px] sm:text-xs font-semibold flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2.5 ${
              feedback.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
            }`}>
              <div className="flex items-center gap-1.5 shrink-0">
                {feedback.type === 'success' ? <CheckCircle2 size={15} className="shrink-0 text-emerald-400" /> : <AlertCircle size={15} className="shrink-0 text-amber-400" />}
                <span className={`text-[9px] font-pixel uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0 ${
                  feedback.type === 'success' ? 'bg-emerald-500 text-black' : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                }`}>
                  {feedback.type === 'success' ? 'DEAL DONE' : 'DECLINED'}
                </span>
              </div>
              <span className="leading-snug break-words min-w-0">{feedback.text}</span>
            </div>
          )}

          {validation && !validation.valid && (
            <div className="px-3 py-2 rounded-xl border bg-rose-500/10 border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center gap-2">
              <AlertCircle size={15} />
              <span>{validation.error}</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] sm:text-xs text-slate-300">
              {validation?.valid ? (
                <>
                  <span>
                    Net Purse:{' '}
                    <strong className={validation.fromNetCost > 0 ? 'text-amber-300' : 'text-emerald-400'}>
                      {validation.fromNetCost > 0
                        ? `-${formatPurse(validation.fromNetCost, auctionType)}`
                        : validation.fromNetCost < 0
                        ? `+${formatPurse(Math.abs(validation.fromNetCost), auctionType)}`
                        : 'Even'}
                    </strong>
                  </span>
                  <span>
                    After: <strong>{formatPurse(validation.fromNewBudget, auctionType)}</strong>
                  </span>
                  <span>
                    Squad: <strong>{validation.fromNewSquadCount}/{squadLimit}</strong>
                  </span>
                  <span>
                    OS: <strong>{validation.fromNewOs}/{overseasLimit}</strong>
                  </span>
                </>
              ) : (
                <span className="text-slate-400">Select player(s) to preview purse &amp; squad impact.</span>
              )}
            </div>

            <button
              type="button"
              disabled={!validation?.valid}
              onClick={handlePropose}
              className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:bg-white/10 disabled:text-slate-500 text-black font-black text-xs uppercase tracking-widest transition-all cursor-pointer disabled:cursor-not-allowed shrink-0"
            >
              Propose Trade
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}


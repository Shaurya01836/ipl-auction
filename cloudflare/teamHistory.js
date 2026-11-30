export function teamHistoryStatements(db, items) {
  const validTeams = items.filter((t) => {
    const uid = t.user_id || t.userId || '';
    return !String(uid).startsWith('bot_');
  });

  return validTeams.map((t) => {
    return db.prepare(
      `INSERT INTO teams (
        id, auction_id, user_id, team_id, team_name, budget_remaining, spent, squad, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        team_name = excluded.team_name,
        budget_remaining = excluded.budget_remaining,
        spent = excluded.spent,
        squad = excluded.squad
      WHERE (teams.team_name, teams.budget_remaining, teams.spent, teams.squad)
        IS NOT (excluded.team_name, excluded.budget_remaining, excluded.spent, excluded.squad)`
    ).bind(
      t.id,
      t.auction_id || t.auctionId,
      t.user_id || t.userId,
      t.team_id || t.teamId,
      t.team_name || t.teamName || 'Unknown',
      t.budget_remaining ?? t.budgetRemaining ?? 120,
      t.spent ?? 0,
      typeof t.squad === 'string' ? t.squad : JSON.stringify(t.squad || []),
      t.created_at || Date.now()
    );
  });
}

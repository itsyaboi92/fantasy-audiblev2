'use strict';

const {createHash} = require('node:crypto');
const {ledgerTotal,leagueStandings} = require('./league-ledger');

function scoringFingerprint(value) {
 const canonical = obj => obj && typeof obj === 'object' && !Array.isArray(obj)
  ? Object.fromEntries(Object.keys(obj).sort().map(key => [key,canonical(obj[key])])) : obj;
 return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

function repairMatchups(state, matches) {
 const changes = [];
 for (const {week,id,home,away,entries} of matches) {
  const match = state.weeklyLedger?.[week]?.matchups?.[id];
  if (!match || match.status !== 'final' || match.homeScore !== home || match.awayScore !== away ||
      !Array.isArray(match.homeLineup) || !Array.isArray(match.awayLineup))
   throw Error('Historical matchup changed since audit: '+id);
  const winnerBefore = match.winner;
  for (const {side, id:playerId, old, new:points, scoringMode} of entries) {
   if (!['home','away'].includes(side) || !Number.isFinite(points)) throw Error('Invalid scoring correction');
   const players = match[side+'Lineup'].filter(p => String(p.id) === String(playerId));
   if (players.length !== 1 || players[0].points !== old || (players[0].scoringMode || null) !== scoringMode ||
       players[0].scoringMode === 'handcuff')
    throw Error('Historical lineup or points changed since audit: '+id+' '+playerId);
   players[0].points = points;
  }
  match.homeScore = ledgerTotal(match.homeLineup);
  match.awayScore = ledgerTotal(match.awayLineup);
  match.winner = match.homeScore === match.awayScore ? null : match.homeScore > match.awayScore ? match.home : match.away;
  changes.push({week,id,from:[home,away],to:[match.homeScore,match.awayScore],winnerBefore,winner:match.winner});
 }
 return changes;
}

async function repairHistoricalScores(pool, plan, {scoring,refreshEditorial}) {
 if (!/^[a-z0-9-]{1,80}$/.test(plan.id) || !Number.isInteger(plan.season) ||
     !Array.isArray(plan.matches) || !Array.isArray(plan.defense)) throw Error('Invalid historical scoring plan');
 const db = await pool.connect();
 try {
  await db.query('BEGIN');
  const {rows:[{state,accounts}]} = await db.query('SELECT state,accounts FROM fantasy_audible_store WHERE id=1 FOR UPDATE');
  await db.query(`CREATE TABLE IF NOT EXISTS fantasy_audible_score_repairs
    (id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), backup JSONB NOT NULL, report JSONB NOT NULL)`);
  const previous = await db.query('SELECT report FROM fantasy_audible_score_repairs WHERE id=$1',[plan.id]);
  if (previous.rows.length) {
   await db.query('COMMIT');
   return previous.rows[0].report;
  }
  if (Number(state.scheduleSeason) !== plan.season || scoringFingerprint(scoring(state)) !== plan.scoringFingerprint)
   throw Error('League season or scoring settings changed since audit');
  if (state.postseason?.locked) throw Error('Historical repair requires review of the locked postseason bracket');
  const before = leagueStandings(state,accounts);
  const backup = {weeklyLedger:structuredClone(state.weeklyLedger),editorial:structuredClone(state.editorial),defense:[]};
  const matchups = repairMatchups(state,plan.matches);
  const defense = [];
  for (const item of plan.defense) {
   const values = [plan.season,String(item.gameId),String(item.team),item.field];
   if (!Number.isInteger(item.value) || item.value < 0) throw Error('Invalid repaired D/ST value');
   const existing = (await db.query(`SELECT * FROM fantasy_audible_defense_stats
     WHERE season=$1 AND game_id=$2 AND team_id=$3 AND stat=$4 FOR UPDATE`,values)).rows[0];
   if (existing && Number(existing.value) === item.value && existing.game_final) continue;
   if ((existing ? Number(existing.value) : null) !== item.old)
    throw Error('D/ST statistic changed since audit: '+values.slice(1).join(' '));
   backup.defense.push({key:values,record:existing||null});
   defense.push({item,values});
  }
  const editorial = refreshEditorial(state, accounts, matchups);
  const report = {matchups,standingsBefore:before,standingsAfter:leagueStandings(state,accounts),editorial,
   defense:defense.map(({item})=>item)};
  await db.query('INSERT INTO fantasy_audible_score_repairs(id,backup,report) VALUES($1,$2,$3)',[plan.id,backup,report]);
  for (const {item,values} of defense) {
   const changed = await db.query(`INSERT INTO fantasy_audible_defense_stats(season,game_id,team_id,stat,value,source,verified,game_final)
     VALUES($1,$2,$3,$4,$5,$6,TRUE,TRUE)
     ON CONFLICT(season,game_id,team_id,stat) DO UPDATE SET
      value=EXCLUDED.value,source=EXCLUDED.source,verified=TRUE,game_final=TRUE,observed_at=NOW()
     WHERE fantasy_audible_defense_stats.value IS NOT DISTINCT FROM $7::numeric`,
    [...values,item.value,item.source,item.old]);
   if (!changed.rowCount) throw Error('Concurrent D/ST update: '+values.slice(1).join(' '));
  }
  state.version=(state.version||0)+1;
  await db.query('UPDATE fantasy_audible_store SET state=$1 WHERE id=1',[state]);
  await db.query('COMMIT');
  return report;
 } catch (error) {
  await db.query('ROLLBACK');
  throw error;
 } finally {
  db.release();
 }
}

module.exports = {repairHistoricalScores,repairMatchups,scoringFingerprint};

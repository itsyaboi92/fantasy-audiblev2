'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const postseason=require('./postseason');
const availability=require('./historical-player-status');
const {ledgerTotal}=require('./league-ledger');
const server=fs.readFileSync(__dirname+'/server.js','utf8');
const game={id:'401873145',week:16,season:2026,status:'final',kickoff:'2026-12-26T21:30Z',
  teams:[{name:'Bengals',id:'4'},{name:'Colts',id:'11'}]};
const observation={season:2026,week:16,teamId:'4',injuryStatus:'OUT',observedAt:'2026-12-26T21:22:00Z'};
const entry={name:'Running Back',pos:'RB',id:'espn-123',espnId:'123',nflTeamId:4,points:0,
  weeklyAvailability:observation,weeklyInjuryStatus:'OUT',liveScoreStatus:'PLAY_FEED_UNAVAILABLE'};
function summaryFor(g){
  return {header:{competitions:[{id:g.id,status:{type:{completed:true}}}]},
    boxscore:{players:g.teams.map(team=>({team,statistics:[{athletes:[{athlete:{id:'other-'+team.id}}]}]}))}};
}
test('OUT needs a recent pregame observation and both clubs in the matching final summary',()=>{
  const proof=(e=entry,g=game,summary=summaryFor(g))=>availability.verifiedPregameAbsence(e,g,2026,16,'4',summary,[{events:[]}]);
  assert.match(proof().source,/pregame OUT/);
  for(const change of [{week:15},{season:2027},{teamId:'11'},{injuryStatus:'QUESTIONABLE'},
    {injuryStatus:'DOUBTFUL'},{observedAt:'2026-12-26T20:29Z'},{observedAt:'2026-12-26T21:31Z'}]){
    assert.equal(proof({...entry,weeklyAvailability:{...observation,...change}}),null);
  }
  for(const change of [{points:0.1},{scoringMode:'later'},{weeklyAvailability:null},
      {nflTeamId:11},{weeklyInjuryStatus:'ACTIVE'},{pos:'D/ST'}])assert.equal(proof({...entry,...change}),null);
  for(const change of [{week:17},{season:2027},{status:'playing'}])assert.equal(proof(entry,{...game,...change}),null);
  for(const change of [s=>s.boxscore.players.pop(),s=>s.boxscore.players[1].statistics[0].athletes=[],
      s=>s.header.competitions[0].id='other',s=>s.header.competitions[0].status.type.completed=false]){
    const summary=summaryFor(game);change(summary);
    assert.equal(proof(entry,game,summary),null);
  }
});
async function replay({hasStats=false,hasEvents=false,hasPlays=true,participant}={}){
  const fixture=(w,kind,home,away)=>({id:'post-'+w+'-'+kind+'-0',kind,home,away});
  const games=w=>[fixture(w,'championship-semi','a','b'),fixture(w,'consolation-semi','c','d')];
  const scored=(id,points)=>({id,points,liveScoreStatus:'UPDATED'});
  const week=(w,h,a)=>({week:w,matchups:Object.fromEntries(games(w).map((f,i)=>[f.id,
    {...f,status:'final',homeScore:i?80:h,awayScore:i?60:a}]))});
  const league={week:16,scheduleSeason:2026,players:[],postseasonNFLFinal:{15:true,16:true},
    postseason:{format:postseason.SIX_TEAM_FORMAT,phase:'semis',locked:true,seeds:['e','f','c','a','b','d'],
      championshipBye:'e',consolationBye:'f',semifinals:games(15),scheduledWeeks:[14,15,16]},
    weeklyLedger:{15:week(15,119.38,145.98),16:week(16,88.64,111.48)},
    frozenMatchupSchedule:{15:games(15),16:games(16)}};
  const match=league.weeklyLedger[16].matchups[games(16)[0].id];
  Object.assign(match,{homeLineup:[scored('a',88.64)],awayLineup:[scored('b',111.48),structuredClone(entry)],status:'provisional'});
  const ctx=vm.createContext({console:{log(){},warn(){},error:err=>assert.fail(err)},process:{env:{}},pool:{},scoringSyncBusy:false,ledgerTotal,
    ensureDraft:()=>({status:'completed'}),snapshot:async()=>({state:league}),
    liveNFL:{TEAM_IDS:{CIN:'4',IND:'11'},loadWeek:async()=>[game],fetchGame:async()=>summaryFor(game),
      playerStats:()=>new Map(hasStats?[['123',{}]]:[])},
    historicalPlayerStatus:{...availability,loadNFLAvailability:async()=>null},
    defenseStore:{ingest:async()=>{}},fantasyDST:{ingestWeek:async()=>{}},
    eventLedger:{ledger:()=>hasPlays?[{events:[],raw:{participants:participant?[participant]:[]}}]:[]},
    settingsOf:()=>({scoring:{}}),authoritativeGameScore:()=>({points:0,complete:false,hasEvidence:hasEvents}),
    change:async fn=>fn(league,[]),refreshEditorialRecaps(){}});
  vm.runInContext(server.slice(server.indexOf('let historyReconcileBusy=false;'),server.indexOf('const playerHistoryCache=')),ctx);
  await ctx.reconcileHistoricalMatchups();
  const before=structuredClone(league.weeklyLedger);
  await ctx.reconcileHistoricalMatchups();
  assert.deepEqual(league.weeklyLedger[15],before[15]);
  if(match.status==='final')assert.deepEqual(league.weeklyLedger,before);
  return {league,match,series:postseason.seriesScore(league,16,games(16)[0])};
}
test('a Saturday scratch can verify a zero and advance the two-week semifinal exactly once',async()=>{
  const {league,match,series}=await replay({participant:{athlete:{id:'other'}}});
  assert.equal(match.status,'final',match.warning);
  assert.equal(match.awayLineup[1].liveScoreStatus,'INACTIVE');
  assert.deepEqual([series.homeScore,series.awayScore],[208.02,257.46]);
  const advance=()=>postseason.advance(league,[],w=>league.postseasonNFLFinal[w]);
  assert.equal(advance(),true);
  assert.equal(advance(),false);
  assert.equal(league.frozenMatchupSchedule[17][0].away,'b');
});
test('missing play feed, box score participation, or contradictory scoring keep the result pending',async()=>{
  for(const opts of [{hasPlays:false},{hasStats:true},{hasEvents:true}]){
    const {match,league}=await replay(opts);
    assert.equal(match.status,'provisional');
    assert.equal(postseason.advance(league,[],()=>true),false);
    assert.equal(league.frozenMatchupSchedule[17],undefined);
  }
});
test('a play participant without a scoring event conflicts with a pregame OUT observation',async()=>{
  for(const participant of [{athlete:{id:123}},{athlete:{$ref:'https://example.org/athletes/123?lang=en'}},{athleteId:'123'}]){
    const {match}=await replay({participant});
    assert.equal(match.status,'provisional');
    assert.match(match.warning,/Running Back/);
  }
});

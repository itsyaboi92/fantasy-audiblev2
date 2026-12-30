'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const status=require('./historical-player-status');
const {lineupLockReason,eligibleIR,confirmedFreeAgent}=require('./roster-rules');
const {ledgerTotal}=require('./league-ledger');
const {TEAM_IDS}=require('./live-nfl');
const source=fs.readFileSync(__dirname+'/server.js','utf8');
const now=Date.now();
const ids=[...new Set(Object.values(TEAM_IDS))];
const games=Array.from({length:16},(_,i)=>({id:String(i),status:'upcoming',
  teams:ids.slice(i*2,i*2+2).map(id=>({id})),kickoff:new Date(now+3600000).toISOString()}));
const schedule={week:16,season:2026,games};
const state={week:16,scheduleSeason:2026};
const kicker={id:'espn-4574716',espnId:'4574716',nflTeamId:14,team:'14',pos:'K',points:0,owner:'a',slot:'K'};
const feed={id:'4574716',teamId:'0',injuryStatus:'ACTIVE'};
const observe=(p,teamId='0',at=now)=>status.observeRoster(p,{...feed,teamId},{...schedule,at});

test('a confirmed release permits a lineup change or drop, without unlocking stale or unknown players',()=>{
  const p={...kicker,nflGame:{status:'upcoming'}};
  observe(p);
  assert.equal(p.nflTeamId,0);
  assert.equal(p.nflFreeAgentWeek,16);
  assert.equal(lineupLockReason(state,p,schedule),null);
  assert.equal(confirmedFreeAgent(state,p,now+16*60000),false);
  assert.equal(confirmedFreeAgent({...state,week:17},p),false);
  assert.ok(lineupLockReason(state,{...p,nflTeamId:null,team:null},schedule));
  assert.ok(lineupLockReason(state,{...p,points:4},schedule));
  assert.ok(lineupLockReason(state,{...p,scoringMode:'later'},schedule));
  assert.ok(lineupLockReason(state,p,{...schedule,week:17}));
  const ctx=vm.createContext({confirmedFreeAgent,failure:(code,error)=>({code,error}),
    injurySwapRetired:()=>false,activeSwapMode:()=>false});
  vm.runInContext(source.slice(source.indexOf('function dropValidation('),source.indexOf('async function processWaivers(')),ctx);
  const drop=()=>ctx.dropValidation({...state,players:[p]},'a',p.id,new Map());
  assert.equal(drop(),p);
  ctx.injurySwapRetired=()=>true;
  assert.equal(drop().code,409);
  observe(p,'33');
  assert.equal(p.nflTeamId,33);
  assert.equal(p.nflFreeAgentWeek,undefined);
  assert.equal(confirmedFreeAgent(state,p),false);
  assert.match(lineupLockReason(state,p,{...schedule,games:games.map(g=>({...g,kickoff:new Date(now-60000).toISOString()}))}),/kickoff passed/);
});

test('game-day designation cannot be overwritten after kickoff or by another player',()=>{
  const p={...kicker};
  observe(p,'14');
  const before=structuredClone(p);
  observe(p,'0',now+3600001);
  status.observeRoster(p,{...feed,id:'222'},{...schedule,at:now});
  observe(p,null);
  assert.deepEqual(p,before);
  assert.equal(eligibleIR({injuryStatus:'INJURY_RESERVE'}),true);
});

const finalGame={id:'401873136',status:'final',teams:[{id:'14'},{id:'6'}],kickoff:'2026-12-20T21:25:00Z'};
const summaryFor=g=>({boxscore:{players:g.teams.map(team=>({team,statistics:[{athletes:[]}]}))}});
const receiver={id:'espn-4426515',espnId:'4426515',pos:'WR',nflTeamId:14,points:0,liveScoreStatus:'PLAY_FEED_UNAVAILABLE'};
test('archived evidence covers only its actual game and new pregame observations work for unrelated athletes',()=>{
  const reserve=(p,g=finalGame,summary=summaryFor(g))=>status.verifiedPregameAbsence(p,g,2026,15,'14',summary);
  assert.match(reserve(receiver).source,/2026-12-20T21:23:46/);
  const other={...receiver,id:'espn-999',espnId:'999'};
  assert.equal(reserve(other),null);
  assert.equal(reserve(receiver,{...finalGame,id:'another'}),null);
  const a={season:2026,week:15,teamId:'14',injuryStatus:'INJURED_RESERVE',observedAt:'2026-12-20T21:10Z'};
  const player={...other,weeklyAvailability:a};
  assert.ok(reserve(player));
  for(const change of [{season:2025},{week:16},{teamId:'6'},{injuryStatus:'ACTIVE'},
      {observedAt:'2026-12-20T21:26Z'},{observedAt:'2026-12-19T21:00Z'}])
    assert.equal(reserve({...player,weeklyAvailability:{...a,...change}}),null);
  assert.equal(reserve({...player,points:1}),null);
  assert.equal(reserve({...player,scoringMode:'handcuff'}),null);
  assert.equal(reserve(player,finalGame,{}),null);
});

async function replay({conflict=false,missing=false}={}){
  const match={id:'m',home:'a',away:'b',status:'provisional',
    homeLineup:[{...kicker,nflTeamId:0,team:'0'},{id:'a1',points:138.1,liveScoreStatus:'UPDATED'}],
    awayLineup:[{...receiver},{id:'b1',points:75.58,liveScoreStatus:'UPDATED'}]};
  const league={week:15,scheduleSeason:2026,players:[],weeklyLedger:{15:{matchups:{m:match}}},
    frozenMatchupSchedule:{15:[{id:'m'}]}};
  const otherIds=ids.filter(id=>!['14','6'].includes(id));
  const board=[finalGame,...Array.from({length:15},(_,i)=>({...finalGame,id:String(i),
    teams:otherIds.slice(2*i,2*i+2).map(id=>({id}))}))];
  if(missing)board.pop();
  const context=vm.createContext({console:{log(){},warn(){},error:err=>assert.fail(err)},
    process:{env:{}},pool:{},scoringSyncBusy:false,ledgerTotal,
    ensureDraft:()=>({status:'completed'}),snapshot:async()=>({state:league}),
    liveNFL:{TEAM_IDS,teamId:()=>null,loadWeek:async()=>board,verifyTeamBye:async()=>false,
      fetchGame:async id=>summaryFor(board.find(g=>g.id===id)),playerStats:()=>new Map()},
    historicalPlayerStatus:{...status,loadNFLAvailability:async()=>null},
    defenseStore:{ingest:async()=>{}},fantasyDST:{ingestWeek:async()=>{}},
    eventLedger:{ledger:()=>[{events:[]}]},settingsOf:()=>({scoring:{}}),
    authoritativeGameScore:()=>({points:0,complete:false,hasEvidence:conflict}),
    change:async fn=>fn(league,[]),refreshEditorialRecaps(){}});
  vm.runInContext(source.slice(source.indexOf('let historyReconcileBusy=false;'),source.indexOf('const playerHistoryCache=')),context);
  await context.reconcileHistoricalMatchups();
  return {match,league};
}

test('replaying a stalled semifinal verifies both zeroes and preserves the original scores',async()=>{
  const {match,league}=await replay();
  assert.equal(match.status,'final',match.warning);
  assert.equal(match.homeLineup[0].liveScoreStatus,'NO_NFL_TEAM');
  assert.equal(match.awayLineup[0].liveScoreStatus,'INACTIVE');
  assert.equal(match.awayLineup[0].weeklyInjuryStatus,'INJURY_RESERVE');
  assert.deepEqual([match.homeScore,match.awayScore],[138.1,75.58]);
  assert.equal(league.postseasonNFLFinal[15],true);
  assert.equal((await replay({conflict:true})).match.status,'provisional');
  assert.equal((await replay({missing:true})).match.status,'provisional');
});

test('the server and matchup screen recognize every ESPN club, including LAC and WSH',()=>{
  const ui=fs.readFileSync(__dirname+'/public/app.js','utf8');
  const local=vm.runInNewContext(ui.match(/const NFL_TEAM_IDS=[^;]+;/)[0]+'NFL_TEAM_IDS');
  assert.equal(ids.length,32);
  assert.equal(TEAM_IDS.LAC,'24');
  assert.equal(TEAM_IDS.WSH,'28');
  assert.deepEqual({...local},TEAM_IDS);
});

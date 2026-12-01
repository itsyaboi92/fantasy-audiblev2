'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const test=require('node:test');
const vm=require('node:vm');
const availability=require('./historical-player-status');
const {ledgerLineup,ledgerTotal,updateWeeklyLedger}=require('./league-ledger');

const article='<title>NFL Week 12 inactives: Sunday</title><h3>49ERS</h3><ul>'+
  '<li>QB Brock Purdy</li><li>QB Other Starter (emergency third QB)</li></ul>';
const report='<title>Official NFL Injury Report - Week 12 of the 2026 Season</title>'+
  '<div class="d3-o-section-sub-title"><span>49ers</span></div></div><div><table>'+
  '<tr><td><a>Brock Purdy</a></td><td>QB</td><td>Ankle</td><td>DNP</td><td>Out</td></tr>'+
  '<tr><td>Other Starter</td><td>QB</td><td>Ankle</td><td>DNP</td><td>Questionable</td></tr></table>';
const nflProof={
  sunday:availability.parseSundayInactives(article,12),sundayURL:'NFL Sunday inactives',
  out:availability.parseInjuryReport(report,2026,12),injuryURL:'NFL injury report'
};
const game={id:'g0',status:'final',kickoff:'2026-11-29T21:25:00Z',teams:[
  {id:'26',name:'Seahawks'},{id:'25',name:'49ers'}
]};
const player={name:'Brock Purdy',team:'25',athleteId:'4361741',game};

test('NFL availability is scoped to the player, club, week and final game',()=>{
  const proof=(p,t=nflProof)=>availability.verifiedGameAbsence(p,2026,12,t)?.source;
  assert.equal(proof(player),nflProof.sundayURL);
  assert.equal(proof({...player,game:{...game,kickoff:'2026-11-26T21:25:00Z'}}),nflProof.injuryURL);
  assert.equal(proof({...player,name:'Other Starter'}),undefined);
  assert.equal(proof({...player,team:'26'}),undefined);
  assert.equal(proof({...player,game:{...game,status:'playing'}}),undefined);
  assert.equal(availability.parseSundayInactives(article,13).size,0);
  assert.equal(availability.parseInjuryReport(report,2026,13).size,0);
});

const server=fs.readFileSync(__dirname+'/server.js','utf8');
const reconcile=server.slice(server.indexOf('let historyReconcileBusy=false;'),server.indexOf('const playerHistoryCache='));
const freeAgent={id:'espn-777',espnId:'777',name:'Free Agent',pos:'K',nflTeamId:0,points:0};
const inactive={id:'espn-4361741',espnId:'4361741',name:'Brock Purdy',pos:'QB',nflTeamId:25,points:0};

async function reconcileLineup(homeLineup,{played=false,incomplete=false,scoringEvidence=false,awayLineup=[]}={}){
  const match={id:'m',home:'home',away:'away',homeLineup,awayLineup,status:'provisional'};
  const state={scheduleSeason:2026,players:[],frozenMatchupSchedule:{12:[match]},weeklyLedger:{12:{matchups:{m:match}}}};
  const games=[game,...Array.from({length:9},(_,i)=>({...game,id:`g${i+1}`,
    teams:[{id:String(100+i*2),name:'A'},{id:String(101+i*2),name:'B'}]}))];
  const context=vm.createContext({
    console:{warn(){},error:err=>assert.fail(err),log(){}},
    process:{env:{}},pool:{},scoringSyncBusy:false,ledgerTotal,
    ensureDraft:()=>({status:'completed'}),snapshot:async()=>({state}),
    liveNFL:{TEAM_IDS:{},teamId:()=>null,loadWeek:async()=>games,
      fetchGame:async(id)=>{
        const match=games.find(g=>g.id===id);
        return {id,boxscore:{players:incomplete&&id==='g1'?[]:match.teams.map(team=>({team,statistics:[{}]}))}};
      },
      playerStats:summary=>played&&summary.id==='g0'?new Map([['777',{teamId:'25'}]]):new Map()
    },
    historicalPlayerStatus:{...availability,loadNFLAvailability:async()=>nflProof},
    defenseStore:{ingest:async()=>{}},fantasyDST:{ingestWeek:async()=>{}},
    eventLedger:{ledger:()=>[{events:[]}]},settingsOf:()=>({scoring:{}}),
    authoritativeGameScore:(_summary,p)=>p.espnId==='777'?{points:7,complete:true,hasEvidence:true}:
      {points:0,complete:false,hasEvidence:scoringEvidence},
    change:async update=>update(state)
  });
  vm.runInContext(reconcile,context);
  await context.reconcileHistoricalMatchups();
  return match;
}

test('frozen injury and free-agent zeroes finalize, and open slots require no evidence',async()=>{
  const match=await reconcileLineup([{...inactive},{...freeAgent}]);
  assert.equal(match.status,'final');
  assert.equal(match.homeLineup[0].liveScoreStatus,'INACTIVE');
  assert.equal(match.homeLineup[1].liveScoreStatus,'NO_NFL_TEAM');
  assert.equal(match.homeScore,0);
  assert.equal((await reconcileLineup([])).status,'final');
  assert.equal((await reconcileLineup([], {awayLineup:null})).status,'provisional');

  const state={players:[{...freeAgent,owner:'home',slot:'K'},{id:'open',owner:'away',slot:null}],
    frozenMatchupSchedule:{12:[{id:'m',home:'home',away:'away'}]}};
  assert.equal(ledgerLineup(state,'home',12)[0].nflTeamId,0);
  updateWeeklyLedger(state,[],12,[game],[]);
  assert.deepEqual(state.weeklyLedger[12].matchups.m.awayLineup,[]);
});

test('missing affiliation, missing game coverage or conflicting scoring evidence stays pending',async()=>{
  assert.equal((await reconcileLineup([{...freeAgent,nflTeamId:null}])).status,'provisional');
  assert.equal((await reconcileLineup([{...freeAgent}],{incomplete:true})).status,'provisional');
  assert.equal((await reconcileLineup([{...inactive}],{scoringEvidence:true})).status,'provisional');
  const signed=await reconcileLineup([{...freeAgent}],{played:true});
  assert.equal(signed.status,'final');
  assert.equal(signed.homeScore,7);
});

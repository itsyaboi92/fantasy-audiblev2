'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const vm=require('node:vm');
const app=require('node:fs').readFileSync(__dirname+'/public/app.js','utf8');
const kicker={id:'espn-4574716',espnId:'4574716',name:'Harrison Mevis',slot:'K',pos:'K',
  team:'0',nflTeamId:0,points:0,liveScoreStatus:'NO_NFL_TEAM',nflFreeAgent:true};
const back={id:'espn-2',espnId:'2',name:'Running Back',slot:'RB',pos:'RB',
  nflTeamId:21,points:7.6,liveScoreStatus:'UPDATED'};

function fixture(){
  const match={id:'m',home:'h',away:'a',status:'provisional',homeLineup:[kicker],awayLineup:[back]};
  const league={week:15,scheduleSeason:2026,nflDirectorySync:{season:2026,currentWeek:16},postseasonNFLFinal:{15:true},
    managers:[{id:'h',team:'Home'},{id:'a',team:'Away'}],
    matchupSchedule:{15:[match]},weeklyLedger:{15:{matchups:{m:match}}},
    players:[{...kicker,id:'espn-3',espnId:'3',name:'New signing',owner:'h',nflTeamId:14}]};
  const players={4574716:{teamId:'14'},2:{teamId:'6',injuryStatus:'IR'},3:{teamId:'14'}};
  const teams={14:{team:'LAR',opponent:'DAL',status:'upcoming'},21:{team:'PHI',opponent:'SEA',status:'final',homeAway:'home'}};
  const context=vm.createContext({league,players,teams,URLSearchParams,location:{search:''},
    document:{getElementById:id=>id==='fa31GameModal'?null:{},addEventListener(){}},
    window:{addEventListener(){}},localStorage:{getItem:()=>null},setInterval(){},clearTimeout(){}});
  vm.runInContext(app,context);
  vm.runInContext(`state=league;matchupWeek=15;
    nflPlayerMetaCache['2026:15']={data:{players}};
    nflMatchupCache['2026:15']={data:{teams}};`,context);
  return {context,league,match,players,teams};
}

test('a closed NFL week uses its frozen lineup while postseason advancement is pending',()=>{
  const {context,league,match}=fixture();
  const html=context.matchupView();
  assert.match(html,/Harrison Mevis[\s\S]*Free Agent \(NFL\)[\s\S]*0\.0/);
  assert.match(html,/Awaiting verification/);
  assert.match(html,/PHI vs SEA[\s\S]*7\.6/);
  assert.doesNotMatch(html,/NFL team unavailable|Bye \/ no game|New signing|% favored|>IR<|openMatchupGameStats\(&quot;4574716/);
  league.week=16;
  Object.assign(match,{status:'final',homeScore:0,awayScore:7.6});
  const final=context.matchupView();
  assert.match(final,/Final · 0\.0 – 7\.6/);
  assert.match(final,/Free Agent \(NFL\)/);
  assert.doesNotMatch(final,/Awaiting verification|>IR</);
});

test('active weeks still show live starters and frozen rows use only weekly designations',()=>{
  const {context,league}=fixture();
  league.postseasonNFLFinal[15]=false;
  assert.match(context.matchupView(),/New signing/);
  const cell=x=>context.matchupPlayerCell({...back,_frozenWeek:15,...x});
  assert.match(cell({weeklyInjuryStatus:'QUESTIONABLE'}),/>Q</);
  assert.doesNotMatch(cell({weeklyInjuryStatus:'QUESTIONABLE',weeklyAvailability:{week:14}}),/>Q</);
  assert.match(cell({points:0,inactiveVerified:true}),/Inactive for this game/);
  assert.match(cell({points:0,byeVerified:true}),/Bye week/);
  assert.doesNotMatch(cell({nflFreeAgent:true}),/Free Agent|>IR</);
  assert.match(cell({nflTeamId:14}),/7\.6/);
});

test('the editor distinguishes explicit zero from unknown team and a new signing',()=>{
  const {context,players}=fixture();
  const player={...kicker,liveScoreStatus:'UPCOMING',nflFreeAgent:false};
  delete players[4574716];
  for(const team of [0,'0']){
    const free={...player,team,nflTeamId:team,weeklyAvailability:{
      season:2026,week:15,teamId:'0',observedAt:new Date().toISOString()}};
    assert.equal(context.playerGameLocked(free),false);
    assert.equal(context.playerGameLocked({...free,weeklyAvailability:null}),true);
    assert.equal(context.playerGameLocked({...free,weeklyAvailability:{...free.weeklyAvailability,week:14}}),true);
    assert.equal(context.playerGameLocked({...free,weeklyAvailability:{...free.weeklyAvailability,
      observedAt:new Date(Date.now()-16*60000).toISOString()}}),true);
    assert.match(context.lineupChoiceLabel(free),/Free Agent/);
    assert.match(context.rosterMatchupDetails(free),/Free Agent/);
    assert.match(context.matchupPlayerCell(free),/Free Agent/);
  }
  const unknown={...player,team:null,nflTeamId:null};
  assert.equal(context.playerGameLocked(unknown),true);
  assert.match(context.matchupPlayerCell(unknown),/NFL team unavailable/);
  assert.doesNotMatch(context.matchupPlayerCell(unknown),/Free Agent|Bye/);
  assert.match(context.rosterMatchupDetails({...unknown,nflFreeAgentWeek:15}),/Free Agent/);
  assert.doesNotMatch(context.rosterMatchupDetails({...unknown,nflFreeAgentWeek:14}),/Free Agent/);
  players[4574716]={teamId:'21'};
  assert.match(context.matchupPlayerCell(player),/PHI vs SEA/);
  assert.doesNotMatch(context.lineupChoiceLabel(player),/Free Agent/);
});

test('a post-kickoff release cannot change the game, lock, or earned points',()=>{
  const {context,league,players,teams}=fixture();
  league.nflSync={week:15,games:[{status:'final',teams:[{id:'21'}]}]};
  teams[21].kickoff='2020-01-01T12:00:00Z';
  const player={...back,scoreWeek:15};
  players[2].teamId='0';
  assert.equal(context.playerGameLocked(player),true);
  assert.equal(context.matchupActualPoints(player,15),7.6);
  assert.match(context.matchupPlayerCell(player),/PHI vs SEA/);
});

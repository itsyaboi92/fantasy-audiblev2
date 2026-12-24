'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const postseason=require('./postseason');
const app=fs.readFileSync(__dirname+'/public/app.js','utf8');
const server=fs.readFileSync(__dirname+'/server.js','utf8');
function fixture(){
  const first={id:'post-15-consolation-semi-0',kind:'consolation-semi',home:'a',away:'b'};
  const second={...first,id:'post-16-consolation-semi-0'};
  const week=(f,h,a,status)=>({matchups:{[f.id]:{...f,homeScore:h,awayScore:a,status,homeLineup:[],awayLineup:[]}}});
  const qb=(id,team)=>({id,espnId:id,name:'Player '+id,owner:id,slot:'QB',pos:'QB',nflTeamId:team,scoreWeek:16,points:0,weeklyProjectedPoints:20});
  const state={week:16,managers:[{id:'a',team:'Alpha'},{id:'b',team:'Bravo'}],
    players:[qb('a',14),qb('b',24)],frozenMatchupSchedule:{15:[first],16:[second]},
    weeklyLedger:{15:week(first,138.1,75.58,'final'),16:week(second,0,0,'provisional')},
    postseason:{locked:true,format:postseason.SIX_TEAM_FORMAT,seeds:['a','b']},
    nflDirectorySync:{season:2026,currentWeek:16}};
  const teams={14:{team:'LAR',opponent:'SEA',status:'upcoming'},24:{team:'LAC',opponent:'KC',status:'upcoming'}};
  const context=vm.createContext({league:state,teams,URLSearchParams,location:{search:''},
    document:{getElementById:id=>id==='fa31GameModal'?null:{},addEventListener(){}},
    window:{addEventListener(){}},localStorage:{getItem:()=>null},setInterval(){},clearTimeout(){}});
  vm.runInContext(app,context);
  vm.runInContext(`state=league;matchupWeek=16;manager='a';
    nflPlayerMetaCache['2026:16']={data:{players:{a:{weeklyProjectedPoints:20},b:{weeklyProjectedPoints:20}}}};
    nflMatchupCache['2026:16']={data:{teams}};`,context);
  function view(){
    state.matchupSchedule=postseason.scoreboardSchedule(state);
    return context.matchupView();
  }
  return {view,state,context,teams,first:state.weeklyLedger[15].matchups[first.id],second:state.weeklyLedger[16].matchups[second.id]};
}
test('matchup and Home open on the carried score and add only projected remaining points',()=>{
  const {view,context}=fixture();
  const html=view();
  assert.match(html,/Two-week total[^]*fa-total">138\.10<[^]*fa-total">75\.58</);
  assert.match(html,/138\.10<[^]*Week 15<[^]*75\.58<[^]*0\.00<[^]*Week 16<[^]*0\.00</);
  assert.match(html,/Projected total <b>158\.1<[^]*95\.6</);
  assert.doesNotMatch(html,/50% favored/);
  assert.match(context.homeScoreCard('a'),/Your two-week score[^]*138\.10/);
  assert.match(context.homeScoreCard('b'),/75\.58/);
});
test('weekly player rows stay separate and the combined score survives refresh and finalization',()=>{
  const {view,context,teams,state,second}=fixture();
  second.homeScore=14.22;
  second.awayScore=6.55;
  teams[14].status=teams[24].status='final';
  state.players[0].points=14.22;state.players[1].points=6.55;
  const html=view();
  assert.equal(html,view());
  assert.match(html,/fa-total">152\.32<[^]*fa-total">82\.13</);
  assert.match(html,/Player a[^]*14\.2 <span/);
  assert.match(html,/Projected total <b>152\.3<[^]*82\.1</);
  second.status='final';state.week=17;
  const final=view();
  assert.match(final,/Final · Two-week total[^]*152\.32[^]*82\.13/);
  assert.doesNotMatch(final,/% favored|Projected total/);
  assert.equal(second.homeScore,14.22);
  vm.runInContext('matchupWeek=15',context);
  assert.match(view(),/138\.10[^]*75\.58[^]*Points carry into Week 16/);
});
test('a missing first result cannot be displayed as a tied series',()=>{
  const {view,first,context}=fixture();
  first.status='provisional';
  const html=view();
  assert.match(html,/awaiting verification/);
  assert.doesNotMatch(html,/% favored|fa-total">0|Projected total/);
  assert.match(context.homeScoreCard('b'),/Awaiting score verification/);
});
test('live state includes derived totals and the outlook uses the series leader',()=>{
  const {state,second}=fixture();
  second.awayScore=40;
  const ctx=vm.createContext({postseason,tradeCentral:{publicTrades:()=>[]},
    leagueStandings:()=>[],settingsOf:()=>({}),preferencesOf:()=>({}),EDITORIAL_LIMIT:48});
  vm.runInContext(server.slice(server.indexOf('function safeState('),server.indexOf('function pushState(')),ctx);
  const result=ctx.safeState(state,[],{manager:'a'});
  assert.equal(result.matchupSchedule[16][0].series.awayScore,115.58);
  assert.equal(result.weeklyLedger[16].matchups[second.id].awayScore,40);
  vm.runInContext(server.slice(server.indexOf('function editorialTeam('),server.indexOf('function easternEditorialNow(')),ctx);
  const preview=ctx.editorialEdition(state,'preview',16).lines.join(' ');
  assert.match(preview,/138\.10[^]*75\.58/);
  const outlook=ctx.editorialEdition(state,'outlook',16).lines.join(' ');
  assert.match(outlook,/Two-week total · Alpha 138\.10 – Bravo 115\.58/);
});

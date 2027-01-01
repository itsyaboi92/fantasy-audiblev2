'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const postseason=require('./postseason');
const {leagueStandings,updateWeeklyLedger}=require('./league-ledger');
const {matchupCommentary}=require('./audible-commentary');

const verified=()=>true;
const pairs=fixtures=>fixtures.map(({home,away})=>[home,away]);
function league(count){
 const managers=Array.from({length:count},(_,i)=>({id:String(i+1),team:'Team '+(i+1)}));
 const end=postseason.endWeek(count);
 const s={managers,players:[],frozenMatchupSchedule:{[end]:[{id:'regular',home:'1',away:'2'}]},weeklyLedger:{}};
 finish(s,end,()=>[100,50]);
 return {s,accounts:managers.map(({id})=>({manager:id}))};
}
function finish(s,week,points){
 const matches=s.frozenMatchupSchedule[week];
 s.weeklyLedger[week]={matchups:Object.fromEntries(matches.map((f,i)=>{
  const [homeScore,awayScore]=points(f,i);
  return [f.id,{...f,homeScore,awayScore,status:'final'}];
 }))};
}

for(let mask=0;mask<8;mask++){
 test('six-team bracket with opening outcomes '+mask.toString(2).padStart(3,'0'),()=>{
  let {s,accounts}=league(6);
  const standings=leagueStandings(s,accounts);
  const seeds=postseason.ranks(s,accounts);
  const opening=[[seeds[0],seeds[5]],[seeds[1],seeds[4]],[seeds[2],seeds[3]]];
  const order=ids=>ids.sort((a,b)=>seeds.indexOf(a)-seeds.indexOf(b));
  const championship=order(opening.map((pair,i)=>pair[(mask>>i)&1]));
  const consolation=order(opening.map((pair,i)=>pair[1-((mask>>i)&1)]));
  const advance=week=>{
   const before=structuredClone(s);
   assert.equal(postseason.advance(s,accounts,()=>false),false);
   assert.deepEqual(s,before);
   // Simulate a fresh state load between every scheduling transaction.
   s=JSON.parse(JSON.stringify(s));
   assert.equal(postseason.advance(s,accounts,w=>w===week),true);
   const advanced=structuredClone(s);
   assert.equal(postseason.advance(s,accounts,w=>w===week),false);
   assert.deepEqual(s,advanced);
   assert.deepEqual(leagueStandings(s,accounts),standings);
   assert.deepEqual(s.postseason.seeds,seeds);
  };
  assert.equal(postseason.start(s,accounts,()=>false),false);
  assert.equal(postseason.start(s,accounts,verified),true);
  assert.equal(postseason.start(s,accounts,verified),false);
  assert.deepEqual(pairs(s.frozenMatchupSchedule[14]),opening);
  finish(s,14,(_,i)=>mask===0&&i===0?[80,80]:((mask>>i)&1)?[80,90]:[90,80]);
  if(mask===0)assert.match(matchupCommentary(s,14)[0].line,/championship bracket.*consolation bracket.*higher seed/);
  advance(14);
  assert.equal(s.postseason.championshipBye,championship[0]);
  assert.equal(s.postseason.consolationBye,consolation[0]);
  const semis=[championship.slice(1),consolation.slice(1)];
  assert.deepEqual(pairs(s.frozenMatchupSchedule[15]),semis);
  finish(s,15,()=>[75.25,100.75]);
  advance(15);
  assert.deepEqual(pairs(s.frozenMatchupSchedule[16]),semis);
  finish(s,16,()=>[125.5,100]);
  assert.match(matchupCommentary(s,16)[0].line,/advanced to the championship.*200\.75–200\.75.*higher seed/);
  assert.match(matchupCommentary(s,16)[1].line,/advanced to the consolation final/);
  advance(16);
  const finals=[championship.slice(0,2),consolation.slice(0,2),[championship[2],consolation[2]]];
  assert.deepEqual(pairs(s.frozenMatchupSchedule[17]),finals);
  assert.equal(s.postseason.finals[2].kind,'crossover-final');
  assert.equal(new Set(finals.flat()).size,6);
  finish(s,17,()=>[100,75]);
  advance(17);
  assert.deepEqual(pairs(s.frozenMatchupSchedule[18]),finals);
  finish(s,18,()=>[75,110]);
  advance(18);
  assert.deepEqual(s.postseason.finalPlacements,[
   championship[1],championship[0],championship[2],
   consolation[1],consolation[0],consolation[2]
  ].map((manager,i)=>({place:i+1,manager})));
  assert.match(matchupCommentary(s,18)[1].line,/won the consolation final and finished fourth/);
  assert.match(matchupCommentary(s,18)[2].line,/won the crossover game/);
  assert.equal(s.postseason.crossoverWinner,consolation[2]);
  assert.equal(s.postseason.phase,'complete');
  assert.deepEqual(s.postseason.scheduledWeeks,[14,15,16,17,18]);
 });
}

test('legacy Week 14 schedule is replaced only when no matchup has been recorded',()=>{
 const {s,accounts}=league(6);
 s.frozenMatchupSchedule[14]=[{id:'legacy',home:'1',away:'2'}];
 const migrated=structuredClone(s);
 assert.equal(postseason.start(migrated,accounts,verified),true);
 assert.ok(migrated.frozenMatchupSchedule[14].every(f=>f.kind==='opening'));
 assert.deepEqual(migrated.weeklyLedger,s.weeklyLedger);
 updateWeeklyLedger(migrated,accounts,14,[{status:'final'}],[]);
 assert.deepEqual(Object.keys(migrated.weeklyLedger[14].matchups),
  migrated.frozenMatchupSchedule[14].map(f=>f.id));

 finish(s,14,()=>[85,100]);
 s.weeklyLedger[14].matchups.legacy.status='provisional';
 const original=structuredClone(s);
 assert.equal(postseason.start(s,accounts,verified),false);
 assert.deepEqual(s,original);
 s.weeklyLedger[14].matchups.legacy.status='final';
 assert.equal(postseason.start(s,accounts,verified),true);
 assert.equal(s.postseason.regularSeasonEnd,14);
 assert.equal(s.postseason.qualifiers,4);
 assert.deepEqual(s.weeklyLedger[14].matchups.legacy,{...original.weeklyLedger[14].matchups.legacy,status:'final'});

 const locked=structuredClone(s);
 assert.equal(postseason.start(s,accounts,verified),false);
 assert.deepEqual(s,locked);
});

test('an incomplete opening round and a recorded future fixture leave state intact',()=>{
 const {s,accounts}=league(6);
 postseason.start(s,accounts,verified);
 finish(s,14,()=>[100,75]);
 const opening=s.weeklyLedger[14].matchups['post-14-opening-0'];
 opening.status='provisional';
 assert.equal(postseason.advance(s,accounts,verified),false);
 opening.status='final';
 s.weeklyLedger[15]={matchups:{other:{status:'final'}}};
 const original=structuredClone(s);
 assert.equal(postseason.advance(s,accounts,verified),false);
 assert.deepEqual(s,original);
});

for(let count=7;count<=12;count++){
 test(count+'-team league retains its existing playoff opener',()=>{
  const {s,accounts}=league(count),seeds=postseason.ranks(s,accounts);
  assert.equal(postseason.start(s,accounts,verified),true);
  const wild=count>=9,week=wild?14:15,kind=wild?'wild':'semi';
  assert.equal(s.postseason.format,undefined);
  assert.equal(s.postseason.regularSeasonEnd,wild?13:14);
  assert.equal(s.postseason.qualifiers,wild?6:4);
  assert.deepEqual(pairs(s.frozenMatchupSchedule[week].filter(f=>f.kind===kind)),
   wild?[[seeds[2],seeds[5]],[seeds[3],seeds[4]]]:[[seeds[0],seeds[3]],[seeds[1],seeds[2]]]);
 });
}

test('six-team views show qualification, earned byes, both brackets and final placements',()=>{
 const fs=require('node:fs');
 const vm=require('node:vm');
 const app=fs.readFileSync(__dirname+'/public/app.js','utf8');
 const extract=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end));
 const {s,accounts}=league(6);
 s.frozenMatchupSchedule[14]=[{id:'legacy',home:'3',away:'5'}];
 const state={
  managers:s.managers.map(m=>({...m,claimed:true})),
  matchupSchedule:s.frozenMatchupSchedule,
  weeklyLedger:s.weeklyLedger,
  standings:leagueStandings(s,accounts),
  scheduleStartWeek:13
 };
 const context=vm.createContext({
  state,esc:String,fmt:n=>n.toFixed(2),m:id=>s.managers.find(m=>m.id===id),
  syncAutomaticMatchupWeek:()=>{},selectedMatchupWeek:()=>14,
  card:(heading,content)=>'<section><h2>'+heading+'</h2>'+content+'</section>'
 });
 vm.runInContext(extract('const postseasonFixtureLabels=','function chatComposerFocused()')+
  extract('function postseasonData()','function render()'),context);
 const run=code=>vm.runInContext(code,context);
 const projection=run('postseasonView()');
 assert.match(projection,/All six teams qualify/);
 assert.match(projection,/Championship bracket.*Consolation bracket/);
 assert.match(projection,/<svg class="fa-bracket-lines"/);
 assert.match(projection,/fa-bracket-upper-final[^]*Championship bye[^]*Semifinal winner/);
 assert.equal(run("postseasonData().status.join(',')"),Array(6).fill('Clinched').join(','));
 const matchupHtml=run('matchupView()');
 const openingGames=run('sixTeamOpeningGames(postseasonData())');
 assert.match(matchupHtml,/Projected opening round.*Week 13 scoring is verified/);
 assert.ok(matchupHtml.includes(openingGames));
 assert.match(projection,/Opening matchup 1[^]*Team 1[^]*Team 6/);
 assert.doesNotMatch(matchupHtml,/fa-match-strip|fa-total/);
 postseason.start(s,accounts,verified);
 state.postseason=s.postseason;
 finish(s,14,()=>[100,75]);
 postseason.advance(s,accounts,verified);
 for(const week of [15,16]){
  assert.match(run('postseasonBye('+week+',state.postseason.championshipBye)'),/Championship bye/);
  assert.match(run('postseasonBye('+week+',state.postseason.consolationBye)'),/Consolation bye/);
 }
 assert.equal(run('postseasonBye(17,state.postseason.championshipBye)'), '');
 let html=run('postseasonView()');
 assert.match(html,/id="fa-bracket-upper-pool"[^]*Team 1[^]*Final bye/);
 assert.match(html,/id="fa-bracket-lower-pool"[^]*Team 4[^]*Final bye/);
 assert.match(html,/id="fa-bracket-upper-final"[^]*Team 1[^]*Semifinal winner/);
 assert.match(html,/openBracketMatchup\(15,0\)/);
 const original=JSON.stringify(state);
 run('postseasonView()');
 assert.equal(JSON.stringify(state),original,'read-only display');
 finish(s,15,()=>[100.25,75.5]);
 postseason.advance(s,accounts,verified);
 html=run('postseasonView()');
 assert.match(html,/100\.25[^]*75\.5[^]*Leg 1 of 2 final/);
 assert.match(html,/openBracketMatchup\(16,0\)/);
 finish(s,16,()=>[75.5,100.25]);
 const provisional=s.weeklyLedger[16].matchups['post-16-championship-semi-0'];
 provisional.status='provisional';
 assert.match(run('postseasonView()'),/175\.75[^]*Provisional/);
 assert.equal(postseason.advance(s,accounts,verified),false);
 assert.match(run('postseasonView()'),/id="fa-bracket-upper-final"[^]*Team 1[^]*Semifinal winner/);
 provisional.status='final';
 postseason.advance(s,accounts,verified);
 assert.match(run('postseasonView()'),/Final · Higher seed advances/);
 assert.match(run('postseasonView()'),/id="fa-bracket-crossover-final"[^]*?openBracketMatchup\(17,2\)[^]*?Crossover game[^]*?Team 3[^]*?Team 6/);
 for(const week of [17,18]){
  finish(s,week,()=>[100,75]);
  postseason.advance(s,accounts,verified);
 }
 html=run('postseasonView()');
 assert.match(html,/Official Bracket[^]*Championship semifinal[^]*Consolation semifinal[^]*Final placements/);
 assert.match(html,/200\.0[^]*150\.0/);
 assert.match(html,/openBracketMatchup\(18,1\)/);
 assert.match(html,/openBracketMatchup\(18,2\)/);
 for(const {place,manager} of s.postseason.finalPlacements){
  assert.ok(html.includes('<span>'+place+'</span><b>Team '+manager+'</b>'));
 }
});

for(let count=7;count<=12;count++){
 test(count+'-team consolation bracket follows the new schedule through Week 18',()=>{
  let {s,accounts}=league(count);
  const seeds=postseason.ranks(s,accounts);
  const standings=leagueStandings(s,accounts);
  const fixtures=(week,kind)=>s.frozenMatchupSchedule[week].filter(f=>f.kind===kind);
  const advance=week=>{
   s=JSON.parse(JSON.stringify(s));
   assert.equal(postseason.advance(s,accounts,w=>w===week),true);
   const after=structuredClone(s);
   assert.equal(postseason.advance(s,accounts,w=>w===week),false);
   assert.deepEqual(s,after);
   assert.deepEqual(leagueStandings(s,accounts),standings);
  };
  assert.equal(postseason.start(s,accounts,verified),true);
  if(count>=9){
   const week14=fixtures(14,'consolation');
   assert.deepEqual(pairs(week14),{
    9:[[seeds[7],seeds[8]]],10:[[seeds[6],seeds[9]],[seeds[7],seeds[8]]],
    11:[[seeds[9],seeds[10]]],12:[[seeds[8],seeds[11]],[seeds[9],seeds[10]]]
   }[count]);
   finish(s,14,f=>f.kind==='wild'?[75,100]:[100,75]);
   advance(14);
  }
  const semifinalsOrPlayIns=fixtures(15,count<=10?'consolation-semi':'consolation');
  if(count>=11){
   assert.deepEqual(s.postseason.consolationByes[15],[seeds[2],seeds[3]]);
   const survivors=seeds.slice(6,10);
   assert.deepEqual(pairs(semifinalsOrPlayIns),[[survivors[0],survivors[3]],[survivors[1],survivors[2]]]);
  }
  for(const bye of s.postseason.consolationByes[15]){
   assert.ok(s.frozenMatchupSchedule[15].every(f=>f.home!==bye&&f.away!==bye));
  }
  finish(s,15,f=>f.kind==='consolation-semi'?[75,100]:[100,75]);
  advance(15);
  const semifinals=fixtures(16,count<=10?'consolation-semi':'consolation');
  if(count<=10){
   assert.deepEqual(pairs(semifinals),pairs(semifinalsOrPlayIns));
   assert.deepEqual(s.postseason.consolationByes[16],s.postseason.consolationByes[15]);
   assert.equal(s.postseason.consolationEliminated.length,count>=9?(count-8):0);
  }else{
   assert.deepEqual(pairs(semifinals),[[seeds[2],seeds[7]],[seeds[3],seeds[6]]]);
   assert.deepEqual(s.postseason.consolationByes[16],[]);
  }
  finish(s,16,()=>[125,100]);
  advance(16);
  const [final]=fixtures(17,'consolation-final');
  assert.ok(final);
  if(count<=10){
   const semifinalWinners=semifinals.map(f=>f.home);
   assert.ok(semifinalWinners.every(id=>[final.home,final.away].includes(id)));
  }
  finish(s,17,()=>[100,75]);
  advance(17);
  assert.equal(s.postseason.consolationChampion,null);
  assert.deepEqual(pairs(fixtures(18,'consolation-final')),[[final.home,final.away]]);
  finish(s,18,()=>count%2?[75,110]:[75,100]);
  advance(18);
  assert.equal(s.postseason.phase,'complete');
  assert.equal(s.postseason.consolationChampion,count%2?final.away:final.home);
  assert.match(matchupCommentary(s,18).find(m=>m.line.includes('won the consolation title')).line,/aggregate score/);
 });
}

test('an in-progress legacy bracket retains single-week consolation',()=>{
 const {s,accounts}=league(8);
 postseason.start(s,accounts,verified);
 delete s.postseason.consolationAggregate;
 delete s.postseason.consolationByes;
 for(const f of s.frozenMatchupSchedule[15]){
  if(f.kind==='consolation-semi'){
   f.kind='consolation';
   f.id=f.id.replace('consolation-semi','consolation');
  }
 }
 for(const week of [15,16]){
  finish(s,week,()=>[100,75]);
  assert.equal(postseason.advance(s,accounts,w=>w===week),true);
 }
 assert.ok(s.postseason.consolationChampion);
 assert.ok(s.frozenMatchupSchedule[17].every(f=>!f.kind.startsWith('consolation')));
});

function twoFinalLeague(){
 const {s,accounts}=league(6);
 postseason.start(s,accounts,verified);
 for(const week of [14,15,16]){
  // The lower semifinal's Week 16 winner loses on aggregate.
  finish(s,week,(_,i)=>week===14?[90,80]:week===15?
   (i?[138.1,75.58]:[119.38,145.98]):(i?[58.8,70.62]:[88.64,111.48]));
  postseason.advance(s,accounts,verified);
 }
 const p=s.postseason;
 p.finals=p.finals.slice(0,2);
 s.frozenMatchupSchedule[17]=structuredClone(p.finals);
 s.week=17;
 s.scheduleSeason=2026;
 s.postseasonNFLFinal={15:true,16:true,17:false};
 s.editorial=[{id:'preview-17',lines:['Title game','Consolation game']}];
 s.players=s.managers.map(({id},i)=>({id:'p'+id,owner:id,scoreWeek:17,slot:'FLEX',pos:'WR',
  points:id===p.sixthPlace?23.9:id===p.thirdPlace?0:i+1,liveScoreStatus:'UPDATED'}));
 updateWeeklyLedger(s,accounts,17,[{status:'upcoming'}],[]);
 return {s,accounts};
}

test('live scoring adds the missing semifinal losers once and keeps existing scores and lineups',async()=>{
 const {s,accounts}=twoFinalLeague();
 const prior=structuredClone(s),audits=[];
 const fs=require('node:fs'),vm=require('node:vm');
 const source=fs.readFileSync(__dirname+'/server.js','utf8');
 const ctx=vm.createContext({
  process:{env:{}},console:{error:message=>assert.fail(message),warn:message=>assert.fail(message)},
  postseason,updateWeeklyLedger,ensureDraft:()=>({status:'completed'}),snapshot:async()=>({state:s}),
  change:async fn=>fn(s,accounts),audit:(_,event)=>audits.push(event),
  editorialTeam:(state,id)=>state.managers.find(m=>m.id===id).team,
  currentNFLCalendar:async()=>({season:2026,week:17}),
  liveNFL:{loadWeek:async()=>[{status:'upcoming',teams:[]}],teamId:()=>null},
  fantasyDST:{ingestWeek:async()=>({})},pool:{},defenseStore:{},
  mapBounded:async()=>[],expireOldInjuryState(){},refreshEditorialRecaps(){}
 });
 vm.runInContext(source.slice(source.indexOf('let scoringSyncBusy=false;'),source.indexOf('let historyReconcileBusy=false;')),ctx);
 await ctx.syncNFLScoring();
 await ctx.syncNFLScoring();
 const games=s.frozenMatchupSchedule[17];
 assert.equal(s.nflSync.season,2026);
 assert.equal(games.length,3);
 assert.deepEqual(games,s.postseason.finals);
 assert.deepEqual(games.slice(0,2),prior.postseason.finals);
 const cross=games[2],semis=s.postseason.semifinals;
 assert.deepEqual([cross.home,cross.away],[semis[0].home,semis[1].away]);
 assert.equal(cross.kind,'crossover-final');
 assert.equal(s.editorial[0].lines.length,3);
 assert.deepEqual(audits,['POSTSEASON_UPDATED']);
 assert.deepEqual(s.players,prior.players);
 for(const week of [14,15,16])assert.deepEqual(s.weeklyLedger[week],prior.weeklyLedger[week]);
 for(const f of prior.postseason.finals){
  const copy=structuredClone(s.weeklyLedger[17].matchups[f.id]);
  const old=prior.weeklyLedger[17].matchups[f.id];
  assert.deepEqual({...copy,updatedAt:old.updatedAt},old);
 }
 const score=postseason.seriesScore(s,17,cross);
 assert.deepEqual([score.homeScore,score.awayScore],[0,23.9]);
 for(const f of games.slice(0,2))s.weeklyLedger[17].matchups[f.id].status='final';
 assert.equal(postseason.advance(s,accounts,verified),false);
 s.weeklyLedger[17].matchups[cross.id].status='final';
 assert.equal(postseason.advance(s,accounts,verified),true);
 const next=postseason.scoreboardSchedule(s)[18][2];
 assert.deepEqual([next.home,next.away,next.series.homePrior,next.series.awayPrior],[cross.home,cross.away,0,23.9]);
});

test('a crossover repair skips closed, incomplete or inconsistent schedules',()=>{
 for(const change of [
  s=>s.week=18,s=>s.postseason.phase='complete',s=>s.postseasonNFLFinal[17]=true,
  s=>s.postseasonNFLFinal[15]=false,s=>s.postseason.sixthPlace=s.postseason.thirdPlace,
  s=>s.frozenMatchupSchedule[17][1].home=s.postseason.thirdPlace,
  s=>s.frozenMatchupSchedule[18]=[{}],
  s=>s.weeklyLedger[16].matchups[s.frozenMatchupSchedule[16][0].id].status='provisional',
  s=>s.weeklyLedger[15].matchups[s.frozenMatchupSchedule[15][0].id].homeScore=300,
  s=>s.weeklyLedger[17].matchups[s.postseason.finals[0].id].status='final',
  s=>s.weeklyLedger[17].matchups.extra={status:'provisional'}
 ]){
  const {s}=twoFinalLeague();
  change(s);
  const original=structuredClone(s);
  assert.equal(postseason.restoreSixTeamCrossover(s),false);
  assert.deepEqual(s,original);
 }
});

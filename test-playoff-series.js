'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const {seriesScore,scoreboardSchedule}=require('./postseason');

function league(kind='consolation-semi',week=15){
 const first={id:'leg-a',kind,home:'a',away:'b'};
 const second={...first,id:'leg-b'};
 const s={frozenMatchupSchedule:{[week]:[first],[week+1]:[second]},weeklyLedger:{}};
 const record=(w,fixture,homeScore,awayScore,status)=>{
   const {id,home,away}=fixture;
   s.weeklyLedger[w]={week:w,matchups:{[id]:{id,home,away,homeScore,awayScore,status}}};
 };
 record(week,first,138.12,75.64,'final');
 record(week+1,second,-1.32,65.01,'provisional');
 return {s,first,second,a:s.weeklyLedger[week].matchups[first.id],b:s.weeklyLedger[week+1].matchups[second.id]};
}

for(const [week,kinds] of [[15,['semi','championship-semi','consolation-semi']],
                          [17,['final','third','championship-final','consolation-final','crossover-final']]]){
 for(const kind of kinds)test(kind+' displays weekly scores and cumulative hundredths',()=>{
   const {s,first,second,b}=league(kind,week);
   assert.deepEqual(seriesScore(s,week,first),{firstWeek:week,leg:1,homePrior:0,awayPrior:0,
     homeWeek:138.12,awayWeek:75.64,homeScore:138.12,awayScore:75.64,status:'final'});
   assert.deepEqual(seriesScore(s,week+1,second),{firstWeek:week,leg:2,homePrior:138.12,awayPrior:75.64,
     homeWeek:-1.32,awayWeek:65.01,homeScore:136.8,awayScore:140.65,status:'provisional'});
   b.status='final';
   assert.equal(seriesScore(s,week+1,second).status,'final');
 });
}
test('reversed legs transfer each score to its manager before the next kickoff',()=>{
 const {s,first,second,a}=league();
 for(const f of [first,a])Object.assign(f,{home:'b',away:'a'});
 const live=seriesScore(s,16,second);
 assert.equal(live.homeScore,74.32);
 assert.equal(live.awayScore,203.13);
 delete s.weeklyLedger[16];
 assert.deepEqual(seriesScore(s,16,second),{firstWeek:15,leg:2,homePrior:75.64,awayPrior:138.12,
   homeWeek:0,awayWeek:0,homeScore:75.64,awayScore:138.12,status:'provisional'});
});
test('an unverified, absent, ambiguous or conflicting first leg never supplies points',()=>{
 for(const corrupt of [
   ({s})=>delete s.weeklyLedger[15],({s})=>delete s.frozenMatchupSchedule[15],
   ({s,first})=>s.frozenMatchupSchedule[15].push({...first,id:'other'}),
   ({first})=>first.kind='championship-semi',({first})=>first.away='different',
   ({a})=>a.status='provisional',({a})=>a.homeScore=null,({a})=>a.awayScore=NaN,
   ({a})=>a.home='different',({a})=>a.id='other'
 ]){
   const setup=league();corrupt(setup);
   const v=seriesScore(setup.s,16,setup.second);
   assert.equal(v.status,'pending');
   assert.equal(v.homeWeek,-1.32);
   assert.deepEqual([v.homePrior,v.awayPrior,v.homeScore,v.awayScore],[null,null,null,null]);
 }
});
test('invalid current results never override verified carry or manufacture totals',()=>{
 for(const corrupt of [
   ({b})=>b.homeScore='15',({b})=>b.awayScore=Infinity,({b})=>b.status='unknown',
   ({b})=>b.home='other',({b})=>b.kind='placement',({s})=>s.weeklyLedger[16].week=15,
   ({s})=>s.weeklyLedger[16].matchups={unrelated:{}},({s})=>s.weeklyLedger[16].matchups=[]
 ]){
   const setup=league();corrupt(setup);
   const v=seriesScore(setup.s,16,setup.second);
   assert.deepEqual([v.status,v.homePrior,v.homeWeek,v.homeScore,v.awayScore],['pending',138.12,null,null,null]);
 }
});
test('single-week fixtures never inherit points and repeated reads leave the schedule and ledger unchanged',()=>{
 const {s,second}=league();
 for(const kind of [undefined,'opening','wild','placement','consolation','final','third']){
   const game={...second,id:'single-'+kind,kind};
   s.frozenMatchupSchedule[16].push(game);
   assert.equal(seriesScore(s,16,game),null);
 }
 const initial=structuredClone(s);
 const view=scoreboardSchedule(s);
 assert.equal(view[16][0].series.homeScore,136.8);
 assert.ok(view[16].slice(1).every(f=>!('series' in f)));
 assert.deepEqual(scoreboardSchedule(s),view);
 view[16][0].series.homeScore=99;
 view[16][0].home='other';
 assert.deepEqual(s,initial);
 assert.deepEqual(scoreboardSchedule({}),{});
});

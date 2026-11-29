'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {ledger,playerLedger,teamLedger} = require('./event-ledger');
const {playerStats} = require('./live-nfl');
const defenseStore = require('./defense-store');
const incident = require('./fixtures/espn-401873080-blocked-punt.json');
const rules = {
 passing:{touchdowns:6,touchdowns40:1,interceptions:-2,twoPoint:2},
 rushing:{yards:.1,touchdowns:6,touchdowns40:1,twoPoint:2,yards100to199:1},
 receiving:{yards:.1,receptions:1,touchdowns:6,touchdowns40:1,twoPoint:2},
 kicking:{patMade:1,patMissed:-3,fg0to39:3,fg40to49:4,fgMiss0to39:-1},
 miscellaneous:{blockedKickReturnTD:6,kickoffReturnTD:6,puntReturnTD:6,interceptionReturnTD:6,fumbleRecoveryTD:6,twoPointReturn:2,onePointSafety:1},
 defense:{blockedKick:2,blockedKickReturnTD:6,puntReturnTD:6,kickoffReturnTD:6,interceptionTD:6,interception:2,fumbleReturnTD:6,twoPointReturn:2,onePointSafety:1,safety:2}
};
const game = {teams:[{id:'21',score:39},{id:'6',score:38}],status:'final',id:'401873080'};
const athlete = (id,name,teamId='21') => ({id,name,teamId});
const row = (athlete,stats=[]) => ({athlete:{id:athlete.id,displayName:athlete.name},stats});
const part = (athlete,role) => ({athlete:{id:athlete.id},type:role,team:{id:athlete.teamId}});
function summary(plays, players, official = []) {
 return {plays,boxscore:{
  teams:game.teams.map(team=>({team,statistics:[]})),
  players:game.teams.map(team=>({team,statistics:[
   {name:'roster',athletes:players.filter(p=>p.teamId===team.id).map(p=>row(p))},
   ...official.filter(g=>g.teamId===team.id)
  ]}))
 }};
}
function play(id,type,text,{from='6',to='21',scoring=true,participants}={}) {
 return {id,type:{text:type},text,scoringPlay:scoring,start:{team:{id:from}},end:{team:{id:to}},participants};
}
const score = (s,p) => playerLedger(s,p,rules);
const jack = athlete('100','Jack Smith');
const john = athlete('101','John Smith');
const nick = athlete('102','Nick Smith','6');
const qb = athlete('103','James Johnson','6');
const blocker = athlete('104','Ty Blocker');
const kickoff = athlete('105','Carl Runner');
const punt = athlete('106','Ryan Receiver');
const kicker = athlete('107','Matt Kicker','6');

test('Thanksgiving payload awards Javonte Williams 34.3 and the blocked punt TD to Kenny Moore II',()=>{
 const players=playerStats(incident);
 const javonte=score(incident,players.get('4361579'));
 assert.equal(javonte.points,34.3);
 assert.equal(javonte.breakdown.reduce((sum,x)=>sum+x.points,0),34.3);
 assert.equal(javonte.counts.blockedKickReturnTD,undefined);
 assert.equal(score(incident,players.get('4040982')).points,0);
 assert.equal(score(incident,players.get('4569586')).points,0);
 assert.equal(score(incident,players.get('4218312')).counts.blockedKickReturnTD,1);
 assert.equal(score(incident,players.get('3050478')).counts.blockedKickReturnTD,undefined);
 assert.equal(ledger(incident).length,1);
});
test('Core API athlete references identify the scorer among blocker, punter and PAT kicker',()=>{
 const data=structuredClone(incident);
 data.drives.previous[0].plays[0].participants=data.coreParticipants;
 assert.equal(score(data,playerStats(data).get('4218312')).points,6);
 assert.equal(score(data,playerStats(data).get('4569586')).points,0);
});
test('Same-team and opposing surnames do not inherit TDs or takedown credit',()=>{
 const data=summary([play('1','Punt Return Touchdown','Jack Smith 62 Yd Punt Return, TOUCHDOWN (Nick Smith). John Smith was injured.')],[jack,john,nick]);
 assert.equal(score(data,jack).points,6);
 assert.equal(score(data,john).points,0);
 assert.equal(score(data,nick).points,0);
});
test('Ambiguous initials remain unresolved unless a role-specific athlete ID disambiguates',()=>{
 const text='J.Smith for 60 yards, TOUCHDOWN.';
 const missing=summary([play('1','Punt Return Touchdown',text)],[jack,john,nick]);
 assert.equal(score(missing,jack).points,0);
 assert.equal(score(missing,john).points,0);
 assert.ok(ledger(missing)[0].unresolved.some(e=>e.kind==='puntReturnTD'));
 const identified=summary([play('1','Punt Return Touchdown',text,{participants:[part(jack,'returner'),part(john,'tackler'),part(nick,'punter')]})],[jack,john,nick]);
 assert.equal(score(identified,jack).points,6);
 assert.equal(score(identified,john).points,0);
});
test('A matching role cannot override verified scoring-team ownership',()=>{
 const data=summary([play('1','Punt Return Touchdown','J.Smith for 60 yards, TOUCHDOWN.',{participants:[part(nick,'scorer'),part(john,'tackler')]})],[john,nick]);
 assert.equal(score(data,john).points,0);
 assert.equal(score(data,nick).points,0);
});
test('A running back and wide receiver earn legitimate kickoff and punt return TDs without participant IDs',()=>{
 const data=summary([
  play('1','Kickoff Return Touchdown','C.Runner for 98 yards, TOUCHDOWN.'),
  play('2','Punt Return Touchdown','R.Receiver for 73 yards, TOUCHDOWN.')
 ],[kickoff,punt]);
 assert.equal(score(data,kickoff).counts.kickoffReturnTD,1);
 assert.equal(score(data,punt).counts.puntReturnTD,1);
});
test('Blocked kick TD scores separately from the block for D/ST and from the missed kick for the kicker',()=>{
 const p=play('1','Blocked Field Goal Touchdown','M.Kicker 38 yard field goal is BLOCKED by T.Blocker. J.Smith for 66 yards, TOUCHDOWN.',{participants:[part(kicker,'kicker'),part(blocker,'blocker'),part(jack,'scorer')]});
 const data=summary([p,p],[jack,blocker,kicker]);
 assert.equal(score(data,jack).points,6);
 assert.equal(score(data,blocker).points,0);
 assert.equal(score(data,kicker).points,-1);
 assert.equal(teamLedger(data,'21','6',rules,game).points,8);
 assert.equal(teamLedger(data,'6','21',rules,game).points,0);
 for(const observation of defenseStore.observations(data,game).filter(o=>o.field.startsWith('blocked'))){
  assert.equal(observation.team,'21');
  assert.equal(observation.value,1);
 }
});
test('Interception TD credits the defender and the interception penalty stays with the passer',()=>{
 const data=summary([play('1','Interception Return Touchdown','J.Johnson pass intended for N.Smith INTERCEPTED by J.Smith at DAL 40. J.Smith for 40 yards, TOUCHDOWN.',{participants:[part(qb,'passer'),part(jack,'interceptor'),part(nick,'target')]})],[qb,jack,nick]);
 assert.equal(score(data,qb).points,-2);
 assert.equal(score(data,jack).points,6);
 assert.equal(score(data,nick).points,0);
 assert.equal(teamLedger(data,'21','6',rules,game).points,8);
});
test('Fumble recovery TD goes to the recoverer, independent of the fumbler',()=>{
 const data=summary([play('1','Fumble Return Touchdown','J.Johnson FUMBLES, RECOVERED by PHI-J.Smith at DAL 12. J.Smith for 12 yards, TOUCHDOWN.',{participants:[part(qb,'fumbler'),part(jack,'recoverer')]})],[qb,jack]);
 assert.equal(score(data,jack).points,6);
 assert.equal(score(data,qb).points,0);
});
test('Official return counts replace events and missing cells preserve verified live awards',()=>{
 const p=play('1','Kickoff Return Touchdown','C.Runner for 98 yards, TOUCHDOWN.');
 const withBox = count => summary([p,p],[kickoff],[{name:'kickReturns',labels:['TD'],teamId:'21',athletes:[row(kickoff,[count])]}]);
 const live=withBox(undefined),final=withBox('1'),corrected=withBox('0'),boxOnly=withBox('2');
 assert.equal(score(live,kickoff).points,6);
 assert.equal(score(final,kickoff).points,6);
 assert.equal(score(corrected,kickoff).points,0);
 assert.equal(score(boxOnly,kickoff).points,12);
 assert.equal(score(live,kickoff).points,6);
});
test('Pass, run and PAT credit use separate roles and verify 40-yard bonuses',()=>{
 const data=summary([
  play('1','Passing Touchdown','J.Johnson pass to N.Smith for 42 yards, TOUCHDOWN. M.Kicker extra point is GOOD.',{to:'6'}),
  play('2','Rushing Touchdown','J.Johnson up the middle for 40 yards, TOUCHDOWN.',{to:'6'})
 ],[qb,nick,kicker,jack]);
 assert.equal(score(data,qb).counts.passTD40,1);
 assert.equal(score(data,qb).counts.rushTD40,1);
 assert.equal(score(data,nick).counts.recTD40,1);
 assert.equal(score(data,nick).counts.passTD,undefined);
 assert.equal(score(data,kicker).points,1);
 assert.equal(score(data,jack).points,0);
});
test('A nullified field goal, PAT and long TD do not survive a penalty or a conflicting aggregate',()=>{
 const data=summary([
  play('1','Penalty','M.Kicker 45 yard field goal is GOOD, NULLIFIED by Penalty - No Play.'),
  play('2','Rushing Touchdown','J.Johnson for 80 yards, TOUCHDOWN. M.Kicker extra point is GOOD.',{to:'6',participants:[part(qb,'rusher'),part(kicker,'patScorer')]})
 ],[qb,kicker],[
  {name:'rushing',labels:['TD'],teamId:'6',athletes:[row(qb,['0'])]},
  {name:'kicking',labels:['XP'],teamId:'6',athletes:[row(kicker,['0/0'])]}
 ]);
 assert.equal(score(data,qb).counts.rushTD40,undefined);
 assert.equal(score(data,kicker).points,0);
});
test('Defensive return, safety and one-point safety use distinct team scoring categories',()=>{
 const plays=[
  play('1','Two-Point Defensive Return','J.Smith returns interception for a touchdown.',{participants:[part(jack,'returner')]}),
  play('2','Safety','J.Johnson sacked in End Zone for -6 yards, SAFETY (T.Blocker).'),
  {...play('3','One-Point Safety','Jack Smith one-point safety.'),scoringTeamId:'21'}
 ];
 const data=summary(plays,[qb,jack,blocker]);
 assert.equal(score(data,jack).counts.twoPointReturn,1);
 assert.equal(teamLedger(data,'21','6',rules,game).points,5);
 assert.equal(teamLedger(data,'6','21',rules,game).points,0);
});
test('A reversed interception is neither an interception nor a defensive TD',()=>{
 const p=play('1','Pass Incompletion','J.Johnson pass INTERCEPTED by J.Smith at DAL 30. J.Smith for 30 yards, TOUCHDOWN. The Replay Official reviewed the interception ruling, and the play was REVERSED. J.Johnson pass incomplete.',{scoring:false});
 const data=summary([p],[qb,jack]);
 assert.equal(score(data,qb).points,0);
 assert.equal(score(data,jack).points,0);
 assert.equal(teamLedger(data,'21','6',rules,game).points,0);
});
test('An offensive recovery TD gives individual credit without a D/ST return TD',()=>{
 const p=play('1','Fumble Recovery Touchdown','N.Smith FUMBLES, RECOVERED by DAL-J.Johnson in end zone, TOUCHDOWN.',{from:'6',to:'6'});
 const data=summary([p],[qb,nick]);
 assert.equal(score(data,qb).points,6);
 assert.equal(teamLedger(data,'6','21',rules,game).points,0);
});
test('Explicit unavailable Fantasy forced-fumble values cannot become verified zero',()=>{
 const {parse}=require('./fantasy-dst-actual');
 const payload=[{defaultPositionId:16,proTeamId:21,stats:[{seasonId:2026,scoringPeriodId:12,statSourceId:0,statSplitTypeId:1,stats:{106:null}}]}];
 assert.equal(parse(payload,2026,12).get('21').conflict,true);
});
test('A final D/ST read does not keep an unconfirmed live play award',async()=>{
 const pool={query:async()=>({rows:[{stat:'blockedKickReturnTD',value:1,source:'ESPN team-attributed play',verified:true,game_final:false}]})};
 const live=await defenseStore.get(pool,2026,{...game,status:'playing'},'21',rules);
 const final=await defenseStore.get(pool,2026,game,'21',rules);
 assert.equal(live.points,6);
 assert.equal(final.points,0);
 assert.equal(final.verification.blockedKickReturnTD.present,false);
});

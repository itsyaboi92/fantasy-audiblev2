'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {repairHistoricalScores,scoringFingerprint} = require('./score-repair');

const scoring = {rushing:{touchdowns:6}};
const initial = {
 scheduleSeason:2026,week:12,version:3,managers:[{id:'a'},{id:'b'}],editorial:[],
 players:[{id:'1',owner:'b',slot:'BENCH'}],injurySwapHistory:[{week:10,mode:'later',replacementId:'1'}],
 weeklyLedger:{10:{matchups:{match:{id:'match',status:'final',home:'a',away:'b',homeScore:14,awayScore:10,winner:'a',
  homeLineup:[{id:'1',points:14,slot:'RB',scoringMode:'later'}],awayLineup:[{id:'2',points:10,slot:'RB'}]}}}}
};
const plan = {
 id:'regression-1',season:2026,scoringFingerprint:scoringFingerprint(scoring),defense:[],
 matches:[{week:10,id:'match',home:14,away:10,entries:[{side:'home',id:'1',old:14,new:8,scoringMode:'later'}]}]
};

function mockDatabase() {
 let state=structuredClone(initial),repair=null,pending=null;
 const accounts=[{manager:'a'},{manager:'b'}];
 const db={
  async query(sql,args){
   if(sql==='BEGIN'){pending={state:structuredClone(state),repair};return {};}
   if(sql==='ROLLBACK'){pending=null;return {};}
   if(sql==='COMMIT'){({state,repair}=pending);pending=null;return {};}
   if(sql.startsWith('SELECT state,accounts'))return {rows:[{state:pending.state,accounts}]};
   if(sql.startsWith('SELECT report'))return {rows:pending.repair?[pending.repair]:[]};
   if(sql.startsWith('INSERT INTO fantasy_audible_score_repairs')){
    pending.repair={backup:args[1],report:args[2]};return {};
   }
   if(sql.startsWith('UPDATE fantasy_audible_store')){pending.state=args[0];return {};}
   assert.ok(sql.startsWith('CREATE TABLE IF NOT EXISTS'));
   return {};
  },
  release(){}
 };
 return {pool:{connect:async()=>db},state:()=>state,repair:()=>repair};
}

const options = {scoring:()=>scoring,refreshEditorial:()=>[]};

test('A historical correction is checked, backed up, atomic and idempotent',async()=>{
 const data=mockDatabase();
 const first=await repairHistoricalScores(data.pool,plan,options);
 assert.equal(first.matchups[0].winner,'b');
 assert.equal(data.state().weeklyLedger[10].matchups.match.homeScore,8);
 assert.deepEqual(data.state().players,initial.players);
 assert.deepEqual(data.state().injurySwapHistory,initial.injurySwapHistory);
 assert.deepEqual(data.repair().backup.weeklyLedger,initial.weeklyLedger);
 assert.deepEqual(await repairHistoricalScores(data.pool,plan,options),first);
 assert.equal(data.state().version,4);
});

test('A historical repair aborts on stale score or a changed injury decision',async()=>{
 const data=mockDatabase();
 const stale=structuredClone(plan);
 stale.matches[0].entries[0].scoringMode=null;
 await assert.rejects(repairHistoricalScores(data.pool,stale,options),/lineup or points changed/);
 assert.deepEqual(data.state(),initial);
 assert.equal(data.repair(),null);
});

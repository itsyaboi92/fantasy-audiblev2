'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {updateWeeklyLedger}=require('./league-ledger');

const game={id:'g',week:15,season:2026,status:'upcoming',kickoff:'2026-12-20T21:25:00Z',
  teams:[{id:'14'},{id:'6'}]};
const observation={season:2026,week:15,teamId:'14',injuryStatus:'IR',observedAt:'2026-12-20T21:24:00Z'};
function league(){
  return {week:15,scheduleSeason:2026,frozenMatchupSchedule:{15:[{id:'m',home:'a',away:'b'}]},
    players:[{id:'espn-1',espnId:'1',nflTeamId:14,pos:'WR',slot:'WR',owner:'a',scoreWeek:15,
      points:0,liveScoreStatus:'UPDATED',weeklyAvailability:{...observation}}]};
}
function record(s,fixture=game,failures=[]){
  updateWeeklyLedger(s,[],15,[fixture],failures);
  return s.weeklyLedger[15].matchups.m;
}

test('the weekly snapshot retains an independent pregame designation through kickoff',()=>{
  const s=league();
  const entry=record(s).homeLineup[0];
  const player=s.players[0];
  player.weeklyAvailability.injuryStatus='ACTIVE';
  assert.deepEqual(entry.weeklyAvailability,observation);
  assert.equal(entry.weeklyInjuryStatus,'IR');
  player.weeklyAvailability.observedAt=game.kickoff;
  const next=record(s,{...game,status:'playing'}).homeLineup[0];
  assert.equal(next.weeklyInjuryStatus,'ACTIVE');
  assert.equal(next.weeklyAvailability.observedAt,game.kickoff);
});

test('missing, stale, mismatched and post-kickoff statuses leave no designation in the snapshot',()=>{
  const baseline=league();
  delete baseline.players[0].weeklyAvailability;
  const expected=record(baseline).homeLineup[0];
  assert.equal('weeklyAvailability' in expected,false);
  assert.equal('weeklyInjuryStatus' in expected,false);
  for(const [statusChange,gameChange] of [
    [{week:14}], [{season:2025}], [{teamId:'6'}], [{teamId:null}], [{injuryStatus:'UNKNOWN'}],
    [{observedAt:'invalid'}], [{observedAt:'2026-12-20T21:25:00.001Z'}],
    [{},{kickoff:null}], [{},{teams:[{id:'6'},{id:'9'}]}], [{},{week:16}], [{},{season:2025}]
  ]){
    const s=league();
    Object.assign(s.players[0].weeklyAvailability,statusChange);
    assert.deepEqual(record(s,{...game,...gameChange}).homeLineup[0],expected);
  }
});

test('summary failures cannot rewrite a completed week or certify a new result',()=>{
  const s=league();
  const snapshot=structuredClone(record(s));
  s.players[0].slot='BENCH';
  const final={...game,status:'final'};
  assert.deepEqual(record(s,final,['summary unavailable']),snapshot);
  assert.deepEqual(record(s,final),snapshot);
  assert.equal(record(league(),final,['summary unavailable']).status,'provisional');
  assert.equal(record(league(),final).status,'final');
});

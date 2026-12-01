'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const test=require('node:test');
const vm=require('node:vm');
const audibleCommentary=require('./audible-commentary');

const server=fs.readFileSync(__dirname+'/server.js','utf8');
const publisher=server.slice(server.indexOf('const EDITORIAL_LIMIT='),server.indexOf('// v26: league-scoped Locker Room bot'));
const now='2026-12-01T16:00:00Z';
const teams=[{id:'a',team:'Alpha'},{id:'b',team:'Bravo'},{id:'c',team:'Charlie'},{id:'d',team:'Delta'}];
const fixtures=[{id:'ab',home:'a',away:'b'},{id:'cd',home:'c',away:'d'}];
const result=(fixture,status)=>({...fixture,homeScore:95,awayScore:83,status});
const outlook=week=>({id:'outlook-'+week,kind:'outlook',week,commentaryVersion:4});

function setup(){
  const state={
    week:12,managers:teams,
    frozenMatchupSchedule:{12:fixtures,13:fixtures},
    weeklyLedger:{12:{matchups:{ab:result(fixtures[0],'provisional'),cd:result(fixtures[1],'provisional')}}},
    editorial:[outlook(12)]
  };
  let writes=0;
  const context=vm.createContext({
    Date:class extends Date{constructor(...args){super(...(args.length?args:[now]));}},
    audibleCommentary,
    snapshot:async()=>({state}),
    change:async update=>{writes++;return update(state,[]);},
    console:{error:(...args)=>assert.fail(args.join(' '))}
  });
  vm.runInContext(publisher,context,{filename:'editorial-publisher.js'});
  return {state,publish:context.publishEditorial,writes:()=>writes};
}

test('Home advances after the NFL week closes even when every fantasy score is pending',async()=>{
  const {state,publish,writes}=setup();
  await publish();
  assert.equal(writes(),0);
  state.postseasonNFLFinal={12:true};
  await publish();
  assert.equal(state.editorial[0].title,'Week 12: Results Pending');
  assert.match(state.editorial[0].lines.join('\n'),/2 of 2 matchups.*\nAlpha vs Bravo · Awaiting verification/);
  assert.doesNotMatch(state.editorial[0].lines.join('\n'),/95|83/);
  assert.equal(state.editorial[1].id,'outlook-12');
  await publish();
  assert.equal(writes(),1);
});

test('a missed recap catches up after rollover and updates in place as scores are verified',async()=>{
  const {state,publish,writes}=setup();
  state.week=15;
  state.editorial.unshift(outlook(14));
  const matches=state.weeklyLedger[12].matchups;
  matches.ab.status='final';
  matches.cd={...matches.cd,status:'final',away:'a'};
  await publish();
  assert.equal(state.editorial[0].id,'outlook-14');
  const pending=state.editorial[1];
  assert.equal(pending.id,'recap-12');
  assert.match(pending.lines.join('\n'),/1 of 2 matchups.*\nAlpha 95\.00 – Bravo 83\.00/);
  assert.match(pending.lines.join('\n'),/Charlie vs Delta · Awaiting verification/);
  assert.doesNotMatch(pending.lines.join('\n'),/Charlie 95/);

  matches.cd=result(fixtures[1],'final');
  await publish();
  const final=state.editorial[1];
  assert.equal(final.id,pending.id);
  assert.equal(final.publishedAt,pending.publishedAt);
  assert.equal(final.title,'Week 12: The Final Whistle');
  assert.match(final.lines.join('\n'),/Charlie 95\.00 – Delta 83\.00/);
  assert.doesNotMatch(final.lines.join('\n'),/pending|Awaiting verification/);
  await publish();
  assert.equal(writes(),2);
  assert.equal(state.editorial.filter(edition=>edition.id==='recap-12').length,1);
});

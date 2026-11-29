'use strict';
// Deterministic event scorer with category-level box-score reconciliation.
const {gameAttributions,playerStats,defenseStats}=require('./live-nfl');
const round=x=>Math.round((x+Number.EPSILON)*100)/100;
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
const id=x=>String(x??'');
const ledger=gameAttributions;
function playYards(t){const m=t.match(/\bfor\s+(-?\d+)\s*(?:yards?|yds?)\b/i)||t.match(/\b(-?\d+)\s*(?:yards?|yds?)\s+(?:run|rush|pass|reception)\b/i);return m?Number(m[1]):null;}
function extractPlayer(e,p){
 return e.events.filter(x=>x.athleteId===id(p.id)).map(({kind,value})=>({playId:e.id,kind,value,text:e.text}));
}
function scoreEvents(events,rules){const r=rules||{},p=r.passing||{},ru=r.rushing||{},re=r.receiving||{},k=r.kicking||{},m=r.miscellaneous||{};
 const counts={};for(const e of events)if(!['fgMade','fgMiss'].includes(e.kind))counts[e.kind]=(counts[e.kind]||0)+e.value;
 const breakdown=[];let points=0;const add=(label,quantity,rate)=>{if(!quantity||!Number.isFinite(Number(rate)))return;const value=round(quantity*Number(rate));points+=value;breakdown.push({label,quantity,rate:Number(rate),points:value});};
 for(const [kind,label,rate] of [['passYards','Passing yards',p.yards],['passTD','Passing TD',p.touchdowns],['passTD40','40+ passing TD',p.touchdowns40],['passINT','Interceptions thrown',p.interceptions],['passTwo','Passing 2PT',p.twoPoint],['rushYards','Rushing yards',ru.yards],['rushTD','Rushing TD',ru.touchdowns],['rushTD40','40+ rushing TD',ru.touchdowns40],['rushTwo','Rushing 2PT',ru.twoPoint],['recYards','Receiving yards',re.yards],['receptions','Receptions',re.receptions],['recTD','Receiving TD',re.touchdowns],['recTD40','40+ receiving TD',re.touchdowns40],['recTwo','Receiving 2PT',re.twoPoint],['patMade','PAT made',k.patMade],['patMiss','PAT missed',k.patMissed],['fumblesLost','Fumbles lost',m.fumblesLost],['kickoffReturnTD','Kickoff return TD',m.kickoffReturnTD],['puntReturnTD','Punt return TD',m.puntReturnTD],['fumbleRecoveryTD','Fumble recovery TD',m.fumbleRecoveryTD??m.fumbleReturnTD],['interceptionReturnTD','Interception return TD',m.interceptionReturnTD],['blockedKickReturnTD','Blocked kick return TD',m.blockedKickReturnTD],['twoPointReturn','Two point return',m.twoPointReturn],['onePointSafety','One-point safety',m.onePointSafety]])add(label,counts[kind]||0,rate);
 for(const e of events.filter(x=>x.kind==='fgMade'||x.kind==='fgMiss')){const y=e.value;add(`${e.kind==='fgMade'?'Field goal':'Missed field goal'} ${y} yd`,1,e.kind==='fgMiss'?(y<40?k.fgMiss0to39:0):(y>=60?k.fg60plus:y>=50?k.fg50to59:y>=40?k.fg40to49:k.fg0to39));}
 if(counts.rushYards>=100&&counts.rushYards<200)add('100–199 rushing yards',1,ru.yards100to199);
 if(counts.recYards>=100&&counts.recYards<200)add('100–199 receiving yards',1,re.yards100to199);
 return {points:round(points),breakdown,counts};}
// Each aggregate is a category-level replacement, never an additional award.
// Use verified event details where the category has no authoritative count.
function numericStat(group,...names){
 if(!group)return null;
 for(const name of names){const v=group[name];if(v!==undefined&&v!==null&&String(v).trim()!==''&&!String(v).includes('/')){const n=Number(String(v).replace(/,/g,''));if(Number.isFinite(n))return n;}}
 return null;
}
function aggregatePlayer(summary,p){
 const b=playerStats(summary).get(id(p.id));if(!b)return {};
 const a=b.passing||{},r=b.rushing||{},c=b.receiving||{},m=b.misc||{},k=b.kicking||{};
 const pair=x=>{const z=String(x??'').match(/^(\d+)\s*\/\s*(\d+)$/);return z?{made:+z[1],attempts:+z[2]}:null;};
 const fg=pair(k.FG??k.FGA),xp=pair(k.XP??k.XPA);
 const returns=Object.fromEntries(Object.keys(b.returns).map(kind=>[kind,numericStat(b.returns,kind)]));
 return {...returns,passYards:numericStat(a,'YDS'),passTD:numericStat(a,'TD'),passINT:numericStat(a,'INT'),passTwo:numericStat(a,'2PT'),rushYards:numericStat(r,'YDS'),rushTD:numericStat(r,'TD'),rushTwo:numericStat(r,'2PT'),recYards:numericStat(c,'YDS'),receptions:numericStat(c,'REC'),recTD:numericStat(c,'TD'),recTwo:numericStat(c,'2PT'),fumblesLost:numericStat(m,'LOST','FL','FUMLOST','FUMBLESLOST'),patMade:xp?xp.made:numericStat(k,'XPM','XPMADE'),patMiss:xp?xp.attempts-xp.made:numericStat(k,'XPMISS','XPMISSED'),fgMade:fg?fg.made:numericStat(k,'FGM','FGMADE'),fgMiss:fg?fg.attempts-fg.made:numericStat(k,'FGMISS','FGMISSED')};
}
function playerLedger(summary,p,rules){
 const plays=ledger(summary),raw=plays.flatMap(e=>extractPlayer(e,p)),aggregate=aggregatePlayer(summary,p),events=[...raw],discrepancies=[],sources={};
 const categories=['passYards','passTD','passINT','passTwo','rushYards','rushTD','rushTwo','recYards','receptions','recTD','recTwo','fumblesLost','patMade','patMiss',
  'kickoffReturnTD','puntReturnTD','interceptionReturnTD','blockedKickReturnTD','fumbleRecoveryTD','twoPointReturn','onePointSafety'];
 for(const kind of categories){
  const observed=events.filter(e=>e.kind===kind).reduce((a,e)=>a+e.value,0),official=aggregate[kind];
  if(official===null||official===undefined){sources[kind]='events';continue;}
  if(observed!==official){
   discrepancies.push({stat:kind,box:official,events:observed,resolved:'box-score-category'});
   for(let i=events.length-1;i>=0;i--)if(events[i].kind===kind)events.splice(i,1);
   if(official)events.push({playId:'aggregate:'+kind,kind,value:official,text:'ESPN category fallback'});
   sources[kind]='box-score';
  }else sources[kind]='verified-events';
 }
 // FG distance buckets are authoritative. A count discrepancy cannot be
 // converted into an invented distance or a fabricated 3-point kick.
 for(const kind of ['fgMade','fgMiss']){
  const observed=events.filter(e=>e.kind===kind).length,official=aggregate[kind];
  if(official!=null&&official!==observed){
   discrepancies.push({stat:kind,box:official,events:observed,resolved:'unverified-distance'});
   if(observed>official)for(let i=events.length-1;i>=0;i--)if(events[i].kind===kind)events.splice(i,1);
  }
  sources[kind]='events';
 }
 for(const kind of ['passTD','rushTD','recTD']){
  const bonus=kind+'40';
  const bonuses=events.filter(e=>e.kind===bonus).length;
  const official=aggregate[kind];
  if(official!=null&&bonuses>official){
   discrepancies.push({stat:bonus,box:official,events:bonuses,resolved:'unverified-distance'});
   for(let i=events.length-1;i>=0;i--)if(events[i].kind===bonus)events.splice(i,1);
  }
 }
 const scored=scoreEvents(events,rules);
 const hasEvidence=Object.keys(aggregate).length>0||events.length>0;
 return {...scored,events,discrepancies,sources,hasEvidence,complete:hasEvidence&&plays.length>0&&discrepancies.every(x=>x.resolved==='box-score-category'),source:'hybrid-category-reconciliation',unsupported:discrepancies.filter(x=>x.resolved==='unverified-distance').map(x=>x.stat+' distance unverified')};
}
function eventYards(e){const t=e.text,kind=e.type;if(/\b(?:kickoff|punt|field goal|extra point|penalty|timeout|kneel)\b/i.test(kind+' '+t))return null;if(/\bintercepted\b|\bincomplete\b|\bno gain\b/i.test(t))return 0;
 if(/\bsacked\b/i.test(t))return playYards(t);if(/\b(?:pass|rush|run|scramble)\b/i.test(kind+' '+t))return playYards(t);return null;}
// Conservative special-teams turnover classification. Never infer recovery
// ownership from a kicker's name or from the play.team field alone.
function specialTeamsTurnover(e, game, summary){
 const t=e.text, kind=e.type, raw=e.raw||{};
 const kickoff=/\bkick\s*off\b|\bkickoff\b/i.test(kind+' '+t);
 const punt=/\bpunt\b/i.test(kind+' '+t);
 if(!kickoff&&!punt||!/\bfumbl/i.test(t)||!/\brecover(?:ed|y)\b/i.test(t))return null;
 const teams=game?.teams||[];
 if(teams.length!==2)return null;
 const kicking=id(e.teamId);
 if(!teams.some(x=>id(x.id)===kicking))return null;
 const returning=id(teams.find(x=>id(x.id)!==kicking)?.id);
 const fumbler=t.match(/(?:^|[.;,]\s*)([A-Z][A-Za-z'-]+(?:\s+[A-Z][A-Za-z'-]+){0,2})\s+(?:fumbles|fumbled)\b/i)||t.match(/\bfumbled?\s+by\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,3})/i);
 if(!fumbler)return null;
 // Require a return context: the fumbler must appear after the kick and
 // before the recovery, not merely elsewhere in the description.
 const before=t.split(/\brecovered\s+by\b/i)[0];
 if(!/\breturn(?:ed|er|s|ing)?\b|\bto\s+[A-Z]{2,3}\s*\d+\b/i.test(before))return null;
 const recoveryText=(t.match(/\brecovered\s+by\s+([^.;,]+)/i)||[])[1]||'';
 const recoveryRaw=raw.recoveryTeam?.id||raw.recoveringTeam?.id||raw.recoveryTeamId||raw.recoveringTeamId||raw.fumbleRecovery?.team?.id;
 let recovery=id(recoveryRaw);
 if(!recovery){
  const aliases={ '33':['baltimore','ravens','bal'], '30':['jacksonville','jaguars','jax','jac'] };
  const matches=teams.filter(team=>[team.displayName,team.name,...(aliases[id(team.id)]||[]).filter(x=>x.length>3)].filter(Boolean).some(n=>new RegExp('\\b'+String(n).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\b','i').test(recoveryText)));
  if(matches.length===1)recovery=id(matches[0].id);
 }
 if(!recovery&&recoveryText&&summary){
  const ownerTeams=new Set();
  const clean=x=>norm(x).replace(/[^a-z ]/g,'').trim();
  const wanted=clean(recoveryText);
  for(const boxTeam of summary.boxscore?.players||[]){
   for(const group of boxTeam.statistics||[])for(const entry of group.athletes||[]){
    const athlete=entry.athlete||{};
    const full=clean(athlete.displayName||athlete.fullName||'');
    if(full&&(wanted===full||wanted.startsWith(full+' ')||wanted.includes(' '+full+' ')))ownerTeams.add(id(boxTeam.team?.id));
   }
  }
  if(ownerTeams.size===1)recovery=[...ownerTeams][0];
 }
 if(!recovery||recovery===returning||!teams.some(x=>id(x.id)===recovery))return null;
 return {playId:e.id,returning,recovery,kind:kickoff?'kickoff':'punt',fumbler:fumbler[1].trim()};
}
function teamLedger(summary,teamId,opponentId,rules,game){
 // Use explicit box-score categories first, then verified team-owned plays.
 const box=defenseStats(summary,game,[]).get(id(teamId));
 if(!box)return {points:0,breakdown:[],counts:{},statDetails:{},unsupported:['D/ST box score unavailable'],complete:false,source:'espn-team-reconciliation'};
 const {scoreDefense}=require('./live-nfl');
 const scored=scoreDefense(box,rules||{});
 const mapping={sack:'sacks',interception:'interceptions',fumbleRecovered:'fumbleRecovered',forcedFumble:'forcedFumble',safety:'safety',blockedKick:'blockedKick',interceptionTD:'interceptionTD',fumbleReturnTD:'fumbleReturnTD',puntReturnTD:'puntReturnTD',kickoffReturnTD:'kickoffReturnTD',blockedKickReturnTD:'blockedKickReturnTD',twoPointReturn:'twoPointReturn',onePointSafety:'onePointSafety'};
 const counts={},statDetails={},final=game?.status==='final';
 for(const [key,field] of Object.entries(mapping)){
  const available=Object.prototype.hasOwnProperty.call(box.stats,field);
  if(available)counts[key]=box.stats[field];
  statDetails[key]={value:available?box.stats[field]:null,source:available?box.statSources[field]:'unavailable',verified:available&&final};
 }
 for(const [key,value] of Object.entries({pointsAllowed:box.pointsAllowed,yardsAllowed:box.yardsAllowed}))
  statDetails[key]={value:value??null,source:value===null||value===undefined?'unavailable':'ESPN box score',verified:value!==null&&value!==undefined&&final};
 return {...scored,counts,statDetails,events:[],discrepancies:[],sources:{},pointsAllowed:box.pointsAllowed,yardsAllowed:box.yardsAllowed,source:'espn-team-reconciliation',complete:final&&!scored.unsupported.length};
}
module.exports={ledger,extractPlayer,playerLedger,teamLedger,scoreEvents,eventYards,specialTeamsTurnover};

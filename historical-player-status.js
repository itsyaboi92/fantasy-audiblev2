'use strict';
// Evidence-backed historical roster exceptions. Never infer inactivity from an
// absent box-score row: that could be a feed outage or an unused active player.
const evidence=[Object.freeze({
  espnId:'4574716',season:2026,fromWeek:9,throughWeek:10,teamId:'14',
  status:'RELEASED',
  source:'https://www.nfl.com/news/rams-releasing-kicker-harrison-mevis-signing-k-blake-grupe-off-jets-practice-squad',
  effectiveDate:'2026-10-13',
  // Week 10: Mevis was not an active kicker; he joined Baltimore's practice
  // squad on Nov 12. Do not extend this exception to Week 11 or beyond.
  week10Evidence:'https://www.cbssports.com/nfl/players/3162619/harrison-mevis/fantasy/'
}),Object.freeze({
  espnId:'4574716',season:2026,fromWeek:11,throughWeek:12,teamId:'33',
  status:'RELEASED',effectiveDate:'2026-11-17',
  source:'https://www.baltimoreravens.com/news/harrison-mevis-practice-squad-released-ravens-transactions-2026'
})];
function historicalStatus(espnId,season,week){
 const id=String(espnId||'').replace(/^espn-/,'');
 return evidence.find(x=>x.espnId===id&&x.season===Number(season)&&Number(week)>=x.fromWeek&&Number(week)<=x.throughWeek)||null;
}
function verifiedInactive(espnId,season,week){
 const x=historicalStatus(espnId,season,week);
 return x&&x.status==='RELEASED'?{teamId:x.teamId,points:0,status:'INACTIVE',source:Number(week)===10?x.week10Evidence:x.source}:null;
}

const normalize=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');
const plainText=html=>html.replace(/<[^>]*>/g,' ')
  .replace(/&#x27;|&#39;|&apos;/gi,"'").replace(/&nbsp;/gi,' ').replace(/\s+/g,' ').trim();

function parseSundayInactives(html,week){
  if(!new RegExp(`<title[^>]*>NFL Week ${week} inactives:`,'i').test(html))return new Map();
  const teams=new Map();
  for(const [,,heading,list] of html.matchAll(/<h([2-6])\b[^>]*>((?:[^<]|<(?!\/?h[1-6]\b))*)<\/h\1>\s*<ul\b[^>]*>([\s\S]*?)<\/ul>/gi)){
    const names=new Set();
    for(const [,row] of list.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)){
      const player=plainText(row).match(/^[A-Z0-9/]{1,5}\s+([^()]+)$/);
      if(player)names.add(normalize(player[1]));
    }
    const team=normalize(plainText(heading));
    if(teams.has(team))teams.set(team,new Set());
    else teams.set(team,names);
  }
  return teams;
}

function parseInjuryReport(html,season,week){
  const title=html.match(/<title[^>]*>([^<]+)/i)?.[1]||'';
  if(!new RegExp(`Week ${week} of the ${season} Season\\b`,'i').test(title))return new Map();
  const teams=new Map();
  for(const [,heading,table] of html.matchAll(/class="d3-o-section-sub-title"[^>]*>\s*<span>([^<]+)<\/span>\s*<\/div>\s*<\/div>\s*<div[^>]*>\s*<table[^>]*>([\s\S]*?)<\/table>/gi)){
    const names=new Set();
    for(const [,row] of table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)){
      const cells=[...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(cell=>plainText(cell[1]));
      if(cells.length===5&&cells[4].toLowerCase()==='out')names.add(normalize(cells[0]));
    }
    const team=normalize(plainText(heading));
    if(teams.has(team))teams.set(team,new Set());
    else teams.set(team,names);
  }
  return teams;
}

async function loadNFLAvailability(season,week){
  const sundayURL=`https://www.nfl.com/news/nfl-week-${week}-inactives-players-ruled-out-sunday-${season}-season`;
  const injuryURL=`https://www.nfl.com/injuries/league/${season}/reg${week}`;
  const read=async(url,parse)=>{
    try{
      const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(8000)});
      return response.ok?parse(await response.text()):new Map();
    }catch{return new Map();}
  };
  const [sunday,out]=await Promise.all([
    read(sundayURL,html=>parseSundayInactives(html,week)),
    read(injuryURL,html=>parseInjuryReport(html,season,week))
  ]);
  return {sunday,out,sundayURL,injuryURL};
}

function verifiedGameAbsence({athleteId,name,team,game},season,week,availability){
  if(game?.status!=='final')return null;
  if(season===2026&&week>=12&&week<=14&&athleteId==='4426515'&&team==='14')
    return {source:'https://www.nfl.com/news/puka-nacua-suspension-rams-nfl'};
  const club=game.teams.find(t=>String(t.id)===team);
  if(!club||!availability)return null;
  const teamName=normalize(club.name),playerName=normalize(name);
  const weekday=new Intl.DateTimeFormat('en-US',{weekday:'short',timeZone:'America/New_York'});
  if(availability.sunday.get(teamName)?.has(playerName)&&Number.isFinite(Date.parse(game.kickoff))&&
     weekday.format(new Date(game.kickoff))==='Sun')return {source:availability.sundayURL};
  return availability.out.get(teamName)?.has(playerName)?{source:availability.injuryURL}:null;
}

function explicitlyUnaffiliated(player){
  return player.pos!=='D/ST'&&Boolean(player.espnId)&&
    (player.nflFreeAgent===true||String(player.nflTeamId??player.team)==='0');
}

// Preserve a time-stamped observation, never today's designation on yesterday's
// game. The existing active-week scoreboard also protects a club at kickoff.
function observeRoster(player,record,{season,week,at,games}){
  if(!player.espnId||player.pos==='D/ST'||String(player.espnId)!==String(record.id)||
     !Number.isFinite(at)||!Array.isArray(games)||games.length<10)return;
  const team=String(record.teamId??''),oldTeam=String(player.nflTeamId??player.team??'');
  const gameFor=id=>games.find(g=>g.teams?.some(t=>String(t.id)===id));
  const game=gameFor(team),previous=gameFor(oldTeam);
  if(team!=='0'&&!game)return;
  if(previous&&!(previous.status==='upcoming'&&Date.parse(previous.kickoff)>at))return;
  if(game&&!(game.status==='upcoming'&&Date.parse(game.kickoff)>at)){
    // A signing may become visible only after kickoff. Revoke the free-agent
    // exemption immediately; a frozen entry still gets the full-week check.
    if(oldTeam!=='0')return;
    delete player.nflFreeAgentWeek;
    delete player.weeklyAvailability;
    player.nflTeamId=Number(team);player.team=team;
    return;
  }
  if(team!==oldTeam){
    if((player.scoreWeek===week&&player.points)||player.scoringMode)return;
    player.nflTeamId=Number(team);player.team=team;
    delete player.nflGame;
  }
  if(team==='0')player.nflFreeAgentWeek=week;
  else delete player.nflFreeAgentWeek;
  player.weeklyAvailability={season,week,teamId:team,injuryStatus:record.injuryStatus,
    observedAt:new Date(at).toISOString()};
}

// One observation recovered from the pre-migration ESPN roster poll, scoped
// to the exact event. New snapshots supply the same data for every athlete.
const archivedObservations=new Map([
  ['401873136:4426515',{season:2026,week:15,teamId:'14',injuryStatus:'INJURY_RESERVE',
    observedAt:'2026-12-20T21:23:46.120Z'}]
]);
// The caller rejects scoring events and box-score appearances before
// checking an observation from the frozen lineup.
function verifiedPregameAbsence(entry,game,season,week,team,summary,plays){
  if(!entry?.espnId||entry.pos==='D/ST'||entry.scoringMode||entry.points!==0||
     game?.status!=='final'||!game.teams?.some(t=>String(t.id)===team))return null;
  const a=entry.weeklyAvailability??archivedObservations.get(game.id+':'+entry.espnId);
  if(!a||a.season!==season||a.week!==week||a.teamId!==team||
     String(entry.nflTeamId??entry.team)!==team||
     (game.season&&game.season!==season)||(game.week&&game.week!==week))return null;
  const out=a.injuryStatus==='OUT';
  if(!out&&!['IR','INJURED_RESERVE','INJURY_RESERVE','RESERVE_INJURED'].includes(a.injuryStatus))return null;
  const elapsed=Date.parse(game.kickoff)-Date.parse(a.observedAt);
  if(!Number.isFinite(elapsed)||elapsed<0||elapsed>60*60*1000)return null;
  // Require both teams' box scores and an actual play feed. An incomplete
  // data download must not be treated as evidence the player missed the game.
  if(!completeBoxScore(game,summary))return null;
  // Late scratches can happen on any day. Require the same final game,
  // player statistics from both teams and no conflicting participation.
  if(out){
    const competition=summary.header?.competitions?.[0];
    if(!game.id||String(competition?.id)!==String(game.id)||
       competition?.status?.type?.completed!==true||entry.weeklyInjuryStatus!=='OUT'||
       !game.teams.every(t=>summary.boxscore.players.some(g=>String(g.team?.id)===String(t.id)&&
         g.statistics?.some(group=>group.athletes?.some(row=>row.athlete?.id)))))return null;
    if(!plays?.length||plays.some(play=>play.raw?.participants?.some(p=>{
      const ref=p.athlete?.$ref?.match(/\/athletes\/(\d+)\b/)?.[1];
      return String(p.athlete?.id||ref||p.athleteId||p.id)===String(entry.espnId);
    })))return null;
  }
  const designation=out?'OUT':'injured reserve';
  return {source:'ESPN pregame '+designation+' at '+a.observedAt+' for game '+game.id,
    observation:a};
}

function completeBoxScore(game,summary){
  return game.teams?.length===2&&game.teams.every(t=>
    summary?.boxscore?.players?.some(group=>String(group.team?.id)===String(t.id)&&group.statistics?.length));
}

module.exports={historicalStatus,verifiedInactive,verifiedGameAbsence,loadNFLAvailability,
  observeRoster,verifiedPregameAbsence,completeBoxScore,
  parseSundayInactives,parseInjuryReport,explicitlyUnaffiliated};

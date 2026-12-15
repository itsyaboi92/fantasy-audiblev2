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

module.exports={historicalStatus,verifiedInactive,verifiedGameAbsence,loadNFLAvailability,
  parseSundayInactives,parseInjuryReport,explicitlyUnaffiliated};

'use strict';

const id = value => String(value ?? '');
const normalize = value => String(value || '').toLowerCase().replace(/[.'’\-]/g, '').replace(/\s+/g, ' ').trim();
const roleKey = value => String(value || '').toLowerCase().replace(/[^a-z]/g, '');
const refId = ref => ref?.match(/\/(\d+)(?:\?|$)/)?.[1];
const name = "[A-Za-z][A-Za-z.'’\\-]*(?: [A-Za-z][A-Za-z.'’\\-]*){0,4}?";
const teamPrefix = '(?:[A-Z]{2,3}-)?';
const actor = teamPrefix + '(' + name + ')';
const lead = pattern => new RegExp('^' + actor + '\\s+' + pattern, 'i');
const yards = '(\\d+)\\s*[- ]?(?:yds?|yards?)\\s+';
const returnKinds = {
 blockedKickReturnTD: /blocked\s+(?:punt|kick|field goal)/i,
 interceptionReturnTD: /interception return|intercepted by/i,
 fumbleRecoveryTD: /fumble (?:recovery|return)|\bfumbles?\b.*\brecovered by\b/i,
 kickoffReturnTD: /kick\s*(?:off\s+)?return/i,
 puntReturnTD: /punt return/i
};
const roles = {
 passer: ['passer', 'quarterback'], receiver: ['receiver', 'passreceiver', 'target'],
 rusher: ['rusher', 'ballcarrier', 'runner', 'scorer'], kicker: ['kicker', 'fieldgoalkicker'],
 pat: ['patscorer', 'patkicker', 'kicker'], fumbler: ['fumbler'],
 scorer: ['scorer', 'touchdownscorer'], blocker: ['blocker', 'kickblocker']
};
const returnRoles = {
 interceptionReturnTD: ['interceptor', 'interceptionreturner'],
 fumbleRecoveryTD: ['recoverer', 'fumblerecoverer', 'fumblerecovery'],
 blockedKickReturnTD: ['recoverer', 'blockedkickreturner'],
 kickoffReturnTD: ['kickreturner', 'kickoffreturner', 'returner'],
 puntReturnTD: ['puntreturner', 'returner'],
 twoPointReturn: ['returner', 'conversionreturner']
};

function rosterFor(summary, players) {
 const roster = new Map(players);
 for (const team of summary.boxscore?.players || []) {
  for (const group of team.statistics || []) for (const row of group.athletes || []) {
   const a = row.athlete;
   if (!a?.id) continue;
   roster.set(id(a.id), {id:id(a.id), name:a.displayName || a.fullName, shortName:a.shortName, teamId:id(team.team?.id)});
  }
 }
 return roster;
}

function resolve(e, roster, team, named, expected, alternate = []) {
 const allowed = (e.raw.participants || []).map(participant => {
  const a = participant.athlete;
  const athleteId = id(a?.id || refId(a?.$ref) || participant.athleteId || participant.id);
  return {
   athleteId, role:roleKey(participant.role?.name || participant.role?.type || participant.role || participant.type?.name || participant.type?.text || participant.type),
   teamId:id(participant.team?.id || refId(participant.team?.$ref) || participant.teamId || a?.team?.id || roster.get(athleteId)?.teamId)
  };
 }).filter(p => p.athleteId);
 const exact = normalize(named);
 const abbreviation = /^(?:[A-Za-z]\.\s*|[A-Za-z]\s+)/.test(named || '');
 const candidates = [...roster.values()].filter(p => {
  if (team && id(p.teamId) !== team) return false;
  if (!exact || !p.name) return false;
  if (normalize(p.name) === exact) return true;
  if (!team || !abbreviation) return false;
  const [first, ...rest] = p.name.split(' ');
  const short = first[0] + '.' + rest.join(' ');
  const withoutSuffix = short.replace(/\s+(?:jr\.?|sr\.?|ii|iii|iv)$/i, '');
  return [short, withoutSuffix, p.shortName].some(alias => normalize(alias) === exact);
 }).map(p => id(p.id));
 const primary = allowed.filter(p => expected.includes(p.role));
 const typed = primary.length ? primary : allowed.filter(p => alternate.includes(p.role));
 if (typed.length && team) {
  const valid = [...new Set(typed.filter(p => !team || team === p.teamId || !p.teamId && candidates.includes(p.athleteId)).map(p => p.athleteId))];
  return valid.length === 1 && (!candidates.length || candidates.includes(valid[0])) ? valid[0] : '';
 }
 if (candidates.length !== 1) return '';
 const entries = allowed.filter(p => p.athleteId === candidates[0]);
 // A mapped role elsewhere on the play is not evidence for the requested action.
 if (entries.length && entries.every(p => /^(?:tackler|blocker|holder|longsnapper|snapper|punter|penalty|injured)/.test(p.role))) return '';
 return candidates[0];
}

function detailText(e) {
 const ruling = e.text.split(/\b(?:the play|the ruling) was (?:reversed|overturned)\.\s*/i);
 return ruling.at(-1).split(/\*\*\s*injury update\b/i)[0].trim()
  .replace(/^(?:(?:\([^)]*\)|[^.]+? reported in as eligible\.)\s*)+/i, '');
}

function attributePlay(e, roster, gameTeams) {
 const t = detailText(e), summary = e.scoringRecord?.text || '';
 const type = e.type || e.scoringRecord?.type?.text || '';
 const events = [], teamEvents = [], unresolved = [];
 if (/\b(?:no play|nullified by penalty|touchdown nullified)\b/i.test(e.text)) return {events,teamEvents,unresolved};

 const raw = e.raw;
 const start = id(raw.start?.team?.id || raw.possessionTeam?.id || raw.offenseTeamId);
 const end = id(raw.end?.team?.id);
 const explicitScoring = id(e.scoringRecord?.team?.id || raw.scoringTeam?.id || raw.scoringTeamId);
 const possession = start || (!explicitScoring ? e.teamId : '') || id(raw.teamParticipants?.find(p => p.type === 'offense')?.id);
 if (!t && /\b(?:reversed|overturned)\b/i.test(e.text)) return {events,teamEvents,unresolved};
 const teams = gameTeams.length === 2 ? gameTeams : [...new Set([...roster.values()].map(p => id(p.teamId)).filter(Boolean))];
 const opponent = teams.length === 2 && teams.includes(possession) ? teams.find(x => x !== possession) : '';
 const td = (e.scoring || !!summary) && (/touchdown/i.test(type + ' ' + t) || raw.scoringType?.name === 'touchdown' || e.scoringRecord?.scoringType?.name === 'touchdown');
 const standaloneTry = /^(?:two[ -]point|2[ -]point)/i.test(type) || /^(?:two[ -]point|2[ -]point)/i.test(t);
 const [main, inlineTry] = t.split(/\b(?:two[ -]point|2[ -]point) conversion attempt\b\.?\s*/i);
 const play = standaloneTry ? '' : main;
 const rushSummary = summary.match(lead(yards + '(?:rush|run)\\b'));
 const passSummary = summary.match(lead(yards + 'pass from ' + actor + '(?=\\s*\\(|[.!]?$)'));
 const kickSummary = summary.match(lead(yards + 'field goal\\b'));
 const returnKind = td && !rushSummary && !passSummary && Object.entries(returnKinds).find(([, pattern]) => pattern.test(summary || type) ||
   pattern.test(type + ' ' + play) && !passSummary && !rushSummary)?.[0];

 const addTeam = (teamId, kind) => {
  if (teamId && (!teams.length || teams.includes(teamId))) teamEvents.push({teamId, kind});
 };
 const add = (kind, team, named, expected, value = 1, alternate) => {
  const tryKind = /Two$/.test(kind) || kind === 'twoPointReturn';
  const record = inlineTry && tryKind ? {...e,raw:{}} : e;
  const athleteId = resolve(record, roster, team, named, expected, alternate);
  if (athleteId) events.push({athleteId, kind, value});
  else if (team || named) unresolved.push({teamId:team, kind, named:named || null});
 };

 const completion = play.match(lead('pass(?: (?:short|deep))?(?: (?:left|middle|right))?(?: complete)? to ' + actor + '(?= (?:to |at |for |pushed |ran |is |\\()|[,.]|$)'));
 const interception = play.match(lead('pass\\b.*?\\bintercepted by ' + actor + '(?= (?:at|for|to) |[,.]|$)'));
 const rush = play.match(lead('(?:rush(?:es|ed)?|run(?:s)?|scrambles?|up the middle|(?:left|right) (?:end|guard|tackle))\\b'));
 const gain = play.match(/\bfor (-?\d+) (?:yards?|yds?)\b/i)?.[1];
 const distance = gain == null ? (/\bfor no gain\b/i.test(play) ? 0 : null) : Number(gain);

 if (interception || /pass interception/i.test(type)) {
  add('passINT', possession, interception?.[1], roles.passer);
  addTeam(returnKind === 'interceptionReturnTD' ? explicitScoring || end || opponent : opponent, 'interceptions');
 }
 if (!returnKind && (passSummary || completion || td && /passing touchdown/i.test(type))) {
  const team = explicitScoring || possession;
  const passer = passSummary?.[3] || completion?.[1], receiver = passSummary?.[1] || completion?.[2];
  const y = passSummary ? Number(passSummary[2]) : distance;
  if (y !== null && !interception) {
   add('passYards', team, passer, roles.passer, y);
   add('recYards', team, receiver, roles.receiver, y);
   add('receptions', team, receiver, roles.receiver);
  }
  if (td) {
   add('passTD', team, passer, roles.passer);
   add('recTD', team, receiver, roles.receiver, 1, roles.scorer);
   if (y >= 40) {
    add('passTD40', team, passer, roles.passer);
    add('recTD40', team, receiver, roles.receiver, 1, roles.scorer);
   }
  }
 }
 if (!returnKind && (rushSummary || rush || td && /rushing touchdown/i.test(type))) {
  const team = explicitScoring || possession, named = rushSummary?.[1] || rush?.[1];
  const y = rushSummary ? Number(rushSummary[2]) : distance;
  if (y !== null) add('rushYards', team, named, roles.rusher, y);
  if (td) {
   add('rushTD', team, named, roles.rusher);
   if (y >= 40) add('rushTD40', team, named, roles.rusher);
  }
 }
 if (returnKind) {
  const team = explicitScoring || end || (returnKind === 'interceptionReturnTD' || returnKind === 'blockedKickReturnTD' ? opponent : '');
  const namedSummary = (summary || play).match(lead('(?:' + yards + ')?(?:return of |kick\\s*(?:off\\s+)?return|punt return|interception return|fumble (?:recovery|return))\\b'));
  const finish = play.match(new RegExp('(?:^|[.;]\\s*)' + actor + '\\s+(?:(?:returns?|for)\\b[^.;]*|[^.;]*\\byards?)\\s*,?\\s+TOUCHDOWN\\b', 'i'));
  const recovery = play.match(new RegExp('\\brecovered by ' + actor + '(?= (?:at|in|for|to) |[,.]|$)', 'i'));
  const named = namedSummary?.[1] || finish?.[1] || (returnKind === 'interceptionReturnTD' ? interception?.[2] : recovery?.[1]);
  if (team) add(returnKind, team, named, roles.scorer, 1, returnRoles[returnKind]);
  else unresolved.push({teamId:'',kind:returnKind,named:named || null});
  const recoveryByDefense = team && (opponent === team || /(?:opp|opponent) fumble recovery/i.test(type));
  const specialTeamsRecovery = /\b(?:punt|kickoff|field goal)\b/i.test(type);
  if (returnKind !== 'fumbleRecoveryTD' || recoveryByDefense || specialTeamsRecovery)
   addTeam(team, ({interceptionReturnTD:'interceptionTD',fumbleRecoveryTD:'fumbleReturnTD'})[returnKind] || returnKind);
 }

 const fg = play.match(lead(yards + 'field goal\\b')) || kickSummary;
 const kickAttempt = /^(?:field goal|blocked field goal)/i.test(type) || !!fg;
 if (kickAttempt) {
  const miss = /no good|missed|blocked|wide (?:left|right)|failed/i.test(type + ' ' + play);
  const good = /good|made|successful/i.test(type + ' ' + play) || !!kickSummary;
  if (fg && (miss || good)) add(miss ? 'fgMiss' : 'fgMade', possession || explicitScoring, fg[1], roles.kicker, Number(fg[2]));
 }
 const pat = t.match(new RegExp('(?:^|[.;]\\s*)' + actor + '\\s+(?:extra[ -]point|PAT) (?:is )?(good|no good|missed|blocked)\\b', 'i'));
 const summaryPat = summary.match(new RegExp('\\(' + actor + '\\s+(Kick|PAT Failed|PAT Missed|PAT Blocked)\\)', 'i'));
 if (pat || summaryPat) {
  const missed = pat ? !/^good$/i.test(pat[2]) : !/^kick$/i.test(summaryPat[2]);
  add(missed ? 'patMiss' : 'patMade', explicitScoring || possession, summaryPat?.[1] || pat?.[1], roles.pat);
 }
 const summaryPassTry = summary.match(new RegExp('\\(' + actor + ' Pass to ' + actor + ' for Two-Point Conversion\\)', 'i'));
 const summaryRushTry = summary.match(new RegExp('\\(' + actor + ' Run for Two-Point Conversion\\)', 'i'));
 const tryText = inlineTry || (standaloneTry ? t : '');
 const goodTry = /\b(?:attempt succeeds|successful|is good|converted|return(?:s|ed)?[^.]*touchdown)\b/i.test(type + ' ' + tryText) &&
  !/\b(?:fails|failed|unsuccessful|no good)\b/i.test(type + ' ' + tryText);
 if (tryText && goodTry || summaryPassTry || summaryRushTry) {
  const tryPass = summaryPassTry || tryText.match(lead('pass to ' + actor + '(?= is |[,.]|$)'));
  const tryRush = summaryRushTry || tryText.match(lead('(?:rushes?|run(?:s)?|up the middle|(?:left|right) (?:end|guard|tackle))\\b'));
  if (/\b(?:defensive.*(?:conversion|return)|return.*(?:touchdown|succeeds))\b/i.test(type + ' ' + tryText)) {
   const team = standaloneTry ? explicitScoring || end || opponent : opponent;
   const named = tryText.match(lead('return(?:s|ed)?\\b'))?.[1];
   if (team) add('twoPointReturn', team, named, roles.scorer, 1, returnRoles.twoPointReturn);
   addTeam(team, 'twoPointReturn');
  } else if (tryPass) {
   add('passTwo', possession || explicitScoring, tryPass[1], roles.passer);
   add('recTwo', possession || explicitScoring, tryPass[2], roles.receiver);
  } else if (tryRush) add('rushTwo', possession || explicitScoring, tryRush[1], roles.rusher);
 }
 if (/^safety$/i.test(type) && (e.scoring || summary)) addTeam(explicitScoring || opponent, 'safety');
 if (/^(?:one|1)[ -]point safety$/i.test(type) && (e.scoring || summary)) {
  addTeam(explicitScoring, 'onePointSafety');
  if (explicitScoring) add('onePointSafety', explicitScoring, (summary || play).match(lead('(?:one|1)[ -]point safety\\b'))?.[1], roles.scorer);
 }
 if (/^blocked (?:punt|field goal|kick)/i.test(type) && /\b(?:punt|field goal|kick)\b[^.;]*\bis blocked\b/i.test(play)) {
  const blocker = play.match(new RegExp('\\bis blocked (?:by |\\()' + actor + '(?=[,.;)]|$)', 'i'));
  const blockerId = resolve(e, roster, opponent, blocker?.[1], roles.blocker);
  const defending = id(raw.teamParticipants?.find(p => p.type === 'defense')?.id);
  const defenseTeam = opponent && (blockerId || defending === opponent || explicitScoring === opponent && returnKind === 'blockedKickReturnTD') ? opponent : '';
  addTeam(defenseTeam, 'blockedKick');
 }
 if (raw.fumbleLost === true && end && possession && end !== possession) {
  const owner = play.match(new RegExp('(?:^|[.;]\\s*)' + actor + '\\s+fumbles?\\b', 'i'));
  add('fumblesLost', possession, owner?.[1] || completion?.[2] || rush?.[1], roles.fumbler);
 }
 return {events,teamEvents,unresolved};
}

module.exports = {attributePlay, rosterFor};

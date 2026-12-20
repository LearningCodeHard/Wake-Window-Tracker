// Variables used by Scriptable.
// icon-color: green; icon-glyph: moon;
// Wake Window 2.5.0 — two-channel release support
const APP_VERSION = "2.5.0";
/* Wake Window V1 — pure scheduling, validation, and import functions. */
const WW = (() => {
  const defaults = {
    timezone: 'America/Indiana/Indianapolis', bedtime: '20:00',
    nap: {min: 60, ideal: 75, max: 90},
    first: {min: 60, ideal: 75, max: 90},
    second: {min: 120, ideal: 135, max: 150},
    later: {min: 120, ideal: 135, max: 150},
    final: {min: 120, ideal: 150, max: 180}
  };
  const copy = x => JSON.parse(JSON.stringify(x));
  const pad = n => String(n).padStart(2, '0');
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  function parts(value, tz) {
    const d = new Date(value);
    if (!Number.isFinite(+d)) throw Error('Invalid timestamp.');
    const p = {};
    new Intl.DateTimeFormat('en-US', {timeZone:tz, year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d).forEach(x => p[x.type] = x.value);
    return {date:`${p.year}-${p.month}-${p.day}`, time:`${p.hour}:${p.minute}`};
  }
  function wall(date, time, tz) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) throw Error('Use a valid date and 24-hour time.');
    const target = Date.parse(`${date}T${time}:00Z`);
    if (!Number.isFinite(target) || new Date(target).toISOString().slice(0,10) !== date) throw Error('Invalid calendar date.');
    let guess = target;
    for (let i=0; i<4; i++) {
      const p = parts(guess,tz);
      const represented = Date.parse(`${p.date}T${p.time}:00Z`);
      guess += target-represented;
    }
    const p = parts(guess,tz);
    if (p.date !== date || p.time !== time) throw Error('This local time does not exist because the clocks change.');
    for (const delta of [-120,-90,-60,-30,30,60,90,120]) {
      const other=parts(guess+delta*60000,tz);
      if (other.date===date && other.time===time) throw Error('This local time occurs twice because the clocks change. V1 needs an unambiguous daytime entry.');
    }
    return new Date(guess).toISOString();
  }
  function validateSettings(s) {
    if (!s || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s.bedtime)) throw Error('Enter a valid bedtime.');
    try { if(typeof s.timezone!=='string'||!s.timezone.trim())throw Error();parts(Date.now(),s.timezone); } catch { throw Error('Enter a valid IANA timezone, such as America/Indiana/Indianapolis.'); }
    for (const key of ['nap','first','second','later','final', ...['short','long'].filter(k=>s[k]!==undefined)]) {
      const r=s[key];
      if (!r || !['min','ideal','max'].every(k=>Number.isInteger(r[k]) && r[k]>=1 && r[k]<=600) || r.min>r.ideal || r.ideal>r.max) throw Error(`${key}: use whole minutes with minimum ≤ preferred ≤ maximum (1–600).`);
    }
    const {target,max}=napCounts(s);
    if(![target,max].every(n=>Number.isInteger(n)&&n>=0&&n<=6)||target>max)
      throw Error('Use a daily nap target and maximum between 0 and 6, with target at or below maximum.');
    return s;
  }
  const napCounts=s=>({target:s.napTarget===undefined?3:s.napTarget,max:s.napMax===undefined?6:s.napMax});
  const napProfiles=s=>({standard:s.nap,short:s.short||{min:20,ideal:35,max:45},long:s.long||{min:90,ideal:105,max:120}});
  function validateDay(day,s,now=Date.now()) {
    const naps=[...(day.naps||[])].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
    let previous=day.morning ? Date.parse(day.morning) : -Infinity;
    if (day.morning && (!Number.isFinite(previous) || parts(previous,s.timezone).date!==day.date || previous>now)) throw Error('Morning wake must be on the selected day and not in the future.');
    let activeCount=0;
    for (const n of naps) {
      if(n.end===null){
        const a=Date.parse(n.start), b=Date.parse(n.expectedEnd);
        if(++activeCount>1)throw Error('More than one active nap was found. Cancel the extra active entry before planning.');
        if(!Number.isFinite(a)||a>now)throw Error('An active nap must have an actual start time, not a future start.');
        if(!Number.isFinite(b)||b<=a)throw Error('Expected wake must be after nap start.');
        if(parts(a,s.timezone).date!==day.date||parts(b,s.timezone).date!==day.date)throw Error('Keep the active nap and expected wake within the selected day.');
        if(a<previous)throw Error('Naps overlap, or a nap starts before morning wake. Correct the recorded times.');
        previous=Infinity;continue;
      }
      const a=Date.parse(n.start), b=Date.parse(n.end);
      if (!Number.isFinite(a) || !Number.isFinite(b) || b<=a) throw Error('Nap end must be after nap start.');
      if (parts(a,s.timezone).date!==day.date || parts(b,s.timezone).date!==day.date) throw Error('V1 records daytime naps within one calendar day.');
      if (a<previous) throw Error('Naps overlap, or a nap starts before morning wake. Correct the recorded times.');
      if (b>now) throw Error('Actual nap times cannot be in the future.');
      previous=b;
    }
    return naps;
  }
  function allocate(segments,total) {
    const lo=segments.reduce((a,s)=>a+s.min,0), hi=segments.reduce((a,s)=>a+s.max,0);
    if(total<lo || total>hi) return null;
    // Convex box-constrained least squares, then integer-minute apportionment.
    const scale=s=>Math.max(15,s.max-s.min);
    let left=-1e6,right=1e6;
    for(let n=0;n<70;n++) {
      const m=(left+right)/2;
      const sum=segments.reduce((a,s)=>a+clamp(s.ideal+m*scale(s)*scale(s),s.min,s.max),0);
      if(sum<total) left=m; else right=m;
    }
    const vals=segments.map(s=>Math.floor(clamp(s.ideal+((left+right)/2)*scale(s)*scale(s),s.min,s.max)+1e-7));
    let remain=total-vals.reduce((a,b)=>a+b,0);
    while(remain>0) {
      let best=-1,cost=Infinity;
      segments.forEach((s,i)=>{if(vals[i]<s.max){const c=(2*(vals[i]-s.ideal)+1)/(scale(s)*scale(s));if(c<cost){cost=c;best=i;}}});
      if(best<0) throw Error('Schedule allocation failed.');
      vals[best]++; remain--;
    }
    const score=segments.reduce((a,s,i)=>a+Math.pow((vals[i]-s.ideal)/scale(s),2),0)/segments.length;
    return {vals,score};
  }
  function planningAnchor(day,s,now=Date.now()) {
    validateSettings(s);
    const all=validateDay(day,s,now),naps=all.filter(n=>n.end!==null),activeNap=all.find(n=>n.end===null)||null;
    const activeInfo=activeNap?{activeNap,expectedWake:Date.parse(activeNap.expectedEnd),sleepElapsed:Math.max(0,Math.floor((now-Date.parse(activeNap.start))/60000))}:{};
    const anchor=activeNap?Date.parse(activeNap.expectedEnd):naps.length ? Date.parse(naps[naps.length-1].end) : (day.morning ? Date.parse(day.morning) : null);
    if(anchor===null) return {status:'empty',events:[],message:'Enter morning wake or import a completed nap to plan the day.'};
    const target=Date.parse(wall(day.date,day.bedtime||s.bedtime,s.timezone));
    if(activeNap&&now>=anchor)return {status:'active-overdue',events:[],anchor,target,elapsed:0,...activeInfo,message:'Still marked asleep. The expected wake time has passed. Update it or record the actual wake to refresh the remaining plan.'};
    const elapsed=Math.max(0,Math.ceil((now-anchor)/60000));
    return {anchor,target,elapsed,...activeInfo};
  }
  function plan(day,s,now=Date.now()) {
    const base=planningAnchor(day,s,now);
    if(base.status)return base;
    const {anchor,target,elapsed,activeNap,...activeDetails}=base;
    const naps=day.naps||[],activeInfo=activeNap?{activeNap,...activeDetails}:{};
    if(now>=target) return {status:'past',events:[],anchor,target,elapsed,...activeInfo,message:'The chosen bedtime has arrived. Actual records are kept; start a new day with a morning wake entry.'};
    const candidates=[];
    for(let count=0;count<=6;count++) {
      const seg=[];
      for(let i=0;i<count;i++) {
        const index=naps.length+i;
        const w=index===0?s.first:(index===1?s.second:s.later);
        seg.push({...w,kind:'awake'}, {...s.nap,kind:'nap'});
      }
      seg.push({...s.final,kind:'final'});
      const original={...seg[0]};
      const overdue=elapsed>seg[0].max;
      seg[0].min=Math.max(seg[0].min,elapsed);
      seg[0].max=Math.max(seg[0].max,elapsed);
      const low=seg.reduce((a,x)=>a+x.min,0), high=seg.reduce((a,x)=>a+x.max,0);
      const wanted=Math.round((target-anchor)/60000),total=clamp(wanted,low,high);
      const a=allocate(seg,total);
      let cursor=anchor;
      const events=seg.map((x,i)=>{const e={kind:x.kind,start:cursor,end:cursor+a.vals[i]*60000,minutes:a.vals[i]};cursor=e.end;return e;});
      candidates.push({count,events,bedtime:cursor,target,anchor,elapsed,overdue,original,...activeInfo,
        deviation:Math.round((cursor-target)/60000),score:a.score,
        slack:Math.min(total-low,high-total),earliest:anchor+low*60000,latest:anchor+high*60000});
    }
    candidates.sort((a,b)=>Math.abs(a.deviation)-Math.abs(b.deviation) || (Number(a.overdue)-Number(b.overdue)) || a.score-b.score || a.count-b.count);
    const result=candidates[0];
    result.status=result.deviation ? 'adjust' : (result.overdue?'overdue':'fit');
    result.message=result.deviation ? `No schedule reaches your chosen bedtime within the remaining duration limits. The nearest plan is ${Math.abs(result.deviation)} minutes ${result.deviation>0?'later':'earlier'}.` : (result.slack===0?'This plan fits exactly at a boundary of your limits. Any change will need a fresh calculation.':'This plan fits your bedtime and duration limits.');
    if(result.overdue) result.message+=' The current wake window has already exceeded its maximum; the plan assumes the next transition happens now.';
    if(activeNap)result.message+=' Remaining times assume the expected wake; the actual wake will recalculate them.';
    return result;
  }
  function parseOCR(text,now,tz,preferredMinutes=defaults.nap.ideal) {
    let t=String(text||'').replace(/[\u00a0\u202f]/g,' ').replace(/\r/g,'').trim();
    if(!t) return {error:'No text was received. Use a screenshot showing Start Time and End Time, or enter the nap manually.'};
    // Saved Huckleberry sleep details have no Start/End labels. Only accept
    // the bounded Details section, never clock values from the day behind it.
    const lines=t.split('\n').map(line=>line.trim()).filter(Boolean);
    const details=lines.map((line,i)=>/^details$/i.test(line)?i:-1).filter(i=>i>=0);
    if(details.length){
      if(details.length!==1)return {error:'More than one Details section was found. Open one completed nap and try again.'};
      const tail=lines.slice(details[0]+1),stop=tail.findIndex(line=>/^(?:notes|edit|done)$/i.test(line));
      const block=stop<0?tail:tail.slice(0,stop);
      const sleep=block[0]&&block[0].match(/^.+?\s+slept\s+for\s+((?:\d+\s*h(?:ours?|rs?)?\s*)?(?:\d+\s*m(?:in(?:ute)?s?)?)?)$/i);
      if(block.length!==3||!sleep||!sleep[1].trim())return {error:'Could not read a single completed sleep Details entry. Open its date and time range, or enter the nap manually.'};
      const dateText=block[1].match(/^(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\s+)?([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/i);
      const months={january:1,jan:1,february:2,feb:2,march:3,mar:3,april:4,apr:4,may:5,june:6,jun:6,july:7,jul:7,august:8,aug:8,september:9,sep:9,sept:9,october:10,oct:10,november:11,nov:11,december:12,dec:12};
      if(!dateText||!months[dateText[1].toLowerCase()])return {error:'The sleep Details date was not readable. Use its English month/day/year date, or enter the nap manually.'};
      const date=`${dateText[3]}-${pad(months[dateText[1].toLowerCase()])}-${pad(Number(dateText[2]))}`;
      const range=block[2].match(/^(\d{1,2}:[0-5]\d\s*[ap]\.?\s*m\.?)\s*[-\u2013\u2014]\s*(\d{1,2}:[0-5]\d\s*[ap]\.?\s*m\.?)$/i);
      if(!range)return {error:'The sleep Details time range needs a readable start and end with AM/PM. Enter or confirm the times manually.'};
      // Reuse the existing timezone, future/overnight checks and duration review.
      t=`Start Time\n${date}, ${range[1]}\nEnd Time\n${date}, ${range[2]}\nDuration\n${sleep[1]}`;
    }
    const labels=[...t.matchAll(/\b(start\s*time|end\s*time)\b\s*:?/gi)];
    const startOnly=labels.length===1&&/^start/i.test(labels[0][1]);
    if(!startOnly&&(labels.length!==2 || !/^start/i.test(labels[0][1]) || !/^end/i.test(labels[1][1]))) return {error:'Could not identify a single labeled Start Time and optional End Time. Enter or confirm the times manually.'};
    function read(block) {
      const clock=block.match(/\b(\d{1,2}):([0-5]\d)(?::[0-5]\d)?\s*([ap]\.?\s*m\.?)?/i);
      if(!clock) throw Error('A labeled time was not readable.');
      let h=Number(clock[1]);const suffix=(clock[3]||'').replace(/[.\s]/g,'').toLowerCase();
      if(suffix){if(h<1||h>12)throw Error('Invalid 12-hour clock value.');h=h%12+(suffix==='pm'?12:0);}else if(h>23)throw Error('Invalid hour.');
      const before=block.slice(0,clock.index),dateMatch=before.match(/\b(\d{4}-\d{2}-\d{2})\b/);
      let date,assumed=false;
      if(/\byesterday\b/i.test(before)) {const noon=wall(parts(now,tz).date,'12:00',tz);date=parts(Date.parse(noon)-86400000,tz).date;}
      else if(/\btoday\b/i.test(before)) date=parts(now,tz).date;
      else if(dateMatch) date=dateMatch[1];
      else if(before.replace(/[\s,:]/g,'')==='') {date=parts(now,tz).date;assumed=true;}
      else throw Error('Unrecognized date text. V1 supports Today, Yesterday, or YYYY-MM-DD.');
      // Ambiguous 1–12 without AM/PM requires manual confirmation.
      if(!suffix && h>=1 && h<=12) assumed=true;
      return {iso:wall(date,`${pad(h)}:${clock[2]}`,tz),assumed};
    }
    try {
      const a=read(t.slice(labels[0].index+labels[0][0].length,startOnly?undefined:labels[1].index));
      if(startOnly){
        if(Date.parse(a.iso)>now)throw Error('The imported start time is in the future. Check the date and AM/PM.');
        const goal=t.match(/\b(?:goal(?:\s*time)?|target\s*wake(?:\s*time)?|expected\s*wake(?:\s*time)?)\s*:?\s*([^\n]*(?:\n[^\n]+)?)/i);
        const expectedEnd=goal?read(goal[1]).iso:new Date(Date.parse(a.iso)+preferredMinutes*60000).toISOString();
        if(Date.parse(expectedEnd)<=Date.parse(a.iso)||parts(expectedEnd,tz).date!==parts(a.iso,tz).date)throw Error('Check the expected wake time or enter it manually.');
        const running=/\b(?:running|in\s*progress|currently\s*sleeping|asleep)\b/i.test(t);
        const messages=[goal?'Expected wake extracted from the timer goal; please review.':'Expected wake uses your preferred nap duration; you can change it.'];
        if(!running)messages.push('No End Time was found. Confirm that this nap is still in progress.');
        if(a.assumed)messages.push('Check the date and AM/PM carefully.');
        return {kind:'active',start:a.iso,end:null,expectedEnd,estimateSource:goal?'goal':'preferred',date:parts(a.iso,tz).date,messages,needsActiveConfirmation:!running};
      }
      const b=read(t.slice(labels[1].index+labels[1][0].length));
      if(Date.parse(b.iso)<=Date.parse(a.iso)) throw Error('End time is not after start time. Check AM/PM and dates.');
      if(Date.parse(b.iso)>now) throw Error('The imported nap ends in the future. Check AM/PM and dates.');
      if(parts(a.iso,tz).date!==parts(b.iso,tz).date)throw Error('V1 imports daytime naps within one calendar day.');
      const messages=[];
      if(a.assumed||b.assumed) messages.push('A date or AM/PM marker was missing. Check both times carefully.');
      const duration=Math.round((Date.parse(b.iso)-Date.parse(a.iso))/60000);
      const dm=t.match(/\bduration\s*:?\s*(?:(\d+)\s*(?:h(?:ours?|rs?)?)\s*)?(?:(\d+)\s*(?:m(?:in(?:ute)?s?)?))\b/i);
      if(dm && (dm[1]||dm[2]) && Math.abs((Number(dm[1]||0)*60+Number(dm[2]||0))-duration)>2) messages.push('Displayed duration does not match the extracted start/end times.');
      return {start:a.iso,end:b.iso,date:parts(a.iso,tz).date,messages};
    } catch(e) {return {error:e.message};}
  }
  function napKey(start,end) {return `nap_${start.replace(/[^0-9]/g,'')}_${end===null?'active':end.replace(/[^0-9]/g,'')}`;}
  function reduce(records) {
    const groups={}, conflicts=[];
    for(const r of records) {if(r.schema!==1 || !r.entity || !r.id || !Number.isFinite(Date.parse(r.at))) throw Error('An unreadable event record was found. No records have been changed.');(groups[r.entity]||(groups[r.entity]=[])).push(r);}
    const latest={};
    for(const [entity,events] of Object.entries(groups)) {
      const byId=Object.fromEntries(events.map(e=>[e.id,e])),depths={};
      const depth=(e,seen=new Set())=>{if(depths[e.id]!==undefined)return depths[e.id];if(seen.has(e.id))throw Error('A cyclic revision history was found.');seen.add(e.id);return depths[e.id]=e.base?(byId[e.base]?depth(byId[e.base],seen)+1:1):0;};
      // A late duplicate original import must never replace a correction.
      events.sort((a,b)=>depth(a)-depth(b)||a.at.localeCompare(b.at)||a.id.localeCompare(b.id));
      latest[entity]=events[events.length-1];
      const winner=latest[entity];
      // Competing branches at the same revision depth need review.
      const siblings=events.filter(e=>depth(e)===depth(winner));
      if(siblings.length>1 && new Set(siblings.map(e=>JSON.stringify([e.deleted,e.value]))).size>1) conflicts.push(entity);
    }
    return {latest,conflicts};
  }
  return {defaults,copy,pad,parts,wall,validateSettings,validateDay,napCounts,napProfiles,planningAnchor,allocate,plan,parseOCR,napKey,reduce};
})();
if(typeof module!=='undefined' && module.exports) module.exports=WW;

/* Minute-resolution planner for wake windows, appointments and nap profiles. */
const WWPlanning = (() => {
  const W=typeof WW!=='undefined'?WW:require('./core.js');
  const minute=60000;
  const identity=n=>n.entity||n.start;
  const overlap=(a,b,c,d)=>a<d&&b>c;
  function validatePlanning(v,date,s){
    if(!v||!Array.isArray(v.awake)||!Array.isArray(v.pins)||v.awake.length>12||v.pins.length>6)throw Error('Planning data must contain up to 12 awake periods and 6 nap pins.');
    const ids=new Set(),ordinals=new Set();
    for(const x of [...v.awake,...v.pins]){if(!x||typeof x.id!=='string'||!x.id||x.id.length>100||ids.has(x.id))throw Error('Each planning entry needs a unique ID.');ids.add(x.id);}
    for(const a of v.awake){
      if(typeof a.label!=='string'||a.label.length>80)throw Error('Use an appointment label of at most 80 characters.');
      if(!Number.isFinite(Date.parse(a.start))||!Number.isFinite(Date.parse(a.end))||Date.parse(a.end)<=Date.parse(a.start))throw Error('Awake period end must be after start.');
      if(W.parts(a.start,s.timezone).date!==date||W.parts(a.end,s.timezone).date!==date)throw Error('Keep an awake period within its selected day.');
    }
    for(const p of v.pins){
      if(!Number.isInteger(p.ordinal)||p.ordinal<1||p.ordinal>50||ordinals.has(p.ordinal))throw Error('Only one pin is allowed per nap number.');ordinals.add(p.ordinal);
      if(!Array.isArray(p.anchors)||p.anchors.some(x=>typeof x!=='string')||p.anchors.length>=p.ordinal)throw Error('Nap pin history is invalid.');
      if(p.start!==null&&(!Number.isFinite(Date.parse(p.start))||W.parts(p.start,s.timezone).date!==date))throw Error('A pinned start must be on its selected day.');
      if(p.minutes!==null&&(!Number.isInteger(p.minutes)||p.minutes<1||p.minutes>600))throw Error('Pinned duration must be whole minutes between 1 and 600.');
      if(p.profile!==undefined&&p.profile!==null&&!Object.prototype.hasOwnProperty.call(W.napProfiles(s),p.profile))throw Error('Choose a valid nap profile.');
      if(p.start===null&&p.minutes===null&&!p.profile)throw Error('Pin a start, duration or profile, or release the pin.');
    }
    return v;
  }
  function alternatives(day,s,now=Date.now(),compare=false,exactCount=null){
    const data=validatePlanning(day.planning||{awake:[],pins:[]},day.date,s);
    const base=W.planningAnchor(day,s,now),actual=W.validateDay(day,s,now),countActual=actual.length;
    const notes=[];
    for(const a of data.awake){
      if(actual.some(n=>n.end!==null&&overlap(Date.parse(n.start),Date.parse(n.end),Date.parse(a.start),Date.parse(a.end))))
        notes.push(`Recorded sleep overlaps ${a.label||'an awake period'}. Actual times are preserved.`);
    }
    const changedHistory=p=>p.anchors.some((id,i)=>!actual[i]||identity(actual[i])!==id);
    const pins=data.pins.filter(p=>p.ordinal>countActual||changedHistory(p));
    const blocked=(message,reason,blocker)=>[{...base,status:'blocked',events:[],message,reason,notes,pins,blocker}];
    if(day.planningConflict)return blocked('Both parents edited the day plan. Review the saved versions and choose the appointments and pins to use.','concurrent-plans');
    if(pins.some(changedHistory))return blocked('Earlier nap history changed. Release the affected pins and pin the new suggestions if needed.','history');
    if(pins.some(p=>p.start!==null&&Date.parse(p.start)<now))return blocked('A pinned nap start has passed. Log the nap, move its start, or release the pin.','expired-pin');
    const activeAppointment=base.activeNap&&data.awake.find(a=>overlap(Date.parse(base.activeNap.start),base.expectedWake,Date.parse(a.start),Date.parse(a.end)));
    if(activeAppointment){
      notes.push('The current nap or its expected wake overlaps an awake period.');
      if(base.status!=='active-overdue')return blocked('The current nap estimate overlaps a keep-awake period. Update expected wake or move the appointment.','active-overlap',{appointment:activeAppointment});
    }
    if(base.status)return [{...base,notes,pins}];
    const {anchor,target,elapsed}=base;
    const horizon=Math.floor((Date.parse(W.wall(day.date,'23:59',s.timezone))-anchor)/minute);
    const relative=t=>(Date.parse(t)-anchor)/minute;
    const periods=data.awake.filter(a=>Date.parse(a.end)>Math.max(now,anchor)).map(a=>({...a,start:relative(a.start),end:relative(a.end)}));
    const minimumBed=Math.ceil(Math.max(0,...periods.map(a=>a.end)));
    const wanted=Math.round((target-anchor)/minute);
    const {max,target:napTarget}=W.napCounts(s),limit=Math.max(0,max-countActual);
    const required=Math.max(0,...pins.map(p=>p.ordinal-countActual));
    if(required>limit)return blocked(`Nap ${countActual+required} is pinned but the daily maximum is ${max}. Release the pin or raise the maximum.`,'pin-count');
    const profiles=W.napProfiles(s);
    const late=day.morning&&W.parts(day.morning,s.timezone).time>='07:00';
    const wakeRange=index=>index===0?(late?s.second:s.first):index===1?s.second:s.later;
    const cost=(r,v)=>((v-r.ideal)/Math.max(15,r.max-r.min))**2;
    const event=(kind,start,end)=>({kind,start:anchor+start*minute,end:anchor+end*minute,minutes:end-start});
    const rank=(a,b)=>Math.abs(a.deviation)-Math.abs(b.deviation)||a.targetGap-b.targetGap||a.score-b.score||a.count-b.count;
    // For a given cursor and nap count, future constraints are independent of earlier durations.
    // Keep the cheapest path to each cursor, retaining links for the winning timeline.
    function solve(preferred, flexible=false){
      let states=new Map([[0,{score:0}]]),results=[];
      function keep(map,end,score,previous,kind,start,details){
        if(!map.has(end)||map.get(end).score>score)map.set(end,{score,previous,event:{...event(kind,start,end),...details}});
      }
      for(let count=0;count<=limit&&states.size;count++){
        let best;
        if(count>=required&&(exactCount===null||countActual+count===exactCount)){
          for(const [cursor,state] of states){
            const low=Math.max(cursor+(flexible?1:s.final.min),minimumBed,count===0?elapsed:0);
            const high=Math.min(flexible?horizon:cursor+s.final.max,horizon);
            if(low>high)continue;
            const end=Math.max(low,Math.min(high,wanted));
            const score=(state.score+cost(s.final,end-cursor))/(2*count+1);
            const deviation=end-wanted;
            if(!best||Math.abs(deviation)<Math.abs(best.deviation)||Math.abs(deviation)===Math.abs(best.deviation)&&score<best.score)
              best={cursor,state,end,score,deviation};
          }
        }
        if(best){
          const events=[event('final',best.cursor,best.end)];
          for(let node=best.state;node.event;node=node.previous)events.push(node.event);
          const totalNaps=countActual+count;
          results.push({...base,count,totalNaps,targetGap:Math.abs(totalNaps-napTarget),events:events.reverse(),
            bedtime:anchor+best.end*minute,deviation:best.deviation,score:best.score,notes,pins,
            status:best.deviation?'adjust':'fit'});
        }
        if(count===limit)break;
        const ordinal=countActual+count+1,pin=pins.find(p=>p.ordinal===ordinal);
        const wake=wakeRange(ordinal-1),awakeStates=new Map();
        for(const [cursor,state] of states){
          const fixed=pin&&pin.start!==null?relative(pin.start)-cursor:null;
          const minimum=count===0?elapsed:0;
          const lo=Math.max(minimum, fixed??(flexible?1:wake.min));
          const hi=fixed??(flexible?horizon:wake.max);
          if(fixed!==null && fixed<1)continue;
          for(let m=lo;Number.isInteger(m)&&m<=hi&&cursor+m<=horizon;m++)
            keep(awakeStates,cursor+m,state.score+cost(wake,m),state,'awake',cursor);
        }
        const next=new Map();
        const choices=pin?.profile?[pin.profile]:pin&&pin.minutes!==null?['standard']:['standard','long'];
        for(const [cursor,state] of awakeStates){
          const nextAppointment=periods.filter(a=>a.end>cursor).reduce((first,a)=>Math.min(first,a.start),horizon);
          for(const profile of choices){
            const range=profiles[profile],fixed=pin?.minutes??null;
            const lo=fixed??range.min,hi=Math.min(fixed??range.max,nextAppointment-cursor,horizon-cursor);
            for(let m=lo;m<=hi;m++)keep(next,cursor+m,state.score+cost(range,m)+(profile===preferred?0:1),
              state,'nap',cursor,{ordinal,profile,pinned:!!pin});
          }
        }
        states=next;
      }
      return results.sort(rank);
    }
    let standard=solve('standard');
    const exact=pins.some(p=>p.start!==null||p.minutes!==null);
    if(!standard.length&&exact)standard=solve('standard',true);
    if(!standard.length){
      if(elapsed>Math.max(s.final.max,wakeRange(countActual).max))
        return blocked('The current wake window already exceeds your configured maximum. Log any missed nap or review the applicable wake-window limits in Settings.','wake-limit');
      for(const pin of pins){
        if(pin.start===null)continue;
        const appointment=data.awake.find(a=>overlap(Date.parse(pin.start),Date.parse(pin.start)+(pin.minutes||1)*minute,Date.parse(a.start),Date.parse(a.end)));
        if(appointment)return blocked('A pinned nap starts during an awake period.','pins',{pin,appointment});
      }
      if(pins.length)return blocked('No schedule fits the saved nap pins within the wake windows, nap profiles or appointments. Move or release a pin, or review its duration profile.','pins');
      if(periods.length)return blocked(`No schedule fits around ${periods.map(a=>a.label||'the keep-awake period').join(', ')} within your limits. Review the appointment times or nap and wake-window settings.`,'appointments');
      return blocked('No bedtime fits the remaining wake-window limits today. Review the recorded wake time, nap allowance or final wake-window settings.','day-end');
    }
    const best=standard[0],selected=[best];
    if(compare&&exact){
      const last=best.events[best.events.length-1];
      if(best.deviation && target>last.start && wanted>=minimumBed && wanted<=horizon && wanted>=elapsed){
        const minutes=(target-last.start)/minute;
        selected.push({...best, bedtime:target, deviation:0, events:[...best.events.slice(0,-1),{...last,end:target,minutes}],optionLabel:'Keep target bedtime'});
      }
    }else if(compare){
      const variants=standard.slice(1).concat(solve('long').slice(0,1));
      const diverse=(a,b)=>a.count!==b.count||Math.abs(a.bedtime-b.bedtime)>=15*minute||
        a.events.some((e,i)=>e.kind==='nap'&&Math.abs(e.minutes-b.events[i].minutes)>=15);
      // Include a different count when feasible, then the strongest distinct remaining option.
      const differentCount=standard.find(p=>p.totalNaps===(best.totalNaps===2?3:2))||standard.find(p=>p.count!==best.count);
      if(differentCount)selected.push(differentCount);
      for(const p of variants.sort(rank)){
        if(selected.length===3)break;
        if(selected.every(q=>diverse(p,q)))selected.push(p);
      }
      selected.sort((a,b)=>a===best?-1:b===best?1:rank(a,b));
    }
    // Keep the top-ranked schedule and exact-time alternative. Reserve
    // remaining slots for feasible two- and three-nap days.
    if(compare){
      for(const count of [2,3]){
        const candidate=standard.find(p=>p.totalNaps===count);
        if(!candidate||selected.some(p=>p.totalNaps===count))continue;
        if(selected.length<3)selected.push(candidate);
        else{
          const i=selected.findIndex((p,i)=>i>0&&![2,3].includes(p.totalNaps)&&!p.optionLabel);
          if(i>0)selected[i]=candidate;
        }
      }
    }
    return selected.map(p=>({...p,message:(p.deviation
      ?`The closest bedtime for this option is ${Math.abs(p.deviation)} minutes ${p.deviation>0?'later':'earlier'} than target.`
      :'This plan fits the bedtime target.')+(base.activeNap?' Remaining times use the expected wake.':'')}));
  }
  // Start the solver at simulated morning wake, even when today is already underway.
  function simulateDay(date,settings,wake,bedtime,count=null){
    if(!wake||!bedtime)throw Error('Enter wake time and bedtime.');
    const morning=W.wall(date,wake,settings.timezone);
    const start=Date.parse(morning);
    const target=Date.parse(W.wall(date,bedtime,settings.timezone));
    if(target<=start)throw Error('Choose a bedtime after morning wake on the same day.');
    if(count!==null&&(!Number.isInteger(count)||count<0||count>6))
      throw Error('Choose between zero and six naps.');
    const simulated=count===null?settings:{...settings,napTarget:count,napMax:count};
    const day={date,morning,bedtime,naps:[],planning:{awake:[],pins:[]}};
    const result=alternatives(day,simulated,start,false,count)[0];
    if(!result?.bedtime)throw Error('This day extends past midnight. Try an earlier wake or fewer naps.');
    return result;
  }
  W.simulateDay=simulateDay;
  const plan=(day,s,now)=>alternatives(day,s,now)[0];
  W.validatePlanning=validatePlanning;W.napIdentity=identity;W.plan=plan;W.alternatives=alternatives;
  return W;
})();
if(typeof module!=='undefined'&&module.exports)module.exports=WWPlanning;

/* Approval snapshots store the selected timeline and the inputs used to review it. */
const WWApproval = (() => {
  const W=typeof WW!=='undefined'?WW:require('./planning.js');
  const minute=60000;
  const byOrdinal=plan=>plan.events.filter(e=>e.kind==='nap');
  function constraints(day,s){
    return {
      morning:day.morning||null,bedtime:day.bedtime||s.bedtime,planning:day.planning,
      timezone:s.timezone,counts:W.napCounts(s),profiles:W.napProfiles(s),
      first:s.first,second:s.second,later:s.later,final:s.final
    };
  }
  function basis(S){
    const {day,settings}=S;
    return {
      constraints:constraints(day,settings),
      naps:day.naps.map(n=>({entity:W.napIdentity(n),revision:n.revision,start:n.start,end:n.end,expectedEnd:n.expectedEnd||null}))
    };
  }
  function approvalHeads(records){
    const superseded=new Set(records.flatMap(r=>[r.base,...(r.value?.resolved||[])]));
    return records.filter(r=>!superseded.has(r.id)).sort((a,b)=>b.at.localeCompare(a.at)||b.id.localeCompare(a.id));
  }
  const signature=S=>JSON.stringify([S.date,S.revisions,S.day.naps.map(n=>n.revision),S.approvalVersions?.map(v=>v.id)||[],S.conflicts]);
  function saveApproval(S,plan,generatedAt){
    const {anchor,target,bedtime,events,count,totalNaps,deviation}=plan;
    return {basis:basis(S),generatedAt,plan:{anchor,target,bedtime,events,count,totalNaps,deviation}};
  }
  function changes(S,approved){
    const current=basis(S),before=approved.basis,reasons=[];
    const keys={morning:'Morning wake changed.',bedtime:'The bedtime target changed.',planning:'Appointments or nap pins changed.',
      timezone:'The household timezone changed.',counts:'The daily nap target or maximum changed.',profiles:'Nap duration profiles changed.',
      first:'The first wake-window settings changed.',second:'The second wake-window settings changed.',
      later:'Later wake-window settings changed.',final:'The final wake-window settings changed.'};
    for(const [key,message] of Object.entries(keys)){
      if(JSON.stringify(before.constraints[key])!==JSON.stringify(current.constraints[key]))reasons.push(message);
    }
    const suggested=byOrdinal(approved.plan);
    const showDifference=(ordinal,label,value,planned)=>{
      if(!value||!planned)return;
      const delta=Date.parse(value)-new Date(planned).getTime();
      if(Math.abs(delta)>10*minute)reasons.push(`Nap ${ordinal} ${label} ${Math.round(Math.abs(delta)/minute)} minutes ${delta>0?'later':'earlier'} than approved.`);
    };
    for(let i=0;i<Math.max(before.naps.length,current.naps.length);i++){
      const baseline=before.naps[i],nap=current.naps[i],ordinal=i+1;
      if(baseline&&(!nap||baseline.entity!==nap.entity)){
        reasons.push(`The recorded nap history changed at nap ${ordinal}.`);
        continue;
      }
      const planned=suggested.find(e=>e.ordinal===ordinal);
      if(!baseline&&!planned){
        reasons.push(`Nap ${ordinal} was added beyond the approved schedule.`);
        continue;
      }
      showDifference(ordinal,'started',nap.start,baseline?.start||planned?.start);
      if(nap.end)showDifference(ordinal,'ended',nap.end,baseline?.end||baseline?.expectedEnd||planned?.end);
      else showDifference(ordinal,'is expected to end',nap.expectedEnd,baseline?.expectedEnd||planned?.end);
    }
    return reasons;
  }
  function overdue(S,approved,now){
    const next=byOrdinal(approved.plan).find(e=>e.ordinal>S.day.naps.length);
    if(next&&next.start<now)return `Nap ${next.ordinal} is overdue. Log it if it happened, or use Recalculate to review your options.`;
    const active=S.day.naps.find(n=>n.end===null);
    if(active&&Date.parse(active.expectedEnd)<=now)return 'Expected wake has passed. Update expected wake or record the actual wake.';
    return '';
  }
  function expired(plan,now){
    return plan.events.some(e=>e.kind==='nap'&&e.start<now||e.kind==='final'&&e.end<now);
  }
  W.approval={approvalHeads,signature,saveApproval,changes,overdue,expired};
  return W;
})();
if(typeof module!=='undefined'&&module.exports)module.exports=WWApproval;

const HTML_TEMPLATE = "<!DOCTYPE html>\n<html lang=\"en\" data-theme=\"dark\"><head><meta charset=\"UTF-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1,viewport-fit=cover\"><title>Graham’s Day Planner</title><style>:root{color-scheme:dark;--bg:#192125;--surface:#252F33;--surface2:#2A3936;--surface3:#31534B;--text:#E9EDEB;--muted:#B4BFBD;--line:#465657;--accent:#A7C3B8;--action:#31534B;--warn:#DEC194;--danger:#EBB8B0;--icon-blue:#A4CFF2;--icon-blue-bg:#263E50;--icon-amber:#F1BE84;--icon-amber-bg:#45382E}\nhtml[data-theme=\"light\"]{color-scheme:light;--bg:#DED8CD;--surface:#E8E2D8;--surface2:#CBD8CF;--surface3:#B9CEC0;--text:#27313A;--muted:#445159;--line:#B4B7AC;--accent:#355C52;--action:#B9CEC0;--warn:#664620;--danger:#773E37;--icon-blue:#235982;--icon-blue-bg:#D7E3EA;--icon-amber:#85501F;--icon-amber-bg:#EDDBC5}\n*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--text);font:400 16px/1.45 -apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;padding:calc(64px + env(safe-area-inset-top,0px)) 16px max(env(safe-area-inset-bottom),24px)}\nh1,h2,h3,p,span,button,label,summary,input,select{color:var(--text)}h1,h2,h3,p{margin:0}h1{font-size:23px;font-weight:650;letter-spacing:-.035em}h2{font-size:20px;font-weight:500}h3{font-size:16px;font-weight:650}\n#app{max-width:480px;margin:auto}.header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}.header-tools{display:flex;gap:8px;flex-shrink:0}.date{font-size:13px;color:var(--muted);margin-top:4px}\nbutton{font:inherit;min-height:44px;border:1px solid var(--line);border-radius:12px;padding:10px 13px;background:var(--surface);color:var(--text)}button.primary,.sheet-actions .save{background:var(--action);color:var(--text);border-color:transparent}.icon-btn{padding:8px 13px}.small-btn{font-size:13px;padding:8px 11px}.muted{color:var(--muted)}button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:2px solid var(--accent);outline-offset:3px}\n.day-picker{display:flex;align-items:center;gap:10px;justify-content:space-between;margin-bottom:20px}.date-frame{width:160px;max-width:55%;padding:0;border:1px solid var(--line);border-radius:11px;background:var(--surface);overflow:hidden}.day-picker input{appearance:none;-webkit-appearance:none;color-scheme:inherit;background:transparent;border:0;width:100%;max-width:100%;height:44px;padding:0;font:inherit;font-size:14px;color:var(--text);text-align:center}\n[hidden]{display:none!important}\n.day-picker{margin-bottom:12px}\n.day-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px;margin:0 0 8px}\n.metric{display:grid;align-content:start;gap:5px;padding:9px 8px;background:var(--surface);border:1px solid var(--line);border-radius:12px}\n.metric-label{font-size:11px;color:var(--muted);line-height:1.2}\n.metric-value{font-size:14px;font-weight:650;font-variant-numeric:tabular-nums}\n.metric-edit{position:relative;text-align:left;padding:10px 8px 21px}\n.metric-sub{font-size:11px;color:var(--muted)}\n.edit-icon{position:absolute;right:10px;bottom:10px;width:13px;height:4px;border:1.3px solid var(--icon-blue);border-radius:1px;transform:rotate(-42deg)}\n.edit-icon::before{content:\"\";position:absolute;left:-3px;top:-1px;width:3px;height:3px;border-bottom:1px solid var(--icon-blue);border-left:1px solid var(--icon-blue);transform:rotate(45deg)}\n.current-state{display:flex;align-items:center;flex-wrap:wrap;gap:4px 9px;padding:2px 1px;margin-bottom:15px}\n.current-main{font-size:14px;font-weight:650}.current-sub{font-size:13px;color:var(--muted)}\n.current-state button{margin-left:auto}\n.section-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 8px;margin-bottom:9px}\n.timeline-status{display:inline-block;margin-left:7px;padding:2px 7px;border-radius:8px;background:var(--surface2);color:var(--accent);font-size:11px;font-weight:600;vertical-align:middle}\n.section-note{font-size:12px;color:var(--muted);text-align:right}\n.timeline{display:grid;gap:7px}\n.event{display:grid;grid-template-columns:32px minmax(0,1fr) auto;align-items:center;gap:10px;width:100%;text-align:left;padding:9px 11px;border-radius:13px}\n.event-symbol{display:grid;place-items:center;width:32px;height:32px;border-radius:9px;background:var(--icon-blue-bg);color:var(--icon-blue);font-size:20px;font-weight:600}\n.event-nap .event-symbol::before{content:\"\";width:14px;height:8px;border:solid currentColor;border-width:0 1.5px 2px;border-radius:0 3px 0 0;box-shadow:inset 0 -2px currentColor}\n.event-bedtime .event-symbol{background:var(--icon-amber-bg);color:var(--icon-amber)}\n.next-nap{background:var(--surface2);border-color:var(--accent)}\n.event-copy{display:grid;gap:2px;overflow-wrap:anywhere}\n.event-title{font-weight:650;font-size:14px}\n.event-time,.event-wake{font-size:13px;line-height:1.35;font-variant-numeric:tabular-nums}\n.event-wake,.event-arrow{color:var(--muted)}\n.event-arrow{font-size:19px}\n.tag{display:inline-block;font-size:11px;font-weight:500;color:var(--accent);border:1px solid var(--line);border-radius:8px;padding:1px 6px;margin-left:4px}\n.empty{color:var(--muted);padding:16px 0;font-size:14px}\n.banner{padding:13px 14px;background:var(--surface);border:1px solid var(--line);border-radius:14px;font-size:13px;line-height:1.5;margin-bottom:14px}\n.banner.warning,.sheet-error{color:var(--warn)}.banner.warning h3{color:var(--warn)}\n.guidance p{font-size:14px;margin-top:5px}.guidance .toolbar{margin-top:8px}\nfooter{border-top:1px solid var(--line);padding-top:16px;margin-top:21px}.save-state{font-size:12px;color:var(--muted);line-height:1.6}.footer-info{margin-top:16px}.toolbar{display:flex;gap:9px;flex-wrap:wrap;margin-top:13px}.footer-actions{display:grid;grid-template-columns:1fr 1.5fr 1fr;gap:7px}.footer-actions button{width:100%;padding:8px 4px;font-size:13px;font-weight:650}.footer-actions span,.icon-btn{color:var(--icon-blue)}.footer-actions button:disabled{opacity:.55}.fit-note{font-size:12px;color:var(--muted);line-height:1.6;margin-top:12px}.actions{display:none}.destructive{color:var(--danger)!important}.native-busy button,.native-busy input,.native-busy select{pointer-events:none;opacity:.65}\n.toast{position:fixed;top:max(env(safe-area-inset-top),12px);left:16px;right:16px;max-width:480px;margin:auto;padding:14px;background:var(--surface);color:var(--text);border:1px solid var(--line);border-radius:14px;z-index:200;font-size:14px;display:none}\n.backdrop{position:fixed;inset:0;background:#0007;z-index:100;display:none}.backdrop.open{display:block}.sheet{position:fixed;bottom:0;left:0;right:0;max-width:540px;margin:auto;z-index:110;border:1px solid var(--line);border-radius:24px 24px 0 0;background:var(--surface);padding:12px 18px max(env(safe-area-inset-bottom),20px);max-height:88vh;max-height:calc(100dvh - max(env(safe-area-inset-top),16px) - 20px);display:none;overflow:hidden;flex-direction:column}.sheet.open{display:flex}.sheet-open{overflow:hidden}.handle{height:4px;width:38px;border-radius:4px;background:var(--line);margin:0 auto 12px;flex-shrink:0}.sheet-header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-bottom:12px;border-bottom:1px solid var(--line);flex-shrink:0}.sheet-header h2{font-size:19px;line-height:1.3}.sheet-scroll{overflow-y:auto;overflow-x:hidden;min-height:0;-webkit-overflow-scrolling:touch;padding-top:4px}.sheet p{color:var(--muted);font-size:14px;line-height:1.5;margin:13px 0}.sheet-error{font-size:14px;line-height:1.5;margin-top:8px}.sheet-error:empty{display:none}.form-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;margin:16px 0}.field{width:100%;min-width:0}.field label{display:block;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:var(--muted);margin:0 0 7px}.field input,.field select{display:block;width:100%;max-width:100%;min-width:0;min-height:48px;background:var(--bg);color:var(--text);border:1px solid var(--line);border-radius:12px;font:inherit;font-size:16px;padding:12px}.field input[type=hidden]{display:none!important}.field input[type=time]{appearance:none;-webkit-appearance:none;box-sizing:border-box;width:100%;max-width:100%;min-width:0;min-inline-size:0;height:48px;color-scheme:inherit}.field input[type=time]::-webkit-date-and-time-value{min-width:0;text-align:left}.field input[type=time]::-webkit-datetime-edit{padding:0}.triple{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px}.triple input{padding:12px 10px}.sheet-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:19px;padding-bottom:8px}.sheet-actions button{width:100%;min-height:48px;padding:12px}.delete-save{color:var(--danger)!important;border:1px solid var(--danger)}.nap-menu{display:grid;gap:11px;margin:16px 0}.nap-menu button{text-align:left;padding:14px;background:var(--bg)}.probe-row,.constraint-row{padding:14px 0;border-bottom:1px solid var(--line);font-size:14px;line-height:1.5}.constraint-row .toolbar{margin-top:8px}.check-row{display:flex;align-items:center;gap:10px;font-size:14px;margin:13px 0}.check-row input{width:20px;height:20px;accent-color:var(--accent)}\n\n\n/* Schedule review and settings use the dashboard palette. */\n.plan-controls .toolbar{justify-content:flex-end}\n.sheet-footer{flex-shrink:0;border-top:1px solid var(--line);padding:10px 0 0;margin-top:8px}\n.plan-option{position:relative;border:1px solid var(--line);background:var(--bg);border-radius:14px;margin:9px 0;color:var(--text)}\n.plan-option:has(input:checked){background:var(--surface2);border-color:var(--accent)}\n.plan-option input{position:absolute;top:14px;left:12px;margin:0;width:17px;height:17px;accent-color:var(--accent)}\n.option-label{display:flex;align-items:center;justify-content:space-between;gap:5px;min-height:44px;padding:8px 10px;font-size:14px}\nlabel.option-label{padding-left:38px}\n.option-label .tag{margin-left:0}\n.option-grid{display:grid;grid-template-columns:minmax(0, 3fr) minmax(0, 2fr);gap:9px;align-items:start;padding:0 10px 11px;font-size:13px;overflow-wrap:anywhere}\n.option-tradeoffs{border-left:1px solid var(--line);padding-left:9px}\n.option-grid ul{margin:6px 0 0;padding:0;list-style:none;color:var(--muted)}\n.option-grid li+li{margin-top:6px}\n.option-naps li+li{border-top:1px solid var(--line);padding-top:6px}\n.option-naps span{display:block;color:var(--muted);font-size:12px}\n.option-grid p{margin:5px 0 0}\n.option-heading{margin-top:14px}\n.review-warning{padding:11px 13px;margin:9px 0;background:var(--bg);border:1px solid var(--line);border-radius:12px}\n.review-warning h3,.review-warning p{color:var(--warn)}\n.review-warning p{margin:4px 0 0}\n.change-preview{margin-top:14px}\n.change-preview dl,.rules{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:7px 10px;margin:6px 0 0;font-size:13px}\n.change-preview dl{padding:10px 12px;background:var(--surface2);border-radius:12px}\n.change-preview dt,.rules dt{color:var(--muted)}\n.change-preview dd,.rules dd{margin:0;text-align:right;font-weight:650}\n.settings-section{margin:13px 0 18px}\n.settings-section>h3{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:7px}\n.settings-section>h3 span{color:var(--muted);font-size:12px;font-weight:400}\n.settings-card{padding:10px 12px;background:var(--bg);border:1px solid var(--line);border-radius:13px}\n.settings-card p{margin:8px 0 0;font-size:13px}\n.settings-card .field input{background:var(--surface)}\n.settings-card.form-grid{margin:0}\n.setting-group + .setting-group{margin-top:9px;padding-top:9px;border-top:1px solid var(--line)}\n.setting-group h4{margin:0 0 5px;font-size:14px;font-weight:650}\n.settings-card .field label{font-size:11px;letter-spacing:0;text-transform:none;margin-bottom:4px}\n.settings-card .field input{min-height:44px;padding:8px}\n.setting-pair{grid-template-columns:repeat(2,minmax(0,1fr))}\n@media(max-width:360px){\n  body{padding-right:12px;padding-left:12px}.header-tools{gap:5px}\n  .icon-btn{padding:8px 10px}.sheet{padding-left:12px;padding-right:12px}\n  .metric-value{font-size:13px}\n}\n\n#guidanceImpact{color:var(--text)}\n.adjustment-detail{margin:14px 0}\n.adjustment-detail p,.adjustment-detail ul{margin:5px 0 0}\n.adjustment-detail ul{padding-left:19px;color:var(--muted);font-size:14px}\n.adjustment-actions{display:grid;gap:8px;margin-top:8px}\n.adjustment-actions button{text-align:left}\n\n/* Read-only day simulator */\n.sim-top,.sim-grid{display:grid;gap:10px}\n.sim-top,.sim-grid.split{grid-template-columns:repeat(2,minmax(0,1fr))}\n.sim-top{align-items:end;margin:10px 0 14px}\n.sim-top .check-row{margin:0;min-height:48px;justify-content:center;background:var(--surface2);border-radius:12px}\n.sim-controls{background:var(--bg);border-radius:15px;padding:12px}\n.sim-controls h3{margin:0 0 9px;color:var(--accent);font-size:15px}\n.sim-controls .field+.field{margin-top:10px}\n.sim-controls .field input,.sim-controls .field select{background:var(--surface);padding:7px;min-height:42px;height:42px}\n.sim-controls .field label{font-size:11px;letter-spacing:0}\n#simResults{margin:12px 0}\n#simResults .sim-grid{row-gap:0;font-variant-numeric:tabular-nums}\n.sim-cell{border-bottom:1px solid var(--line);padding:10px 8px;display:grid;align-content:start;gap:2px}\n.sim-cell small,.sim-cell span{font-size:12px;color:var(--muted)}\n.sim-cell strong{font-size:16px;line-height:1.35}\n.sim-cell.sim-good,.sim-cell.sim-warning{background:var(--surface2);border-radius:12px;border:0}\n.sim-good strong,.sim-warning strong{font-size:19px;color:var(--accent)}\n.sim-warning span,.sim-warning strong{color:var(--warn)}\n.sim-empty strong{color:var(--muted)}\n@media(max-width:380px){.sim-controls,.sim-cell{padding:8px 5px}.sim-grid{column-gap:6px}.sim-cell strong{font-size:14px}}\n</style></head><body>\n<div id=\"toast\" class=\"toast\" role=\"status\"></div><main id=\"app\">\n<header class=\"header\"><div><h1 id=\"appTitle\">Graham’s Day Planner</h1><div class=\"date\" id=\"dateText\"></div></div><div class=\"header-tools\"><button class=\"icon-btn\" onclick=\"theme()\" aria-label=\"Switch Light and Dark\">◐</button></div></header>\n<div id=\"notice\" class=\"banner warning\" hidden></div>\n<div class=\"day-picker\"><div class=\"date-frame\"><input aria-label=\"View date\" type=\"date\" id=\"viewDate\" onchange=\"changeDay(this.value)\"></div><button class=\"small-btn\" onclick=\"changeDay(WW.parts(clock(),S.settings.timezone).date)\">Today</button></div>\n<div class=\"day-metrics\" id=\"dayMetrics\">\n  <button class=\"metric metric-edit\" id=\"morningMetricButton\" onclick=\"morningSheet()\" aria-haspopup=\"dialog\">\n    <span class=\"metric-label\">Morning Wake</span><span class=\"metric-value\" id=\"morningMetric\"></span><span class=\"edit-icon\" aria-hidden=\"true\"></span>\n  </button>\n  <button class=\"metric metric-edit\" id=\"napMetricTile\" onclick=\"napCountsSheet()\" aria-haspopup=\"dialog\"><span class=\"metric-label\">Daily Naps</span><span class=\"metric-value\" id=\"napMetric\"></span><span class=\"metric-sub\" id=\"napMaxMetric\"></span><span class=\"edit-icon\" aria-hidden=\"true\"></span></button>\n  <button class=\"metric metric-edit\" id=\"bedtimeMetricTile\" onclick=\"bedtimeSheet()\" aria-haspopup=\"dialog\"><span class=\"metric-label\">Bedtime Target</span><span class=\"metric-value\" id=\"bedtimeMetric\"></span><span class=\"edit-icon\" aria-hidden=\"true\"></span></button>\n</div>\n<section class=\"current-state\" id=\"currentPanel\"><div class=\"current-main\" id=\"currentState\"></div><div class=\"current-sub\" id=\"currentSince\"></div><button class=\"small-btn\" id=\"endActive\" hidden onclick=\"finishNapSheet(activeIndex())\">End Nap</button></section>\n<section id=\"guidance\" class=\"banner warning guidance\" hidden aria-labelledby=\"guidanceTitle\">\n  <h3 id=\"guidanceTitle\"></h3>\n  <p id=\"guidanceText\"></p><p id=\"guidanceImpact\" hidden></p>\n  <div id=\"guidanceActions\" class=\"toolbar\"></div>\n</section>\n<section aria-labelledby=\"timelineTitle\">\n  <div class=\"section-head\"><h2><span id=\"timelineTitle\">Today’s Plan</span><span class=\"timeline-status\" id=\"timelineNote\" hidden></span></h2><span class=\"section-note\" id=\"napTotal\"></span></div>\n  <div class=\"timeline\" id=\"timeline\"></div>\n</section>\n<div id=\"planControls\" class=\"plan-controls\" hidden><div id=\"planActions\" class=\"toolbar\"></div></div>\n<footer><div class=\"footer-actions\">\n  <button class=\"primary\" onclick=\"addSheet()\"><span aria-hidden=\"true\">+</span> Add</button>\n  <button id=\"recalculateButton\" onclick=\"recalculate()\"><span aria-hidden=\"true\">↻</span> Recalculate</button>\n  <button onclick=\"moreSheet()\"><span aria-hidden=\"true\">⋯</span> More</button>\n</div><div class=\"toolbar\"><button class=\"small-btn\" id=\"demoAdvance\" hidden onclick=\"advanceDemo()\">Demo: +90 Minutes</button></div><div class=\"footer-info\"><div id=\"saveState\" class=\"save-state\" role=\"status\"></div><div id=\"operationState\" class=\"save-state\" role=\"status\"></div></div></footer>\n</main>\n<div class=\"backdrop\" id=\"backdrop\" onclick=\"closeSheet()\"></div><section class=\"sheet\" id=\"modal\" role=\"dialog\" aria-modal=\"true\" aria-labelledby=\"modalTitle\"><div class=\"handle\"></div><div class=\"sheet-header\"><h2 id=\"modalTitle\"></h2><button class=\"small-btn\" onclick=\"closeSheet()\">Close</button></div><div class=\"sheet-scroll\" id=\"modalScroll\"><div id=\"modalBody\"></div></div><div id=\"modalError\" class=\"sheet-error\" role=\"alert\"></div><div id=\"modalActions\" class=\"sheet-actions sheet-footer\" hidden></div></section>\n<script>/* Wake Window V1 — pure scheduling, validation, and import functions. */\nconst WW = (() => {\n  const defaults = {\n    timezone: 'America/Indiana/Indianapolis', bedtime: '20:00',\n    nap: {min: 60, ideal: 75, max: 90},\n    first: {min: 60, ideal: 75, max: 90},\n    second: {min: 120, ideal: 135, max: 150},\n    later: {min: 120, ideal: 135, max: 150},\n    final: {min: 120, ideal: 150, max: 180}\n  };\n  const copy = x => JSON.parse(JSON.stringify(x));\n  const pad = n => String(n).padStart(2, '0');\n  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));\n  function parts(value, tz) {\n    const d = new Date(value);\n    if (!Number.isFinite(+d)) throw Error('Invalid timestamp.');\n    const p = {};\n    new Intl.DateTimeFormat('en-US', {timeZone:tz, year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d).forEach(x => p[x.type] = x.value);\n    return {date:`${p.year}-${p.month}-${p.day}`, time:`${p.hour}:${p.minute}`};\n  }\n  function wall(date, time, tz) {\n    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(date) || !/^(?:[01]\\d|2[0-3]):[0-5]\\d$/.test(time)) throw Error('Use a valid date and 24-hour time.');\n    const target = Date.parse(`${date}T${time}:00Z`);\n    if (!Number.isFinite(target) || new Date(target).toISOString().slice(0,10) !== date) throw Error('Invalid calendar date.');\n    let guess = target;\n    for (let i=0; i<4; i++) {\n      const p = parts(guess,tz);\n      const represented = Date.parse(`${p.date}T${p.time}:00Z`);\n      guess += target-represented;\n    }\n    const p = parts(guess,tz);\n    if (p.date !== date || p.time !== time) throw Error('This local time does not exist because the clocks change.');\n    for (const delta of [-120,-90,-60,-30,30,60,90,120]) {\n      const other=parts(guess+delta*60000,tz);\n      if (other.date===date && other.time===time) throw Error('This local time occurs twice because the clocks change. V1 needs an unambiguous daytime entry.');\n    }\n    return new Date(guess).toISOString();\n  }\n  function validateSettings(s) {\n    if (!s || !/^(?:[01]\\d|2[0-3]):[0-5]\\d$/.test(s.bedtime)) throw Error('Enter a valid bedtime.');\n    try { if(typeof s.timezone!=='string'||!s.timezone.trim())throw Error();parts(Date.now(),s.timezone); } catch { throw Error('Enter a valid IANA timezone, such as America/Indiana/Indianapolis.'); }\n    for (const key of ['nap','first','second','later','final', ...['short','long'].filter(k=>s[k]!==undefined)]) {\n      const r=s[key];\n      if (!r || !['min','ideal','max'].every(k=>Number.isInteger(r[k]) && r[k]>=1 && r[k]<=600) || r.min>r.ideal || r.ideal>r.max) throw Error(`${key}: use whole minutes with minimum ≤ preferred ≤ maximum (1–600).`);\n    }\n    const {target,max}=napCounts(s);\n    if(![target,max].every(n=>Number.isInteger(n)&&n>=0&&n<=6)||target>max)\n      throw Error('Use a daily nap target and maximum between 0 and 6, with target at or below maximum.');\n    return s;\n  }\n  const napCounts=s=>({target:s.napTarget===undefined?3:s.napTarget,max:s.napMax===undefined?6:s.napMax});\n  const napProfiles=s=>({standard:s.nap,short:s.short||{min:20,ideal:35,max:45},long:s.long||{min:90,ideal:105,max:120}});\n  function validateDay(day,s,now=Date.now()) {\n    const naps=[...(day.naps||[])].sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));\n    let previous=day.morning ? Date.parse(day.morning) : -Infinity;\n    if (day.morning && (!Number.isFinite(previous) || parts(previous,s.timezone).date!==day.date || previous>now)) throw Error('Morning wake must be on the selected day and not in the future.');\n    let activeCount=0;\n    for (const n of naps) {\n      if(n.end===null){\n        const a=Date.parse(n.start), b=Date.parse(n.expectedEnd);\n        if(++activeCount>1)throw Error('More than one active nap was found. Cancel the extra active entry before planning.');\n        if(!Number.isFinite(a)||a>now)throw Error('An active nap must have an actual start time, not a future start.');\n        if(!Number.isFinite(b)||b<=a)throw Error('Expected wake must be after nap start.');\n        if(parts(a,s.timezone).date!==day.date||parts(b,s.timezone).date!==day.date)throw Error('Keep the active nap and expected wake within the selected day.');\n        if(a<previous)throw Error('Naps overlap, or a nap starts before morning wake. Correct the recorded times.');\n        previous=Infinity;continue;\n      }\n      const a=Date.parse(n.start), b=Date.parse(n.end);\n      if (!Number.isFinite(a) || !Number.isFinite(b) || b<=a) throw Error('Nap end must be after nap start.');\n      if (parts(a,s.timezone).date!==day.date || parts(b,s.timezone).date!==day.date) throw Error('V1 records daytime naps within one calendar day.');\n      if (a<previous) throw Error('Naps overlap, or a nap starts before morning wake. Correct the recorded times.');\n      if (b>now) throw Error('Actual nap times cannot be in the future.');\n      previous=b;\n    }\n    return naps;\n  }\n  function allocate(segments,total) {\n    const lo=segments.reduce((a,s)=>a+s.min,0), hi=segments.reduce((a,s)=>a+s.max,0);\n    if(total<lo || total>hi) return null;\n    // Convex box-constrained least squares, then integer-minute apportionment.\n    const scale=s=>Math.max(15,s.max-s.min);\n    let left=-1e6,right=1e6;\n    for(let n=0;n<70;n++) {\n      const m=(left+right)/2;\n      const sum=segments.reduce((a,s)=>a+clamp(s.ideal+m*scale(s)*scale(s),s.min,s.max),0);\n      if(sum<total) left=m; else right=m;\n    }\n    const vals=segments.map(s=>Math.floor(clamp(s.ideal+((left+right)/2)*scale(s)*scale(s),s.min,s.max)+1e-7));\n    let remain=total-vals.reduce((a,b)=>a+b,0);\n    while(remain>0) {\n      let best=-1,cost=Infinity;\n      segments.forEach((s,i)=>{if(vals[i]<s.max){const c=(2*(vals[i]-s.ideal)+1)/(scale(s)*scale(s));if(c<cost){cost=c;best=i;}}});\n      if(best<0) throw Error('Schedule allocation failed.');\n      vals[best]++; remain--;\n    }\n    const score=segments.reduce((a,s,i)=>a+Math.pow((vals[i]-s.ideal)/scale(s),2),0)/segments.length;\n    return {vals,score};\n  }\n  function planningAnchor(day,s,now=Date.now()) {\n    validateSettings(s);\n    const all=validateDay(day,s,now),naps=all.filter(n=>n.end!==null),activeNap=all.find(n=>n.end===null)||null;\n    const activeInfo=activeNap?{activeNap,expectedWake:Date.parse(activeNap.expectedEnd),sleepElapsed:Math.max(0,Math.floor((now-Date.parse(activeNap.start))/60000))}:{};\n    const anchor=activeNap?Date.parse(activeNap.expectedEnd):naps.length ? Date.parse(naps[naps.length-1].end) : (day.morning ? Date.parse(day.morning) : null);\n    if(anchor===null) return {status:'empty',events:[],message:'Enter morning wake or import a completed nap to plan the day.'};\n    const target=Date.parse(wall(day.date,day.bedtime||s.bedtime,s.timezone));\n    if(activeNap&&now>=anchor)return {status:'active-overdue',events:[],anchor,target,elapsed:0,...activeInfo,message:'Still marked asleep. The expected wake time has passed. Update it or record the actual wake to refresh the remaining plan.'};\n    const elapsed=Math.max(0,Math.ceil((now-anchor)/60000));\n    return {anchor,target,elapsed,...activeInfo};\n  }\n  function plan(day,s,now=Date.now()) {\n    const base=planningAnchor(day,s,now);\n    if(base.status)return base;\n    const {anchor,target,elapsed,activeNap,...activeDetails}=base;\n    const naps=day.naps||[],activeInfo=activeNap?{activeNap,...activeDetails}:{};\n    if(now>=target) return {status:'past',events:[],anchor,target,elapsed,...activeInfo,message:'The chosen bedtime has arrived. Actual records are kept; start a new day with a morning wake entry.'};\n    const candidates=[];\n    for(let count=0;count<=6;count++) {\n      const seg=[];\n      for(let i=0;i<count;i++) {\n        const index=naps.length+i;\n        const w=index===0?s.first:(index===1?s.second:s.later);\n        seg.push({...w,kind:'awake'}, {...s.nap,kind:'nap'});\n      }\n      seg.push({...s.final,kind:'final'});\n      const original={...seg[0]};\n      const overdue=elapsed>seg[0].max;\n      seg[0].min=Math.max(seg[0].min,elapsed);\n      seg[0].max=Math.max(seg[0].max,elapsed);\n      const low=seg.reduce((a,x)=>a+x.min,0), high=seg.reduce((a,x)=>a+x.max,0);\n      const wanted=Math.round((target-anchor)/60000),total=clamp(wanted,low,high);\n      const a=allocate(seg,total);\n      let cursor=anchor;\n      const events=seg.map((x,i)=>{const e={kind:x.kind,start:cursor,end:cursor+a.vals[i]*60000,minutes:a.vals[i]};cursor=e.end;return e;});\n      candidates.push({count,events,bedtime:cursor,target,anchor,elapsed,overdue,original,...activeInfo,\n        deviation:Math.round((cursor-target)/60000),score:a.score,\n        slack:Math.min(total-low,high-total),earliest:anchor+low*60000,latest:anchor+high*60000});\n    }\n    candidates.sort((a,b)=>Math.abs(a.deviation)-Math.abs(b.deviation) || (Number(a.overdue)-Number(b.overdue)) || a.score-b.score || a.count-b.count);\n    const result=candidates[0];\n    result.status=result.deviation ? 'adjust' : (result.overdue?'overdue':'fit');\n    result.message=result.deviation ? `No schedule reaches your chosen bedtime within the remaining duration limits. The nearest plan is ${Math.abs(result.deviation)} minutes ${result.deviation>0?'later':'earlier'}.` : (result.slack===0?'This plan fits exactly at a boundary of your limits. Any change will need a fresh calculation.':'This plan fits your bedtime and duration limits.');\n    if(result.overdue) result.message+=' The current wake window has already exceeded its maximum; the plan assumes the next transition happens now.';\n    if(activeNap)result.message+=' Remaining times assume the expected wake; the actual wake will recalculate them.';\n    return result;\n  }\n  function parseOCR(text,now,tz,preferredMinutes=defaults.nap.ideal) {\n    let t=String(text||'').replace(/[\\u00a0\\u202f]/g,' ').replace(/\\r/g,'').trim();\n    if(!t) return {error:'No text was received. Use a screenshot showing Start Time and End Time, or enter the nap manually.'};\n    // Saved Huckleberry sleep details have no Start/End labels. Only accept\n    // the bounded Details section, never clock values from the day behind it.\n    const lines=t.split('\\n').map(line=>line.trim()).filter(Boolean);\n    const details=lines.map((line,i)=>/^details$/i.test(line)?i:-1).filter(i=>i>=0);\n    if(details.length){\n      if(details.length!==1)return {error:'More than one Details section was found. Open one completed nap and try again.'};\n      const tail=lines.slice(details[0]+1),stop=tail.findIndex(line=>/^(?:notes|edit|done)$/i.test(line));\n      const block=stop<0?tail:tail.slice(0,stop);\n      const sleep=block[0]&&block[0].match(/^.+?\\s+slept\\s+for\\s+((?:\\d+\\s*h(?:ours?|rs?)?\\s*)?(?:\\d+\\s*m(?:in(?:ute)?s?)?)?)$/i);\n      if(block.length!==3||!sleep||!sleep[1].trim())return {error:'Could not read a single completed sleep Details entry. Open its date and time range, or enter the nap manually.'};\n      const dateText=block[1].match(/^(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),?\\s+)?([A-Za-z]+)\\s+(\\d{1,2}),?\\s+(\\d{4})$/i);\n      const months={january:1,jan:1,february:2,feb:2,march:3,mar:3,april:4,apr:4,may:5,june:6,jun:6,july:7,jul:7,august:8,aug:8,september:9,sep:9,sept:9,october:10,oct:10,november:11,nov:11,december:12,dec:12};\n      if(!dateText||!months[dateText[1].toLowerCase()])return {error:'The sleep Details date was not readable. Use its English month/day/year date, or enter the nap manually.'};\n      const date=`${dateText[3]}-${pad(months[dateText[1].toLowerCase()])}-${pad(Number(dateText[2]))}`;\n      const range=block[2].match(/^(\\d{1,2}:[0-5]\\d\\s*[ap]\\.?\\s*m\\.?)\\s*[-\\u2013\\u2014]\\s*(\\d{1,2}:[0-5]\\d\\s*[ap]\\.?\\s*m\\.?)$/i);\n      if(!range)return {error:'The sleep Details time range needs a readable start and end with AM/PM. Enter or confirm the times manually.'};\n      // Reuse the existing timezone, future/overnight checks and duration review.\n      t=`Start Time\\n${date}, ${range[1]}\\nEnd Time\\n${date}, ${range[2]}\\nDuration\\n${sleep[1]}`;\n    }\n    const labels=[...t.matchAll(/\\b(start\\s*time|end\\s*time)\\b\\s*:?/gi)];\n    const startOnly=labels.length===1&&/^start/i.test(labels[0][1]);\n    if(!startOnly&&(labels.length!==2 || !/^start/i.test(labels[0][1]) || !/^end/i.test(labels[1][1]))) return {error:'Could not identify a single labeled Start Time and optional End Time. Enter or confirm the times manually.'};\n    function read(block) {\n      const clock=block.match(/\\b(\\d{1,2}):([0-5]\\d)(?::[0-5]\\d)?\\s*([ap]\\.?\\s*m\\.?)?/i);\n      if(!clock) throw Error('A labeled time was not readable.');\n      let h=Number(clock[1]);const suffix=(clock[3]||'').replace(/[.\\s]/g,'').toLowerCase();\n      if(suffix){if(h<1||h>12)throw Error('Invalid 12-hour clock value.');h=h%12+(suffix==='pm'?12:0);}else if(h>23)throw Error('Invalid hour.');\n      const before=block.slice(0,clock.index),dateMatch=before.match(/\\b(\\d{4}-\\d{2}-\\d{2})\\b/);\n      let date,assumed=false;\n      if(/\\byesterday\\b/i.test(before)) {const noon=wall(parts(now,tz).date,'12:00',tz);date=parts(Date.parse(noon)-86400000,tz).date;}\n      else if(/\\btoday\\b/i.test(before)) date=parts(now,tz).date;\n      else if(dateMatch) date=dateMatch[1];\n      else if(before.replace(/[\\s,:]/g,'')==='') {date=parts(now,tz).date;assumed=true;}\n      else throw Error('Unrecognized date text. V1 supports Today, Yesterday, or YYYY-MM-DD.');\n      // Ambiguous 1–12 without AM/PM requires manual confirmation.\n      if(!suffix && h>=1 && h<=12) assumed=true;\n      return {iso:wall(date,`${pad(h)}:${clock[2]}`,tz),assumed};\n    }\n    try {\n      const a=read(t.slice(labels[0].index+labels[0][0].length,startOnly?undefined:labels[1].index));\n      if(startOnly){\n        if(Date.parse(a.iso)>now)throw Error('The imported start time is in the future. Check the date and AM/PM.');\n        const goal=t.match(/\\b(?:goal(?:\\s*time)?|target\\s*wake(?:\\s*time)?|expected\\s*wake(?:\\s*time)?)\\s*:?\\s*([^\\n]*(?:\\n[^\\n]+)?)/i);\n        const expectedEnd=goal?read(goal[1]).iso:new Date(Date.parse(a.iso)+preferredMinutes*60000).toISOString();\n        if(Date.parse(expectedEnd)<=Date.parse(a.iso)||parts(expectedEnd,tz).date!==parts(a.iso,tz).date)throw Error('Check the expected wake time or enter it manually.');\n        const running=/\\b(?:running|in\\s*progress|currently\\s*sleeping|asleep)\\b/i.test(t);\n        const messages=[goal?'Expected wake extracted from the timer goal; please review.':'Expected wake uses your preferred nap duration; you can change it.'];\n        if(!running)messages.push('No End Time was found. Confirm that this nap is still in progress.');\n        if(a.assumed)messages.push('Check the date and AM/PM carefully.');\n        return {kind:'active',start:a.iso,end:null,expectedEnd,estimateSource:goal?'goal':'preferred',date:parts(a.iso,tz).date,messages,needsActiveConfirmation:!running};\n      }\n      const b=read(t.slice(labels[1].index+labels[1][0].length));\n      if(Date.parse(b.iso)<=Date.parse(a.iso)) throw Error('End time is not after start time. Check AM/PM and dates.');\n      if(Date.parse(b.iso)>now) throw Error('The imported nap ends in the future. Check AM/PM and dates.');\n      if(parts(a.iso,tz).date!==parts(b.iso,tz).date)throw Error('V1 imports daytime naps within one calendar day.');\n      const messages=[];\n      if(a.assumed||b.assumed) messages.push('A date or AM/PM marker was missing. Check both times carefully.');\n      const duration=Math.round((Date.parse(b.iso)-Date.parse(a.iso))/60000);\n      const dm=t.match(/\\bduration\\s*:?\\s*(?:(\\d+)\\s*(?:h(?:ours?|rs?)?)\\s*)?(?:(\\d+)\\s*(?:m(?:in(?:ute)?s?)?))\\b/i);\n      if(dm && (dm[1]||dm[2]) && Math.abs((Number(dm[1]||0)*60+Number(dm[2]||0))-duration)>2) messages.push('Displayed duration does not match the extracted start/end times.');\n      return {start:a.iso,end:b.iso,date:parts(a.iso,tz).date,messages};\n    } catch(e) {return {error:e.message};}\n  }\n  function napKey(start,end) {return `nap_${start.replace(/[^0-9]/g,'')}_${end===null?'active':end.replace(/[^0-9]/g,'')}`;}\n  function reduce(records) {\n    const groups={}, conflicts=[];\n    for(const r of records) {if(r.schema!==1 || !r.entity || !r.id || !Number.isFinite(Date.parse(r.at))) throw Error('An unreadable event record was found. No records have been changed.');(groups[r.entity]||(groups[r.entity]=[])).push(r);}\n    const latest={};\n    for(const [entity,events] of Object.entries(groups)) {\n      const byId=Object.fromEntries(events.map(e=>[e.id,e])),depths={};\n      const depth=(e,seen=new Set())=>{if(depths[e.id]!==undefined)return depths[e.id];if(seen.has(e.id))throw Error('A cyclic revision history was found.');seen.add(e.id);return depths[e.id]=e.base?(byId[e.base]?depth(byId[e.base],seen)+1:1):0;};\n      // A late duplicate original import must never replace a correction.\n      events.sort((a,b)=>depth(a)-depth(b)||a.at.localeCompare(b.at)||a.id.localeCompare(b.id));\n      latest[entity]=events[events.length-1];\n      const winner=latest[entity];\n      // Competing branches at the same revision depth need review.\n      const siblings=events.filter(e=>depth(e)===depth(winner));\n      if(siblings.length>1 && new Set(siblings.map(e=>JSON.stringify([e.deleted,e.value]))).size>1) conflicts.push(entity);\n    }\n    return {latest,conflicts};\n  }\n  return {defaults,copy,pad,parts,wall,validateSettings,validateDay,napCounts,napProfiles,planningAnchor,allocate,plan,parseOCR,napKey,reduce};\n})();\nif(typeof module!=='undefined' && module.exports) module.exports=WW;\n\n/* Minute-resolution planner for wake windows, appointments and nap profiles. */\nconst WWPlanning = (() => {\n  const W=typeof WW!=='undefined'?WW:require('./core.js');\n  const minute=60000;\n  const identity=n=>n.entity||n.start;\n  const overlap=(a,b,c,d)=>a<d&&b>c;\n  function validatePlanning(v,date,s){\n    if(!v||!Array.isArray(v.awake)||!Array.isArray(v.pins)||v.awake.length>12||v.pins.length>6)throw Error('Planning data must contain up to 12 awake periods and 6 nap pins.');\n    const ids=new Set(),ordinals=new Set();\n    for(const x of [...v.awake,...v.pins]){if(!x||typeof x.id!=='string'||!x.id||x.id.length>100||ids.has(x.id))throw Error('Each planning entry needs a unique ID.');ids.add(x.id);}\n    for(const a of v.awake){\n      if(typeof a.label!=='string'||a.label.length>80)throw Error('Use an appointment label of at most 80 characters.');\n      if(!Number.isFinite(Date.parse(a.start))||!Number.isFinite(Date.parse(a.end))||Date.parse(a.end)<=Date.parse(a.start))throw Error('Awake period end must be after start.');\n      if(W.parts(a.start,s.timezone).date!==date||W.parts(a.end,s.timezone).date!==date)throw Error('Keep an awake period within its selected day.');\n    }\n    for(const p of v.pins){\n      if(!Number.isInteger(p.ordinal)||p.ordinal<1||p.ordinal>50||ordinals.has(p.ordinal))throw Error('Only one pin is allowed per nap number.');ordinals.add(p.ordinal);\n      if(!Array.isArray(p.anchors)||p.anchors.some(x=>typeof x!=='string')||p.anchors.length>=p.ordinal)throw Error('Nap pin history is invalid.');\n      if(p.start!==null&&(!Number.isFinite(Date.parse(p.start))||W.parts(p.start,s.timezone).date!==date))throw Error('A pinned start must be on its selected day.');\n      if(p.minutes!==null&&(!Number.isInteger(p.minutes)||p.minutes<1||p.minutes>600))throw Error('Pinned duration must be whole minutes between 1 and 600.');\n      if(p.profile!==undefined&&p.profile!==null&&!Object.prototype.hasOwnProperty.call(W.napProfiles(s),p.profile))throw Error('Choose a valid nap profile.');\n      if(p.start===null&&p.minutes===null&&!p.profile)throw Error('Pin a start, duration or profile, or release the pin.');\n    }\n    return v;\n  }\n  function alternatives(day,s,now=Date.now(),compare=false,exactCount=null){\n    const data=validatePlanning(day.planning||{awake:[],pins:[]},day.date,s);\n    const base=W.planningAnchor(day,s,now),actual=W.validateDay(day,s,now),countActual=actual.length;\n    const notes=[];\n    for(const a of data.awake){\n      if(actual.some(n=>n.end!==null&&overlap(Date.parse(n.start),Date.parse(n.end),Date.parse(a.start),Date.parse(a.end))))\n        notes.push(`Recorded sleep overlaps ${a.label||'an awake period'}. Actual times are preserved.`);\n    }\n    const changedHistory=p=>p.anchors.some((id,i)=>!actual[i]||identity(actual[i])!==id);\n    const pins=data.pins.filter(p=>p.ordinal>countActual||changedHistory(p));\n    const blocked=(message,reason,blocker)=>[{...base,status:'blocked',events:[],message,reason,notes,pins,blocker}];\n    if(day.planningConflict)return blocked('Both parents edited the day plan. Review the saved versions and choose the appointments and pins to use.','concurrent-plans');\n    if(pins.some(changedHistory))return blocked('Earlier nap history changed. Release the affected pins and pin the new suggestions if needed.','history');\n    if(pins.some(p=>p.start!==null&&Date.parse(p.start)<now))return blocked('A pinned nap start has passed. Log the nap, move its start, or release the pin.','expired-pin');\n    const activeAppointment=base.activeNap&&data.awake.find(a=>overlap(Date.parse(base.activeNap.start),base.expectedWake,Date.parse(a.start),Date.parse(a.end)));\n    if(activeAppointment){\n      notes.push('The current nap or its expected wake overlaps an awake period.');\n      if(base.status!=='active-overdue')return blocked('The current nap estimate overlaps a keep-awake period. Update expected wake or move the appointment.','active-overlap',{appointment:activeAppointment});\n    }\n    if(base.status)return [{...base,notes,pins}];\n    const {anchor,target,elapsed}=base;\n    const horizon=Math.floor((Date.parse(W.wall(day.date,'23:59',s.timezone))-anchor)/minute);\n    const relative=t=>(Date.parse(t)-anchor)/minute;\n    const periods=data.awake.filter(a=>Date.parse(a.end)>Math.max(now,anchor)).map(a=>({...a,start:relative(a.start),end:relative(a.end)}));\n    const minimumBed=Math.ceil(Math.max(0,...periods.map(a=>a.end)));\n    const wanted=Math.round((target-anchor)/minute);\n    const {max,target:napTarget}=W.napCounts(s),limit=Math.max(0,max-countActual);\n    const required=Math.max(0,...pins.map(p=>p.ordinal-countActual));\n    if(required>limit)return blocked(`Nap ${countActual+required} is pinned but the daily maximum is ${max}. Release the pin or raise the maximum.`,'pin-count');\n    const profiles=W.napProfiles(s);\n    const late=day.morning&&W.parts(day.morning,s.timezone).time>='07:00';\n    const wakeRange=index=>index===0?(late?s.second:s.first):index===1?s.second:s.later;\n    const cost=(r,v)=>((v-r.ideal)/Math.max(15,r.max-r.min))**2;\n    const event=(kind,start,end)=>({kind,start:anchor+start*minute,end:anchor+end*minute,minutes:end-start});\n    const rank=(a,b)=>Math.abs(a.deviation)-Math.abs(b.deviation)||a.targetGap-b.targetGap||a.score-b.score||a.count-b.count;\n    // For a given cursor and nap count, future constraints are independent of earlier durations.\n    // Keep the cheapest path to each cursor, retaining links for the winning timeline.\n    function solve(preferred, flexible=false){\n      let states=new Map([[0,{score:0}]]),results=[];\n      function keep(map,end,score,previous,kind,start,details){\n        if(!map.has(end)||map.get(end).score>score)map.set(end,{score,previous,event:{...event(kind,start,end),...details}});\n      }\n      for(let count=0;count<=limit&&states.size;count++){\n        let best;\n        if(count>=required&&(exactCount===null||countActual+count===exactCount)){\n          for(const [cursor,state] of states){\n            const low=Math.max(cursor+(flexible?1:s.final.min),minimumBed,count===0?elapsed:0);\n            const high=Math.min(flexible?horizon:cursor+s.final.max,horizon);\n            if(low>high)continue;\n            const end=Math.max(low,Math.min(high,wanted));\n            const score=(state.score+cost(s.final,end-cursor))/(2*count+1);\n            const deviation=end-wanted;\n            if(!best||Math.abs(deviation)<Math.abs(best.deviation)||Math.abs(deviation)===Math.abs(best.deviation)&&score<best.score)\n              best={cursor,state,end,score,deviation};\n          }\n        }\n        if(best){\n          const events=[event('final',best.cursor,best.end)];\n          for(let node=best.state;node.event;node=node.previous)events.push(node.event);\n          const totalNaps=countActual+count;\n          results.push({...base,count,totalNaps,targetGap:Math.abs(totalNaps-napTarget),events:events.reverse(),\n            bedtime:anchor+best.end*minute,deviation:best.deviation,score:best.score,notes,pins,\n            status:best.deviation?'adjust':'fit'});\n        }\n        if(count===limit)break;\n        const ordinal=countActual+count+1,pin=pins.find(p=>p.ordinal===ordinal);\n        const wake=wakeRange(ordinal-1),awakeStates=new Map();\n        for(const [cursor,state] of states){\n          const fixed=pin&&pin.start!==null?relative(pin.start)-cursor:null;\n          const minimum=count===0?elapsed:0;\n          const lo=Math.max(minimum, fixed??(flexible?1:wake.min));\n          const hi=fixed??(flexible?horizon:wake.max);\n          if(fixed!==null && fixed<1)continue;\n          for(let m=lo;Number.isInteger(m)&&m<=hi&&cursor+m<=horizon;m++)\n            keep(awakeStates,cursor+m,state.score+cost(wake,m),state,'awake',cursor);\n        }\n        const next=new Map();\n        const choices=pin?.profile?[pin.profile]:pin&&pin.minutes!==null?['standard']:['standard','long'];\n        for(const [cursor,state] of awakeStates){\n          const nextAppointment=periods.filter(a=>a.end>cursor).reduce((first,a)=>Math.min(first,a.start),horizon);\n          for(const profile of choices){\n            const range=profiles[profile],fixed=pin?.minutes??null;\n            const lo=fixed??range.min,hi=Math.min(fixed??range.max,nextAppointment-cursor,horizon-cursor);\n            for(let m=lo;m<=hi;m++)keep(next,cursor+m,state.score+cost(range,m)+(profile===preferred?0:1),\n              state,'nap',cursor,{ordinal,profile,pinned:!!pin});\n          }\n        }\n        states=next;\n      }\n      return results.sort(rank);\n    }\n    let standard=solve('standard');\n    const exact=pins.some(p=>p.start!==null||p.minutes!==null);\n    if(!standard.length&&exact)standard=solve('standard',true);\n    if(!standard.length){\n      if(elapsed>Math.max(s.final.max,wakeRange(countActual).max))\n        return blocked('The current wake window already exceeds your configured maximum. Log any missed nap or review the applicable wake-window limits in Settings.','wake-limit');\n      for(const pin of pins){\n        if(pin.start===null)continue;\n        const appointment=data.awake.find(a=>overlap(Date.parse(pin.start),Date.parse(pin.start)+(pin.minutes||1)*minute,Date.parse(a.start),Date.parse(a.end)));\n        if(appointment)return blocked('A pinned nap starts during an awake period.','pins',{pin,appointment});\n      }\n      if(pins.length)return blocked('No schedule fits the saved nap pins within the wake windows, nap profiles or appointments. Move or release a pin, or review its duration profile.','pins');\n      if(periods.length)return blocked(`No schedule fits around ${periods.map(a=>a.label||'the keep-awake period').join(', ')} within your limits. Review the appointment times or nap and wake-window settings.`,'appointments');\n      return blocked('No bedtime fits the remaining wake-window limits today. Review the recorded wake time, nap allowance or final wake-window settings.','day-end');\n    }\n    const best=standard[0],selected=[best];\n    if(compare&&exact){\n      const last=best.events[best.events.length-1];\n      if(best.deviation && target>last.start && wanted>=minimumBed && wanted<=horizon && wanted>=elapsed){\n        const minutes=(target-last.start)/minute;\n        selected.push({...best, bedtime:target, deviation:0, events:[...best.events.slice(0,-1),{...last,end:target,minutes}],optionLabel:'Keep target bedtime'});\n      }\n    }else if(compare){\n      const variants=standard.slice(1).concat(solve('long').slice(0,1));\n      const diverse=(a,b)=>a.count!==b.count||Math.abs(a.bedtime-b.bedtime)>=15*minute||\n        a.events.some((e,i)=>e.kind==='nap'&&Math.abs(e.minutes-b.events[i].minutes)>=15);\n      // Include a different count when feasible, then the strongest distinct remaining option.\n      const differentCount=standard.find(p=>p.totalNaps===(best.totalNaps===2?3:2))||standard.find(p=>p.count!==best.count);\n      if(differentCount)selected.push(differentCount);\n      for(const p of variants.sort(rank)){\n        if(selected.length===3)break;\n        if(selected.every(q=>diverse(p,q)))selected.push(p);\n      }\n      selected.sort((a,b)=>a===best?-1:b===best?1:rank(a,b));\n    }\n    // Keep the top-ranked schedule and exact-time alternative. Reserve\n    // remaining slots for feasible two- and three-nap days.\n    if(compare){\n      for(const count of [2,3]){\n        const candidate=standard.find(p=>p.totalNaps===count);\n        if(!candidate||selected.some(p=>p.totalNaps===count))continue;\n        if(selected.length<3)selected.push(candidate);\n        else{\n          const i=selected.findIndex((p,i)=>i>0&&![2,3].includes(p.totalNaps)&&!p.optionLabel);\n          if(i>0)selected[i]=candidate;\n        }\n      }\n    }\n    return selected.map(p=>({...p,message:(p.deviation\n      ?`The closest bedtime for this option is ${Math.abs(p.deviation)} minutes ${p.deviation>0?'later':'earlier'} than target.`\n      :'This plan fits the bedtime target.')+(base.activeNap?' Remaining times use the expected wake.':'')}));\n  }\n  // Start the solver at simulated morning wake, even when today is already underway.\n  function simulateDay(date,settings,wake,bedtime,count=null){\n    if(!wake||!bedtime)throw Error('Enter wake time and bedtime.');\n    const morning=W.wall(date,wake,settings.timezone);\n    const start=Date.parse(morning);\n    const target=Date.parse(W.wall(date,bedtime,settings.timezone));\n    if(target<=start)throw Error('Choose a bedtime after morning wake on the same day.');\n    if(count!==null&&(!Number.isInteger(count)||count<0||count>6))\n      throw Error('Choose between zero and six naps.');\n    const simulated=count===null?settings:{...settings,napTarget:count,napMax:count};\n    const day={date,morning,bedtime,naps:[],planning:{awake:[],pins:[]}};\n    const result=alternatives(day,simulated,start,false,count)[0];\n    if(!result?.bedtime)throw Error('This day extends past midnight. Try an earlier wake or fewer naps.');\n    return result;\n  }\n  W.simulateDay=simulateDay;\n  const plan=(day,s,now)=>alternatives(day,s,now)[0];\n  W.validatePlanning=validatePlanning;W.napIdentity=identity;W.plan=plan;W.alternatives=alternatives;\n  return W;\n})();\nif(typeof module!=='undefined'&&module.exports)module.exports=WWPlanning;\n\n/* Approval snapshots store the selected timeline and the inputs used to review it. */\nconst WWApproval = (() => {\n  const W=typeof WW!=='undefined'?WW:require('./planning.js');\n  const minute=60000;\n  const byOrdinal=plan=>plan.events.filter(e=>e.kind==='nap');\n  function constraints(day,s){\n    return {\n      morning:day.morning||null,bedtime:day.bedtime||s.bedtime,planning:day.planning,\n      timezone:s.timezone,counts:W.napCounts(s),profiles:W.napProfiles(s),\n      first:s.first,second:s.second,later:s.later,final:s.final\n    };\n  }\n  function basis(S){\n    const {day,settings}=S;\n    return {\n      constraints:constraints(day,settings),\n      naps:day.naps.map(n=>({entity:W.napIdentity(n),revision:n.revision,start:n.start,end:n.end,expectedEnd:n.expectedEnd||null}))\n    };\n  }\n  function approvalHeads(records){\n    const superseded=new Set(records.flatMap(r=>[r.base,...(r.value?.resolved||[])]));\n    return records.filter(r=>!superseded.has(r.id)).sort((a,b)=>b.at.localeCompare(a.at)||b.id.localeCompare(a.id));\n  }\n  const signature=S=>JSON.stringify([S.date,S.revisions,S.day.naps.map(n=>n.revision),S.approvalVersions?.map(v=>v.id)||[],S.conflicts]);\n  function saveApproval(S,plan,generatedAt){\n    const {anchor,target,bedtime,events,count,totalNaps,deviation}=plan;\n    return {basis:basis(S),generatedAt,plan:{anchor,target,bedtime,events,count,totalNaps,deviation}};\n  }\n  function changes(S,approved){\n    const current=basis(S),before=approved.basis,reasons=[];\n    const keys={morning:'Morning wake changed.',bedtime:'The bedtime target changed.',planning:'Appointments or nap pins changed.',\n      timezone:'The household timezone changed.',counts:'The daily nap target or maximum changed.',profiles:'Nap duration profiles changed.',\n      first:'The first wake-window settings changed.',second:'The second wake-window settings changed.',\n      later:'Later wake-window settings changed.',final:'The final wake-window settings changed.'};\n    for(const [key,message] of Object.entries(keys)){\n      if(JSON.stringify(before.constraints[key])!==JSON.stringify(current.constraints[key]))reasons.push(message);\n    }\n    const suggested=byOrdinal(approved.plan);\n    const showDifference=(ordinal,label,value,planned)=>{\n      if(!value||!planned)return;\n      const delta=Date.parse(value)-new Date(planned).getTime();\n      if(Math.abs(delta)>10*minute)reasons.push(`Nap ${ordinal} ${label} ${Math.round(Math.abs(delta)/minute)} minutes ${delta>0?'later':'earlier'} than approved.`);\n    };\n    for(let i=0;i<Math.max(before.naps.length,current.naps.length);i++){\n      const baseline=before.naps[i],nap=current.naps[i],ordinal=i+1;\n      if(baseline&&(!nap||baseline.entity!==nap.entity)){\n        reasons.push(`The recorded nap history changed at nap ${ordinal}.`);\n        continue;\n      }\n      const planned=suggested.find(e=>e.ordinal===ordinal);\n      if(!baseline&&!planned){\n        reasons.push(`Nap ${ordinal} was added beyond the approved schedule.`);\n        continue;\n      }\n      showDifference(ordinal,'started',nap.start,baseline?.start||planned?.start);\n      if(nap.end)showDifference(ordinal,'ended',nap.end,baseline?.end||baseline?.expectedEnd||planned?.end);\n      else showDifference(ordinal,'is expected to end',nap.expectedEnd,baseline?.expectedEnd||planned?.end);\n    }\n    return reasons;\n  }\n  function overdue(S,approved,now){\n    const next=byOrdinal(approved.plan).find(e=>e.ordinal>S.day.naps.length);\n    if(next&&next.start<now)return `Nap ${next.ordinal} is overdue. Log it if it happened, or use Recalculate to review your options.`;\n    const active=S.day.naps.find(n=>n.end===null);\n    if(active&&Date.parse(active.expectedEnd)<=now)return 'Expected wake has passed. Update expected wake or record the actual wake.';\n    return '';\n  }\n  function expired(plan,now){\n    return plan.events.some(e=>e.kind==='nap'&&e.start<now||e.kind==='final'&&e.end<now);\n  }\n  W.approval={approvalHeads,signature,saveApproval,changes,overdue,expired};\n  return W;\n})();\nif(typeof module!=='undefined'&&module.exports)module.exports=WWApproval;\n</script><script>let S=__STATE__, pending={}, seq=0, lastFocus=null,currentPlan=null,lastOperation='';\nwindow.__queue=[];window.__waiter=null;\nconst $=id=>document.getElementById(id);\nconst esc=x=>String(x==null?'':x).replace(/[&<>\"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',\"'\":'&#39;'}[c]));\nconst clock=()=>S.mode==='demo'?S.now:Date.now();\nconst fmt=t=>new Intl.DateTimeFormat('en-US',{timeZone:S.settings.timezone,hour:'numeric',minute:'2-digit'}).format(new Date(t));\nconst dur=m=>m>=60?`${Math.floor(m/60)}h${m%60?' '+m%60+'m':''}`:`${m}m`;\nfunction toast(t){$('toast').textContent=t;$('toast').style.display='block';setTimeout(()=>$('toast').style.display='none',5000);}\nlet stoppedReason='',needsRefresh=false;\nfunction request(action,data={}){\n  if(stoppedReason)return Promise.reject(Error(stoppedReason));\n  if(needsRefresh&&action!=='load'&&action!=='history')return Promise.reject(Error('Refresh Shared Day to check the last save first.'));\n  return new Promise((resolve,reject)=>{\n    const id=++seq;\n    const timer=setTimeout(()=>{\n      window.__queue=window.__queue.filter(c=>c.id!==id);\n      delete pending[id];\n      needsRefresh=true;\n      reject(Error('The dashboard timed out waiting for a response. Refresh Shared Day to check what was saved.'));\n    },30000);\n    pending[id]={resolve,reject,timer,action};\n    window.__queue.push({id,action,data});\n    if(window.__waiter){const send=window.__waiter;window.__waiter=null;send(window.__queue.shift());}\n  });\n}\nwindow.receive=function(r){\n  const p=pending[r.id];\n  if(!p)return;\n  clearTimeout(p.timer);\n  delete pending[r.id];\n  try{\n    if(r.error)throw Error(r.error);\n    if(r.snapshot){S=r.snapshot;render();}\n    if(p.action==='load'&&r.snapshot)needsRefresh=false;\n    p.resolve(r);\n  }catch(cause){\n    needsRefresh=needsRefresh||!!r.saveConfirmed;\n    const error=Error((r.saveConfirmed?'Save confirmed locally; updated view could not be read. ':'')+cause.message);\n    error.saveConfirmed=!!r.saveConfirmed;\n    p.reject(error);\n  }\n};\nasync function act(action,data={},close=true){document.body.classList.add('native-busy');lastOperation=['load','history'].includes(action)?'Reading shared files on this phone…':'Saving on this phone…';$('operationState').textContent=lastOperation;try{const r=await request(action,data);lastOperation=['load','history'].includes(action)?'Read completed.':r.saveConfirmed?'Save confirmed on this phone.':'No new write was needed.';if(close)closeSheet();if(r.message)toast(r.message);return r;}catch(e){lastOperation=(e.saveConfirmed?'':'Not confirmed: ')+e.message+' Refresh before retrying a save.';$('modalError').textContent=e.message;toast(e.message);return null;}finally{document.body.classList.remove('native-busy');$('operationState').textContent=lastOperation;}}\nfunction connectionStopped(message){stoppedReason=message;window.__queue=[];lastOperation=message+' A pending save may have succeeded; reopen and check before repeating it.';$('operationState').textContent=lastOperation;for(const id of Object.keys(pending)){clearTimeout(pending[id].timer);pending[id].reject(Error(lastOperation));delete pending[id];}document.body.classList.remove('native-busy');toast(lastOperation);}\nfunction openSheet(title,body,actions=''){lastFocus=document.activeElement;$('modalTitle').textContent=title;$('modalBody').innerHTML=body;$('modalActions').innerHTML=actions;$('modalActions').hidden=!actions;$('modalError').textContent='';$('backdrop').classList.add('open');$('modal').classList.add('open');document.body.classList.add('sheet-open');$('modalScroll').scrollTop=0;}\nfunction closeSheet(){window.pendingDeletion=null;$('backdrop').classList.remove('open');$('modal').classList.remove('open');document.body.classList.remove('sheet-open');if(lastFocus)lastFocus.focus();}\ndocument.addEventListener('keydown',e=>{if(e.key==='Escape')closeSheet();});\nfunction field(label,id,type,value){\n  return `<div class=\"field\"><label for=\"${id}\">${esc(label)}</label><input id=\"${id}\" type=\"${type}\"${type==='time'?' step=\"60\"':''} value=\"${esc(value)}\"></div>`;\n}\nfunction setTime(id,value){$(id).value=value;}\nfunction napDateNote(date){const today=WW.parts(clock(),S.settings.timezone).date;return date===today?'Today':new Intl.DateTimeFormat('en-US',{timeZone:S.settings.timezone,month:'short',day:'numeric',year:'numeric'}).format(new Date(WW.wall(date,'12:00',S.settings.timezone)));}\nfunction saveButtons(handler,label='Save',footer=false){const buttons=`<button onclick=\"closeSheet()\">Cancel</button><button class=\"save\" onclick=\"${handler}\">${label}</button>`;return footer?buttons:`<div class=\"sheet-actions\">${buttons}</div>`;}\nasync function changeDay(date){await act('load',{date},false);}\nfunction morningSheet(){openSheet('Morning Wake',`<p>Actual wake time for ${esc(S.date)}.</p><div class=\"form-grid\">${field('Wake time','morning','time',S.day.morning?WW.parts(S.day.morning,S.settings.timezone).time:'')}</div>${saveButtons('saveMorning()')}${S.day.morning?'<div class=\"toolbar\"><button class=\"small-btn destructive\" onclick=\"removeMorning()\">Remove Morning Wake</button></div>':''}`);}\nasync function saveMorning(){await act('morning',{date:S.date,time:$('morning').value,base:S.revisions.morning});}\nfunction removeMorning(){confirmRemoval('Remove morning wake?','Remove the recorded morning wake for this day? Review the schedule after saving.','morning',{date:S.date,time:null,base:S.revisions.morning},'Remove Wake');}\nfunction napSheet(index=null,imported=null){\n  const n=index!==null?S.day.naps[index]:imported,current=WW.parts(clock(),S.settings.timezone);const start=n?WW.parts(n.start,S.settings.timezone):{date:current.date,time:''},end=n&&n.end?WW.parts(n.end,S.settings.timezone):{date:start.date,time:start.date===current.date?current.time:''};window.napEntryDate=start.date;\n  const matching=imported?S.day.naps.find(x=>x.end===null&&x.start===imported.start):null;\n  window.editingNap=n&&n.entity?{entity:n.entity,base:n.revision}:matching?{entity:matching.entity,base:matching.revision}:null;window.importedNap=!!imported;\n  let hint=imported?'Review the extracted date and times before saving.':'';if(imported&&imported.messages.length)hint+=' '+imported.messages.join(' ');\n  openSheet(imported?'Review imported nap':n&&n.end===null?'Record actual wake':index===null?'Log Completed Nap':'Edit recorded nap',`<p>${esc(napDateNote(window.napEntryDate))} · ${esc(hint||'Enter actual sleep times. Planned ranges do not limit recorded naps.')}</p><div class=\"form-grid\">${field('Start','napStart','time',start.time)}${field('Actual end','napEnd','time',end.time)}</div>${saveButtons('saveNap()',n&&n.end===null?'Finish Nap':'Save Nap')}${window.editingNap?'<div class=\"toolbar\"><button class=\"small-btn destructive\" onclick=\"deleteNap()\">Delete This Nap</button></div>':''}`);\n}\nasync function saveNap(){const e=window.editingNap;await act('nap',{date:window.napEntryDate,start:$('napStart').value,end:$('napEnd').value,entity:e?e.entity:null,base:e?e.base:null,imported:!!window.importedNap});}\nfunction deleteNap(){const n=window.editingNap;if(!n||!n.entity){toast('This nap has not been saved. Close the sheet to discard it.');return;}confirmRemoval('Delete nap?','Remove this nap from the day? Review the schedule after saving.','deleteNap',{date:window.napEntryDate,...n},'Delete Nap');}\nfunction confirmRemoval(title,message,action,data,label){openSheet(title,`<p>${esc(message)}</p><div class=\"sheet-actions\"><button onclick=\"closeSheet()\">Keep Entry</button><button class=\"delete-save\" onclick=\"confirmDeletion()\">${esc(label)}</button></div>`);window.pendingDeletion={action,data};}\nasync function confirmDeletion(){const d=window.pendingDeletion;if(!d)return;const r=await act(d.action,d.data);if(r)window.pendingDeletion=null;}\nfunction activeIndex(){return S.day.naps.findIndex(n=>n.end===null);}\nfunction activeNapSheet(index=null,imported=null){\n  const n=index!==null?S.day.naps[index]:imported;\n  if(index!==null&&(!n||n.end!==null)){toast('This nap has ended. Refresh to view the actual wake.');return;}\n  const current=WW.parts(clock(),S.settings.timezone);\n  const start=n?WW.parts(n.start,S.settings.timezone):{date:current.date,time:current.time};window.napEntryDate=start.date;\n  const matching=imported?S.day.naps.find(x=>x.end===null&&x.start===imported.start):null;\n  const existing=n&&n.entity?n:matching;\n  const expected=existing&&imported&&imported.estimateSource!=='goal'?WW.parts(existing.expectedEnd,S.settings.timezone).time:n?WW.parts(n.expectedEnd,S.settings.timezone).time:start.time?WW.parts(Date.parse(WW.wall(start.date,start.time,S.settings.timezone))+S.settings.nap.ideal*60000,S.settings.timezone).time:'';\n  window.editingNap=existing?{entity:existing.entity,base:existing.revision}:null;window.importedNap=!!imported;window.confirmActive=!!(imported&&imported.needsActiveConfirmation);\n  const hint=imported?(imported.messages||[]).join(' '):'Start is actual. Expected wake is an estimate you can change; it does not end the nap automatically.';\n  const existingIndex=existing?S.day.naps.indexOf(existing):-1;\n  openSheet(imported?'Review nap in progress':existing?'Expected wake':'Start Nap',`<p>${esc(napDateNote(window.napEntryDate))} · ${esc(hint)}</p><div class=\"form-grid\">${field('Actual start','napStart','time',start.time)}${field('Expected wake · estimated','napExpected','time',expected)}</div>${window.confirmActive?'<p><label><input type=\"checkbox\" id=\"confirmActive\"> This nap is still in progress</label></p>':''}${saveButtons('saveActiveNap()',existing?'Update Expected Wake':'Start Nap')}${existing?`<div class=\"toolbar\">${S.date===current.date?`<button class=\"small-btn\" onclick=\"endNapNow(${existingIndex})\">End Nap Now</button>`:''}<button class=\"small-btn\" onclick=\"finishNapSheet(${existingIndex})\">Enter Actual Wake</button><button class=\"small-btn destructive\" onclick=\"deleteNap()\">Cancel Active Nap</button></div>`:''}`);\n  if(!n){$('napStart').onchange=updateExpectedFromStart;}\n}\nfunction updateExpectedFromStart(){try{setTime('napExpected',WW.parts(Date.parse(WW.wall(window.napEntryDate,$('napStart').value,S.settings.timezone))+S.settings.nap.ideal*60000,S.settings.timezone).time);}catch{}}\nasync function saveActiveNap(){if(window.confirmActive&&!$('confirmActive').checked){$('modalError').textContent='Confirm the nap is still in progress, or cancel and enter a completed nap.';return;}const e=window.editingNap;await act('activeNap',{date:window.napEntryDate,start:$('napStart').value,expectedEnd:$('napExpected').value,entity:e?e.entity:null,base:e?e.base:null,imported:!!window.importedNap});}\nfunction finishNapSheet(index){napSheet(index);}\nasync function endNapNow(index){const n=S.day.naps[index];if(!n||n.end!==null){toast('Refresh to view the current nap.');return;}await act('nap',{date:S.date,start:WW.parts(n.start,S.settings.timezone).time,end:WW.parts(clock(),S.settings.timezone).time,entity:n.entity,base:n.revision});}\nfunction bedtimeSheet(){openSheet('Bedtime Target',`<p>Change the target for ${esc(S.date)}. The planner will choose the remaining nap count and timings.</p><div class=\"form-grid\">${field('Target bedtime','todayBed','time',S.day.bedtime||S.settings.bedtime)}</div>${saveButtons('saveBedtime()')}`);}\nasync function saveBedtime(){await act('bedtime',{date:S.date,time:$('todayBed').value,base:S.revisions.bedtime});}\nlet napCountsEdit;\nfunction napCountFields({target,max}){\n  return `<div class=\"triple setting-pair\">${field('Preferred naps','napTarget','number',target)}${field('Maximum naps','napMax','number',max)}</div>`;\n}\nfunction napCountsSheet(){\n  napCountsEdit={date:S.date,base:S.revisions.settings};\n  openSheet('Daily Naps',`<p>Shared defaults for both phones. The maximum includes recorded and active naps.</p>\n    <div class=\"settings-card\">${napCountFields(WW.napCounts(S.settings))}</div>`,saveButtons('saveNapCounts()','Save',true));\n}\nfunction enteredNapCounts(){\n  return Object.fromEntries(['napTarget','napMax'].map(key=>[key,$(key).value===''?null:Number($(key).value)]));\n}\nasync function saveNapCounts(){\n  await act('napCounts',{...napCountsEdit,...enteredNapCounts()});\n}\nconst durationLabels={nap:'Standard nap',long:'Long nap',first:'First wake window',second:'Second wake window',later:'Later wake windows',final:'Final wake window'};\nfunction settingsSheet(){\n  window.settingsBase=S.revisions.settings;\n  const profiles=WW.napProfiles(S.settings);\n  const rangeFields=keys=>keys.map(key=>{\n    const range=profiles[key]||S.settings[key];\n    return `<div class=\"setting-group\"><h4>${durationLabels[key]}</h4><div class=\"triple\">${['min','ideal','max'].map((x,i)=>\n      field(['Minimum','Preferred','Maximum'][i],key+'_'+x,'number',range[x])).join('')}</div></div>`;\n  }).join('');\n  const content=`<section class=\"settings-section\">\n    <h3>Daily naps</h3>\n    <div class=\"settings-card\">${napCountFields(WW.napCounts(S.settings))}<p>The maximum includes recorded and active naps.</p></div>\n  </section>\n  <section class=\"settings-section\"><h3>Nap duration profiles <span>Minutes</span></h3>\n    <div class=\"settings-card\">${rangeFields(['nap','long'])}<p>The planner selects a profile automatically. Tap a planned nap to override it.</p></div>\n  </section>\n  <section class=\"settings-section\"><h3>Wake windows <span>Minutes</span></h3>\n    <div class=\"settings-card\">${rangeFields(['first','second','later','final'])}\n      <p>At 7:00 AM or later, the first window uses the second window’s range.</p></div>\n  </section>\n  <section class=\"settings-section\"><h3>Schedule control</h3>\n    <dl class=\"settings-card rules\">\n      <dt>Nap timing tolerance</dt><dd>10 minutes</dd>\n      <dt>Schedule revisions</dt><dd>Approval required</dd>\n      <dt>Missed planned naps</dt><dd>Overdue warning</dd>\n    </dl>\n  </section>\n  <section class=\"settings-section\"><h3>Shared defaults</h3>\n    <div class=\"settings-card form-grid\">${field('Default bedtime','defaultBed','time',S.settings.bedtime)}${field('Household timezone','timezone','text',S.settings.timezone)}</div>\n  </section>\n  <section class=\"settings-section\"><h3>Appointments and Nap Pins</h3>${planningControls()}</section>`;\n  openSheet('Planner Settings',content,'<button onclick=\"closeSheet()\">Cancel</button><button class=\"save\" onclick=\"saveSettings()\">Save Settings</button>');\n\n}\nasync function saveSettings(){\n  const settings={...S.settings,timezone:$('timezone').value.trim(),bedtime:$('defaultBed').value,...enteredNapCounts()};\n  for(const key of Object.keys(durationLabels))settings[key]=Object.fromEntries(['min','ideal','max'].map(x=>[x,Number($(key+'_'+x).value)]));\n  await act('settings',{settings,base:window.settingsBase});\n}\nfunction theme(){const t=document.documentElement.dataset.theme==='dark'?'light':'dark';document.documentElement.dataset.theme=t;try{localStorage.setItem('ww_appearance',t);}catch{}request('appearance',{theme:t}).catch(e=>toast(e.message));}\nfunction probeSheet(){openSheet('Two-Phone Check',`<p>Use a different label on each phone. Test records do not affect naps.</p><div class=\"form-grid\">${field('This phone label','probeLabel','text','Phone A')}</div><div class=\"sheet-actions\"><button onclick=\"probeRefresh()\">Read Test Records</button><button class=\"save\" onclick=\"probeWrite()\">Write Test Record</button></div><div id=\"probeResults\">${probeRows()}</div><p>Both labels must appear on both phones after reading again. A local save alone does not prove sharing.</p>`);}\nfunction probeRows(){return (S.probes||[]).map(p=>`<div class=\"probe-row\"><strong>${esc(p.label)}</strong><br>${esc(p.at)}<br>Code: ${esc(p.code)}</div>`).join('')||'<p>No test records read yet.</p>';}\nasync function probeRefresh(){await act('load',{date:S.date},false);$('probeResults').innerHTML=probeRows();}\nasync function probeWrite(){await act('probe',{label:$('probeLabel').value},false);$('probeResults').innerHTML=probeRows();}\nasync function advanceDemo(){await act('advance',{},false);}\n\n/* Quiet timeline and V2 planning controls. Existing actual-event forms stay in ui.js. */\nfunction dayPlanning(){return S.day.planning||{awake:[],pins:[]};}\nfunction futurePins(){return dayPlanning().pins.filter(p=>p.ordinal>S.day.naps.length||p.anchors.some((id,i)=>!S.day.naps[i]||WW.napIdentity(S.day.naps[i])!==id));}\nfunction livePinLabel(event){\n  // Approval snapshots retain their original pin flags. The badge follows current edits.\n  const pin=dayPlanning().pins.find(p=>p.ordinal===event.ordinal);\n  if(!pin)return '';\n  const matches=(pin.start===null||Date.parse(pin.start)===event.start)&&\n    (pin.minutes===null||pin.minutes===event.minutes)&&(!pin.profile||pin.profile===event.profile)&&\n    pin.anchors.every((id,i)=>S.day.naps[i]&&WW.napIdentity(S.day.naps[i])===id);\n  return matches?'Pinned':'Pin pending';\n}\nconst eventSymbols={wake:'☀',nap:'',appointment:'◷',bedtime:'☾'};\nfunction wakeWindowLabel(label,wake,transition,{estimated=false,projected=false}={}){\n  if(wake==null)return '';\n  const difference=new Date(transition)-new Date(wake);\n  if(!Number.isFinite(difference))return '';\n  const minutes=Math.round(Math.abs(difference)/60000);\n  if(difference<0)return projected?`Starts ${minutes?dur(minutes):'less than 1m'} before ${estimated?'expected':'recorded'} wake`:'';\n  return `${label} · ${dur(minutes)}${estimated?' (estimated)':''}`;\n}\nfunction eventRow(title,sub,start,end,click,kind,tag='',wake='',next=false){\n  return `<button class=\"event event-${kind}${next?' next-nap':''}\" onclick=\"${esc(click)}\">\n    <span class=\"event-symbol\" aria-hidden=\"true\">${eventSymbols[kind]}</span>\n    <span class=\"event-copy\">\n      <span class=\"event-title\">${esc(title)}${tag?` <span class=\"tag\">${esc(tag)}</span>`:''}</span>\n      <span class=\"event-time\">${esc(fmt(start))}${end?'–'+esc(fmt(end)):''}${sub?` · ${esc(sub)}`:''}</span>\n      ${wake?`<span class=\"event-wake\">${esc(wake)}</span>`:''}\n    </span>\n    <span class=\"event-arrow\" aria-hidden=\"true\">›</span>\n  </button>`;\n}\nfunction render(){\n  $('viewDate').value=S.date;\n  $('dateText').textContent=new Intl.DateTimeFormat('en-US',{timeZone:S.settings.timezone,weekday:'long',month:'long',day:'numeric'}).format(new Date(WW.wall(S.date,'12:00',S.settings.timezone)));\n  $('demoAdvance').hidden=S.mode!=='demo';\n  const d=S.day,completed=d.naps.filter(n=>n.end!==null),active=d.naps.find(n=>n.end===null),historical=S.date!==WW.parts(clock(),S.settings.timezone).date;\n  const total=Math.round(completed.reduce((a,n)=>a+(Date.parse(n.end)-Date.parse(n.start))/60000,0));\n  const target=WW.wall(S.date,d.bedtime||S.settings.bedtime,S.settings.timezone);\n  let p,review;\n  try{\n    WW.validateDay(d,S.settings,clock());\n    review=historical?{}:scheduleReview();\n    p=(futurePins().length&&review.proposal)||review.saved||review.proposal||{events:[]};\n  }catch(e){p={status:'error',events:[],message:e.message};review={};}\n  currentPlan=p;\n  const last=d.naps[d.naps.length-1],anchor=Date.parse(last?.end||d.morning);\n  const warnings=[...(S.warnings||[]),...(review.proposal?.notes||p.notes||[])];\n  if(review.proposal?.status==='blocked')for(const pin of futurePins()){\n    warnings.push(`Nap ${pin.ordinal} · ${pin.start?fmt(pin.start):'Start Auto'} · ${pin.minutes!==null?dur(pin.minutes):'Duration Auto'}`);\n  }\n  if((S.conflicts||[]).length)warnings.push('Conflicting edits were found. Review the displayed entries and save again to acknowledge the latest revision.');\n  if(historical)warnings.push('Viewing another date. Actual records and saved appointments are shown.');\n  $('notice').hidden=!warnings.length;$('notice').textContent=warnings.join(' ');\n  $('timelineNote').hidden=!review.status;\n  $('timelineNote').textContent=review.proposal?.bedtime&&p===review.proposal&&futurePins().length?'Needs approval':review.status==='Needs Approval'?'Suggested':review.status||'';\n  const counts=WW.napCounts(S.settings);\n  $('morningMetric').textContent=d.morning?fmt(d.morning):'Set time';\n  $('napMetric').textContent=`${counts.target} target`;\n  $('napMaxMetric').textContent=`Max ${counts.max}`;\n  $('bedtimeMetric').textContent=fmt(target);\n  $('recalculateButton').disabled=historical||!!review.conflict;\n  $('currentPanel').hidden=historical;\n  $('endActive').hidden=!active||historical;\n  const sleeping=!!active&&!historical;\n  $('currentState').textContent=sleeping?`Sleeping · ${dur(Math.max(0,Math.floor((clock()-Date.parse(active.start))/60000)))}`:Number.isFinite(anchor)?`Awake · ${dur(Math.max(0,Math.floor((clock()-anchor)/60000)))}`:'Ready to plan';\n  $('currentSince').textContent=sleeping?`Since ${fmt(active.start)}`:Number.isFinite(anchor)?`Since ${fmt(anchor)}`:'Add a morning wake or nap';\n  $('timelineTitle').textContent=historical?'Recorded Day':'Today’s Plan';\n  const events=[];\n  const addEvent=(title,sub,start,end,click,kind,tag,wake,next)=>events.push({at:+new Date(start),html:eventRow(title,sub,start,end,click,kind,tag,wake,next)});\n  if(d.morning)addEvent('Morning wake','',d.morning,null,'morningSheet()','wake','Recorded');\n  let previous=d.morning;\n  d.naps.forEach((n,i)=>{\n    const wake=wakeWindowLabel('Previous wake window',previous,n.start);\n    const details=n.end?dur(Math.round((Date.parse(n.end)-Date.parse(n.start))/60000)):'estimated end';\n    addEvent(`Nap ${i+1}`,details,n.start,n.end||n.expectedEnd,n.end?`napSheet(${i})`:`activeNapSheet(${i})`,'nap',n.end?'Recorded':'In progress',wake);\n    previous=n.end;\n  });\n  for(const a of dayPlanning().awake)addEvent(a.label||'Awake period','',a.start,a.end,`awakeSheet(${JSON.stringify(a.id)})`,'appointment','Keep awake');\n  if(!historical){\n    const nextNap=p.events.find(e=>e.kind==='nap'&&e.ordinal>d.naps.length&&e.start>=clock());\n    // The approved clock times stay locked. The first remaining transition\n    // starts from the wake displayed in the current records, not the saved plan's anchor.\n    let estimated=!!active;\n    previous=active?active.expectedEnd:previous;\n    p.events.forEach(e=>{\n      if(e.kind!=='nap'||e.ordinal<=d.naps.length)return;\n      const status=livePinLabel(e)||(review.saved?'Planned':'Suggested');\n      addEvent(`Nap ${e.ordinal}`,dur(e.minutes),e.start,e.end,`pinSheet(${e.ordinal})`,'nap',\n        e.start<clock()?'Overdue':`${e===nextNap?'Next · ':''}${status}`,\n        wakeWindowLabel('Previous wake window',previous,e.start,{estimated,projected:true}),e===nextNap);\n      previous=e.end;\n      estimated=false;\n    });\n    if(p.bedtime){\n      addEvent('Bedtime',p.deviation?bedtimeTradeoff(p):'',p.bedtime,null,'bedtimeSheet()','bedtime',review.saved?'Planned':'Suggested',\n        wakeWindowLabel('Final wake window',previous,p.bedtime,{estimated,projected:true}));\n    }else{\n      const paused=['blocked','active-overdue'].includes(p.status);\n      addEvent('Bedtime target',paused?'Planning paused':'',target,null,'bedtimeSheet()','bedtime');\n    }\n  }\n  $('timeline').innerHTML=events.sort((a,b)=>a.at-b.at).map(e=>e.html).join('')||'<p class=\"empty\">No recorded events.</p>';\n  $('napTotal').textContent=`${completed.length} completed · ${dur(total)}`;\n  const proposal=review.proposal;\n  const attention=!historical&&(review.reasons?.length||review.overdue||review.expired||['blocked','adjust','active-overdue','error'].includes(proposal?.status||p.status));\n  $('guidance').hidden=!attention;\n  const activeOverdue=active&&Date.parse(active.expectedEnd)<=clock();\n  const impact=proposal?.bedtime&&!review.expired?adjustmentImpact(proposal):'';\n  $('guidanceTitle').textContent=activeOverdue?'Update Expected Wake':review.status||'Adjustment Needed';\n  $('guidanceText').textContent=[...(review.reasons||[]),review.overdue,\n    review.expired?'A proposed transition has passed. Recalculate from the current time.':\n      proposal?.status==='blocked'?blockedCause(proposal):!impact&&(proposal?.message||p.message)\n  ].filter(Boolean).join(' ');\n  $('guidanceImpact').hidden=!impact;\n  $('guidanceImpact').textContent=impact;\n  $('guidanceActions').innerHTML=review.conflict?adjustmentButton('Review Approvals','approvalConflictSheet()',true):\n    activeOverdue?adjustmentButton('Update Expected Wake','activeNapSheet(activeIndex())',true):\n    review.expired||proposal?.status==='blocked'?adjustmentButton('Review Options','recalculate()',true):\n    proposal?.bedtime?adjustmentButton(`Review ${fmt(proposal.bedtime)} Proposal`,'reviewSchedule()',true):\n    review.overdue?adjustmentButton('Log Completed Nap','napSheet()')+adjustmentButton('Recalculate','recalculate()'):\n    adjustmentButton('Review Adjustments','planningSheet()')+adjustmentButton('Planner Settings','settingsSheet()');\n  const canReview=!historical&&proposal?.bedtime&&!review.expired&&!attention;\n  $('planControls').hidden=!canReview;\n  $('planActions').innerHTML=canReview?'<button class=\"primary\" onclick=\"reviewSchedule()\">Approve Plan</button>':'';\n  const release=S.release?`${S.release.version} · ${S.release.channel.toUpperCase()} · `:'Manual · ';\n  $('saveState').textContent=release+(S.mode==='demo'?`Demo only · clock ${fmt(clock())} · no shared writes`:`${S.release&&S.release.channel==='test'?'Test folder · ':''}Shared files read on this phone at ${fmt(S.checkedAt)}.${S.lastSavedAt?' Last local save '+fmt(S.lastSavedAt)+'.':''} Refresh the other phone to read shared changes.`);\n  $('operationState').textContent=lastOperation;\n}\nfunction addSheet(){openSheet('Add',`<div class=\"nap-menu\"><button onclick=\"awakeSheet()\">Keep Awake - Appointment</button><button onclick=\"activeNapSheet()\"${activeIndex()>=0?' disabled':''}>Start Nap</button><button onclick=\"napSheet()\">Log Completed Nap</button></div>${activeIndex()>=0?'<p>A nap is already in progress. Use End Nap or tap its expected wake to edit it.</p>':''}`);}\nasync function refreshFromMore(){await act('load',{date:S.date});}\nfunction undoSheet(){\n  if(S.undo)confirmRemoval('Undo '+S.undo.label+'?', 'Restore the previous value for '+S.date+'? This affects shared data in folder mode.', 'undo',{date:S.date,id:S.undo.id},'Undo');\n}\nasync function historySheet(){\n  const r=await act('history',{},false);\n  if(!r)return;\n  const h=r.history;\n  const metrics=h.rows.map(x=>'<dt>'+esc(x.label)+' · '+x.n+' samples</dt><dd>'+dur(x.avg)+'</dd>').join('');\n  const tips=h.rows.filter(x=>x.suggested).map(x=>'<p>'+esc(x.label)+' · Preferred '+x.current+' → '+x.suggested+' min</p>').join('');\n  openSheet(h.sample?'Sleep History · Demo data':'Sleep History','<p>'+h.start+' – '+h.end+' · '+h.days+' days with recorded naps</p>'+\n    (h.days?'<dl class=\"settings-card rules\">'+metrics+'</dl><p>Two naps logged on '+h.two+' days · Three on '+h.three+' days. Missing logs can affect counts.</p>':'<p>No prior naps available. '+(S.mode==='demo'?'Demo resets each launch. Use a separate TEST folder for history.':'Log completed naps to build history.')+'</p>')+\n    (h.skipped?'<p>'+h.skipped+' incomplete, conflicting or unreadable days excluded.</p>':'')+\n    '<h3>Suggested settings</h3>'+(tips||'<p>No change suggested.</p>')+\n    '<p>Based on at least 5 days per measure and a difference of 10 minutes or more. Suggestions stay within your ranges. No settings change automatically.</p>',\n    '<button onclick=\"closeSheet()\">Done</button><button class=\"save\" onclick=\"settingsSheet()\">Planner Settings</button>');\n}\nfunction simulationSheet(){\n  const morning=S.day.morning?WW.parts(S.day.morning,S.settings.timezone).time:'07:00';\n  const bedtime=S.day.bedtime||S.settings.bedtime;\n  function controls(side,count){\n    const options=Array.from({length:7},(_,n)=>\n      `<option value=\"${n}\" ${n===count?'selected':''}>${n} nap${n===1?'':'s'}</option>`).join('');\n    return `<section class=\"sim-controls\" id=\"scenario${side}\">\n      <h3>Plan ${side}</h3>\n      <div class=\"field\"><label for=\"simCount${side}\">Nap count</label>\n      <select id=\"simCount${side}\"><option value=\"auto\">Automatic</option>${options}</select></div>\n      ${field('Target bedtime','simBed'+side,'time',bedtime)}\n    </section>`;\n  }\n  openSheet('Simulate a Day',`<div id=\"simulator\" onchange=\"runSimulation()\">\n    <p>Preview a fresh day using your wake windows and nap lengths. Today’s records, pins and appointments stay separate.</p>\n    <div class=\"sim-top\">${field('Morning wake','simWake','time',morning)}\n      <label class=\"check-row\"><input id=\"simCompare\" type=\"checkbox\" onchange=\"toggleSimulation()\">Compare</label>\n    </div>\n    <div class=\"sim-grid\" id=\"simInputs\">${controls('A',-1)}${controls('B',3)}</div>\n    <div id=\"simResults\" aria-live=\"polite\"></div>\n    </div>`);\n  $('scenarioB').hidden=true;\n  $('scenarioB').dataset.initial='true';\n  runSimulation();\n}\nfunction toggleSimulation(){\n  const compare=$('simCompare').checked;\n  $('scenarioB').hidden=!compare;\n  $('simInputs').classList.toggle('split',compare);\n  if(compare&&$('scenarioB').dataset.initial){\n    $('simBedB').value=$('simBedA').value;\n    if($('simCountA').value==='auto')$('simCountA').value='2';\n    if($('simCountA').value==='3')$('simCountB').value='2';\n    delete $('scenarioB').dataset.initial;\n  }\n}\nfunction runSimulation(){\n  const sides=$('simCompare').checked?['A','B']:['A'];\n  const wake=$('simWake').value;\n  const plans=sides.map(side=>{\n    try{\n      const count=$('simCount'+side).value;\n      const plan=WW.simulateDay(S.date,S.settings,wake,$('simBed'+side).value,count==='auto'?null:Number(count));\n      const naps=plan.events.filter(e=>e.kind==='nap');\n      const sleep=naps.reduce((total,n)=>total+n.minutes,0);\n      return {plan,naps,sleep};\n    }catch(error){return {error:error.message};}\n  });\n  const cells=[];\n  function row(render){\n    for(const [i,p] of plans.entries())cells.push(render(p,i));\n  }\n  function cell(title,value,note='',style=''){\n    return `<div class=\"sim-cell ${style}\"><small>${esc(title)}</small><strong>${esc(value)}</strong>${note?`<span>${esc(note)}</span>`:''}</div>`;\n  }\n  row(({plan,error},i)=>{\n    const name='Plan '+sides[i];\n    if(error)return cell(name,'Check inputs',error,'sim-warning');\n    const offset=plan.deviation;\n    const note=offset?dur(Math.abs(offset))+(offset>0?' later':' earlier')+' than target':'On target';\n    return cell(name+' · Bedtime',fmt(plan.bedtime),note,offset?'sim-warning':'sim-good');\n  });\n  row(({plan,naps,sleep})=>plan?cell('Daytime sleep',dur(sleep),naps.length+' nap'+(naps.length===1?'':'s')):'<div></div>');\n  row(({plan})=>plan?cell('Morning wake',fmt(plan.anchor)):'<div></div>');\n  const maxCount=Math.max(...plans.map(p=>p.naps?.length||0));\n  for(let i=0;i<maxCount;i++){\n    row(({plan,naps})=>{\n      if(!plan)return '<div></div>';\n      const n=naps[i];\n      if(!n)return cell('Nap '+(i+1),'—','','sim-empty');\n      const previous=i?naps[i-1].end:plan.anchor;\n      const awake=dur(Math.round((n.start-previous)/60000));\n      const start=fmt(n.start),end=fmt(n.end);\n      const left=start.slice(-2)===end.slice(-2)?start.slice(0,-3):start;\n      return cell('Nap '+(i+1)+' · '+dur(n.minutes),left+'–'+end,awake+' awake before');\n    });\n  }\n  row(({plan})=>{\n    if(!plan)return '<div></div>';\n    const final=plan.events[plan.events.length-1];\n    return cell('Final wake window',dur(final.minutes),fmt(final.start)+' to '+fmt(plan.bedtime));\n  });\n  $('simResults').innerHTML=`<div class=\"sim-grid ${sides.length===2?'split':''}\">${cells.join('')}</div>`;\n}\n\nfunction moreSheet(){openSheet('More',`<div class=\"nap-menu\"><button onclick=\"refreshFromMore()\">Refresh Shared Day</button><button onclick=\"settingsSheet()\">Planner Settings</button>${S.undo?'<button onclick=\"undoSheet()\">Undo '+esc(S.undo.label)+'</button>':''}<button onclick=\"simulationSheet()\">Simulate a Day</button><button onclick=\"historySheet()\">Sleep History</button><button onclick=\"updatesSheet()\">Updates</button></div>`);}\nfunction updatesSheet(){\n  const info=S.release&&S.release.updateInfo;\n  const controls=info?info.actions.map(a=>`<button onclick=\"applyUpdateControl(${esc(JSON.stringify(a.id))})\"${a.enabled?'':' disabled'}>${esc(a.label)}</button>`).join(''):'';\n  openSheet('Updates',`<p>${esc(S.release?S.release.version+' · '+S.release.channel.toUpperCase():'Manual Install')}</p>${info?`<p>${esc(info.status)}. Changes take effect on the next launch.</p>`:S.release&&S.release.updates?'<p>Install launcher 1.0.3 to show update controls directly here.</p>':''}<div class=\"nap-menu\">${controls}<button onclick=\"probeSheet()\">Two-Phone Check</button></div>`);\n}\nasync function applyUpdateControl(id){\n  document.body.classList.add('native-busy');\n  try{const r=await request('updateControl',{id});S.release.updateInfo=r.updateInfo;updatesSheet();if(r.message)toast(r.message);}\n  catch(e){$('modalError').textContent=e.message;toast(e.message);}\n  finally{document.body.classList.remove('native-busy');}\n}\nfunction awakeSheet(id=null){\n  const a=id?dayPlanning().awake.find(x=>x.id===id):null;\n  if(id&&!a){toast('This awake period was removed. Refresh to read the day.');return;}\n  window.planningEntryDate=S.date;window.planningBase=S.revisions.planning||null;window.awakeEditId=a?a.id:null;\n  openSheet(a?'Edit awake period':'Keep awake',`<p>${esc(napDateNote(S.date))} · Include travel time in the interval if needed.</p><div class=\"form-grid\">${field('Label · optional','awakeLabel','text',a?a.label:'Appointment')}${field('Start','awakeStart','time',a?WW.parts(a.start,S.settings.timezone).time:'')}${field('End','awakeEnd','time',a?WW.parts(a.end,S.settings.timezone).time:'')}</div><p>This reserves awake time; it does not record an actual wake or change actual sleep.</p>${saveButtons('saveAwake()','Save Awake Period')}${a?'<div class=\"toolbar\"><button class=\"small-btn destructive\" onclick=\"removeAwake()\">Remove Awake Period</button></div>':''}`);\n}\nasync function saveAwake(){await act('awakePeriod',{date:window.planningEntryDate,base:window.planningBase,id:window.awakeEditId,label:$('awakeLabel').value,start:$('awakeStart').value,end:$('awakeEnd').value});}\nfunction removeAwake(){confirmRemoval('Remove awake period?','Release this appointment interval and review the resulting proposal.','removeAwake',{date:window.planningEntryDate,base:window.planningBase,id:window.awakeEditId},'Remove Period');}\nfunction pinSheet(ordinal){\n  const pin=dayPlanning().pins.find(x=>x.ordinal===ordinal),event=currentPlan&&currentPlan.events.find(e=>e.kind==='nap'&&e.ordinal===ordinal);\n  if(!pin&&!event){toast('Refresh to see the current suggestions.');return;}\n  if(pin&&ordinal<=S.day.naps.length){openSheet('Review saved pin',`<p>Earlier history changed. Release this old pin, then use the current suggestions to create a new one.</p><button class=\"small-btn\" onclick=\"releasePinFromList(${esc(JSON.stringify(pin.id))})\">Release Old Pin</button>`);return;}\n  window.planningEntryDate=S.date;window.planningBase=S.revisions.planning||null;window.pinOrdinal=ordinal;window.pinEditId=pin?pin.id:null;\n  const start=pin&&pin.start?WW.parts(pin.start,S.settings.timezone).time:event?WW.parts(event.start,S.settings.timezone).time:'';\n  const minutes=pin&&pin.minutes!==null?pin.minutes:event?event.minutes:S.settings.nap.ideal;\n  openSheet(`Adjust suggested nap ${ordinal}`,`<p>${esc(napDateNote(S.date))} · Choose a start time, duration or profile.</p><label class=\"check-row\"><input id=\"pinStartEnabled\" type=\"checkbox\" ${pin&&pin.start!==null?'checked':''}>Pin start time</label><div class=\"form-grid\">${field('Start','pinStart','time',start)}</div><label class=\"check-row\"><input id=\"pinDurationEnabled\" type=\"checkbox\" ${pin&&pin.minutes!==null?'checked':''}>Pin duration</label><div class=\"form-grid\">${field('Duration · minutes','pinMinutes','number',minutes)}${field('Set by end time','pinEnd','time','')}</div><div class=\"field\"><label for=\"pinProfile\">Nap profile</label><select id=\"pinProfile\">${Object.entries(WW.napProfiles(S.settings)).filter(([name])=>name!=='short').map(([name,r])=>`<option value=\"${name}\" ${(pin?.profile||event?.profile||'standard')===name?'selected':''}>${name[0].toUpperCase()+name.slice(1)} · ${r.min}–${r.max} min</option>`).join('')}</select></div><label class=\"check-row\"><input id=\"pinProfileEnabled\" type=\"checkbox\" ${pin?.profile?'checked':''}>Pin profile</label>${saveButtons('savePin()','Save Pin')}${pin?'<div class=\"toolbar\"><button class=\"small-btn\" onclick=\"releaseCurrentPin()\">Return to Auto</button></div>':''}`);\n  $('pinEnd').oninput=()=>{\n    if(!$('pinStart').value||!$('pinEnd').value)return;\n    const stamp=id=>Date.parse(WW.wall(S.date,$(id).value,S.settings.timezone));\n    $('pinMinutes').value=(stamp('pinEnd')-stamp('pinStart'))/60000;\n    $('pinStartEnabled').checked=$('pinDurationEnabled').checked=true;\n  };\n  $('pinStart').oninput=()=>{$('pinEnd').value='';$('pinStartEnabled').checked=true;};\n  $('pinMinutes').oninput=()=>{$('pinEnd').value='';$('pinDurationEnabled').checked=true;};\n\n}\nasync function savePin(){if(!$('pinStartEnabled').checked&&!$('pinDurationEnabled').checked&&!$('pinProfileEnabled').checked){$('modalError').textContent='Choose a start, duration or profile to pin, or release the existing pin.';return;}await act('pinNap',{date:window.planningEntryDate,base:window.planningBase,ordinal:window.pinOrdinal,start:$('pinStartEnabled').checked?$('pinStart').value:null,minutes:$('pinDurationEnabled').checked?Number($('pinMinutes').value):null,profile:$('pinProfileEnabled').checked?$('pinProfile').value:null});}\nasync function releaseCurrentPin(){await act('releasePin',{date:window.planningEntryDate,base:window.planningBase,id:window.pinEditId});}\nfunction planningControls(){\n  if(S.day.planningConflict)return planningConflictControls();\n  const data=dayPlanning(),pins=futurePins();\n  const appointments=data.awake.map(a=>`<div class=\"constraint-row\"><strong>${esc(a.label||'Awake period')}</strong><br>${esc(fmt(a.start))}–${esc(fmt(a.end))}<div class=\"toolbar\"><button class=\"small-btn\" onclick=\"awakeSheet(${esc(JSON.stringify(a.id))})\">Edit Appointment</button></div></div>`).join('');\n  const pinRows=pins.map(p=>`<div class=\"constraint-row\">Nap ${p.ordinal} · ${esc([p.start?fmt(p.start)+' start':'',p.minutes!==null?dur(p.minutes)+' duration':'',p.profile||''].filter(Boolean).join(' · '))}<div class=\"toolbar\"><button class=\"small-btn\" onclick=\"pinSheet(${p.ordinal})\">Edit Pin</button><button class=\"small-btn\" onclick=\"releasePinFromList(${esc(JSON.stringify(p.id))})\">Release Pin</button></div></div>`).join('');\n  return `<p>${esc(napDateNote(S.date))} · Appointments and nap pins</p>${appointments}${pinRows}${!appointments&&!pinRows?'<p>No active adjustments. Add an appointment using Add, or tap a suggested nap to pin it.</p>':''}${data.awake.length||data.pins.length?'<div class=\"toolbar\"><button class=\"small-btn\" onclick=\"resetPlanningSheet()\">Return to Automatic</button></div>':''}`;\n}\nfunction planningSheet(){openSheet('Review Adjustments',planningControls());}\nasync function releasePinFromList(id){await act('releasePin',{date:S.date,base:S.revisions.planning||null,id});}\nfunction resetPlanningSheet(){confirmRemoval('Return to automatic?','Remove this day’s awake periods and nap pins? Actual sleep, morning wake, bedtime target and shared settings stay saved.','resetPlanning',{date:S.date,base:S.revisions.planning||null},'Clear Adjustments');}\nfunction planningConflictControls(){\n  const versions=(S.planningVersions||[]).map(v=>`<div class=\"constraint-row\"><strong>Saved ${esc(fmt(v.at))}</strong><p>${esc(v.value.awake.map(a=>(a.label||'Awake period')+' '+fmt(a.start)+'–'+fmt(a.end)).join('; ')||'No awake periods')}</p><p>${esc(v.value.pins.map(p=>'Nap '+p.ordinal+(p.start?' '+fmt(p.start):'')+(p.minutes!==null?' '+dur(p.minutes):'')).join('; ')||'No pins')}</p><button class=\"small-btn\" onclick=\"choosePlanningVersion(${esc(JSON.stringify(v.id))})\">Use This Version</button></div>`).join('');\n  return `<p>Both versions are retained. Choose the appointments and pins to use; actual sleep stays intact. After choosing, add any missing appointment from the other version if needed.</p>${versions}`;\n}\nfunction choosePlanningVersion(version){confirmRemoval('Use this plan version?','Use the appointments and pins from this version? Other saved revisions remain in history. Actual sleep and settings are unchanged.','resolvePlanning',{date:S.date,base:S.revisions.planning||null,version},'Use Version');}\n\nlet scheduleDraft=null,displayedReview=null,openOptions=null;\nfunction scheduleReview(){\n  const approved=S.approved,conflict=!!S.approvalVersions?.length;\n  const reasons=conflict?['Both phones saved approvals for this day. Review both schedules and choose one.']:\n    approved?WW.approval.changes(S,approved):[];\n  const saved=approved?.plan,overdue=approved?WW.approval.overdue(S,approved,clock()):'';\n  let draft=null,proposal=null;\n  if(!conflict&&(!saved||reasons.length)){\n    const key=JSON.stringify([WW.approval.signature(S),S.day,S.settings]);\n    if(scheduleDraft?.key!==key){\n      const changeTime=Math.min(clock(),S.changedAt||clock());\n      const generatedAt=saved&&WW.parts(changeTime,S.settings.timezone).date===S.date?changeTime:clock();\n      scheduleDraft={key,generatedAt,options:WW.alternatives(S.day,S.settings,generatedAt)};\n    }\n    draft=scheduleDraft;\n    proposal=draft.options[0];\n    const active=S.day.naps.find(n=>n.end===null);\n    if(active&&Date.parse(active.expectedEnd)<=clock()){\n      proposal={status:'active-overdue',events:[],message:'Expected wake has passed. Update expected wake or record the actual wake.'};\n    }\n  }\n  const expired=!!proposal?.bedtime&&WW.approval.expired(proposal,clock());\n  const status=conflict||reasons.length||['blocked','adjust','active-overdue'].includes(proposal?.status)?'Adjustment Needed':\n    overdue||expired?'Overdue':saved?'Approved':proposal?.bedtime?'Needs Approval':'';\n  displayedReview={saved,reasons,overdue,draft,proposal,status,conflict,expired};\n  return displayedReview;\n}\nfunction bedtimeTradeoff(plan){\n  return plan.deviation?`${dur(Math.abs(plan.deviation))} ${plan.deviation>0?'later':'earlier'} than target`:'Meets bedtime target';\n}\nfunction optionCard(plan,label,index=null){\n  const rows=plan.events.map((e,i)=>{\n    if(e.kind!=='nap')return '';\n    return `<li><strong>Nap ${e.ordinal} · ${dur(e.minutes)}</strong><span>${fmt(e.start)}–${fmt(e.end)} · ${esc(e.profile||'standard')}</span><span>Previous wake window · ${dur(plan.events[i-1].minutes)}</span></li>`;\n  }).join('');\n  const count=plan.totalNaps,desired=WW.napCounts(S.settings).target;\n  const profiles=plan.events.filter(e=>e.kind==='nap').map(e=>e.profile||'standard');\n  const lengths=[...new Set(profiles)].map(name=>`${profiles.filter(p=>p===name).length} ${name}`).join(', ');\n  const last=plan.events[plan.events.length-1];\n  const radio=index===null?'':`<input id=\"option-${index}\" type=\"radio\" name=\"schedule-option\" value=\"${index}\" ${index===0?'checked':''} onchange=\"updateBedtimePreview(${plan.bedtime})\">`;\n  return `<article class=\"plan-option\">${radio}\n    ${index===null?`<strong class=\"option-label\">${esc(label)}</strong>`:\n      `<label class=\"option-label\" for=\"option-${index}\"><strong>${esc(label)}</strong>${index===0?'<span class=\"tag\">Recommended</span>':''}</label>`}\n    <div class=\"option-grid\"><div><strong>${count} ${count===1?'nap':'naps'} · ${fmt(plan.bedtime)}</strong>${rows?`<ul class=\"option-naps\">${rows}</ul>`:'<p>No remaining naps</p>'}</div>\n    <div class=\"option-tradeoffs\"><strong>Tradeoffs</strong><ul>\n      <li>${esc(bedtimeTradeoff(plan))}</li><li>${count===desired?'Meets nap target':`${Math.abs(count-desired)} ${count<desired?'below':'above'} nap target`}</li>\n      ${lengths?`<li>Remaining naps · ${esc(lengths)}</li>`:''}${last?`<li>Final wake window · ${dur(last.minutes)}</li>`:''}</ul></div></div>\n  </article>`;\n}\nfunction bedtimePreview(approved,proposed){\n  const change=Math.round((proposed-approved)/60000);\n  return `<dt>Approved bedtime</dt><dd>${fmt(approved)}</dd>\n    <dt>Selected bedtime</dt><dd>${fmt(proposed)}</dd>\n    <dt>Change</dt><dd>${change?`${dur(Math.abs(change))} ${change>0?'later':'earlier'}`:'Same time'}</dd>`;\n}\nfunction updateBedtimePreview(proposed){\n  const preview=$('bedtimePreview');\n  if(preview&&displayedReview?.saved)preview.innerHTML=bedtimePreview(displayedReview.saved.bedtime,proposed);\n}\nfunction adjustmentButton(label,handler,primary=false){\n  return `<button class=\"${primary?'primary':'small-btn'}\" onclick=\"${esc(handler)}\">${esc(label)}</button>`;\n}\nfunction finalWakeSetsBedtime(plan){\n  const end=Date.parse(S.day.naps[S.day.naps.length-1]?.end);\n  return plan.deviation>0&&plan.count===0&&plan.bedtime===end+S.settings.final.min*60000;\n}\nfunction adjustmentImpact(plan){\n  if(!plan.deviation)return `The revised schedule fits the ${fmt(plan.target)} bedtime target.`;\n  if(finalWakeSetsBedtime(plan)){\n    const end=S.day.naps[S.day.naps.length-1].end;\n    return `Nap ${S.day.naps.length} ended at ${fmt(end)}. The ${dur(S.settings.final.min)} minimum final wake window puts the earliest bedtime at ${fmt(plan.bedtime)}.`;\n  }\n  return `The closest bedtime for this plan is ${fmt(plan.bedtime)}, ${bedtimeTradeoff(plan)}.`;\n}\nfunction blockedCause(plan){\n  const {pin,appointment}=plan.blocker||{};\n  if(!appointment)return plan.message;\n  const when=`${fmt(appointment.start)}–${fmt(appointment.end)}`;\n  const name=appointment.label||'the awake period';\n  return pin?`Nap ${pin.ordinal} is pinned at ${fmt(pin.start)}, during ${name} (${when}).`:\n    `The current nap estimate overlaps ${name} (${when}).`;\n}\nfunction blockedReview(plan,generatedAt){\n  const {pin,appointment}=plan.blocker||{};\n  if(pin){\n    const planning=dayPlanning();\n    const preview=WW.plan({...S.day,planning:{...planning,pins:planning.pins.filter(p=>p.id!==pin.id)}},S.settings,generatedAt);\n    const nap=preview.events.find(e=>e.kind==='nap'&&e.ordinal===pin.ordinal);\n    const outcome=preview.bedtime?`With the pin released, ${nap?`Nap ${pin.ordinal} can start at ${fmt(nap.start)} and `:''}bedtime can be ${fmt(preview.bedtime)}.`:\n      'Review the pin and appointment together. Releasing this pin alone still leaves a conflict.';\n    return {outcome,actions:adjustmentButton(`Review Nap ${pin.ordinal} Pin`,`pinSheet(${pin.ordinal})`,true)+adjustmentButton('Edit Appointment',`awakeSheet(${JSON.stringify(appointment.id)})`)};\n  }\n  const planButton=adjustmentButton('Review Appointments and Pins','planningSheet()',true);\n  const settingsButton=adjustmentButton('Planner Settings','settingsSheet()');\n  switch(plan.reason||plan.status){\n    case 'active-overlap':\n      return {actions:adjustmentButton('Update Expected Wake','activeNapSheet(activeIndex())',true)+adjustmentButton('Edit Appointment',`awakeSheet(${JSON.stringify(appointment.id)})`)};\n    case 'active-overdue':\n      return {actions:adjustmentButton('Update Expected Wake','activeNapSheet(activeIndex())',true)+adjustmentButton('Record Actual Wake','finishNapSheet(activeIndex())')};\n    case 'pin-count':\n      return {actions:planButton+adjustmentButton('Edit Daily Naps','napCountsSheet()')};\n    case 'wake-limit':\n      return {actions:adjustmentButton('Log Completed Nap','napSheet()',true)+settingsButton};\n    case 'concurrent-plans':\n    case 'expired-pin':\n    case 'history':\n      return {actions:planButton};\n    default:\n      return {actions:planButton+settingsButton};\n  }\n}\nfunction adjustmentChanges(reasons){\n  return reasons.length?`<section class=\"adjustment-detail\"><h3>What changed</h3><ul>${reasons.map(reason=>`<li>${esc(reason)}</li>`).join('')}</ul></section>`:'';\n}\nfunction reviewSchedule(){\n  const review=displayedReview;\n  if(!review?.proposal?.bedtime||review.expired)return;\n  showOptions(review.draft.options,review.draft.generatedAt,false);\n}\nfunction recalculate(){\n  const generatedAt=clock();\n  if(S.date!==WW.parts(generatedAt,S.settings.timezone).date||S.approvalVersions?.length)return;\n  try{showOptions(WW.alternatives(S.day,S.settings,generatedAt,true),generatedAt,true);}\n  catch(e){openSheet('Adjustment Needed',`<p>${esc(e.message)}</p>`);}\n}\nfunction transitionSummary(plans,compare){\n  if(!compare)return '';\n  const two=plans.find(p=>p.totalNaps===2),three=plans.find(p=>p.totalNaps===3);\n  if(!two||!three)return '';\n  return '<section class=\"settings-card\"><h3>Two or three naps?</h3>'+[two,three].map(p=>{\n    const last=p.events[p.events.length-1];\n    return '<p><strong>'+p.totalNaps+' naps · '+fmt(p.bedtime)+'</strong><br>Final wake window '+dur(last.minutes)+' · '+bedtimeTradeoff(p)+'</p>';\n  }).join('')+'<p>Approving changes today only.</p></section>';\n}\nfunction showOptions(options,generatedAt,compare){\n  const available=options.filter(p=>p.bedtime);\n  openOptions={date:S.date,signature:WW.approval.signature(S),generatedAt,compare};\n  const review=displayedReview;\n  const adjusting=!!(review?.reasons.length||available[0]?.deviation);\n  const changes=adjustmentChanges(review?.reasons||[]);\n  if(!available.length){\n    const plan=options[0],{outcome,actions}=blockedReview(plan,generatedAt);\n    openSheet('Adjustment Needed',`<div class=\"review-warning\"><h3>What’s blocking the plan</h3><p>${esc(blockedCause(plan))}</p></div>\n      ${changes}<section class=\"adjustment-detail\"><h3>Suggested actions</h3>${outcome?`<p>${esc(outcome)}</p>`:''}<div class=\"adjustment-actions\">${actions}</div></section>`);\n    return;\n  }\n  const canApprove=!(S.conflicts||[]).length;\n  const summary=adjusting?`<div class=\"review-warning\"><h3>${available[0].deviation?`${fmt(available[0].target)} target is ${available[0].deviation>0?'too early':'too late'} for this plan`:'Schedule impact'}</h3>\n    <p>${esc(adjustmentImpact(available[0]))}</p></div>${changes}`:'';\n  const editNap=adjusting&&finalWakeSetsBedtime(available[0])?\n    `<section class=\"adjustment-detail\"><p>If the recorded nap end is incorrect, edit it and review the new schedule.</p><div class=\"adjustment-actions\">${adjustmentButton('Edit Recorded Nap',`napSheet(${S.day.naps.length-1})`)}</div></section>`:'';\n  const preview=review?.saved?`<section class=\"change-preview\"><h3>Change preview</h3><dl id=\"bedtimePreview\" aria-live=\"polite\">${bedtimePreview(review.saved.bedtime,available[0].bedtime)}</dl></section>`:'';\n  openSheet(compare?'Schedule Alternatives':adjusting?'Adjustment Needed':'Review Schedule',\n    summary+transitionSummary(available,compare)+(adjusting?'<h3 class=\"option-heading\">Recommended adjustments</h3>':'')+\n    available.map((p,i)=>optionCard(p,p.optionLabel||`Option ${i+1}`,i)).join('')+preview+editNap+\n    `<div class=\"toolbar\"><button class=\"small-btn\" onclick=\"recalculate()\">${compare?'Recalculate':'View Alternatives'}</button><button class=\"small-btn\" onclick=\"reloadSchedule()\">Refresh Shared Day</button></div>\n    ${canApprove?'':'<p>Refresh and review conflicting edits before approving.</p>'}`,\n    `<button onclick=\"closeSheet()\">${review?.saved?'Keep Current':'Cancel'}</button>\n    <button class=\"save\" onclick=\"approveOption()\" ${canApprove?'':'disabled'}>${compare?'Approve Selected':'Approve Plan'}</button>`);\n}\nasync function reloadSchedule(){await act('load',{date:S.date});}\nasync function approveOption(){\n  const selected=document.querySelector('input[name=\"schedule-option\"]:checked');\n  if(selected&&openOptions)await act('approvePlan',{...openOptions,index:Number(selected.value)});\n}\nfunction approvalConflictSheet(){\n  const signature=WW.approval.signature(S),date=S.date;\n  window.approvalConflict={signature,date};\n  openSheet('Review Approvals','<p>Two approvals arrived for this day. Compare them and choose the schedule to keep.</p>'+\n    S.approvalVersions.map((v,i)=>optionCard(v.value.plan,`Approval ${i+1} · ${fmt(v.at)}`)+\n      `<button class=\"small-btn\" onclick=\"resolveApproval(${esc(JSON.stringify(v.id))})\">Use This Approval</button>`).join(''));\n}\nasync function resolveApproval(version){await act('resolveApproval',{...window.approvalConflict,version});}\n\ntry{document.documentElement.dataset.theme=S.appearance||localStorage.getItem('ww_appearance')||'dark';}catch{}\nrender();setInterval(render,60000);\nif(S.imported){if(S.imported.error){setTimeout(()=>{napSheet();$('modalError').textContent=S.imported.error;},200);}else setTimeout(()=>S.imported.kind==='active'?activeNapSheet(null,S.imported):napSheet(null,S.imported),200);}\n</script></body></html>\n";
/* Scriptable adapter. All shared changes are separate immutable event files. */
async function runWakeWindow(runtime={}) {
  const testChannel=runtime.channel==='test';
  const BOOKMARK=testChannel?'WakeWindowTestShared':'WakeWindowShared';
  const input=Object.prototype.hasOwnProperty.call(runtime,'input')?runtime.input:args.shortcutParameter;
  const demo=(testChannel&&runtime.mode!=='folder')||(typeof input==='string' && input.trim().toUpperCase()==='DEMO');
  const widget=typeof config!=='undefined'&&config.runsInWidget;
  const quick=widget||typeof input==='string'&&input.trim().toUpperCase()==='QUICK';
  const themeKey='ww_theme_'+(runtime.channel||'manual');
  let undo=null;
  const fingerprint=rows=>JSON.stringify(rows.map(r=>r.id).sort());
  const fm=FileManager.iCloud();
  let root=null,date=null,demoNow=Date.parse('2026-10-05T16:00:00.000Z'),demoRecords=[];
  let snapshot,lastSavedAt=null,commandSaveConfirmed=false;
  const uuid=()=>UUID.string();
  const now=()=>demo?demoNow:Date.now();
  const safeJSON=x=>JSON.stringify(x).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
  const device=()=>{const key='ww_device_v1';if(!Keychain.contains(key))Keychain.set(key,uuid());return Keychain.get(key);};
  function record(entity,value,base,deleted=false){return {schema:1,id:uuid(),entity,value,base:base||null,deleted,at:new Date(now()).toISOString(),device:demo?'demo':device()};}
  const path=(a,b)=>fm.joinPath(a,b);
  function dir(name){const p=path(root,name);if(!quick&&!fm.fileExists(p))fm.createDirectory(p,true);return p;}
  function list(p){return quick&&!fm.fileExists(p)?[]:fm.listContents(p);}
  // Record filenames are immutable. Still list the folder on every refresh to discover other devices' edits.
  const recordCache=new Map();
  async function readFile(p){
    if(recordCache.has(p))return recordCache.get(p);
    if(!fm.isFileDownloaded || !fm.isFileDownloaded(p))await fm.downloadFileFromiCloud(p);
    const value=JSON.parse(fm.readString(p));
    recordCache.set(p,value);
    return value;
  }
  async function readRecords(selectedDate){
    if(demo)return demoRecords.filter(r=>r.entity==='settings'||r.entity.includes(selectedDate));
    const configPath=dir('settings'),eventPath=dir('events');
    const paths=list(configPath).filter(n=>n.endsWith('.json')).map(n=>path(configPath,n)).concat(list(eventPath).filter(n=>n.startsWith(selectedDate+'__')&&n.endsWith('.json')).map(n=>path(eventPath,n)));
    const all=[];for(const p of paths){try{all.push(await readFile(p));}catch(e){throw Error(`Could not read a shared record (${fm.fileName(p,true)}). Open the shared folder in Files, let iCloud download it, and retry. ${e.message}`);}}
    return all;
  }
  async function readProbes(){if(demo)return [];const p=dir('checks'),out=[];for(const f of fm.listContents(p).filter(n=>n.endsWith('.json'))){out.push(await readFile(path(p,f)));}return out.sort((a,b)=>b.at.localeCompare(a.at)).slice(0,20);}
  async function load(selectedDate,imported=null){
    snapshot=readDay(await readRecords(selectedDate),selectedDate);
    snapshot.probes=quick?[]:await readProbes();
    if(undo&&undo.date===selectedDate)snapshot.undo={id:undo.id,label:undo.label};
    if((widget||!quick)&&Keychain.contains(themeKey)){
      const t=Keychain.get(themeKey);
      if(['light','dark'].includes(t))snapshot.appearance=t;
    }snapshot.imported=imported;
    date=selectedDate;return snapshot;
  }
  function readDay(records,selectedDate){
    const reduced=WW.reduce(records);
    const get=e=>reduced.latest[e];
    const settings=get('settings')&&!get('settings').deleted?get('settings').value:WW.copy(WW.defaults);WW.validateSettings(settings);
    const morning=get('morning:'+selectedDate),bed=get('bedtime:'+selectedDate),planning=get('planning:'+selectedDate);
    const planningData=planning&&!planning.deleted?planning.value:{awake:[],pins:[]};WW.validatePlanning(planningData,selectedDate,settings);
    const planningConflict=reduced.conflicts.includes('planning:'+selectedDate);
    const versions=records.filter(r=>r.entity==='planning:'+selectedDate&&!r.deleted);
    const ancestors=new Set(versions.map(r=>r.base).filter(Boolean));
    const planningVersions=planningConflict?versions.filter(r=>!ancestors.has(r.id)).map(r=>({id:r.id,at:r.at,value:r.value})):[];
    for(const v of planningVersions)WW.validatePlanning(v.value,selectedDate,settings);
    const naps=Object.entries(reduced.latest).filter(([k,r])=>k.startsWith('nap:'+selectedDate+':')&&!r.deleted).map(([entity,r])=>({...r.value,entity,revision:r.id})).sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
    // Distinct imports of identical times display once, even after delayed sync.
    const seen=new Set(),unique=naps.filter(n=>{const k=WW.napKey(n.start,n.end);if(seen.has(k))return false;seen.add(k);return true;});
    const approvalEntity='approval:'+selectedDate;
    const approvalHeads=WW.approval.approvalHeads(records.filter(r=>r.entity===approvalEntity));
    const approval=approvalHeads[0];
    const approvalVersions=approvalHeads.length>1?approvalHeads.map(r=>({id:r.id,at:r.at,value:r.value})):[];
    const changedAt=Math.max(0,...Object.values(reduced.latest).filter(r=>r.entity!==approvalEntity).map(r=>Date.parse(r.at)));
    const view={mode:demo?'demo':'live',release:{version:runtime.version||APP_VERSION,channel:runtime.channel||'manual',status:runtime.status||'',updates:typeof runtime.updates==='function',updateInfo:typeof runtime.updateInfo==='function'?runtime.updateInfo():null},now:now(),date:selectedDate,settings,
      day:{date:selectedDate,morning:morning&&!morning.deleted?morning.value:null,bedtime:bed&&!bed.deleted?bed.value:null,naps:unique,planning:WW.copy(planningData),planningConflict},planningVersions,approvalVersions,approved:approval?.value||null,changedAt,
      revisions:{settings:get('settings')?get('settings').id:null,morning:morning?morning.id:null,bedtime:bed?bed.id:null,planning:planning?planning.id:null,approval:approval?.id||null},
      conflicts:reduced.conflicts.filter(e=>e!==approvalEntity).sort(),checkedAt:Date.now(),lastSavedAt,warnings:[]};
    if(!get('settings'))view.warnings.push('Using starter settings. Review and save your preferred ranges in Settings.');
    if(unique.length&&!view.day.morning)view.warnings.push('Morning wake is not logged. The earlier part of the day may be incomplete.');
    return view;
  }
  async function writeEvent(entity,value,base,selectedDate,deleted=false,expectedSignature=null,reversing=null){
    const records=await readRecords(selectedDate);
    if(reversing&&fingerprint(records)!==reversing.after)throw Error('Records changed. Refresh before editing.');
    const approval=expectedSignature!==null;
    const current=approval?readDay(records,selectedDate):WW.reduce(records).latest[entity];
    const currentBase=approval?current.revisions.approval:current?.id||null;
    if(approval&&WW.approval.signature(current)!==expectedSignature)throw Error('The day or an approval changed. Refresh and review the latest schedule.');
    if(currentBase!==(base||null))throw Error('This entry changed since you opened it. Refresh, review the other edit, and try again.');
    const r=record(entity,value,base,deleted);
    if(demo)demoRecords.push(r);
    else{const folder=dir(entity==='settings'?'settings':'events');const filename=(entity==='settings'?'settings':selectedDate)+'__'+r.id+'.json';const p=path(folder,filename);fm.writeString(p,JSON.stringify(r));const check=await readFile(p);if(check.id!==r.id)throw Error('The local save could not be confirmed. Refresh before retrying.');}
    const before=WW.reduce(records);
    const previous=before.latest[entity];
    const label={settings:'settings change',planning:'plan edit',approval:'approval',nap:'nap edit',morning:'morning wake',bedtime:'bedtime change'}[entity.split(':')[0]];
    undo=reversing||!label||before.conflicts.length||value?.resolved||snapshot.approvalVersions?.length?null:
      {id:r.id,entity,date:selectedDate,previous,label,after:fingerprint([...records,r])};
    lastSavedAt=Date.now();commandSaveConfirmed=true;
  }
  async function process(cmd){
    commandSaveConfirmed=false;
    const d=cmd.data||{};let message='';const action=cmd.action;
    if(action==='history')return {history:await history()};
    if(action==='appearance'){
      if(!['light','dark'].includes(d.theme))throw Error('Invalid appearance.');
      Keychain.set(themeKey,d.theme);
      return {};
    }
    if(action==='updates'){
      if(typeof runtime.updates!=='function')throw Error('Open update settings from the installed launcher.');
      return {message:await runtime.updates()};
    }
    if(action==='updateControl'){
      if(typeof runtime.updateAction!=='function'||typeof runtime.updateInfo!=='function')throw Error('Replace the installed launcher with version 1.0.3 to use these controls.');
      const message=await runtime.updateAction(d.id);
      return {message,updateInfo:runtime.updateInfo()};
    }
    if(action==='load'){const requested=d.date||date;if(!/^\d{4}-\d{2}-\d{2}$/.test(requested))throw Error('Choose a date.');WW.wall(requested,'12:00',snapshot.settings.timezone);return {snapshot:await load(requested)};}
    if(action==='advance'){if(!demo)throw Error('Only available in the demo.');demoNow+=90*60000;return {snapshot:await load(date),message:'Demo clock advanced 90 minutes.'};}
    if(action==='probe'){
      if(demo)throw Error('Run the live script to test shared files.');const label=String(d.label||'').trim();if(!label||label.length>50)throw Error('Use a phone label of 1–50 characters.');const r={label,at:new Date().toISOString(),code:uuid().slice(0,8)},p=path(dir('checks'),uuid()+'.json');fm.writeString(p,JSON.stringify(r));const saved=await readFile(p);if(saved.code!==r.code)throw Error('The local check save could not be confirmed.');lastSavedAt=Date.now();commandSaveConfirmed=true;return {snapshot:await load(date),message:'Test record saved on this phone. Check it from the other phone.'};
    }
    const selectedDate=d.date||date;
    const fresh=await load(selectedDate);const s=fresh.settings;
    if(action==='undo'){
      if(!undo||undo.id!==d.id||undo.date!==selectedDate)throw Error('Undo is no longer available.');
      const {entity,previous,id}=undo;
      await writeEvent(entity,previous?.value??null,id,selectedDate,!previous||!!previous.deleted,null,undo);
      message='Last edit undone.';
    }else if(action==='approvePlan'||action==='resolveApproval'){
      const signature=WW.approval.signature(fresh),base=fresh.revisions.approval;
      if(d.signature!==signature)throw Error('The day or an approval changed. Refresh and review the latest schedule.');
      let value;
      if(action==='resolveApproval'){
        const chosen=fresh.approvalVersions.find(v=>v.id===d.version);
        if(!chosen)throw Error('This conflicting approval is no longer available. Refresh and review again.');
        value={...chosen.value,resolved:fresh.approvalVersions.map(v=>v.id)};
      }else{
        if(fresh.approvalVersions.length||fresh.conflicts.length)throw Error('Review conflicting edits before approving a schedule.');
        const generatedAt=d.generatedAt,nowTime=now();
        if(!Number.isSafeInteger(generatedAt)||generatedAt>nowTime||WW.parts(nowTime,s.timezone).date!==selectedDate||WW.parts(generatedAt,s.timezone).date!==selectedDate)
          throw Error('Generate a new schedule for today before approving.');
        const options=WW.alternatives(fresh.day,s,generatedAt,d.compare===true),option=options[d.index];
        if(!option?.bedtime||WW.approval.expired(option,nowTime))
          throw Error('A transition in this proposal has passed. Recalculate to review an updated schedule.');
        if(fresh.day.naps.some(n=>n.end===null&&Date.parse(n.expectedEnd)<=nowTime))
          throw Error('Update the active nap before approving a schedule.');
        value=WW.approval.saveApproval(fresh,option,generatedAt);
      }
      await writeEvent('approval:'+selectedDate,value,base,selectedDate,false,signature);
      message=action==='resolveApproval'?'Selected approval saved.':'Schedule approved on this phone.';
    }else if(['awakePeriod','removeAwake','pinNap','releasePin','resetPlanning','resolvePlanning'].includes(action)){
      const planning=WW.copy(fresh.day.planning),base=fresh.revisions.planning;
      if((d.base||null)!==base)throw Error('The day plan changed since you opened it. Refresh and review the other parent’s change.');
      if(action==='awakePeriod'){
        const a={id:d.id||uuid(),label:String(d.label||'').trim(),start:WW.wall(selectedDate,d.start,s.timezone),end:WW.wall(selectedDate,d.end,s.timezone)};
        const index=planning.awake.findIndex(x=>x.id===a.id);
        if(d.id&&index<0)throw Error('This awake period was removed. Refresh before editing.');
        if(index>=0)planning.awake[index]=a;else planning.awake.push(a);
        message='Awake period saved on this phone. Review the schedule for changes.';
      }else if(action==='removeAwake'){
        if(!planning.awake.some(x=>x.id===d.id))throw Error('Select a saved awake period.');planning.awake=planning.awake.filter(x=>x.id!==d.id);message='Awake period removed.';
      }else if(action==='pinNap'){
        const actual=WW.validateDay(fresh.day,s,now()),ordinal=Number(d.ordinal);
        if(!Number.isInteger(ordinal)||ordinal<=actual.length||ordinal>WW.napCounts(s).max)throw Error('Pin a future nap within the daily maximum. An actual nap cannot be pinned.');
        const start=d.start?WW.wall(selectedDate,d.start,s.timezone):null,minutes=d.minutes===null||d.minutes===''?null:Number(d.minutes);
        if(start!==null&&Date.parse(start)<now())throw Error('A new pinned start must be now or in the future.');
        const profiles=WW.napProfiles(s),profile=d.profile||null;
        if(profile==='short'||profile&&!Object.prototype.hasOwnProperty.call(profiles,profile))throw Error('Choose a valid nap profile.');
        if(minutes!==null&&(!Number.isInteger(minutes)||minutes<1||minutes>600))throw Error('Use a whole duration between 1 and 600 minutes.');
        const index=planning.pins.findIndex(x=>x.ordinal===ordinal);
        const p={id:index>=0?planning.pins[index].id:uuid(),ordinal,start,minutes,...(profile?{profile}:{}),anchors:actual.map(WW.napIdentity)};
        if(index>=0)planning.pins[index]=p;else planning.pins.push(p);message='Nap pin saved on this phone. Review the schedule for changes.';
        planning.pins=planning.pins.filter(x=>x.ordinal>actual.length||x.anchors.some((id,i)=>!actual[i]||WW.napIdentity(actual[i])!==id));
      }else if(action==='releasePin'){
        if(!planning.pins.some(x=>x.id===d.id))throw Error('Select a saved nap pin.');
        planning.pins=planning.pins.filter(x=>x.id!==d.id);
        message=fresh.approved?'Nap pin released. Approved times stay in place until you approve a revision.':'Nap pin released.';
      }else if(action==='resolvePlanning'){
        const chosen=fresh.planningVersions.find(v=>v.id===d.version);
        if(!chosen)throw Error('That conflicting plan is no longer available. Refresh and review again.');
        planning.awake=WW.copy(chosen.value.awake);planning.pins=WW.copy(chosen.value.pins);message='Selected planning version saved. Actual sleep was preserved.';
      }else{
        planning.awake=[];planning.pins=[];message='Awake periods and nap pins cleared. Actual sleep and settings were preserved.';
      }
      WW.validatePlanning(planning,selectedDate,s);
      await writeEvent('planning:'+selectedDate,planning,base,selectedDate);
    }else if(action==='settings'||action==='napCounts'){
      const settings=action==='napCounts'?{...s,napTarget:d.napTarget??null,napMax:d.napMax??null}:d.settings;
      WW.validateSettings(settings);
      const hasEvents=demo?demoRecords.some(r=>r.entity!=='settings'):fm.listContents(dir('events')).some(n=>n.endsWith('.json'));
      if(settings.timezone!==s.timezone && hasEvents)throw Error('Change timezone before adding entries. V1 keeps a fixed household timezone for existing records.');
      await writeEvent('settings',settings,d.base,selectedDate);message=action==='napCounts'?'Shared nap counts saved on this phone.':'Shared defaults saved on this phone.';
    }else if(action==='bedtime'){
      WW.wall(selectedDate,d.time,s.timezone);await writeEvent('bedtime:'+selectedDate,d.time,d.base,selectedDate);message='Bedtime target updated.';
    }else if(action==='morning'){
      const iso=d.time?WW.wall(selectedDate,d.time,s.timezone):null;WW.validateDay({...fresh.day,morning:iso},s,now());await writeEvent('morning:'+selectedDate,iso,d.base,selectedDate,!iso);message='Morning wake updated.';
    }else if(action==='activeNap'){
      const start=WW.wall(selectedDate,d.start,s.timezone),expectedEnd=WW.wall(selectedDate,d.expectedEnd,s.timezone);
      const key='nap:'+selectedDate+':'+WW.napKey(start,null),entity=d.entity||key;
      if(!entity.startsWith('nap:'+selectedDate+':'))throw Error('An active nap must stay on its original date.');
      const reduced=WW.reduce(await readRecords(selectedDate)),old=reduced.latest[entity];
      if(!d.entity&&fresh.day.naps.some(n=>n.end!==null&&n.start===start))return {snapshot:fresh,message:'A completed nap already has this start time. No active nap was added.'};
      if(old&&!old.deleted&&old.value.end!==null)throw Error('This nap is already completed. Refresh to view its actual wake time.');
      if(!d.entity&&old&&!old.deleted)return {snapshot:fresh,message:'This active nap is already recorded. Tap it to change the expected wake.'};
      if(!d.entity&&old&&old.deleted&&d.imported)return {snapshot:fresh,message:'This active nap was cancelled. No duplicate was added.'};
      const base=d.entity?d.base:(old?old.id:null);
      WW.validateDay({...fresh.day,naps:fresh.day.naps.filter(n=>n.entity!==entity).concat({start,end:null,expectedEnd})},s,now());
      await writeEvent(entity,{start,end:null,expectedEnd},base,selectedDate);message='Nap in progress saved. Remaining times use the expected wake.';
    }else if(action==='nap'){
      const start=WW.wall(selectedDate,d.start,s.timezone),end=WW.wall(selectedDate,d.end,s.timezone);
      const active=fresh.day.naps.find(n=>n.end===null&&n.start===start);
      const key='nap:'+selectedDate+':'+WW.napKey(start,end),entity=d.entity||(active?active.entity:key);
      if(d.entity && !d.entity.startsWith('nap:'+selectedDate+':'))throw Error('To move a nap to another date, delete it from the old date and add it on the correct date.');
      const reduced=WW.reduce(await readRecords(selectedDate));
      if(!d.entity&&d.imported&&Object.values(reduced.latest).some(r=>r.entity==='nap:'+selectedDate+':'+WW.napKey(start,null)&&r.deleted))return {snapshot:fresh,message:'This nap was deleted or cancelled. No duplicate was added.'};
      const old=reduced.latest[key];let base=d.base;
      if(!d.entity&&active)base=active.revision;
      if(!d.entity&&!active && old && old.deleted && !d.imported)base=old.id;
      else if(!d.entity&&!active && (old || fresh.day.naps.some(n=>n.start===start&&n.end===end))) return {snapshot:fresh,message:'This nap was already imported (or deleted). No duplicate was added.'};
      WW.validateDay({...fresh.day,naps:fresh.day.naps.filter(n=>n.entity!==entity).concat({start,end})},s,now());
      await writeEvent(entity,{start,end},base,selectedDate);message=active?'Actual wake saved. The nap is complete.':'Nap saved on this phone.';
    }else if(action==='deleteNap'){
      if(!d.entity||!d.entity.startsWith('nap:'+selectedDate+':'))throw Error('Select a recorded nap.');await writeEvent(d.entity,null,d.base,selectedDate,true);message='Nap removed from the displayed day.';
    }else throw Error('Unknown dashboard action.');
    return {snapshot:await load(selectedDate),message};
  }
  async function history(){
    const s=snapshot.settings,today=WW.parts(now(),s.timezone).date;
    const prior=i=>new Date(Date.parse(today+'T12:00:00Z')-86400000*i).toISOString().slice(0,10);
    const h={start:prior(14),end:prior(1),days:0,two:0,three:0,skipped:0,rows:[]};
    h.sample=demo;
    const folder=demo?null:path(root,'events'),files=demo?[]:list(folder);
    const labels={nap:'Nap length',first:'First wake before 7 AM',second:'Second window or late start',later:'Later wake windows'};
    const stats={};
    for(let i=1;i<=14;i++){
      const day=prior(i),rows=[];
      try{
        if(demo&&i<=7){
          const at=time=>WW.wall(day,time,s.timezone);
          rows.push(record('morning:'+day,at('07:00'),null));
          const times=[['09:25','10:25'],['12:50','13:50'],['16:10','17:10']];
          times.slice(0,i<=4?2:3).forEach(([start,end],j)=>rows.push(record('nap:'+day+':'+j,{start:at(start),end:at(end)},null)));
        }
        for(const f of files.filter(n=>n.startsWith(day+'__')&&n.endsWith('.json'))){
          const r=await readFile(path(folder,f));
          if(r.entity.startsWith('nap:')||r.entity==='morning:'+day)rows.push(r);
        }
        if(!rows.length)continue;
        const {latest,conflicts}=WW.reduce(rows);
        const naps=[],seen=new Set();
        for(const r of Object.values(latest)){
          if(r.deleted||!r.entity.startsWith('nap:'))continue;
          const n=r.value,id=n.start+'|'+n.end;
          if(!seen.has(id))naps.push(n);
          seen.add(id);
        }
        if(!naps.length)continue;
        if(conflicts.length||naps.some(n=>!n.end)){h.skipped++;continue;}
        const wake=latest['morning:'+day],morning=wake&&!wake.deleted?wake.value:null;
        const ordered=WW.validateDay({date:day,morning,naps},s,now());
        const late=morning&&WW.parts(morning,s.timezone).time>='07:00';
        h.days++;
        if(naps.length===2)h.two++;
        if(naps.length===3)h.three++;
        function add(key,minutes){
          const a=stats[key]||(stats[key]={sum:0,n:0,days:new Set()});
          a.sum+=minutes;a.n++;a.days.add(day);
        }
        ordered.forEach((n,j)=>{
          add('nap',(Date.parse(n.end)-Date.parse(n.start))/60000);
          const prev=j?ordered[j-1].end:morning;
          if(prev)add(j>1?'later':j||late?'second':'first',(Date.parse(n.start)-Date.parse(prev))/60000);
        });
      }catch(e){h.skipped++;}
    }
    for(const [key,label] of Object.entries(labels)){
      const a=stats[key];if(!a)continue;
      const avg=Math.round(a.sum/a.n),range=s[key],current=range.ideal;
      const target=Math.max(range.min,Math.min(range.max,Math.round(avg/5)*5));
      const suggested=a.days.size>=5&&Math.abs(avg-current)>=10&&target!==current?target:null;
      h.rows.push({label,n:a.n,avg,current,suggested});
    }
    return h;
  }
  function widgetSchedule(v){
    const time=now();
    const day=v.day;
    const active=day.naps.find(n=>!n.end);
    const overdue=active&&Date.parse(active.expectedEnd)<=time;
    const model={status:'Adjustment needed',message:'Review schedule',upcoming:[],active,overdue};
    if(overdue)return {...model,message:'Wake time needs updating'};
    if(v.conflicts.length||v.approvalVersions.length)return {...model,message:'Review conflicting edits'};
    if(!day.morning&&!day.naps.length)return {...model,status:'Start day',message:'Add morning wake'};
    WW.validateDay(day,v.settings,time);
    const saved=v.approved;
    if(saved&&WW.approval.overdue(v,saved,time))return {...model,message:'Check overdue nap'};
    if(saved&&WW.approval.changes(v,saved).length)return model;
    const plan=saved?.plan||WW.alternatives(day,v.settings,time)[0];
    if(!plan?.bedtime)return model;
    const upcoming=plan.events.filter(e=>e.kind==='nap'&&e.ordinal>day.naps.length);
    if(upcoming.some(e=>e.start<time))return {...model,message:'Check overdue nap'};
    const status=saved?'Approved':plan.deviation?'Suggested · Adjust':'Suggested';
    return {...model,status,upcoming,bedtime:plan.bedtime,message:''};
  }

  function showWidget(v){
    const w=new ListWidget();
    const small=config.widgetFamily==='small';
    const large=['large','extraLarge'].includes(config.widgetFamily);
    const light=v?.appearance==='light';
    const colors=light
      ? {bg:'#DED8CD',text:'#27313A',muted:'#445159',accent:'#355C52',bed:'#85501F',warn:'#773E37',panel:'#CBD8CF'}
      : {bg:'#192125',text:'#E9EDEB',muted:'#B4BFBD',accent:'#A7C3B8',bed:'#F1BE84',warn:'#EBB8B0',panel:'#2A3936'};
    w.backgroundColor=new Color(colors.bg);
    w.url=URLScheme.forRunningScript();
    const padding=small?10:large?16:12;
    w.setPadding(padding,padding,padding,padding);
    const fmt=new Intl.DateTimeFormat('en-US',{timeZone:v?.settings.timezone||WW.defaults.timezone,hour:'numeric',minute:'2-digit'});
    const clock=value=>fmt.format(new Date(value)).replace(/\s+/g,' ');
    function range(start,end){
      let left=clock(start),right=clock(end);
      if(left.slice(-2)===right.slice(-2))left=left.slice(0,-3);
      return left+'–'+right;
    }
    function label(parent,value,size,tone='text'){
      const t=parent.addText(value);
      t.font=Font.semiboldSystemFont(size);
      t.textColor=new Color(colors[tone]);
      t.lineLimit=1;
      t.minimumScaleFactor=0.72;
    }
    function pair(title,value,size,tone='text',options={}){
      const row=(options.parent||w).addStack();
      row.centerAlignContent();
      const inset=options.inset??8;
      const vertical=options.vertical??0;
      row.setPadding(vertical,inset,vertical,inset);
      if(options.highlight){
        row.backgroundColor=new Color(colors.panel);
        row.cornerRadius=10;
      }
      label(row,title,size,tone);
      row.addSpacer(6);
      row.addSpacer();
      label(row,value,options.valueSize??size,options.valueTone||tone);
    }
    function duration(minutes){
      const hours=Math.floor(minutes/60);
      const remainder=minutes%60;
      if(!hours)return remainder+'m';
      return hours+'h'+(remainder?' '+remainder+'m':'');
    }
    const model=v?widgetSchedule(v):{status:'Unavailable',message:'Open planner to retry',upcoming:[]};
    const title=testChannel?(demo?'TEST · Demo':'TEST'):'Graham';
    const warning=model.message||model.status.includes('Adjust');
    if(small)label(w,(testChannel?(demo?'Demo · ':'TEST · '):'')+model.status,11,warning?'warn':'accent');
    else pair(title+' · '+model.status,'Updated '+clock(Date.now()),large?14:12,
      warning?'warn':'accent',{valueSize:11,valueTone:'muted'});
    const rows=[];
    const {active,upcoming,bedtime,overdue}=model;
    if(large&&v){
      const d=v.day;
      if(d.morning)rows.push({at:Date.parse(d.morning),title:'Morning wake',value:clock(d.morning),past:true});
      d.naps.forEach((n,i)=>{
        if(n.end)rows.push({at:Date.parse(n.start),wake:Date.parse(n.end),title:'Nap '+(i+1),value:range(n.start,n.end),past:true});
      });
      for(const a of d.planning.awake){
        rows.push({at:Date.parse(a.start),title:a.label||'Keep awake',value:range(a.start,a.end),past:Date.parse(a.end)<=now(),appointment:true});
      }
    }
    if(active&&!overdue){
      const title=large?'Nap '+v.day.naps.length+' · Sleeping':'Expected wake';
      rows.push({at:Date.parse(active.start),wake:Date.parse(active.expectedEnd),title,value:large?range(active.start,active.expectedEnd):clock(active.expectedEnd),focus:true});
    }
    upcoming.forEach((n,i)=>{
      const focus=!active&&i===0;
      rows.push({at:n.start,wake:n.end,planned:true,title:(focus?'Next · ':'')+'Nap '+n.ordinal,value:range(n.start,n.end),focus});
    });
    rows.sort((a,b)=>a.at-b.at);
    let previousWake=v?.day.morning?Date.parse(v.day.morning):null;
    function wakeGap(start){
      if(!previousWake||start<=previousWake)return '';
      const minutes=Math.round((start-previousWake)/60000);
      return duration(minutes)+' awake';
    }
    if(large&&v){
      for(const row of rows){
        if(row.wake)row.gap=wakeGap(row.at);
        if(row.wake)previousWake=row.wake;
      }
    }
    const target=v&&WW.wall(v.date,v.day.bedtime||v.settings.bedtime,v.settings.timezone);
    const completed=v?v.day.naps.filter(n=>n.end):[];
    const slept=completed.reduce((sum,n)=>sum+Date.parse(n.end)-Date.parse(n.start),0);
    const lastEnd=completed.length?completed[completed.length-1].end:v?.day.morning;
    const since=Date.parse(active?.start||lastEnd);
    const nextTime=active?Date.parse(active.expectedEnd):upcoming[0]?.start||bedtime;
    const nextLabel=active?'Expected wake':upcoming.length?'Next nap':'Bedtime';
    const hasTimer=nextTime>now()&&!model.message;
    const limit=large?10:small?3:4;
    const priority=r=>r.focus?0:r.past?3:r.appointment?2:1;
    const visible=rows.slice().sort((a,b)=>priority(a)-priority(b)).slice(0,limit).sort((a,b)=>a.at-b.at);
    const hidden=rows.length-visible.length;
    const count=visible.length;
    const dense=count>=4;

    function timeDistance(parent,at,size,elapsed=false){
      const delta=Math.abs(at-now());
      if(demo||typeof parent.addDate!=='function'){
        const minutes=elapsed?Math.floor(delta/60000):Math.ceil(delta/60000);
        label(parent,(elapsed?'':'in ')+duration(minutes),size,'accent');
        return;
      }
      const date=parent.addDate(new Date(at));
      // The sign changes at the target even if iOS defers the next reload.
      if(elapsed)date.applyTimerStyle();
      else date.applyOffsetStyle();
      date.font=Font.semiboldSystemFont(size);
      date.textColor=new Color(colors.accent);
      date.minimumScaleFactor=0.65;
      date.lineLimit=1;
    }
    function timeStrip(){
      const strip=w.addStack();
      strip.centerAlignContent();
      if(!small&&Number.isFinite(since)&&since<=now()&&!overdue){
        label(strip,active?'Asleep':'Awake',12,'muted');
        strip.addSpacer(4);
        timeDistance(strip,since,13,true);
        strip.addSpacer();
      }
      if(hasTimer){
        label(strip,active?'Wake':nextLabel,small?12:13,'accent');
        strip.addSpacer(4);
        timeDistance(strip,nextTime,small?14:13);
      }
    }
    function summary(){
      const bar=w.addStack();
      bar.setPadding(0,8,0,8);
      function column(name,value){
        const cell=bar.addStack();
        cell.layoutVertically();
        label(cell,name,11,'muted');
        cell.addSpacer(2);
        if(value===null)timeDistance(cell,nextTime,16);
        else label(cell,value,16);
      }
      column('Daytime sleep',duration(Math.round(slept/60000)));
      bar.addSpacer();
      const total=v.day.naps.length+upcoming.length;
      column('Naps done',bedtime?completed.length+' of '+total:String(completed.length));
      bar.addSpacer();
      column(hasTimer?nextLabel:'Schedule',hasTimer?null:model.message?'Review':'Done');
    }
    function timelineRow(item,details){
      const line=w.addStack();
      line.centerAlignContent();
      const tone=item.past?'muted':item.focus?'accent':item.bed?'bed':'text';
      const marker=line.addStack();
      const diameter=item.focus?10:8;
      marker.size=new Size(diameter,diameter);
      marker.cornerRadius=diameter/2;
      marker.borderWidth=1.5;
      marker.borderColor=new Color(colors[tone]);
      if(item.past||item.focus||item.bed)marker.backgroundColor=marker.borderColor;
      line.addSpacer(6);
      const card=line.addStack();
      card.layoutVertically();
      if(item.focus){
        card.backgroundColor=new Color(colors.panel);
        card.cornerRadius=10;
        card.setPadding(details?6:3,0,details?6:3,0);
      }
      const size=count>=8?12:details?15:14;
      const name=!details&&item.past&&item.wake?item.title+' · Recorded':item.title;
      pair(name,item.value,size,tone,{parent:card,valueSize:item.focus?size+1:size});
      if(details&&item.wake){
        card.addSpacer(2);
        const length=duration(Math.round((item.wake-item.at)/60000));
        const detail=item.past?'Recorded':item.gap||'Nap length';
        const value=item.focus&&active?'Expected wake '+clock(item.wake):length+' nap';
        pair(detail,value,11,'muted',{parent:card});
      }
      if(details&&item.bed&&bedtime&&wakeGap(bedtime)){
        card.addSpacer(2);
        pair('Final wake window',wakeGap(bedtime).replace(' awake',''),11,'muted',{parent:card});
      }
    }
    function connector(){
      const bridge=w.addStack();
      bridge.addSpacer(4);
      const rule=bridge.addStack();
      rule.layoutVertically();
      rule.size=new Size(1.5,0);
      rule.backgroundColor=new Color(colors.accent,0.46);
      rule.addSpacer();
      bridge.addSpacer();
    }

    if(small){
      w.addSpacer();
      if(hasTimer)timeStrip();
      if(overdue){
        label(w,'Wake time needs',14,'warn');
        label(w,'updating',14,'warn');
      }else if(model.message)label(w,model.message,12,'warn');
      for(const row of visible){
        w.addSpacer(4);
        const name=row.focus&&active?'Wake':row.title.replace('Next · ','');
        pair(name,row.value,12,row.focus?'accent':'text',{
          inset:4,highlight:row.focus,vertical:row.focus?4:0,valueSize:row.focus?14:12
        });
      }
      if(!model.message&&!count)label(w,'No more naps today',12,'muted');
      if(hidden)label(w,'+'+hidden+' more in planner',10,'muted');
      w.addSpacer();
      if(bedtime)pair('Bedtime',clock(bedtime),12,'bed',{inset:4});
    }else if(large){
      if(v){
        w.addSpacer(10);
        summary();
      }
      if(model.message){
        w.addSpacer(4);
        label(w,model.message,13,'warn');
      }
      w.addSpacer(9);
      const timeline=visible.slice();
      if(bedtime||target)timeline.push({title:bedtime?'Bedtime':'Bedtime target',value:clock(bedtime||target),bed:true});
      const details=count<=4||count===5&&!model.message;
      timeline.forEach((item,i)=>{
        if(i)connector();
        timelineRow(item,details);
      });
      if(hidden)label(w,'+'+hidden+' more in planner',10,'muted');
    }else{
      if(hasTimer){
        w.addSpacer();
        timeStrip();
      }
      if(model.message){
        w.addSpacer();
        label(w,model.message,14,'warn');
      }
      for(const row of visible){
        w.addSpacer();
        const length=duration(Math.round((row.wake-row.at)/60000));
        const name=row.planned?row.title.replace('Next · ','')+' · '+length:row.title;
        const size=dense?12:count===3?13:15;
        pair(name,row.value,size,row.focus?'accent':'text',{
          highlight:row.focus,vertical:row.focus?(dense?2:4):0,valueSize:row.focus?size+1:size
        });
      }
      if(!model.message&&!count)label(w,'No more naps today',14,'muted');
      if(hidden)label(w,'+'+hidden+' more in planner',10,'muted');
      w.addSpacer();
      if(bedtime||target){
        const last=upcoming[upcoming.length-1]?.end||Date.parse(active?.expectedEnd||lastEnd);
        const gap=bedtime>last?duration(Math.round((bedtime-last)/60000)):'';
        const title=bedtime?'Bedtime'+(gap?' · '+gap+' final wake':''):'Bedtime target';
        pair(title,clock(bedtime||target),dense?12:14,'bed');
      }
    }
    const boundaries=[active&&Date.parse(active.expectedEnd),upcoming[0]?.start,bedtime].filter(t=>t>now());
    const delay=demo?900000:Math.min(900000,...boundaries.map(t=>t-now()+1000));
    w.refreshAfterDate=new Date(Date.now()+Math.max(1000,delay));
    Script.setWidget(w);
  }
  function quickView(v){
    const t=now(),zone=v.settings.timezone;
    const fmt=x=>new Intl.DateTimeFormat('en-US',{timeZone:zone,hour:'numeric',minute:'2-digit'}).format(new Date(x));
    const active=v.day.naps.find(n=>n.end===null);
    const lines=[(testChannel?(demo?'TEST · Demo · ':'TEST · '):'')+'Graham · '+v.date];
    if(active)lines.push('Sleeping · Expected wake '+fmt(active.expectedEnd));
    else lines.push('Completed naps · '+v.day.naps.length);
    const a=v.approved;
    if(v.conflicts.length||v.approvalVersions.length||active&&Date.parse(active.expectedEnd)<=t||
       a&&(WW.approval.changes(v,a).length||WW.approval.overdue(v,a,t))){
      lines.push('Review needed · Open planner.');
    }else{
      const plan=a?.plan||WW.alternatives(v.day,v.settings,t)[0];
      if(!plan?.bedtime||plan.bedtime<=t)lines.push(plan?.message||'Open planner to review today.');
      else{
        lines.push(a?'Approved':'Suggested');
        for(const n of plan.events.filter(e=>e.kind==='nap'&&e.start>t&&e.ordinal>v.day.naps.length))
          lines.push('Nap '+n.ordinal+' · '+fmt(n.start)+' – '+fmt(n.end));
        lines.push('Bedtime · '+fmt(plan.bedtime));
      }
    }
    return lines.join('\n');
  }
  try{
  if(demo){
    date='2026-10-05';demoRecords=[record('settings',WW.copy(WW.defaults),null),record('nap:'+date+':sample',{start:'2026-10-05T15:00:00.000Z',end:'2026-10-05T16:00:00.000Z'},null)];
  }else{
    if(!fm.bookmarkExists(BOOKMARK))throw Error('Create a Scriptable File Bookmark named '+BOOKMARK+' for the '+(testChannel?'separate test':'shared family')+' iCloud folder. Enable Run in App on the Shortcut’s Run Script action.');
    root=fm.bookmarkedPath(BOOKMARK);if(!fm.fileExists(root)||!fm.isDirectory(root))throw Error('The '+BOOKMARK+' bookmark must point to a folder. Open that folder in Files and try again.');
    if(testChannel){
      if(!fm.bookmarkExists('WakeWindowShared'))throw Error('Configure the production bookmark first so the test folder can be checked for isolation.');
      const normalize=p=>p.replace(/^\/private\/var\//,'/var/').replace(/\/+$/,'').normalize('NFC');
      const production=normalize(fm.bookmarkedPath('WakeWindowShared')),testing=normalize(root);
      if(testing===production||testing.startsWith(production+'/')||production.startsWith(testing+'/'))throw Error('Test and production folders must be separate, with neither inside the other. Choose a separate sibling folder.');
    }
    // Read settings first to determine the household date.
    const configs=[];for(const f of list(dir('settings')).filter(f=>f.endsWith('.json')))configs.push(await readFile(path(dir('settings'),f)));
    const latest=WW.reduce(configs).latest.settings;const s=latest?latest.value:WW.copy(WW.defaults);date=WW.parts(now(),s.timezone).date;
  }
  await load(date);
  if(widget){showWidget(snapshot);return;}
  if(quick){Script.setShortcutOutput(quickView(snapshot));return;}
  }catch(error){
    if(!quick)throw error;
    if(widget){showWidget(null);return;}
    Script.setShortcutOutput('Planner unavailable · '+error.message);return;
  }
  let imported=null;
  if(!demo && input!=null && String(input).trim() && String(input).trim().toUpperCase()!=='OPEN'){
    imported=WW.parseOCR(typeof input==='object'?JSON.stringify(input):String(input),now(),snapshot.settings.timezone,snapshot.settings.nap.ideal);
    if(imported.date)date=imported.date;
    await load(date,imported);
  }
  const web=new WebView();await web.loadHTML(HTML_TEMPLATE.replace('__STATE__',safeJSON(snapshot)));
  // WKWebView also inspects the immediate evaluation result in callback mode.
  // An assignment of completion returns a FUNCTION and fails on real iPhones.
  // Keep both the immediate result and callback payload explicitly serializable.
  const waitForCommand = `(function(){
    const finish=completion;
    const send=function(command){finish(JSON.stringify(command));};
    if(window.__queue.length){send(window.__queue.shift());}
    else{window.__waiter=send;}
    return null;
  })(); null;`;
  let closed=false,bridgeError=null;
  async function handleButtons(){
    while(!closed){
      const payload=await web.evaluateJavaScript(waitForCommand,true);
      if(closed)return;
      if(typeof payload!=='string')throw Error('The dashboard connection returned no command. Close the dashboard and run it again.');
      const command=JSON.parse(payload);
      if(!command||!command.action)throw Error('The dashboard sent an invalid command.');
      let response;
      try{response={id:command.id,...await process(command),saveConfirmed:commandSaveConfirmed};}catch(e){response={id:command.id,error:e.message,lastSavedAt,saveConfirmed:commandSaveConfirmed};}
      if(closed)return;
      await web.evaluateJavaScript(`window.receive(${safeJSON(response)}); null;`,false);
    }
  }
  // Keep the script's main lifetime tied to presentation, even while a button
  // callback is pending. A pending callback must not prevent clean dismissal.
  const buttons=handleButtons().catch(async e=>{
    if(closed)return;
    bridgeError=e;
    try{await web.evaluateJavaScript(`connectionStopped(${safeJSON('Dashboard connection stopped. Close and reopen. '+e.message)}); null;`,false);}catch(_){}
  });
  try{await web.present(false);}finally{closed=true;}
  if(bridgeError)throw bridgeError;
  Script.complete();
}
try { await runWakeWindow(); } catch(e) { const a=new Alert();a.title='Wake Window';a.message=e.message;a.addAction('OK');await a.presentAlert();Script.complete(); }

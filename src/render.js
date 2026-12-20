/* Quiet timeline and V2 planning controls. Existing actual-event forms stay in ui.js. */
function dayPlanning(){return S.day.planning||{awake:[],pins:[]};}
function futurePins(){return dayPlanning().pins.filter(p=>p.ordinal>S.day.naps.length||p.anchors.some((id,i)=>!S.day.naps[i]||WW.napIdentity(S.day.naps[i])!==id));}
function livePinLabel(event){
  // Approval snapshots retain their original pin flags. The badge follows current edits.
  const pin=dayPlanning().pins.find(p=>p.ordinal===event.ordinal);
  if(!pin)return '';
  const matches=(pin.start===null||Date.parse(pin.start)===event.start)&&
    (pin.minutes===null||pin.minutes===event.minutes)&&(!pin.profile||pin.profile===event.profile)&&
    pin.anchors.every((id,i)=>S.day.naps[i]&&WW.napIdentity(S.day.naps[i])===id);
  return matches?'Pinned':'Pin pending';
}
const eventSymbols={wake:'☀',nap:'',appointment:'◷',bedtime:'☾'};
function wakeWindowLabel(label,wake,transition,{estimated=false,projected=false}={}){
  if(wake==null)return '';
  const difference=new Date(transition)-new Date(wake);
  if(!Number.isFinite(difference))return '';
  const minutes=Math.round(Math.abs(difference)/60000);
  if(difference<0)return projected?`Starts ${minutes?dur(minutes):'less than 1m'} before ${estimated?'expected':'recorded'} wake`:'';
  return `${label} · ${dur(minutes)}${estimated?' (estimated)':''}`;
}
function eventRow(title,sub,start,end,click,kind,tag='',wake='',next=false){
  return `<button class="event event-${kind}${next?' next-nap':''}" onclick="${esc(click)}">
    <span class="event-symbol" aria-hidden="true">${eventSymbols[kind]}</span>
    <span class="event-copy">
      <span class="event-title">${esc(title)}${tag?` <span class="tag">${esc(tag)}</span>`:''}</span>
      <span class="event-time">${esc(fmt(start))}${end?'–'+esc(fmt(end)):''}${sub?` · ${esc(sub)}`:''}</span>
      ${wake?`<span class="event-wake">${esc(wake)}</span>`:''}
    </span>
    <span class="event-arrow" aria-hidden="true">›</span>
  </button>`;
}
function render(){
  $('viewDate').value=S.date;
  $('dateText').textContent=new Intl.DateTimeFormat('en-US',{timeZone:S.settings.timezone,weekday:'long',month:'long',day:'numeric'}).format(new Date(WW.wall(S.date,'12:00',S.settings.timezone)));
  $('demoAdvance').hidden=S.mode!=='demo';
  const d=S.day,completed=d.naps.filter(n=>n.end!==null),active=d.naps.find(n=>n.end===null),historical=S.date!==WW.parts(clock(),S.settings.timezone).date;
  const total=Math.round(completed.reduce((a,n)=>a+(Date.parse(n.end)-Date.parse(n.start))/60000,0));
  const target=WW.wall(S.date,d.bedtime||S.settings.bedtime,S.settings.timezone);
  let p,review;
  try{
    WW.validateDay(d,S.settings,clock());
    review=historical?{}:scheduleReview();
    p=(futurePins().length&&review.proposal)||review.saved||review.proposal||{events:[]};
  }catch(e){p={status:'error',events:[],message:e.message};review={};}
  currentPlan=p;
  const last=d.naps[d.naps.length-1],anchor=Date.parse(last?.end||d.morning);
  const warnings=[...(S.warnings||[]),...(review.proposal?.notes||p.notes||[])];
  if(review.proposal?.status==='blocked')for(const pin of futurePins()){
    warnings.push(`Nap ${pin.ordinal} · ${pin.start?fmt(pin.start):'Start Auto'} · ${pin.minutes!==null?dur(pin.minutes):'Duration Auto'}`);
  }
  if((S.conflicts||[]).length)warnings.push('Conflicting edits were found. Review the displayed entries and save again to acknowledge the latest revision.');
  if(historical)warnings.push('Viewing another date. Actual records and saved appointments are shown.');
  $('notice').hidden=!warnings.length;$('notice').textContent=warnings.join(' ');
  $('timelineNote').hidden=!review.status;
  $('timelineNote').textContent=review.proposal?.bedtime&&p===review.proposal&&futurePins().length?'Needs approval':review.status==='Needs Approval'?'Suggested':review.status||'';
  const counts=WW.napCounts(S.settings);
  $('morningMetric').textContent=d.morning?fmt(d.morning):'Set time';
  $('napMetric').textContent=`${counts.target} target`;
  $('napMaxMetric').textContent=`Max ${counts.max}`;
  $('bedtimeMetric').textContent=fmt(target);
  $('recalculateButton').disabled=historical||!!review.conflict;
  $('currentPanel').hidden=historical;
  $('endActive').hidden=!active||historical;
  const sleeping=!!active&&!historical;
  $('currentState').textContent=sleeping?`Sleeping · ${dur(Math.max(0,Math.floor((clock()-Date.parse(active.start))/60000)))}`:Number.isFinite(anchor)?`Awake · ${dur(Math.max(0,Math.floor((clock()-anchor)/60000)))}`:'Ready to plan';
  $('currentSince').textContent=sleeping?`Since ${fmt(active.start)}`:Number.isFinite(anchor)?`Since ${fmt(anchor)}`:'Add a morning wake or nap';
  $('timelineTitle').textContent=historical?'Recorded Day':'Today’s Plan';
  const events=[];
  const addEvent=(title,sub,start,end,click,kind,tag,wake,next)=>events.push({at:+new Date(start),html:eventRow(title,sub,start,end,click,kind,tag,wake,next)});
  if(d.morning)addEvent('Morning wake','',d.morning,null,'morningSheet()','wake','Recorded');
  let previous=d.morning;
  d.naps.forEach((n,i)=>{
    const wake=wakeWindowLabel('Previous wake window',previous,n.start);
    const details=n.end?dur(Math.round((Date.parse(n.end)-Date.parse(n.start))/60000)):'estimated end';
    addEvent(`Nap ${i+1}`,details,n.start,n.end||n.expectedEnd,n.end?`napSheet(${i})`:`activeNapSheet(${i})`,'nap',n.end?'Recorded':'In progress',wake);
    previous=n.end;
  });
  for(const a of dayPlanning().awake)addEvent(a.label||'Awake period','',a.start,a.end,`awakeSheet(${JSON.stringify(a.id)})`,'appointment','Keep awake');
  if(!historical){
    const nextNap=p.events.find(e=>e.kind==='nap'&&e.ordinal>d.naps.length&&e.start>=clock());
    // The approved clock times stay locked. The first remaining transition
    // starts from the wake displayed in the current records, not the saved plan's anchor.
    let estimated=!!active;
    previous=active?active.expectedEnd:previous;
    p.events.forEach(e=>{
      if(e.kind!=='nap'||e.ordinal<=d.naps.length)return;
      const status=livePinLabel(e)||(review.saved?'Planned':'Suggested');
      addEvent(`Nap ${e.ordinal}`,dur(e.minutes),e.start,e.end,`pinSheet(${e.ordinal})`,'nap',
        e.start<clock()?'Overdue':`${e===nextNap?'Next · ':''}${status}`,
        wakeWindowLabel('Previous wake window',previous,e.start,{estimated,projected:true}),e===nextNap);
      previous=e.end;
      estimated=false;
    });
    if(p.bedtime){
      addEvent('Bedtime',p.deviation?bedtimeTradeoff(p):'',p.bedtime,null,'bedtimeSheet()','bedtime',review.saved?'Planned':'Suggested',
        wakeWindowLabel('Final wake window',previous,p.bedtime,{estimated,projected:true}));
    }else{
      const paused=['blocked','active-overdue'].includes(p.status);
      addEvent('Bedtime target',paused?'Planning paused':'',target,null,'bedtimeSheet()','bedtime');
    }
  }
  $('timeline').innerHTML=events.sort((a,b)=>a.at-b.at).map(e=>e.html).join('')||'<p class="empty">No recorded events.</p>';
  $('napTotal').textContent=`${completed.length} completed · ${dur(total)}`;
  const proposal=review.proposal;
  const attention=!historical&&(review.reasons?.length||review.overdue||review.expired||['blocked','adjust','active-overdue','error'].includes(proposal?.status||p.status));
  $('guidance').hidden=!attention;
  const activeOverdue=active&&Date.parse(active.expectedEnd)<=clock();
  const impact=proposal?.bedtime&&!review.expired?adjustmentImpact(proposal):'';
  $('guidanceTitle').textContent=activeOverdue?'Update Expected Wake':review.status||'Adjustment Needed';
  $('guidanceText').textContent=[...(review.reasons||[]),review.overdue,
    review.expired?'A proposed transition has passed. Recalculate from the current time.':
      proposal?.status==='blocked'?blockedCause(proposal):!impact&&(proposal?.message||p.message)
  ].filter(Boolean).join(' ');
  $('guidanceImpact').hidden=!impact;
  $('guidanceImpact').textContent=impact;
  $('guidanceActions').innerHTML=review.conflict?adjustmentButton('Review Approvals','approvalConflictSheet()',true):
    activeOverdue?adjustmentButton('Update Expected Wake','activeNapSheet(activeIndex())',true):
    review.expired||proposal?.status==='blocked'?adjustmentButton('Review Options','recalculate()',true):
    proposal?.bedtime?adjustmentButton(`Review ${fmt(proposal.bedtime)} Proposal`,'reviewSchedule()',true):
    review.overdue?adjustmentButton('Log Completed Nap','napSheet()')+adjustmentButton('Recalculate','recalculate()'):
    adjustmentButton('Review Adjustments','planningSheet()')+adjustmentButton('Planner Settings','settingsSheet()');
  const canReview=!historical&&proposal?.bedtime&&!review.expired&&!attention;
  $('planControls').hidden=!canReview;
  $('planActions').innerHTML=canReview?'<button class="primary" onclick="reviewSchedule()">Approve Plan</button>':'';
  const release=S.release?`${S.release.version} · ${S.release.channel.toUpperCase()} · `:'Manual · ';
  $('saveState').textContent=release+(S.mode==='demo'?`Demo only · clock ${fmt(clock())} · no shared writes`:`${S.release&&S.release.channel==='test'?'Test folder · ':''}Shared files read on this phone at ${fmt(S.checkedAt)}.${S.lastSavedAt?' Last local save '+fmt(S.lastSavedAt)+'.':''} Refresh the other phone to read shared changes.`);
  $('operationState').textContent=lastOperation;
}
function addSheet(){openSheet('Add',`<div class="nap-menu"><button onclick="awakeSheet()">Keep Awake - Appointment</button><button onclick="activeNapSheet()"${activeIndex()>=0?' disabled':''}>Start Nap</button><button onclick="napSheet()">Log Completed Nap</button></div>${activeIndex()>=0?'<p>A nap is already in progress. Use End Nap or tap its expected wake to edit it.</p>':''}`);}
async function refreshFromMore(){await act('load',{date:S.date});}
function undoSheet(){
  if(S.undo)confirmRemoval('Undo '+S.undo.label+'?', 'Restore the previous value for '+S.date+'? This affects shared data in folder mode.', 'undo',{date:S.date,id:S.undo.id},'Undo');
}
async function historySheet(){
  const r=await act('history',{},false);
  if(!r)return;
  const h=r.history;
  const metrics=h.rows.map(x=>'<dt>'+esc(x.label)+' · '+x.n+' samples</dt><dd>'+dur(x.avg)+'</dd>').join('');
  const tips=h.rows.filter(x=>x.suggested).map(x=>'<p>'+esc(x.label)+' · Preferred '+x.current+' → '+x.suggested+' min</p>').join('');
  openSheet(h.sample?'Sleep History · Demo data':'Sleep History','<p>'+h.start+' – '+h.end+' · '+h.days+' days with recorded naps</p>'+
    (h.days?'<dl class="settings-card rules">'+metrics+'</dl><p>Two naps logged on '+h.two+' days · Three on '+h.three+' days. Missing logs can affect counts.</p>':'<p>No prior naps available. '+(S.mode==='demo'?'Demo resets each launch. Use a separate TEST folder for history.':'Log completed naps to build history.')+'</p>')+
    (h.skipped?'<p>'+h.skipped+' incomplete, conflicting or unreadable days excluded.</p>':'')+
    '<h3>Suggested settings</h3>'+(tips||'<p>No change suggested.</p>')+
    '<p>Based on at least 5 days per measure and a difference of 10 minutes or more. Suggestions stay within your ranges. No settings change automatically.</p>',
    '<button onclick="closeSheet()">Done</button><button class="save" onclick="settingsSheet()">Planner Settings</button>');
}
function simulationSheet(){
  const morning=S.day.morning?WW.parts(S.day.morning,S.settings.timezone).time:'07:00';
  const bedtime=S.day.bedtime||S.settings.bedtime;
  function controls(side,count){
    const options=Array.from({length:7},(_,n)=>
      `<option value="${n}" ${n===count?'selected':''}>${n} nap${n===1?'':'s'}</option>`).join('');
    return `<section class="sim-controls" id="scenario${side}">
      <h3>Plan ${side}</h3>
      <div class="field"><label for="simCount${side}">Nap count</label>
      <select id="simCount${side}"><option value="auto">Automatic</option>${options}</select></div>
      ${field('Target bedtime','simBed'+side,'time',bedtime)}
    </section>`;
  }
  openSheet('Simulate a Day',`<div id="simulator" onchange="runSimulation()">
    <p>Preview a fresh day using your wake windows and nap lengths. Today’s records, pins and appointments stay separate.</p>
    <div class="sim-top">${field('Morning wake','simWake','time',morning)}
      <label class="check-row"><input id="simCompare" type="checkbox" onchange="toggleSimulation()">Compare</label>
    </div>
    <div class="sim-grid" id="simInputs">${controls('A',-1)}${controls('B',3)}</div>
    <div id="simResults" aria-live="polite"></div>
    </div>`);
  $('scenarioB').hidden=true;
  $('scenarioB').dataset.initial='true';
  runSimulation();
}
function toggleSimulation(){
  const compare=$('simCompare').checked;
  $('scenarioB').hidden=!compare;
  $('simInputs').classList.toggle('split',compare);
  if(compare&&$('scenarioB').dataset.initial){
    $('simBedB').value=$('simBedA').value;
    if($('simCountA').value==='auto')$('simCountA').value='2';
    if($('simCountA').value==='3')$('simCountB').value='2';
    delete $('scenarioB').dataset.initial;
  }
}
function runSimulation(){
  const sides=$('simCompare').checked?['A','B']:['A'];
  const wake=$('simWake').value;
  const plans=sides.map(side=>{
    try{
      const count=$('simCount'+side).value;
      const plan=WW.simulateDay(S.date,S.settings,wake,$('simBed'+side).value,count==='auto'?null:Number(count));
      const naps=plan.events.filter(e=>e.kind==='nap');
      const sleep=naps.reduce((total,n)=>total+n.minutes,0);
      return {plan,naps,sleep};
    }catch(error){return {error:error.message};}
  });
  const cells=[];
  function row(render){
    for(const [i,p] of plans.entries())cells.push(render(p,i));
  }
  function cell(title,value,note='',style=''){
    return `<div class="sim-cell ${style}"><small>${esc(title)}</small><strong>${esc(value)}</strong>${note?`<span>${esc(note)}</span>`:''}</div>`;
  }
  row(({plan,error},i)=>{
    const name='Plan '+sides[i];
    if(error)return cell(name,'Check inputs',error,'sim-warning');
    const offset=plan.deviation;
    const note=offset?dur(Math.abs(offset))+(offset>0?' later':' earlier')+' than target':'On target';
    return cell(name+' · Bedtime',fmt(plan.bedtime),note,offset?'sim-warning':'sim-good');
  });
  row(({plan,naps,sleep})=>plan?cell('Daytime sleep',dur(sleep),naps.length+' nap'+(naps.length===1?'':'s')):'<div></div>');
  row(({plan})=>plan?cell('Morning wake',fmt(plan.anchor)):'<div></div>');
  const maxCount=Math.max(...plans.map(p=>p.naps?.length||0));
  for(let i=0;i<maxCount;i++){
    row(({plan,naps})=>{
      if(!plan)return '<div></div>';
      const n=naps[i];
      if(!n)return cell('Nap '+(i+1),'—','','sim-empty');
      const previous=i?naps[i-1].end:plan.anchor;
      const awake=dur(Math.round((n.start-previous)/60000));
      const start=fmt(n.start),end=fmt(n.end);
      const left=start.slice(-2)===end.slice(-2)?start.slice(0,-3):start;
      return cell('Nap '+(i+1)+' · '+dur(n.minutes),left+'–'+end,awake+' awake before');
    });
  }
  row(({plan})=>{
    if(!plan)return '<div></div>';
    const final=plan.events[plan.events.length-1];
    return cell('Final wake window',dur(final.minutes),fmt(final.start)+' to '+fmt(plan.bedtime));
  });
  $('simResults').innerHTML=`<div class="sim-grid ${sides.length===2?'split':''}">${cells.join('')}</div>`;
}

function moreSheet(){openSheet('More',`<div class="nap-menu"><button onclick="refreshFromMore()">Refresh Shared Day</button><button onclick="settingsSheet()">Planner Settings</button>${S.undo?'<button onclick="undoSheet()">Undo '+esc(S.undo.label)+'</button>':''}<button onclick="simulationSheet()">Simulate a Day</button><button onclick="historySheet()">Sleep History</button><button onclick="updatesSheet()">Updates</button></div>`);}
function updatesSheet(){
  const info=S.release&&S.release.updateInfo;
  const controls=info?info.actions.map(a=>`<button onclick="applyUpdateControl(${esc(JSON.stringify(a.id))})"${a.enabled?'':' disabled'}>${esc(a.label)}</button>`).join(''):'';
  openSheet('Updates',`<p>${esc(S.release?S.release.version+' · '+S.release.channel.toUpperCase():'Manual Install')}</p>${info?`<p>${esc(info.status)}. Changes take effect on the next launch.</p>`:S.release&&S.release.updates?'<p>Install launcher 1.0.3 to show update controls directly here.</p>':''}<div class="nap-menu">${controls}<button onclick="probeSheet()">Two-Phone Check</button></div>`);
}
async function applyUpdateControl(id){
  document.body.classList.add('native-busy');
  try{const r=await request('updateControl',{id});S.release.updateInfo=r.updateInfo;updatesSheet();if(r.message)toast(r.message);}
  catch(e){$('modalError').textContent=e.message;toast(e.message);}
  finally{document.body.classList.remove('native-busy');}
}
function awakeSheet(id=null){
  const a=id?dayPlanning().awake.find(x=>x.id===id):null;
  if(id&&!a){toast('This awake period was removed. Refresh to read the day.');return;}
  window.planningEntryDate=S.date;window.planningBase=S.revisions.planning||null;window.awakeEditId=a?a.id:null;
  openSheet(a?'Edit awake period':'Keep awake',`<p>${esc(napDateNote(S.date))} · Include travel time in the interval if needed.</p><div class="form-grid">${field('Label · optional','awakeLabel','text',a?a.label:'Appointment')}${field('Start','awakeStart','time',a?WW.parts(a.start,S.settings.timezone).time:'')}${field('End','awakeEnd','time',a?WW.parts(a.end,S.settings.timezone).time:'')}</div><p>This reserves awake time; it does not record an actual wake or change actual sleep.</p>${saveButtons('saveAwake()','Save Awake Period')}${a?'<div class="toolbar"><button class="small-btn destructive" onclick="removeAwake()">Remove Awake Period</button></div>':''}`);
}
async function saveAwake(){await act('awakePeriod',{date:window.planningEntryDate,base:window.planningBase,id:window.awakeEditId,label:$('awakeLabel').value,start:$('awakeStart').value,end:$('awakeEnd').value});}
function removeAwake(){confirmRemoval('Remove awake period?','Release this appointment interval and review the resulting proposal.','removeAwake',{date:window.planningEntryDate,base:window.planningBase,id:window.awakeEditId},'Remove Period');}
function pinSheet(ordinal){
  const pin=dayPlanning().pins.find(x=>x.ordinal===ordinal),event=currentPlan&&currentPlan.events.find(e=>e.kind==='nap'&&e.ordinal===ordinal);
  if(!pin&&!event){toast('Refresh to see the current suggestions.');return;}
  if(pin&&ordinal<=S.day.naps.length){openSheet('Review saved pin',`<p>Earlier history changed. Release this old pin, then use the current suggestions to create a new one.</p><button class="small-btn" onclick="releasePinFromList(${esc(JSON.stringify(pin.id))})">Release Old Pin</button>`);return;}
  window.planningEntryDate=S.date;window.planningBase=S.revisions.planning||null;window.pinOrdinal=ordinal;window.pinEditId=pin?pin.id:null;
  const start=pin&&pin.start?WW.parts(pin.start,S.settings.timezone).time:event?WW.parts(event.start,S.settings.timezone).time:'';
  const minutes=pin&&pin.minutes!==null?pin.minutes:event?event.minutes:S.settings.nap.ideal;
  openSheet(`Adjust suggested nap ${ordinal}`,`<p>${esc(napDateNote(S.date))} · Choose a start time, duration or profile.</p><label class="check-row"><input id="pinStartEnabled" type="checkbox" ${pin&&pin.start!==null?'checked':''}>Pin start time</label><div class="form-grid">${field('Start','pinStart','time',start)}</div><label class="check-row"><input id="pinDurationEnabled" type="checkbox" ${pin&&pin.minutes!==null?'checked':''}>Pin duration</label><div class="form-grid">${field('Duration · minutes','pinMinutes','number',minutes)}${field('Set by end time','pinEnd','time','')}</div><div class="field"><label for="pinProfile">Nap profile</label><select id="pinProfile">${Object.entries(WW.napProfiles(S.settings)).filter(([name])=>name!=='short').map(([name,r])=>`<option value="${name}" ${(pin?.profile||event?.profile||'standard')===name?'selected':''}>${name[0].toUpperCase()+name.slice(1)} · ${r.min}–${r.max} min</option>`).join('')}</select></div><label class="check-row"><input id="pinProfileEnabled" type="checkbox" ${pin?.profile?'checked':''}>Pin profile</label>${saveButtons('savePin()','Save Pin')}${pin?'<div class="toolbar"><button class="small-btn" onclick="releaseCurrentPin()">Return to Auto</button></div>':''}`);
  $('pinEnd').oninput=()=>{
    if(!$('pinStart').value||!$('pinEnd').value)return;
    const stamp=id=>Date.parse(WW.wall(S.date,$(id).value,S.settings.timezone));
    $('pinMinutes').value=(stamp('pinEnd')-stamp('pinStart'))/60000;
    $('pinStartEnabled').checked=$('pinDurationEnabled').checked=true;
  };
  $('pinStart').oninput=()=>{$('pinEnd').value='';$('pinStartEnabled').checked=true;};
  $('pinMinutes').oninput=()=>{$('pinEnd').value='';$('pinDurationEnabled').checked=true;};

}
async function savePin(){if(!$('pinStartEnabled').checked&&!$('pinDurationEnabled').checked&&!$('pinProfileEnabled').checked){$('modalError').textContent='Choose a start, duration or profile to pin, or release the existing pin.';return;}await act('pinNap',{date:window.planningEntryDate,base:window.planningBase,ordinal:window.pinOrdinal,start:$('pinStartEnabled').checked?$('pinStart').value:null,minutes:$('pinDurationEnabled').checked?Number($('pinMinutes').value):null,profile:$('pinProfileEnabled').checked?$('pinProfile').value:null});}
async function releaseCurrentPin(){await act('releasePin',{date:window.planningEntryDate,base:window.planningBase,id:window.pinEditId});}
function planningControls(){
  if(S.day.planningConflict)return planningConflictControls();
  const data=dayPlanning(),pins=futurePins();
  const appointments=data.awake.map(a=>`<div class="constraint-row"><strong>${esc(a.label||'Awake period')}</strong><br>${esc(fmt(a.start))}–${esc(fmt(a.end))}<div class="toolbar"><button class="small-btn" onclick="awakeSheet(${esc(JSON.stringify(a.id))})">Edit Appointment</button></div></div>`).join('');
  const pinRows=pins.map(p=>`<div class="constraint-row">Nap ${p.ordinal} · ${esc([p.start?fmt(p.start)+' start':'',p.minutes!==null?dur(p.minutes)+' duration':'',p.profile||''].filter(Boolean).join(' · '))}<div class="toolbar"><button class="small-btn" onclick="pinSheet(${p.ordinal})">Edit Pin</button><button class="small-btn" onclick="releasePinFromList(${esc(JSON.stringify(p.id))})">Release Pin</button></div></div>`).join('');
  return `<p>${esc(napDateNote(S.date))} · Appointments and nap pins</p>${appointments}${pinRows}${!appointments&&!pinRows?'<p>No active adjustments. Add an appointment using Add, or tap a suggested nap to pin it.</p>':''}${data.awake.length||data.pins.length?'<div class="toolbar"><button class="small-btn" onclick="resetPlanningSheet()">Return to Automatic</button></div>':''}`;
}
function planningSheet(){openSheet('Review Adjustments',planningControls());}
async function releasePinFromList(id){await act('releasePin',{date:S.date,base:S.revisions.planning||null,id});}
function resetPlanningSheet(){confirmRemoval('Return to automatic?','Remove this day’s awake periods and nap pins? Actual sleep, morning wake, bedtime target and shared settings stay saved.','resetPlanning',{date:S.date,base:S.revisions.planning||null},'Clear Adjustments');}
function planningConflictControls(){
  const versions=(S.planningVersions||[]).map(v=>`<div class="constraint-row"><strong>Saved ${esc(fmt(v.at))}</strong><p>${esc(v.value.awake.map(a=>(a.label||'Awake period')+' '+fmt(a.start)+'–'+fmt(a.end)).join('; ')||'No awake periods')}</p><p>${esc(v.value.pins.map(p=>'Nap '+p.ordinal+(p.start?' '+fmt(p.start):'')+(p.minutes!==null?' '+dur(p.minutes):'')).join('; ')||'No pins')}</p><button class="small-btn" onclick="choosePlanningVersion(${esc(JSON.stringify(v.id))})">Use This Version</button></div>`).join('');
  return `<p>Both versions are retained. Choose the appointments and pins to use; actual sleep stays intact. After choosing, add any missing appointment from the other version if needed.</p>${versions}`;
}
function choosePlanningVersion(version){confirmRemoval('Use this plan version?','Use the appointments and pins from this version? Other saved revisions remain in history. Actual sleep and settings are unchanged.','resolvePlanning',{date:S.date,base:S.revisions.planning||null,version},'Use Version');}

let scheduleDraft=null,displayedReview=null,openOptions=null;
function scheduleReview(){
  const approved=S.approved,conflict=!!S.approvalVersions?.length;
  const reasons=conflict?['Both phones saved approvals for this day. Review both schedules and choose one.']:
    approved?WW.approval.changes(S,approved):[];
  const saved=approved?.plan,overdue=approved?WW.approval.overdue(S,approved,clock()):'';
  let draft=null,proposal=null;
  if(!conflict&&(!saved||reasons.length)){
    const key=JSON.stringify([WW.approval.signature(S),S.day,S.settings]);
    if(scheduleDraft?.key!==key){
      const changeTime=Math.min(clock(),S.changedAt||clock());
      const generatedAt=saved&&WW.parts(changeTime,S.settings.timezone).date===S.date?changeTime:clock();
      scheduleDraft={key,generatedAt,options:WW.alternatives(S.day,S.settings,generatedAt)};
    }
    draft=scheduleDraft;
    proposal=draft.options[0];
    const active=S.day.naps.find(n=>n.end===null);
    if(active&&Date.parse(active.expectedEnd)<=clock()){
      proposal={status:'active-overdue',events:[],message:'Expected wake has passed. Update expected wake or record the actual wake.'};
    }
  }
  const expired=!!proposal?.bedtime&&WW.approval.expired(proposal,clock());
  const status=conflict||reasons.length||['blocked','adjust','active-overdue'].includes(proposal?.status)?'Adjustment Needed':
    overdue||expired?'Overdue':saved?'Approved':proposal?.bedtime?'Needs Approval':'';
  displayedReview={saved,reasons,overdue,draft,proposal,status,conflict,expired};
  return displayedReview;
}
function bedtimeTradeoff(plan){
  return plan.deviation?`${dur(Math.abs(plan.deviation))} ${plan.deviation>0?'later':'earlier'} than target`:'Meets bedtime target';
}
function optionCard(plan,label,index=null){
  const rows=plan.events.map((e,i)=>{
    if(e.kind!=='nap')return '';
    return `<li><strong>Nap ${e.ordinal} · ${dur(e.minutes)}</strong><span>${fmt(e.start)}–${fmt(e.end)} · ${esc(e.profile||'standard')}</span><span>Previous wake window · ${dur(plan.events[i-1].minutes)}</span></li>`;
  }).join('');
  const count=plan.totalNaps,desired=WW.napCounts(S.settings).target;
  const profiles=plan.events.filter(e=>e.kind==='nap').map(e=>e.profile||'standard');
  const lengths=[...new Set(profiles)].map(name=>`${profiles.filter(p=>p===name).length} ${name}`).join(', ');
  const last=plan.events[plan.events.length-1];
  const radio=index===null?'':`<input id="option-${index}" type="radio" name="schedule-option" value="${index}" ${index===0?'checked':''} onchange="updateBedtimePreview(${plan.bedtime})">`;
  return `<article class="plan-option">${radio}
    ${index===null?`<strong class="option-label">${esc(label)}</strong>`:
      `<label class="option-label" for="option-${index}"><strong>${esc(label)}</strong>${index===0?'<span class="tag">Recommended</span>':''}</label>`}
    <div class="option-grid"><div><strong>${count} ${count===1?'nap':'naps'} · ${fmt(plan.bedtime)}</strong>${rows?`<ul class="option-naps">${rows}</ul>`:'<p>No remaining naps</p>'}</div>
    <div class="option-tradeoffs"><strong>Tradeoffs</strong><ul>
      <li>${esc(bedtimeTradeoff(plan))}</li><li>${count===desired?'Meets nap target':`${Math.abs(count-desired)} ${count<desired?'below':'above'} nap target`}</li>
      ${lengths?`<li>Remaining naps · ${esc(lengths)}</li>`:''}${last?`<li>Final wake window · ${dur(last.minutes)}</li>`:''}</ul></div></div>
  </article>`;
}
function bedtimePreview(approved,proposed){
  const change=Math.round((proposed-approved)/60000);
  return `<dt>Approved bedtime</dt><dd>${fmt(approved)}</dd>
    <dt>Selected bedtime</dt><dd>${fmt(proposed)}</dd>
    <dt>Change</dt><dd>${change?`${dur(Math.abs(change))} ${change>0?'later':'earlier'}`:'Same time'}</dd>`;
}
function updateBedtimePreview(proposed){
  const preview=$('bedtimePreview');
  if(preview&&displayedReview?.saved)preview.innerHTML=bedtimePreview(displayedReview.saved.bedtime,proposed);
}
function adjustmentButton(label,handler,primary=false){
  return `<button class="${primary?'primary':'small-btn'}" onclick="${esc(handler)}">${esc(label)}</button>`;
}
function finalWakeSetsBedtime(plan){
  const end=Date.parse(S.day.naps[S.day.naps.length-1]?.end);
  return plan.deviation>0&&plan.count===0&&plan.bedtime===end+S.settings.final.min*60000;
}
function adjustmentImpact(plan){
  if(!plan.deviation)return `The revised schedule fits the ${fmt(plan.target)} bedtime target.`;
  if(finalWakeSetsBedtime(plan)){
    const end=S.day.naps[S.day.naps.length-1].end;
    return `Nap ${S.day.naps.length} ended at ${fmt(end)}. The ${dur(S.settings.final.min)} minimum final wake window puts the earliest bedtime at ${fmt(plan.bedtime)}.`;
  }
  return `The closest bedtime for this plan is ${fmt(plan.bedtime)}, ${bedtimeTradeoff(plan)}.`;
}
function blockedCause(plan){
  const {pin,appointment}=plan.blocker||{};
  if(!appointment)return plan.message;
  const when=`${fmt(appointment.start)}–${fmt(appointment.end)}`;
  const name=appointment.label||'the awake period';
  return pin?`Nap ${pin.ordinal} is pinned at ${fmt(pin.start)}, during ${name} (${when}).`:
    `The current nap estimate overlaps ${name} (${when}).`;
}
function blockedReview(plan,generatedAt){
  const {pin,appointment}=plan.blocker||{};
  if(pin){
    const planning=dayPlanning();
    const preview=WW.plan({...S.day,planning:{...planning,pins:planning.pins.filter(p=>p.id!==pin.id)}},S.settings,generatedAt);
    const nap=preview.events.find(e=>e.kind==='nap'&&e.ordinal===pin.ordinal);
    const outcome=preview.bedtime?`With the pin released, ${nap?`Nap ${pin.ordinal} can start at ${fmt(nap.start)} and `:''}bedtime can be ${fmt(preview.bedtime)}.`:
      'Review the pin and appointment together. Releasing this pin alone still leaves a conflict.';
    return {outcome,actions:adjustmentButton(`Review Nap ${pin.ordinal} Pin`,`pinSheet(${pin.ordinal})`,true)+adjustmentButton('Edit Appointment',`awakeSheet(${JSON.stringify(appointment.id)})`)};
  }
  const planButton=adjustmentButton('Review Appointments and Pins','planningSheet()',true);
  const settingsButton=adjustmentButton('Planner Settings','settingsSheet()');
  switch(plan.reason||plan.status){
    case 'active-overlap':
      return {actions:adjustmentButton('Update Expected Wake','activeNapSheet(activeIndex())',true)+adjustmentButton('Edit Appointment',`awakeSheet(${JSON.stringify(appointment.id)})`)};
    case 'active-overdue':
      return {actions:adjustmentButton('Update Expected Wake','activeNapSheet(activeIndex())',true)+adjustmentButton('Record Actual Wake','finishNapSheet(activeIndex())')};
    case 'pin-count':
      return {actions:planButton+adjustmentButton('Edit Daily Naps','napCountsSheet()')};
    case 'wake-limit':
      return {actions:adjustmentButton('Log Completed Nap','napSheet()',true)+settingsButton};
    case 'concurrent-plans':
    case 'expired-pin':
    case 'history':
      return {actions:planButton};
    default:
      return {actions:planButton+settingsButton};
  }
}
function adjustmentChanges(reasons){
  return reasons.length?`<section class="adjustment-detail"><h3>What changed</h3><ul>${reasons.map(reason=>`<li>${esc(reason)}</li>`).join('')}</ul></section>`:'';
}
function reviewSchedule(){
  const review=displayedReview;
  if(!review?.proposal?.bedtime||review.expired)return;
  showOptions(review.draft.options,review.draft.generatedAt,false);
}
function recalculate(){
  const generatedAt=clock();
  if(S.date!==WW.parts(generatedAt,S.settings.timezone).date||S.approvalVersions?.length)return;
  try{showOptions(WW.alternatives(S.day,S.settings,generatedAt,true),generatedAt,true);}
  catch(e){openSheet('Adjustment Needed',`<p>${esc(e.message)}</p>`);}
}
function transitionSummary(plans,compare){
  if(!compare)return '';
  const two=plans.find(p=>p.totalNaps===2),three=plans.find(p=>p.totalNaps===3);
  if(!two||!three)return '';
  return '<section class="settings-card"><h3>Two or three naps?</h3>'+[two,three].map(p=>{
    const last=p.events[p.events.length-1];
    return '<p><strong>'+p.totalNaps+' naps · '+fmt(p.bedtime)+'</strong><br>Final wake window '+dur(last.minutes)+' · '+bedtimeTradeoff(p)+'</p>';
  }).join('')+'<p>Approving changes today only.</p></section>';
}
function showOptions(options,generatedAt,compare){
  const available=options.filter(p=>p.bedtime);
  openOptions={date:S.date,signature:WW.approval.signature(S),generatedAt,compare};
  const review=displayedReview;
  const adjusting=!!(review?.reasons.length||available[0]?.deviation);
  const changes=adjustmentChanges(review?.reasons||[]);
  if(!available.length){
    const plan=options[0],{outcome,actions}=blockedReview(plan,generatedAt);
    openSheet('Adjustment Needed',`<div class="review-warning"><h3>What’s blocking the plan</h3><p>${esc(blockedCause(plan))}</p></div>
      ${changes}<section class="adjustment-detail"><h3>Suggested actions</h3>${outcome?`<p>${esc(outcome)}</p>`:''}<div class="adjustment-actions">${actions}</div></section>`);
    return;
  }
  const canApprove=!(S.conflicts||[]).length;
  const summary=adjusting?`<div class="review-warning"><h3>${available[0].deviation?`${fmt(available[0].target)} target is ${available[0].deviation>0?'too early':'too late'} for this plan`:'Schedule impact'}</h3>
    <p>${esc(adjustmentImpact(available[0]))}</p></div>${changes}`:'';
  const editNap=adjusting&&finalWakeSetsBedtime(available[0])?
    `<section class="adjustment-detail"><p>If the recorded nap end is incorrect, edit it and review the new schedule.</p><div class="adjustment-actions">${adjustmentButton('Edit Recorded Nap',`napSheet(${S.day.naps.length-1})`)}</div></section>`:'';
  const preview=review?.saved?`<section class="change-preview"><h3>Change preview</h3><dl id="bedtimePreview" aria-live="polite">${bedtimePreview(review.saved.bedtime,available[0].bedtime)}</dl></section>`:'';
  openSheet(compare?'Schedule Alternatives':adjusting?'Adjustment Needed':'Review Schedule',
    summary+transitionSummary(available,compare)+(adjusting?'<h3 class="option-heading">Recommended adjustments</h3>':'')+
    available.map((p,i)=>optionCard(p,p.optionLabel||`Option ${i+1}`,i)).join('')+preview+editNap+
    `<div class="toolbar"><button class="small-btn" onclick="recalculate()">${compare?'Recalculate':'View Alternatives'}</button><button class="small-btn" onclick="reloadSchedule()">Refresh Shared Day</button></div>
    ${canApprove?'':'<p>Refresh and review conflicting edits before approving.</p>'}`,
    `<button onclick="closeSheet()">${review?.saved?'Keep Current':'Cancel'}</button>
    <button class="save" onclick="approveOption()" ${canApprove?'':'disabled'}>${compare?'Approve Selected':'Approve Plan'}</button>`);
}
async function reloadSchedule(){await act('load',{date:S.date});}
async function approveOption(){
  const selected=document.querySelector('input[name="schedule-option"]:checked');
  if(selected&&openOptions)await act('approvePlan',{...openOptions,index:Number(selected.value)});
}
function approvalConflictSheet(){
  const signature=WW.approval.signature(S),date=S.date;
  window.approvalConflict={signature,date};
  openSheet('Review Approvals','<p>Two approvals arrived for this day. Compare them and choose the schedule to keep.</p>'+
    S.approvalVersions.map((v,i)=>optionCard(v.value.plan,`Approval ${i+1} · ${fmt(v.at)}`)+
      `<button class="small-btn" onclick="resolveApproval(${esc(JSON.stringify(v.id))})">Use This Approval</button>`).join(''));
}
async function resolveApproval(version){await act('resolveApproval',{...window.approvalConflict,version});}

try{document.documentElement.dataset.theme=S.appearance||localStorage.getItem('ww_appearance')||'dark';}catch{}
render();setInterval(render,60000);
if(S.imported){if(S.imported.error){setTimeout(()=>{napSheet();$('modalError').textContent=S.imported.error;},200);}else setTimeout(()=>S.imported.kind==='active'?activeNapSheet(null,S.imported):napSheet(null,S.imported),200);}

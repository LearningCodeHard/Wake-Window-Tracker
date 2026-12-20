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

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
    if(!quick&&Keychain.contains(themeKey)){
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
  function output(text){
    if(!widget){Script.setShortcutOutput(text);return;}
    const w=new ListWidget();
    w.backgroundColor=new Color('#202A28');
    w.setPadding(12,14,12,14);
    const line=(value,size,color)=>{
      const t=w.addText(value);t.font=Font.semiboldSystemFont(size);
      t.textColor=new Color(color);t.lineLimit=1;t.minimumScaleFactor=0.65;
    };
    const parts=text.split('\n'),small=config.widgetFamily==='small';
    const state=parts.find(x=>x==='Approved'||x==='Suggested');
    const next=!state&&parts.some(x=>x.startsWith('Review needed'))?'Open planner to review':parts.find(x=>x.startsWith('Sleeping'))||(!state?parts[parts.length-1]:parts.find(x=>/^Nap [0-9]/.test(x))||parts[parts.length-1]);
    const bed=parts.find(x=>x.startsWith('Bedtime'));
    line((testChannel?(demo?'TEST · Demo':'TEST'):'Graham')+'  ·  '+(state||'Review'),12,'#B7D8C5');
    w.addSpacer();
    line(next.replace('Sleeping · Expected wake','Wake ~').replace('Planner unavailable · ','').replace(small?/ – .*$/:/$/,'') ,small?15:19,'#FAF6ED');
    if(bed&&bed!==next){w.addSpacer(5);line(bed,14,'#E9D5AD');}
    w.addSpacer();
    line('As of '+new Date().toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}),11,'#B7C6C1');
    w.refreshAfterDate=new Date(Date.now()+900000);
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
  if(quick){output(quickView(snapshot));return;}
  }catch(error){
    if(!quick)throw error;
    output('Planner unavailable · '+error.message);return;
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

// DOM-stub execution checks. These do NOT verify WebKit layout or rendering.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'preview.html'),'utf8');
function screen(){
 const nodes=new Map();
 function node(id){if(nodes.has(id))return nodes.get(id);const classes=new Set();const n={id,value:'',textContent:'',hidden:false,style:{},dataset:{},focus(){},classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),toggle:(x,on)=>on?classes.add(x):classes.delete(x),contains:x=>classes.has(x)}};let content='';Object.defineProperty(n,'innerHTML',{get:()=>content,set:s=>{content=s;register(s);}});nodes.set(id,n);return n;}
 function register(s){s=s.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'');for(const m of s.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)){const n=node(m[1]);const v=m[0].match(/\bvalue="([^"]*)"/);if(v)n.value=v[1];}for(const m of s.matchAll(/<select\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)){const options=[...m[2].matchAll(/<option value="([^"]*)"([^>]*)>/g)];node(m[1]).value=(options.find(o=>/\bselected\b/.test(o[2]))||options[0])[1];}}
 register(html);
 const document={getElementById:id=>node(id),documentElement:{dataset:{}},body:node('body'),activeElement:null,addEventListener(){}};
 const localStorage={getItem:()=>null,setItem(){}};
 const context={document,localStorage,Intl,Date,console,setInterval(){},clearTimeout(){},setTimeout:(f,ms)=>{if(ms!==30000)f();else context.fireTimeout=f;},confirm:()=>{throw Error('Browser confirmation is unavailable in this host');}};context.window=context;vm.createContext(context);
 for(const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g))vm.runInContext(m[1],context);
 return {context,nodes,run:s=>vm.runInContext(s,context)};
}
test('demo UI presents the exact noon schedule and bedtime once',()=>{const s=screen();const t=s.nodes.get('timeline').innerHTML;assert.match(t,/2:00 PM/);assert.match(t,/5:00 PM/);assert.equal((t.match(/8:00 PM/g)||[]).length,1);assert.equal(s.nodes.get('timelineNote').textContent,'Suggested');});
test('test identity stays explicit in demo and folder modes without a demo banner',()=>{
 const s=screen();s.run("S.release={channel:'test',version:'2.0.4'};render()");assert.match(html,/<h1 id="appTitle">Graham’s Day Planner<\/h1>/);assert.match(s.nodes.get('saveState').textContent,/TEST.*Demo only.*clock 12:00 PM.*no shared writes/);assert.doesNotMatch(html,/id="demoBanner"/);
 s.run("S.now+=90*60000;render()");assert.match(s.nodes.get('saveState').textContent,/clock 1:30 PM/);
 s.run("S.mode='live';render()");assert.match(s.nodes.get('saveState').textContent,/TEST.*Test folder/);
 s.run("S.release.channel='production';render()");assert.doesNotMatch(s.nodes.get('saveState').textContent,/TEST|Demo only|Test folder/);
});
test('appointment form sends selected day and captured planning revision',async()=>{
 const s=screen();s.run("S.revisions.planning='plan-r1';awakeSheet()");s.nodes.get('awakeStart').value='14:00';s.nodes.get('awakeEnd').value='14:30';const promise=s.run('saveAwake()'),q=s.context.__queue.shift();assert.equal(q.action,'awakePeriod');assert.equal(q.data.base,'plan-r1');assert.equal(q.data.date,'2026-10-05');assert.equal(q.data.start,'14:00');s.context.receive({id:q.id,message:'Saved'});await promise;
});
test('pin form can save duration only without submitting an estimated start',async()=>{
 const s=screen();s.run('pinSheet(2)');s.nodes.get('pinStartEnabled').checked=false;s.nodes.get('pinDurationEnabled').checked=true;s.nodes.get('pinMinutes').value='75';const promise=s.run('savePin()'),q=s.context.__queue.shift();assert.equal(q.action,'pinNap');assert.equal(q.data.ordinal,2);assert.equal(q.data.start,null);assert.equal(q.data.minutes,75);s.context.receive({id:q.id,message:'Saved'});await promise;
});
test('empty pin selection requires a choice and does not issue a write',async()=>{
 const s=screen();s.run('pinSheet(2)');s.nodes.get('pinStartEnabled').checked=false;s.nodes.get('pinDurationEnabled').checked=false;await s.run('savePin()');assert.equal(s.context.__queue.length,0);assert.match(s.nodes.get('modalError').textContent,/Choose/);
});
test('reset planning requires in-dashboard confirmation and preserves actual state',async()=>{
 const s=screen();s.run("S.revisions.planning='p';resetPlanningSheet()");assert.equal(s.context.__queue.length,0);assert.match(s.nodes.get('modalBody').innerHTML,/Actual sleep/);const promise=s.run('confirmDeletion()'),q=s.context.__queue.shift();assert.equal(q.action,'resetPlanning');assert.equal(q.data.base,'p');s.context.receive({id:q.id,message:'Cleared'});await promise;assert.equal(s.run('S.day.naps.length'),1);
});
test('failed save retains entered values and shows explicit unconfirmed state',async()=>{
 const s=screen();s.run('awakeSheet()');s.nodes.get('awakeStart').value='14:00';s.nodes.get('awakeEnd').value='14:30';const promise=s.run('saveAwake()'),q=s.context.__queue.shift();assert.match(s.nodes.get('operationState').textContent,/Saving/);s.context.receive({id:q.id,error:'iCloud read failed'});await promise;assert.equal(s.nodes.get('awakeStart').value,'14:00');assert.equal(s.nodes.get('modal').classList.contains('open'),true);assert.match(s.nodes.get('operationState').textContent,/Not confirmed/);assert.equal(s.nodes.get('body').classList.contains('native-busy'),false);
});
test('read status does not claim the other phone received a change',()=>{
 const s=screen();s.run("S.mode='live';S.lastSavedAt=Date.now();render()");assert.match(s.nodes.get('saveState').textContent,/Refresh the other phone/);assert.match(s.nodes.get('saveState').textContent,/Last local save/);assert.doesNotMatch(s.nodes.get('saveState').textContent,/Both phones synced/);
});
test('a confirmed save followed by a failed refresh is reported without asking for another save',async()=>{
 const s=screen();s.run('awakeSheet()');s.nodes.get('awakeStart').value='14:00';s.nodes.get('awakeEnd').value='14:30';const promise=s.run('saveAwake()'),q=s.context.__queue.shift();s.context.receive({id:q.id,error:'Read failed',saveConfirmed:true});await promise;assert.match(s.nodes.get('operationState').textContent,/Save confirmed locally/);assert.doesNotMatch(s.nodes.get('operationState').textContent,/^Not confirmed/);assert.equal(s.nodes.get('modal').classList.contains('open'),true);
});
test('new appointments appear inline and unsafe labels are escaped',()=>{
 const s=screen();s.run("S.day.planning={awake:[{id:'a',label:'<script>x</script>',start:WW.wall(S.date,'14:30',S.settings.timezone),end:WW.wall(S.date,'15:00',S.settings.timezone)}],pins:[]};render()");assert.match(s.nodes.get('timeline').innerHTML,/Keep awake/);assert.match(s.nodes.get('timeline').innerHTML,/&lt;script&gt;/);assert.doesNotMatch(s.nodes.get('timeline').innerHTML,/<script>/);
});
test('today’s timeline orders actual and proposed events and displays their wake windows',()=>{
 const s=screen();
 s.run("S.day.morning=WW.wall(S.date,'09:00',S.settings.timezone);render()");
 const timeline=s.nodes.get('timeline').innerHTML;
 assert.ok(timeline.indexOf('Morning wake')<timeline.indexOf('Nap 1'));
 assert.ok(timeline.indexOf('Nap 1')<timeline.indexOf('Nap 2'));
 assert.match(timeline,/Nap 1 <span class="tag">Recorded<\/span>[\s\S]*?Previous wake window · 2h/);
 assert.match(timeline,/Nap 2 <span class="tag">Next · Suggested<\/span>[\s\S]*?Previous wake window · 2h/);
 assert.match(timeline,/Final wake window/);
 assert.equal((timeline.match(/next-nap/g)||[]).length,1);
});
test('concurrent shared plan versions are presented and choosing requires confirmation',()=>{
 const s=screen();s.run("S.day.planningConflict=true;S.planningVersions=[{id:'one',at:'2026-10-05T16:00:00Z',value:{awake:[{id:'a',label:'Parent A appointment',start:WW.wall(S.date,'14:00',S.settings.timezone),end:WW.wall(S.date,'14:30',S.settings.timezone)}],pins:[]}},{id:'two',at:'2026-10-05T16:01:00Z',value:{awake:[{id:'b',label:'Parent B appointment',start:WW.wall(S.date,'15:00',S.settings.timezone),end:WW.wall(S.date,'15:30',S.settings.timezone)}],pins:[]}}];render();planningSheet()");assert.match(s.nodes.get('modalBody').innerHTML,/Parent A appointment/);assert.match(s.nodes.get('modalBody').innerHTML,/Parent B appointment/);s.run("choosePlanningVersion('one')");assert.equal(s.context.__queue.length,0);assert.equal(s.context.pendingDeletion.action,'resolvePlanning');
});
test('settings bottom sheet includes editable duration ranges',()=>{const s=screen();s.run('settingsSheet()');assert.equal(s.nodes.get('nap_min').value,'60');assert.equal(s.nodes.get('final_max').value,'180');assert.match(s.nodes.get('modalActions').innerHTML,/Save Settings/);});
test('nap editor preserves imported time values',()=>{const s=screen();s.run('napSheet(0)');assert.equal(s.nodes.get('napStart').value,'11:00');assert.equal(s.nodes.get('napEnd').value,'12:00');});
test('bedtime edit sends the daily override through the bridge',async()=>{const s=screen();s.run('bedtimeSheet()');s.nodes.get('todayBed').value='19:30';const promise=s.run('saveBedtime()');const q=s.context.__queue.shift();assert.equal(q.action,'bedtime');assert.equal(q.data.time,'19:30');s.context.receive({id:q.id,message:'Saved'});await promise;assert.equal(s.nodes.get('modal').classList.contains('open'),false);});
test('invalid actual data displays an actionable error without crashing UI',()=>{const s=screen();s.run("S.day.naps[0].end='2026-10-05T14:00:00Z';render()");assert.match(s.nodes.get('guidanceText').textContent,/after/);});
test('manual save preserves date, times and explicit-entry source',async()=>{const s=screen();s.run('napSheet()');s.nodes.get('napStart').value='08:00';s.nodes.get('napEnd').value='09:00';const promise=s.run('saveNap()');const q=s.context.__queue.shift();assert.equal(q.data.date,'2026-10-05');assert.equal(q.data.start,'08:00');assert.equal(q.data.imported,false);s.context.receive({id:q.id,error:'Test save refused'});await promise;assert.match(s.nodes.get('modalError').textContent,/refused/);});
function asleep(s){s.run("S.day.naps.push({start:WW.wall(S.date,'12:05',S.settings.timezone),end:null,expectedEnd:WW.wall(S.date,'13:30',S.settings.timezone),entity:'nap:2026-10-05:active',revision:'r1'});S.now=Date.parse(WW.wall(S.date,'12:46',S.settings.timezone));render()");}
test('active dashboard shows asleep, accurate elapsed, and estimated wake with no completed duration inflation',()=>{
 const s=screen();asleep(s);assert.equal(s.nodes.get('currentState').textContent,'Sleeping · 41m');assert.match(s.nodes.get('timeline').innerHTML,/1:30 PM/);assert.match(s.nodes.get('napTotal').textContent,/1 completed · 1h/);assert.match(s.nodes.get('timeline').innerHTML,/estimated end/);assert.equal(s.nodes.get('endActive').hidden,false);
});
test('active sheet preserves custom expected wake and sends separate estimated timestamp',async()=>{
 const s=screen();asleep(s);s.run('activeNapSheet(1)');assert.equal(s.nodes.get('napExpected').value,'13:30');const promise=s.run('saveActiveNap()'),q=s.context.__queue.shift();assert.equal(q.action,'activeNap');assert.equal(q.data.expectedEnd,'13:30');assert.equal(q.data.entity,'nap:2026-10-05:active');s.context.receive({id:q.id,message:'Saved'});await promise;
});
test('actual wake editor defaults to current time rather than the expected wake',()=>{
 const s=screen();asleep(s);s.run('finishNapSheet(1)');assert.equal(s.nodes.get('napEnd').value,'12:46');assert.equal(s.nodes.get('modalTitle').textContent,'Record actual wake');
});
test('end nap now sends actual clock time and existing revision',async()=>{
 const s=screen();asleep(s);const promise=s.run('endNapNow(1)'),q=s.context.__queue.shift();assert.equal(q.action,'nap');assert.equal(q.data.end,'12:46');assert.equal(q.data.base,'r1');s.context.receive({id:q.id,message:'Saved'});await promise;
});
test('missing OCR end requires confirmation before active import can be saved',async()=>{
 const s=screen();s.run("activeNapSheet(null,{start:WW.wall(S.date,'11:15',S.settings.timezone),end:null,expectedEnd:WW.wall(S.date,'12:30',S.settings.timezone),messages:[],needsActiveConfirmation:true})");await s.run('saveActiveNap()');assert.equal(s.context.__queue.length,0);assert.match(s.nodes.get('modalError').textContent,/Confirm/);s.nodes.get('confirmActive').checked=true;const promise=s.run('saveActiveNap()'),q=s.context.__queue.shift();assert.equal(q.action,'activeNap');s.context.receive({id:q.id,message:'Saved'});await promise;
});
test('expected wake passing leaves asleep status and asks for estimate update',()=>{
 const s=screen();asleep(s);s.run("S.now=Date.parse(WW.wall(S.date,'13:45',S.settings.timezone));render()");assert.match(s.nodes.get('currentState').textContent,/Sleeping/);assert.equal(s.nodes.get('guidanceTitle').textContent,'Update Expected Wake');assert.match(s.nodes.get('timeline').innerHTML,/Planning paused/);
});
test('repeated active import without timer goal preserves a custom expected wake',()=>{
 const s=screen();asleep(s);s.run("activeNapSheet(null,{start:WW.wall(S.date,'12:05',S.settings.timezone),end:null,expectedEnd:WW.wall(S.date,'13:20',S.settings.timezone),estimateSource:'preferred',messages:[]})");assert.equal(s.nodes.get('napExpected').value,'13:30');
});
test('deleting a completed nap asks inside the dashboard and cancel leaves it recorded',()=>{
 const s=screen();s.run('napSheet(0);deleteNap()');assert.equal(s.nodes.get('modalTitle').textContent,'Delete nap?');assert.equal(s.context.__queue.length,0);assert.match(s.nodes.get('modalBody').innerHTML,/Keep Entry/);s.run('closeSheet()');assert.equal(s.run('S.day.naps.length'),1);assert.equal(s.context.pendingDeletion,null);
});
test('confirming deletion sends the saved revision and refreshes the timeline after native save',async()=>{
 const s=screen();s.run('napSheet(0);deleteNap()');const promise=s.run('confirmDeletion()'),q=s.context.__queue.shift();assert.equal(q.action,'deleteNap');assert.equal(q.data.entity,'nap:2026-10-05:sample');assert.equal(q.data.base,'demo');assert.equal(q.data.date,'2026-10-05');const snapshot=s.run('JSON.parse(JSON.stringify(S))');snapshot.day.naps=[];s.context.receive({id:q.id,message:'Nap deleted',snapshot});await promise;assert.doesNotMatch(s.nodes.get('timeline').innerHTML,/>Recorded<\/span>/);assert.equal(s.nodes.get('napTotal').textContent,'0 completed · 0m');assert.equal(s.nodes.get('modal').classList.contains('open'),false);
});
test('active nap cancellation removes the active entity only after explicit confirmation',async()=>{
 const s=screen();asleep(s);s.run('activeNapSheet(1);deleteNap()');assert.equal(s.context.__queue.length,0);const promise=s.run('confirmDeletion()'),q=s.context.__queue.shift();assert.equal(q.data.entity,'nap:2026-10-05:active');assert.equal(q.data.base,'r1');const snapshot=s.run('JSON.parse(JSON.stringify(S))');snapshot.day.naps.pop();s.context.receive({id:q.id,message:'Nap deleted',snapshot});await promise;assert.equal(s.nodes.get('endActive').hidden,true);assert.doesNotMatch(s.nodes.get('timeline').innerHTML,/In progress/);
});
test('stale deletion remains visible and does not pretend the nap was removed',async()=>{
 const s=screen();s.run('napSheet(0);deleteNap()');const promise=s.run('confirmDeletion()'),q=s.context.__queue.shift();s.context.receive({id:q.id,error:'This entry changed on another phone. Refresh and try again.'});await promise;assert.match(s.nodes.get('modalError').textContent,/another phone/);assert.equal(s.nodes.get('modal').classList.contains('open'),true);assert.equal(s.run('S.day.naps.length'),1);
});
test('unsaved nap has no delete button or deletion request',()=>{
 const s=screen();s.run('napSheet()');assert.doesNotMatch(s.nodes.get('modalBody').innerHTML,/Delete This Nap/);s.run('deleteNap()');assert.equal(s.context.__queue.length,0);assert.match(s.nodes.get('toast').textContent,/not been saved/);
});
test('morning wake removal also works without host browser dialogs',async()=>{
 const s=screen();s.run("S.day.morning=WW.wall(S.date,'07:00',S.settings.timezone);S.revisions.morning='morning-r1';morningSheet();removeMorning()");assert.equal(s.context.__queue.length,0);const promise=s.run('confirmDeletion()'),q=s.context.__queue.shift();assert.equal(q.action,'morning');assert.equal(q.data.time,null);assert.equal(q.data.base,'morning-r1');s.context.receive({id:q.id,message:'Removed'});await promise;
});
test('all clock-time forms use single native fields while record dates remain automatic',()=>{
 const s=screen();for(const open of ['napSheet()','activeNapSheet()','napSheet(0)','morningSheet()','awakeSheet()','pinSheet(2)','bedtimeSheet()','settingsSheet()']){s.run(open);const body=s.nodes.get('modalBody').innerHTML;assert.doesNotMatch(body,/id="napDate"|type="date"|<select(?! id="pinProfile")|type="hidden"/);assert.match(body,/type="time" step="60"/);}assert.match(html,/type="date" id="viewDate"/);
});
test('native fields initialize imported exact minutes and PM correctly',()=>{
 const s=screen();s.run("napSheet(null,{start:WW.wall(S.date,'13:07',S.settings.timezone),end:WW.wall(S.date,'14:59',S.settings.timezone),messages:[]})");assert.equal(s.nodes.get('napStart').value,'13:07');assert.equal(s.nodes.get('napEnd').value,'14:59');
});
test('native time changes preserve exact submitted values including midnight and noon',async()=>{
 const s=screen();for(const value of ['00:00','12:00','13:07','23:59','']){s.run('napSheet()');s.nodes.get('napStart').value=value;const promise=s.run('saveNap()'),q=s.context.__queue.shift();assert.equal(q.data.start,value);s.context.receive({id:q.id,message:'Saved'});await promise;}
});
test('new manual nap saves today even while dashboard is viewing a previous day',async()=>{
 const s=screen();s.run("S.date='2026-10-04';S.day={date:S.date,morning:null,bedtime:null,naps:[]};render();napSheet()");assert.match(s.nodes.get('modalBody').innerHTML,/Today/);s.nodes.get('napStart').value='08:03';const promise=s.run('saveNap()'),q=s.context.__queue.shift();assert.equal(q.data.date,'2026-10-05');assert.equal(q.data.start,'08:03');assert.equal(q.data.end,'12:00');s.context.receive({id:q.id,message:'Saved'});await promise;
});
test('editing a historical record retains its original day without a date field',async()=>{
 const s=screen();s.run("S.date='2026-10-04';S.day.naps=[{start:WW.wall(S.date,'08:00',S.settings.timezone),end:WW.wall(S.date,'09:00',S.settings.timezone),entity:'nap:2026-10-04:old',revision:'old-r1'}];napSheet(0)");assert.match(s.nodes.get('modalBody').innerHTML,/Oct 4, 2026/);const promise=s.run('saveNap()'),q=s.context.__queue.shift();assert.equal(q.data.date,'2026-10-04');assert.equal(q.data.entity,'nap:2026-10-04:old');assert.equal(q.data.base,'old-r1');s.context.receive({id:q.id,message:'Saved'});await promise;
});
test('new active nap uses today and native start changes update expected wake',async()=>{
 const s=screen();s.run("S.date='2026-10-04';S.day={date:S.date,morning:null,bedtime:null,naps:[]};activeNapSheet()");assert.equal(s.nodes.get('napStart').value,'12:00');s.nodes.get('napStart').value='11:15';s.nodes.get('napStart').onchange();assert.equal(s.nodes.get('napExpected').value,'12:30');const promise=s.run('saveActiveNap()'),q=s.context.__queue.shift();assert.equal(q.data.date,'2026-10-05');assert.equal(q.data.expectedEnd,'12:30');s.context.receive({id:q.id,message:'Saved'});await promise;
});
test('OCR review preserves an inferred earlier date rather than silently moving the nap to today',async()=>{
 const s=screen();s.run("napSheet(null,{start:WW.wall('2026-10-04','08:00',S.settings.timezone),end:WW.wall('2026-10-04','09:00',S.settings.timezone),messages:[]})");assert.match(s.nodes.get('modalBody').innerHTML,/Oct 4, 2026/);const promise=s.run('saveNap()'),q=s.context.__queue.shift();assert.equal(q.data.date,'2026-10-04');assert.equal(q.data.imported,true);s.context.receive({id:q.id,message:'Saved'});await promise;
});
test('a form opened before midnight preserves its nap date while a newly opened form uses the new day',()=>{
 const s=screen();s.run("S.now=Date.parse(WW.wall(S.date,'23:58',S.settings.timezone));napSheet()");assert.equal(s.context.napEntryDate,'2026-10-05');s.run('S.now+=5*60000');assert.equal(s.context.napEntryDate,'2026-10-05');s.run('napSheet()');assert.equal(s.context.napEntryDate,'2026-10-06');
});

test('footer navigation is direct and status is last after every page control',()=>{
 const footer=html.match(/<footer>([\s\S]*?)<\/footer>/)[1];
 assert.match(footer,/onclick="addSheet\(\)"[\s\S]*onclick="recalculate\(\)"[\s\S]*onclick="moreSheet\(\)"/);
 assert.doesNotMatch(footer,/morningSheet|bedtimeSheet|updatesSheet/);
 const menu=screen();menu.run('moreSheet()');
 assert.match(menu.nodes.get('modalBody').innerHTML,/Refresh Shared Day[\s\S]*Planner Settings[\s\S]*Updates/);
 assert.ok(footer.lastIndexOf('</button>')<footer.indexOf('id="saveState"'));assert.ok(footer.indexOf('id="operationState"')>footer.indexOf('id="saveState"'));assert.doesNotMatch(footer,/Plan Details|Day Adjustments/);
 const s=screen();assert.equal(s.nodes.get('timelineTitle').textContent,'Today’s Plan');s.run('addSheet()');assert.doesNotMatch(s.nodes.get('modalBody').innerHTML,/morningSheet|Morning Wake/);assert.match(s.nodes.get('modalBody').innerHTML,/awakeSheet/);assert.match(s.nodes.get('modalBody').innerHTML,/activeNapSheet\(\)">Start Nap/);assert.match(s.nodes.get('modalBody').innerHTML,/napSheet\(\)">Log Completed Nap/);assert.doesNotMatch(s.nodes.get('modalBody').innerHTML,/napAction|Start or Log Nap/);
});
test('Updates presents every installed control directly and preserves the open app after a preference change',async()=>{
 const s=screen();s.run('updatesSheet()');assert.match(s.nodes.get('modalBody').innerHTML,/probeSheet\(\)">Two-Phone Check/);assert.doesNotMatch(s.nodes.get('modalBody').innerHTML,/openUpdateControls|Update Controls/);
 s.run("S.release={channel:'test',version:'2.0.5',updates:true,updateInfo:{status:'Up to date',actions:[{id:'pause',label:'Pause Automatic Updates',enabled:true},{id:'revert',label:'Revert Update',enabled:false}]}};updatesSheet()");assert.match(s.nodes.get('modalBody').innerHTML,/Pause Automatic Updates/);assert.match(s.nodes.get('modalBody').innerHTML,/ disabled>Revert Update/);
 const promise=s.run("applyUpdateControl('pause')"),q=s.context.__queue.shift();assert.equal(q.action,'updateControl');assert.equal(q.data.id,'pause');s.context.receive({id:q.id,message:'Saved',updateInfo:{status:'Up to date',actions:[{id:'resume',label:'Resume Automatic Updates',enabled:true}]}});await promise;assert.match(s.nodes.get('modalBody').innerHTML,/Resume Automatic Updates/);assert.equal(s.run('S.day.naps.length'),1);assert.equal(s.nodes.get('modal').classList.contains('open'),true);assert.equal(s.nodes.get('body').classList.contains('native-busy'),false);
});
test('Settings displays adjustment controls inline and reset appears only for saved constraints',()=>{
 const s=screen();s.run('settingsSheet()');assert.doesNotMatch(s.nodes.get('modalBody').innerHTML,/onclick="planningSheet|>Day Adjustments</);assert.match(s.nodes.get('modalBody').innerHTML,/No active adjustments/);assert.doesNotMatch(s.nodes.get('modalBody').innerHTML,/Return to Automatic/);
 s.run("S.day.planning={awake:[{id:'a',label:'Travel',start:WW.wall(S.date,'14:00',S.settings.timezone),end:WW.wall(S.date,'14:30',S.settings.timezone)}],pins:[]};settingsSheet()");assert.match(s.nodes.get('modalBody').innerHTML,/Edit Appointment/);assert.match(s.nodes.get('modalBody').innerHTML,/resetPlanningSheet\(\)">Return to Automatic/);s.run('planningSheet()');assert.match(s.nodes.get('modalBody').innerHTML,/Travel/);assert.doesNotMatch(s.nodes.get('modalBody').innerHTML,/Add Awake Period/);
});
test('Settings offers conflicting saved versions directly without a review submenu',()=>{
 const s=screen();s.run("S.day.planningConflict=true;S.planningVersions=[{id:'one',at:'2026-10-05T16:00:00Z',value:{awake:[],pins:[]}}];settingsSheet()");assert.match(s.nodes.get('modalBody').innerHTML,/Use This Version/);assert.doesNotMatch(s.nodes.get('modalBody').innerHTML,/onclick="planningSheet/);
});
test('Add disables starting a second active nap while completed logging remains direct',()=>{
 const s=screen();asleep(s);s.run('addSheet()');assert.match(s.nodes.get('modalBody').innerHTML,/activeNapSheet\(\)" disabled>Start Nap/);assert.match(s.nodes.get('modalBody').innerHTML,/napSheet\(\)">Log Completed Nap/);
});
test('failed update controls keep their screen and release data without claiming a sleep save',async()=>{
 const s=screen();s.run("S.release={channel:'test',version:'2.0.5',updateInfo:{actions:[],status:'Offline'}};updatesSheet()");const promise=s.run("applyUpdateControl('revert')"),q=s.context.__queue.shift();s.context.receive({id:q.id,error:'No verified previous release'});await promise;assert.match(s.nodes.get('modalError').textContent,/No verified/);assert.equal(s.nodes.get('modal').classList.contains('open'),true);assert.equal(s.nodes.get('operationState').textContent,'');assert.equal(s.nodes.get('body').classList.contains('native-busy'),false);
});

test('approved timeline stays fixed as the demo clock passes a scheduled nap',()=>{
 const s=screen();
 s.run("S.approved=WW.approval.saveApproval(S,currentPlan,clock());render()");
 assert.equal(s.nodes.get('timelineNote').textContent,'Approved');
 const bedtime=s.run('currentPlan.bedtime');
 s.run("S.now+=150*60000;render()");
 assert.equal(s.nodes.get('timelineNote').textContent,'Overdue');
 assert.equal(s.run('currentPlan.bedtime'),bedtime);
 assert.match(s.nodes.get('guidanceText').textContent,/Log it/);
 assert.match(s.nodes.get('timeline').innerHTML,/Previous wake/);
});
test('recalculating and cancelling does not overwrite approval or issue a save',()=>{
 const s=screen();
 s.run("S.approved=WW.approval.saveApproval(S,currentPlan,clock());render();recalculate()");
 assert.match(s.nodes.get('modalBody').innerHTML,/Tradeoffs/);
 assert.match(s.nodes.get('modalActions').innerHTML,/Keep Current/);
 assert.match(s.nodes.get('modalBody').innerHTML,/Approved bedtime<\/dt><dd>8:00 PM/);
 s.run("updateBedtimePreview(Date.parse(WW.wall(S.date,'19:30',S.settings.timezone)))");
 assert.match(s.nodes.get('bedtimePreview').innerHTML,/Selected bedtime<\/dt><dd>7:30 PM/);
 assert.match(s.nodes.get('bedtimePreview').innerHTML,/30m earlier/);
 s.run('closeSheet()');
 assert.equal(s.context.__queue.length,0);
 assert.equal(s.nodes.get('timelineNote').textContent,'Approved');
});

test('a bedtime change opens actionable revision review and preserves approved times',()=>{
 const s=screen();
 s.run("S.approved=WW.approval.saveApproval(S,currentPlan,clock());S.day.bedtime='19:30';render();reviewSchedule()");
 assert.equal(s.nodes.get('guidanceTitle').textContent,'Adjustment Needed');
 assert.match(s.nodes.get('guidanceText').textContent,/bedtime/i);
 assert.match(s.nodes.get('guidanceActions').innerHTML,/reviewSchedule/);
 assert.equal(s.nodes.get('modalTitle').textContent,'Adjustment Needed');
 assert.match(s.nodes.get('modalBody').innerHTML,/Recommended adjustments/);
 assert.match(s.nodes.get('modalBody').innerHTML,/Approved bedtime<\/dt><dd>8:00 PM/);
 assert.equal(s.nodes.get('bedtimeMetric').textContent,'7:30 PM');
 assert.match(s.nodes.get('timeline').innerHTML,/8:00 PM/);
 assert.equal(s.context.__queue.length,0);
});

test('Morning Wake opens the editor from the summary, including on a past day with no wake recorded',async()=>{
 const s=screen();
 const open=html.match(/<button[^>]*id="morningMetricButton"[^>]*onclick="([^"]+)"/)[1];
 s.run("S.date='2026-10-04';S.day={date:S.date,morning:null,bedtime:null,naps:[]};render()");
 assert.equal(s.nodes.get('morningMetric').textContent,'Set time');
 assert.equal(s.nodes.get('timelineNote').hidden,true);
 assert.equal(s.nodes.get('bedtimeMetric').textContent,'8:00 PM');
 assert.equal(s.nodes.get('recalculateButton').disabled,true);
 s.run(open);
 assert.equal(s.nodes.get('modalTitle').textContent,'Morning Wake');
 s.nodes.get('morning').value='07:15';
 const promise=s.run('saveMorning()'),q=s.context.__queue.shift();
 assert.equal(q.action,'morning');
 assert.equal(q.data.date,'2026-10-04');
 assert.equal(q.data.time,'07:15');
 s.context.receive({id:q.id,message:'Saved'});await promise;
});

test('quick nap-count editor saves only the two counts with the settings revision',async()=>{
 const s=screen();
 const open=html.match(/id="napMetricTile" onclick="([^"]+)"/)[1];
 s.run("S.revisions.settings='initial';"+open);
 assert.equal(s.nodes.get('modalTitle').textContent,'Daily Naps');
 assert.equal(s.nodes.get('napTarget').value,'3');
 assert.equal(s.nodes.get('napMax').value,'6');
 s.nodes.get('napTarget').value='2';s.nodes.get('napMax').value='4';
 const promise=s.run('saveNapCounts()'),q=s.context.__queue.shift();
 assert.equal(q.action,'napCounts');
 assert.deepEqual(JSON.parse(JSON.stringify(q.data)),{date:'2026-10-05',base:'initial',napTarget:2,napMax:4});
 s.context.receive({id:q.id,message:'Saved'});await promise;
});

function afternoon(s){
 s.run(`var at=t=>WW.wall(S.date,t,S.settings.timezone);
 S.now=Date.parse(at('15:05'));S.settings.napMax=3;S.day.morning=at('07:00');
 S.day.naps=[{start:at('09:15'),end:at('10:30')},{start:at('12:45'),end:at('14:00')}];`);
}
test('a pinned nap overlapping an appointment explains the exact conflict and checks a release preview',()=>{
 const s=screen();afternoon(s);
 s.run(`S.day.planning={awake:[{id:'visit',label:'Appointment',start:at('16:00'),end:at('16:15')}],
 pins:[{id:'pin',ordinal:3,start:at('16:05'),minutes:null,anchors:[]}]};render();recalculate()`);
 assert.match(s.nodes.get('guidanceText').textContent,/Nap 3 is pinned at 4:05 PM/);
 const body=s.nodes.get('modalBody').innerHTML;
 assert.match(body,/4:00 PM–4:15 PM/);
 assert.match(body,/With the pin released, Nap 3 can start at 4:15 PM and bedtime can be 8:00 PM/);
 assert.match(body,/pinSheet\(3\)/);
 assert.match(body,/awakeSheet\(&quot;visit&quot;\)/);
 assert.doesNotMatch(s.nodes.get('modalActions').innerHTML,/Approve/);
 assert.equal(s.run('S.day.planning.pins.length'),1);
 assert.equal(s.context.__queue.length,0);
});
test('a late final nap shows the actual time, limiting wake window, and feasible bedtime',()=>{
 const s=screen();afternoon(s);
 s.run(`S.day.planning={awake:[],pins:[{id:'pin',ordinal:3,start:at('16:30'),minutes:90,anchors:[]}]};
 render();S.approved=WW.approval.saveApproval(S,currentPlan,clock());
 S.now=Date.parse(at('18:25'));S.day.naps.push({start:at('16:30'),end:at('18:25')});
 render();reviewSchedule()`);
 assert.match(s.nodes.get('guidanceText').textContent,/Nap 3 ended 25 minutes later/);
 assert.match(s.nodes.get('guidanceImpact').textContent,/2h minimum final wake window.*8:25 PM/);
 const body=s.nodes.get('modalBody').innerHTML;
 assert.match(body,/What changed/);
 assert.match(body,/Edit Recorded Nap/);
 assert.match(body,/Approved bedtime<\/dt><dd>8:00 PM/);
 assert.match(body,/Selected bedtime<\/dt><dd>8:25 PM/);
 assert.equal(s.context.__queue.length,0);
});

function timelineRow(s, title){
 const rows=s.nodes.get('timeline').innerHTML.split('</button>');
 const row=rows.find(html=>html.includes('class="event-title">'+title+' '));
 assert.ok(row,'Expected timeline row for '+title);
 return row;
}

test('approved next-nap wake interval follows the actual end even within the approval tolerance',()=>{
 const s=screen();afternoon(s);
 s.run(`var iso=ms=>new Date(ms).toISOString();
   render();S.approved=WW.approval.saveApproval(S,currentPlan,clock());
   var third=currentPlan.events.find(e=>e.kind==='nap');
   S.day.naps[1].end=iso(Date.parse(S.day.naps[1].end)+10*60000);
   render()`);
 assert.equal(s.nodes.get('timelineNote').textContent,'Approved');
 assert.equal(s.run("currentPlan.events.find(e=>e.kind==='nap').start===third.start"),true);
 assert.match(timelineRow(s,'Nap 3'),/4:15 PM.*5:30 PM/);
 assert.match(timelineRow(s,'Nap 3'),/Previous wake window · 2h 5m/);
 assert.match(timelineRow(s,'Bedtime'),/Final wake window · 2h 30m/);
});

test('the approved bedtime row uses the actual final nap end while its replacement awaits approval',()=>{
 const s=screen();afternoon(s);
 s.run(`S.day.planning={awake:[],pins:[{id:'pin',ordinal:3,start:at('16:30'),minutes:90,anchors:[]}]};
   render();S.approved=WW.approval.saveApproval(S,currentPlan,clock());
   S.now=Date.parse(at('18:25'));S.day.naps.push({start:at('16:30'),end:at('18:25')});
   render()`);
 assert.equal(s.nodes.get('timelineNote').textContent,'Adjustment Needed');
 assert.match(timelineRow(s,'Bedtime'),/8:00 PM/);
 assert.match(timelineRow(s,'Bedtime'),/Final wake window · 1h 35m/);
 assert.match(s.nodes.get('guidanceImpact').textContent,/8:25 PM/);
});

test('an active nap uses expected wake and flags an overlap with a saved nap instead of showing a negative window',()=>{
 const s=screen();afternoon(s);
 s.run(`render();S.approved=WW.approval.saveApproval(S,currentPlan,clock());
   S.day.naps[1].end=null;S.day.naps[1].expectedEnd=at('14:30');render()`);
 assert.match(timelineRow(s,'Nap 3'),/Previous wake window · 1h 45m \(estimated\)/);
 s.run("S.day.naps[1].expectedEnd=at('16:25');render()");
 assert.match(timelineRow(s,'Nap 3'),/Starts 10m before expected wake/);
 assert.doesNotMatch(timelineRow(s,'Nap 3'),/Previous wake window/);
});

test('a locked first nap uses the edited morning wake',()=>{
 const s=screen();
 s.run(`var at=t=>WW.wall(S.date,t,S.settings.timezone);
   S.now=Date.parse(at('07:06'));S.day.morning=at('07:00');S.day.naps=[];
   render();S.approved=WW.approval.saveApproval(S,currentPlan,clock());
   var first=currentPlan.events.find(e=>e.kind==='nap');
   S.day.morning=at('07:05');render()`);
 const expected=s.run('dur((first.start-Date.parse(S.day.morning))/60000)');
 assert.ok(timelineRow(s,'Nap 1').includes('Previous wake window · '+expected));
});

test('releasing a pin clears its live badge immediately while preserving approved times',async()=>{
 const s=screen();afternoon(s);
 s.run(`S.day.planning={awake:[],pins:[{id:'pin',ordinal:3,start:at('16:30'),minutes:90,anchors:[]}]};
   S.revisions.planning='pinned';render();
   S.approved=WW.approval.saveApproval(S,currentPlan,clock());render();pinSheet(3)`);
 assert.match(timelineRow(s,'Nap 3'),/Next · Pinned/);
 const original=s.run('JSON.stringify(currentPlan)');
 const save=s.run('releaseCurrentPin()'),q=s.context.__queue.shift();
 assert.equal(q.action,'releasePin');
 assert.equal(q.data.id,'pin');
 assert.equal(q.data.base,'pinned');
 const refreshed=s.run('JSON.parse(JSON.stringify(S))');
 refreshed.day.planning.pins=[];
 refreshed.revisions.planning='released';
 s.context.receive({id:q.id,snapshot:refreshed,saveConfirmed:true,message:'Nap pin released.'});
 await save;
 assert.equal(s.run('JSON.stringify(currentPlan)'),original);
 assert.match(timelineRow(s,'Nap 3'),/4:30 PM.*6:00 PM/);
 assert.match(timelineRow(s,'Nap 3'),/Next · Planned/);
 s.run('pinSheet(3)');
 assert.doesNotMatch(s.nodes.get('modalBody').innerHTML,/Release This Pin/);
 s.run('planningSheet()');
 assert.match(s.nodes.get('modalBody').innerHTML,/No active adjustments/);
 s.run('reviewSchedule()');
 assert.match(s.nodes.get('modalBody').innerHTML,/4:15 PM.*5:30 PM/);
});

test('a new pin against a locked schedule is pending until the displayed nap matches it',()=>{
 const s=screen();afternoon(s);
 s.run(`render();S.approved=WW.approval.saveApproval(S,currentPlan,clock());
   S.day.planning={awake:[],pins:[{id:'pin',ordinal:3,start:at('16:30'),minutes:90,anchors:[]}]};
   render()`);
 assert.match(timelineRow(s,'Nap 3'),/Next · Pinned/);
 assert.match(timelineRow(s,'Nap 3'),/4:30 PM.*6:00 PM/);
 s.run('S.approved=WW.approval.saveApproval(S,displayedReview.proposal,clock());render()');
 assert.match(timelineRow(s,'Nap 3'),/Next · Pinned/);
 assert.match(timelineRow(s,'Nap 3'),/4:30 PM.*6:00 PM/);
});

test('lost save reply releases busy state and requires a refresh before another write',async()=>{
 const s=screen(),save=s.run("act('morning')");
 s.context.__queue.shift();s.context.fireTimeout();await save;
 assert.ok(!s.nodes.get('body').classList.contains('native-busy'));
 await s.run("act('morning')");assert.equal(s.context.__queue.length,0);
 const refresh=s.run("act('load')"),q=s.context.__queue.shift();
 s.run('window.receive({id:'+q.id+',snapshot:S})');await refresh;
 assert.equal(s.run('needsRefresh'),false);
});
test('a failed render settles a confirmed save and clears busy state',async()=>{
 const s=screen(),save=s.run("act('nap')"),q=s.context.__queue.shift();
 s.run("render=()=>{throw Error('render failed')};receive({id:"+q.id+",snapshot:S,saveConfirmed:true})");
 await save;assert.match(s.nodes.get('modalError').textContent,/Save confirmed locally/);
 assert.ok(!s.nodes.get('body').classList.contains('native-busy'));
});

test('Only Standard and Long remain available in settings and new pins',()=>{
 const s=screen();s.run('settingsSheet()');
 assert.doesNotMatch(s.nodes.get('modalBody').innerHTML,/Short nap/);
 s.run('pinSheet(2)');
 const body=s.nodes.get('modalBody').innerHTML;
 assert.doesNotMatch(body,/value="short"/);assert.match(body,/value="standard"/);assert.match(body,/value="long"/);
 s.run('S.undo={id:"a",label:"nap edit"};moreSheet()');
 assert.match(s.nodes.get('modalBody').innerHTML,/Undo nap edit/);
});

test('Transition comparison includes bedtime and final wake window for both counts',()=>{
 const s=screen();
 const html=s.run("transitionSummary(WW.alternatives(S.day,S.settings,clock(),true),true)");
 assert.match(html,/2 naps.*Final wake window.*3 naps.*Final wake window/);
 assert.equal(s.run("transitionSummary(WW.alternatives(S.day,{...S.settings,napMax:2,napTarget:2},clock(),true),true)"),'');
});

test('Simulate a Day compares independent plans without sending commands to shared storage',()=>{
  const s=screen();
  const before=s.run('JSON.stringify(S)');
  s.run('moreSheet()');
  assert.match(s.nodes.get('modalBody').innerHTML,/Simulate a Day/);
  s.run('simulationSheet()');
  const html=()=>s.nodes.get('simResults').innerHTML;
  assert.match(html(),/Plan A · Bedtime/);
  assert.doesNotMatch(html(),/Plan B/);
  s.run("$('simCompare').checked=true;toggleSimulation();runSimulation()");
  assert.match(html(),/Plan A · Bedtime.*7:00 PM.*1h earlier.*Plan B · Bedtime.*8:00 PM.*On target.*2 naps.*3 naps/);
  s.run("$('simCountB').value='2';$('simBedB').value='18:00';runSimulation()");
  assert.match(html(),/Plan A · Bedtime.*7:00 PM.*Plan B · Bedtime.*6:00 PM.*2 naps.*2 naps/);
  s.run("$('simBedB').value='06:00';runSimulation()");
  assert.match(html(),/7:00 PM.*Check inputs.*after morning wake/);
  assert.equal(s.run('JSON.stringify(S)'),before);
  assert.equal(s.context.__queue.length,0);
});

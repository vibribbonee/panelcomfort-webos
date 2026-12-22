(function(){
  'use strict';
  // PanelComfort TV app. The screen is built from SECTIONS: each section lists its rows, and each
  // row is one setting (toggle, choice, number, time), an action or a line of information.
  // Changes save on their own; the TV service keeps running with the app closed.
  const APP_ID='com.webosbrew.panelcomfort';
  const APP_DIR='/media/developer/apps/usr/palm/applications/'+APP_ID;
  const ROOT='/var/lib/webosbrew/panelcomfort';
  const HOOK='/var/lib/webosbrew/init.d/90-panelcomfort';
  const $=id=>document.getElementById(id);

  // ---- Talking to the TV (Homebrew Channel root exec) ----------------------------------------
  function lunaExec(command,timeoutMs){
    timeoutMs=Number(timeoutMs)||12000;
    return new Promise((resolve,reject)=>{
      if(typeof PalmServiceBridge==='undefined'){reject(new Error('this only works on the TV'));return;}
      const bridge=new PalmServiceBridge();let done=false,timer=0;
      const wrapped='( '+command+' ); __pc_rc=$?; printf "\\nPANELCOMFORT_COMMAND_EXIT=%s\\n" "$__pc_rc"';
      bridge.onservicecallback=function(message){
        if(done)return;done=true;if(timer)window.clearTimeout(timer);
        try{
          const r=typeof message==='string'?JSON.parse(message):message;
          if(r&&(r.returnValue===false||r.error)){reject(new Error(r.errorText||r.error||'root command failed'));return;}
          const raw=String(r&&(r.stdoutString!==undefined?r.stdoutString:r.stdout)||'');
          const match=raw.match(/(?:\r?\n)?PANELCOMFORT_COMMAND_EXIT=(\d+)\s*$/);
          if(match){
            const cleaned=raw.replace(/(?:\r?\n)?PANELCOMFORT_COMMAND_EXIT=\d+\s*$/,'');
            if(r.stdoutString!==undefined)r.stdoutString=cleaned;else r.stdout=cleaned;
            if(match[1]!=='0'){const detail=String(r.stderrString||r.stderr||'').trim()||cleaned.trim().split(/\r?\n/).slice(-3).join(' | ');reject(new Error(detail?detail.slice(-300):'command failed ('+match[1]+')'));return;}
          }
          resolve(r||{});
        }catch(e){reject(new Error('unreadable reply from the TV'));}
      };
      try{bridge.call('luna://org.webosbrew.hbchannel.service/exec',JSON.stringify({command:wrapped}));}
      catch(e){done=true;reject(e);return;}
      timer=window.setTimeout(()=>{if(!done){done=true;reject(new Error('the TV did not answer'));}},timeoutMs);
    });
  }
  function stdout(r){return String(r.stdoutString||r.stdout||'');}
  function keyValues(out){const v={};out.split(/\r?\n/).forEach(line=>{const i=line.indexOf('=');if(i>0)v[line.slice(0,i).trim()]=line.slice(i+1).trim();});return v;}

  // ---- Shared helpers (also used by the tests) -----------------------------------------------
  function parseDuration(raw,allowNegative=false){
    const match=String(raw==null?'':raw).trim().match(/^(-)?(\d{1,3}):([0-5]\d)$/);
    if(!match)return null;
    const minutes=Number(match[2])*60+Number(match[3]);
    if(minutes>720)return null;
    if(match[1]&&!allowNegative)return null;
    return match[1]?-minutes:minutes;
  }
  function formatDuration(minutes,allowNegative=false){
    let n=Number(minutes);if(!Number.isFinite(n))n=0;n=Math.round(n);
    const negative=n<0;n=Math.abs(n);const h=Math.floor(n/60),m=n%60;
    return (negative&&allowNegative?'-':'')+h+':'+String(m).padStart(2,'0');
  }
  function curveProgress(t,curve){t=Math.max(0,Math.min(1,t));if(curve==='easein')return t*t;if(curve==='easeout')return 1-(1-t)*(1-t);if(curve==='smooth')return t*t*(3-2*t);if(curve==='smootherstep')return t*t*t*(t*(t*6-15)+10);if(curve==='twilight')return 0.5-0.5*Math.cos(Math.PI*t);if(curve==='rolloff-soft')return Math.log1p(4*t)/Math.log(5);if(curve==='rolloff')return Math.log1p(9*t)/Math.log(10);if(curve==='rolloff-strong')return Math.log1p(19*t)/Math.log(20);if(curve==='exponential')return (Math.exp(4*t)-1)/(Math.exp(4)-1);if(curve==='gamma-late')return Math.pow(t,2.2);if(curve==='gamma-early')return Math.pow(t,0.4545454545);return t;}
  function minutesText(n){n=Math.abs(Number(n)||0);if(n===0)return 'Instant';const h=Math.floor(n/60),m=n%60;return h?(m?h+' h '+m+' min':h+' h'):m+' min';}
  function relText(n,event){n=Number(n)||0;return n===0?'At '+event:minutesText(n)+(n<0?' before ':' after ')+event;}
  function clockMinutes(raw){const m=String(raw||'').match(/^(\d{1,2}):(\d{2})$/);return m?Number(m[1])*60+Number(m[2]):0;}
  function esc(text){return String(text).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);}
  function clockText(minutes){minutes=((minutes%1440)+1440)%1440;return String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');}

  // ---- State ---------------------------------------------------------------------------------
  const cfg={};      // config.env as last read, with unsaved edits on top
  const pending={};  // edits not yet written to the TV
  const svc={reachable:false,configured:false,installed:false,running:false,outdated:false,override:false,paired:false,httpd:false,ip:'',appVersion:'',serviceVersion:'',profile:''};
  const live={backlight:'',phase:'',eye:'',time:''};
  const ui={section:'quick',hdrIds:[],hdrTest:'',sensor:'',haCheck:'',haLog:'',confirm:'',busy:false,editing:false,lastRecovery:0,autoUpdated:false,started:false};

  function get(key,fallback){const v=cfg[key];return v===undefined||v===''?fallback:v;}
  function num(key,fallback){const n=Number(get(key,fallback));return Number.isFinite(n)?n:fallback;}
  function coordinate(v,limit){const n=Number(v);return v!==''&&Number.isFinite(n)&&Math.abs(n)<=limit?'':'Enter a number from -'+limit+' to '+limit+'.';}
  function hostCheck(v){return /^[A-Za-z0-9.-]{1,253}$/.test(v)?'':'Enter an IP address or host name.';}
  function hasLocation(){return get('SUNSET_LAT','')!==''&&get('SUNSET_LON','')!=='';}
  function set(key,value){
    if(!svc.configured){toast('Set up the TV service first: Quick settings.','error');return false;}
    value=String(value);if(cfg[key]===value)return false;
    cfg[key]=value;pending[key]=value;queueSave();render();return true;
  }
  function setNeedingSun(key,value,sunny){if(sunny&&!hasLocation()){toast('Set the location first: Schedule → Location.','error');return false;}return set(key,value);}

  // ---- Row builders --------------------------------------------------------------------------
  function toggle(key,label,extra){return Object.assign({id:key,type:'toggle',label:label,get:()=>get(key,'0')==='1',set:v=>set(key,v?'1':'0')},extra||{});}
  function choice(key,label,options,fallback,extra){return Object.assign({id:key,type:'choice',label:label,options:options,get:()=>get(key,fallback),set:v=>set(key,v)},extra||{});}
  function number(key,label,min,max,fallback,format,extra){return Object.assign({id:key,type:'number',label:label,min:min,max:max,step:1,fast:5,get:()=>num(key,fallback),set:v=>set(key,v),format:format||(n=>n+'%')},extra||{});}
  function clock(key,label,fallback,extra){return Object.assign({id:key,type:'time',label:label,get:()=>get(key,fallback),set:v=>set(key,v)},extra||{});}
  // Typed: OK opens the TV keyboard; OK saves, Back cancels. check(v) returns why a value is refused.
  function text(key,label,fallback,check,extra){return Object.assign({id:key,type:'text',label:label,get:()=>get(key,fallback),set:v=>set(key,v),check:check||(()=>'')},extra||{});}
  function action(id,label,value,run,extra){return Object.assign({id:id,type:'action',label:label,value:value,run:run},extra||{});}
  function info(id,label,value,extra){return Object.assign({id:id,type:'info',label:label,value:value},extra||{});}
  function group(label){return {type:'group',label:label};}
  // A choice from a list of numbers that always includes the saved value.
  function numberChoice(key,label,list,fallback,unit,extra){
    const current=num(key,fallback);const values=list.indexOf(current)<0?list.concat([current]).sort((a,b)=>a-b):list;
    return choice(key,label,values.map(v=>[String(v),v+unit]),String(fallback),extra);
  }
  function disableAll(rows,off){if(off)rows.forEach(r=>{if(r.type!=='group')r.disabled=true;});return rows;}

  const CURVES=[['linear','Even'],['easein','Slow start'],['easeout','Slow finish'],['smooth','Smooth'],['smootherstep','Extra smooth'],['twilight','Twilight'],['rolloff-soft','Soft roll-off'],['rolloff','Roll-off'],['rolloff-strong','Strong roll-off'],['exponential','Late drop'],['gamma-late','Late change'],['gamma-early','Early change']];

  // ---- Sections ------------------------------------------------------------------------------
  const SECTIONS=[
    {id:'quick',title:'Quick settings',rows:quickRows},
    {id:'schedule',title:'Schedule',rows:scheduleRows},
    {id:'brightness',title:'Brightness',rows:brightnessRows},
    {id:'eye',title:'Eye Comfort',rows:eyeRows},
    {id:'leds',title:'Ambient LEDs',rows:ledRows},
    {id:'connections',title:'Connections',rows:connectionRows},
    {id:'service',title:'TV service',rows:serviceRows}
  ];
  function setupRow(){
    if(!svc.reachable)return action('setup','TV service not reachable','Repair',()=>installService(),{warn:true,hint:'Reinstalls the service. Your settings are kept.'});
    if(!svc.installed)return action('setup','Not set up yet','Set up',()=>installService(),{warn:true,hint:'One step: installs the service and finds your location. Then it runs with the app closed.'});
    if(svc.outdated)return action('setup','Service update ready','Update',()=>installService(),{warn:true,hint:'Updates the service to this app version. Your settings are kept.'});
    return null;
  }
  function quickRows(){
    const rows=[];const setup=setupRow();
    rows.push({id:'movie',type:'toggle',label:'Movie Mode',get:()=>svc.override,set:setMovie,hint:'Day brightness and no Eye Comfort, until you turn it off.'});
    rows.push(toggle('ENABLED','Automatic dimming',{hint:'Dims the screen in the evening and brightens it in the morning.'}));
    rows.push(toggle('EYE_ENABLED','Eye Comfort',{hint:'Warmer colours in the evening. Set it up under Eye Comfort.'}));
    return setup?[setup].concat(disableAll(rows,!svc.configured)):rows;
  }
  function scheduleRows(){
    const method=get('FADE_METHOD','duration'),solar=method==='solar',sensor=method==='ambient'||method==='tv-sensor';
    const sunset=get('DIM_MODE','fixed')==='sunset',sunrise=get('UP_MODE','fixed')==='sunrise';
    const rows=[choice('FADE_METHOD','Follow',[['duration','Clock'],['solar','The sun'],['ambient','Room light sensor'],['tv-sensor','TV light sensor']],'duration',{set:v=>setNeedingSun('FADE_METHOD',v,v==='solar'),
      hint:()=>({duration:'Fades at set times.',solar:'Follows the sun: no fixed times.',ambient:'Follows a light sensor in Home Assistant or a webhook. Uses the times below until it has a reading.',
        'tv-sensor':'Follows the TV\'s own light sensor, if it has one (check under TV service).'})[get('FADE_METHOD','duration')]})];
    if(!solar){
      rows.push(group('Evening'));
      rows.push(choice('DIM_MODE','Dimming starts',[['fixed','At a set time'],['sunset','Around sunset']],'fixed',{set:v=>setNeedingSun('DIM_MODE',v,v==='sunset')}));
      rows.push(sunset?number('SUNSET_OFFSET','When',-180,180,-20,n=>relText(n,'sunset'),{step:5,fast:15}):clock('DIM_START','Time','21:00'));
      rows.push(number('DIM_DURATION','Fade length',0,720,60,minutesText,{step:5,fast:15}));
      rows.push(group('Morning'));
      rows.push(choice('UP_MODE','Brightening starts',[['fixed','At a set time'],['sunrise','Around sunrise']],'fixed',{set:v=>setNeedingSun('UP_MODE',v,v==='sunrise')}));
      rows.push(sunrise?number('SUNRISE_OFFSET','When',-180,180,0,n=>relText(n,'sunrise'),{step:5,fast:15}):clock('UNDIM_START','Time','06:30'));
      rows.push(number('UNDIM_DURATION','Fade length',0,720,45,minutesText,{step:5,fast:15}));
    }
    rows.push(group('Fade'));
    rows.push(choice('FADE_CURVE','Curve',CURVES,'smooth',{hint:'How the brightness changes during a fade. The chart shows it.'}));
    if(sensor){
      rows.push(group('Room light'));
      rows.push(numberChoice('AMBIENT_LUX_MIN','Night level at',[0,1,2,5,10,20,30,50,100],5,' lx or less',{hint:'Darker rooms get the night brightness.'}));
      rows.push(numberChoice('AMBIENT_LUX_MAX','Day level at',[50,100,200,300,500,750,1000,2000,5000],500,' lx or more',{hint:'Brighter rooms get the day brightness.'}));
      rows.push(number('AMBIENT_BRIGHTNESS_OFFSET','Adjust',-30,30,0,n=>(n>0?'+':'')+n+'%',{hint:'Shifts the screen and LED levels up or down.'}));
      rows.push(numberChoice('LUX_STABILITY','Ignore changes under',[0,2,5,10,20,50,100],10,' lx',{hint:'Stops small light changes from moving the brightness.'}));
    }
    rows.push(group('Location'));
    rows.push(action('location','Find location',hasLocation()?Number(get('SUNSET_LAT','0')).toFixed(2)+', '+Number(get('SUNSET_LON','0')).toFixed(2):'Not set',detectLocation,
      {hint:'OK looks it up from your internet address (ipapi.co). With a VPN it can be off: type it below.'}));
    rows.push(text('SUNSET_LAT','Latitude','',v=>coordinate(v,89),{clean:v=>Number(v).toFixed(4),empty:'Not set',placeholder:'52.37',hint:'Degrees, south is negative.'}));
    rows.push(text('SUNSET_LON','Longitude','',v=>coordinate(v,180),{clean:v=>Number(v).toFixed(4),empty:'Not set',placeholder:'4.90',hint:'Degrees, west is negative.'}));
    return rows;
  }
  function brightnessRows(){
    const night=num('MIN_BRIGHTNESS',18),day=num('MAX_BRIGHTNESS',80),custom=get('MOVIE_BRIGHTNESS_ENABLED','0')==='1';
    const rows=[number('MIN_BRIGHTNESS','Night',0,Math.min(70,day),18,null,{hint:'Backlight at night. Changes the backlight only, not contrast.'}),
      number('MAX_BRIGHTNESS','Day',Math.max(1,night),100,80,null,{hint:'Backlight during the day.'}),
      group('Movie Mode'),
      choice('MOVIE_BRIGHTNESS_ENABLED','Brightness',[['0','Same as day'],['1','Own level']],'0')];
    if(custom)rows.push(number('MOVIE_BRIGHTNESS','Level',0,100,80));
    rows.push(group('Picture changes'));
    rows.push(toggle('PROFILE_PROTECTION_ENABLED','Reapply after changes',{sub:svc.profile,hint:'Sets the brightness again when the input, app or picture mode changes.'}));
    return rows;
  }
  function eyeRows(){
    const mode=get('HA_EYE_COMFORT_OVERRIDE','dynamic'),custom=get('EYE_TIMING','linked')==='custom';
    const rows=[choice('HA_EYE_COMFORT_OVERRIDE','Turns on',[['dynamic','When the room is dark'],['time','On a schedule'],['on','Always'],['off','Never']],'dynamic',
      {hint:()=>get('HA_EYE_COMFORT_OVERRIDE','dynamic')==='dynamic'?'Uses a light sensor, and the times below without one.':''})];
    if(mode==='dynamic')rows.push(numberChoice('EYE_LUX_THRESHOLD','Dark means',[5,10,20,30,50,75,100,150,200,300,500],50,' lx or less'));
    if(mode==='dynamic'||mode==='time'){
      rows.push(group('Times'));
      rows.push(choice('EYE_TIMING','Follow',[['linked','The dimming schedule'],['custom','Own times']],'linked'));
      if(custom){rows.push(clock('EYE_START','Starts','21:30'));rows.push(clock('EYE_END','Ends','06:30'));}
      else{
        rows.push(number('EYE_START_OFFSET','Starts',-720,720,15,n=>relText(n,'dimming'),{step:5,fast:15}));
        rows.push(number('EYE_END_OFFSET','Ends',-720,720,0,n=>relText(n,'brightening'),{step:5,fast:15}));
      }
    }
    return [toggle('EYE_ENABLED','Eye Comfort',{hint:'Warmer colours in the evening. Movie Mode turns it off.'})].concat(disableAll(rows,get('EYE_ENABLED','0')!=='1'));
  }
  function ledRows(){
    const night=num('HYPERHDR_MIN_BRIGHTNESS',12),day=num('HYPERHDR_MAX_BRIGHTNESS',60),ids=get('HYPERHDR_INSTANCE_IDS','all');
    const instances=[['all','All']].concat(ui.hdrIds.map(id=>[id,'Only '+id]));if(!instances.some(o=>o[0]===ids))instances.push([ids,ids.split(',').join(', ')]);
    const rows=[number('HYPERHDR_MIN_BRIGHTNESS','Night',0,Math.min(90,day),12),
      number('HYPERHDR_MAX_BRIGHTNESS','Day and Movie Mode',Math.max(1,night),100,60),
      toggle('HYPERHDR_DARK_CURVE','Dimmer in dark rooms',{hint:'With a light sensor, the LEDs dim faster than the screen.'}),
      group('Connection'),
      choice('HYPERHDR_INSTANCE_IDS','Instances',instances,'all',{hint:'Test the connection to list them.'}),
      action('hdrTest','Test connection',ui.hdrTest||'Test',testHyperHDR),
      text('HYPERHDR_HOST','Server','127.0.0.1',hostCheck,{placeholder:'127.0.0.1',hint:'127.0.0.1 when HyperHDR runs on this TV.'}),
      text('HYPERHDR_PORT','Port','auto',v=>v==='auto'||(/^\d{1,5}$/.test(v)&&+v>=1&&+v<=65535)?'':'Enter auto or 1 to 65535.',{placeholder:'auto',hint:'auto finds it.'}),
      text('HYPERHDR_TOKEN','Token','',v=>/^[A-Za-z0-9._-]{1,256}$/.test(v)?'':'Letters, digits, dots, dashes and underscores only.',{secret:true,placeholder:'Empty keeps the saved token',hint:'Only if HyperHDR asks for one.'})];
    return [toggle('HYPERHDR_ENABLED','Control LEDs',{hint:'Fades HyperHDR (v22 or newer) with the screen.'})].concat(disableAll(rows,get('HYPERHDR_ENABLED','0')!=='1'));
  }
  function connectionRows(){
    const port=get('HA_API_PORT','8765'),host=svc.ip,base=host?'http://'+host+':'+port:'';
    const token=get('WEBHOOK_TOKEN',''),hook=base&&/^[a-fA-F0-9]{8}$/.test(token)?base+'/cgi-bin/pc-'+token:'';
    const haOn=get('HA_API_ENABLED','0')==='1',hooksOn=get('WEBHOOK_ENABLED','0')==='1';
    const rows=[toggle('HA_API_ENABLED','Home Assistant',{sub:haOn?(svc.paired?'Paired':svc.httpd?'Waiting for Home Assistant':'Starting…'):'',hint:'Home Assistant finds the TV and adds it. The first one to connect is paired.'})];
    if(haOn&&svc.paired)rows.push(action('forget','Forget Home Assistant',ui.confirm==='forget'?'Press OK again':'Forget',forgetHomeAssistant,{hint:'Lets another Home Assistant pair.'}));
    rows.push(toggle('WEBHOOK_ENABLED','Webhooks',{sub:hooksOn&&hook?hook:'',hint:'Add ?movie=on, ?movie=off, ?movie=toggle or ?ambient_lux=120. Keep the link private.'}));
    if(hooksOn)rows.push(action('rotate','New webhook link',ui.confirm==='rotate'?'Press OK again':'Replace',rotateWebhook,{hint:'The old link stops working.'}));
    rows.push(group('Network'));
    rows.push(numberChoice('HA_API_PORT','Port',[8765,8766,8767,8080,8888],8765,'',{hint:'Change only if another app on the TV uses this port.'}));
    rows.push(action('haCheck','Check connection',ui.haCheck||'Check',testHaEndpoint,{hint:()=>ui.haLog?'Last lines of the server log:':''}));
    return rows;
  }
  function serviceRows(){
    const state=!svc.reachable?'Not reachable':!svc.installed?'Not set up':svc.outdated?'Update ready':svc.running?'Running':'Stopped';
    const rows=[action('service','Service',state,()=>installService(),{warn:!svc.reachable||!svc.installed||svc.outdated,hint:'OK sets it up again. Your settings are kept.'})];
    if(svc.installed)rows.push(action('remove','Start with the TV',ui.confirm==='remove'?'Press OK again to stop':'On',removeAutostart,{hint:'OK stops it starting with the TV. Your settings are kept.'}));
    rows.push(action('sensor','TV light sensor',ui.sensor||'Check',checkTvSensor,{hint:'Some LG TVs measure room light. Without one, the clock is used.'}));
    rows.push(action('refresh','Status',svc.reachable?'Refresh':'Try again',()=>refresh({recover:true})));
    rows.push(info('version','Version','App '+(svc.appVersion||'?')+(svc.serviceVersion&&svc.serviceVersion!==svc.appVersion?' · service '+svc.serviceVersion:'')));
    return rows;
  }

  // ---- Rendering -----------------------------------------------------------------------------
  let currentRows=[];
  const menu=$('menu'),pane=$('pane');
  function section(){return SECTIONS.filter(s=>s.id===ui.section)[0]||SECTIONS[0];}
  const ICONS={"quick": "<path d=\"M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0\"/><circle cx=\"16\" cy=\"6\" r=\"2\"/><circle cx=\"10\" cy=\"12\" r=\"2\"/><circle cx=\"18\" cy=\"18\" r=\"2\"/>", "schedule": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 7v5l3 2\"/>", "brightness": "<circle cx=\"12\" cy=\"12\" r=\"4\"/><path d=\"M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4\"/>", "eye": "<path d=\"M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>", "leds": "<rect x=\"2\" y=\"9\" width=\"20\" height=\"6\" rx=\"2\"/><path d=\"M7 12h0M12 12h0M17 12h0M7 5v1M12 4v2M17 5v1M7 18v1M12 18v2M17 18v1\"/>", "connections": "<path d=\"M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1\"/><path d=\"M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1\"/>", "service": "<rect x=\"3\" y=\"4\" width=\"18\" height=\"12\" rx=\"2\"/><path d=\"M8 20h8M12 16v4\"/>"};
  function renderMenu(){
    menu.textContent='';
    SECTIONS.forEach(s=>{const b=document.createElement('button');b.innerHTML='<svg class="menu-icon" viewBox="0 0 24 24" aria-hidden="true">'+(ICONS[s.id]||'')+'</svg>';b.appendChild(document.createTextNode(s.title));b.dataset.section=s.id;b.className=s.id===ui.section?'current':'';
      b.addEventListener('click',()=>{select(s.id);b.focus();});b.addEventListener('mousemove',()=>{if(document.activeElement!==b)b.focus();});
      b.addEventListener('focus',()=>{if(ui.section!==s.id)select(s.id);setHelp('');});menu.appendChild(b);});
  }
  function select(id){ui.section=id;ui.confirm='';pane.scrollTop=0;Array.prototype.forEach.call(menu.children,b=>b.className=b.dataset.section===id?'current':'');render();}
  function valueText(row){
    if(row.type==='toggle')return row.get()?'On':'Off';
    if(row.type==='choice'){const v=row.get(),o=row.options.filter(x=>x[0]===v)[0];return o?o[1]:v;}
    if(row.type==='number')return row.format(row.get());
    if(row.type==='time')return row.get();
    if(row.type==='text')return row.secret?(row.get()?'Set':'Not set'):(row.get()||row.empty||'');
    return typeof row.value==='function'?row.value():row.value;
  }
  function atEnd(row,dir){
    if(row.type==='number'){const v=row.get();return dir<0?v<=row.min:v>=row.max;}
    if(row.type==='choice'){const i=row.options.map(o=>o[0]).indexOf(row.get());return dir<0?i<=0:i>=row.options.length-1;}
    if(row.type==='toggle')return dir<0?!row.get():row.get();
    return false;
  }
  function adjustable(row){return row&&!row.disabled&&(row.type==='toggle'||row.type==='choice'||row.type==='number'||row.type==='time');}
  function focusable(row){return row.type!=='group'&&row.type!=='info'&&!row.disabled;}
  function render(){
    // Don't rebuild under someone typing; finishing the edit renders.
    if(ui.editing)return;
    const active=document.activeElement,focusId=active&&active.dataset&&active.dataset.row;
    const keepIndex=focusId?currentRows.filter(focusable).map(r=>r.id).indexOf(focusId):-1;
    currentRows=section().rows();
    const frag=document.createDocumentFragment();const h=document.createElement('h2');h.textContent=section().title;frag.appendChild(h);
    currentRows.forEach(row=>{
      if(row.type==='group'){const g=document.createElement('div');g.className='group';g.textContent=row.label;frag.appendChild(g);return;}
      const el=document.createElement('div');el.className='row '+row.type+(row.disabled?' disabled':'')+(row.warn?' warn':'');el.dataset.row=row.id;
      if(focusable(row))el.tabIndex=-1;
      const label=document.createElement('span');label.className='label';label.textContent=row.label;
      const sub=typeof row.sub==='function'?row.sub():row.sub;if(sub){const s=document.createElement('span');s.className='sub';s.textContent=sub;label.appendChild(s);}
      const value=document.createElement('span');value.className='value';
      const text=document.createElement('span');text.textContent=valueText(row);if(row.type==='toggle'&&row.get())text.className='on';
      if(adjustable(row)){
        const left=document.createElement('span'),right=document.createElement('span');left.textContent='‹';right.textContent='›';
        left.className='arrow'+(atEnd(row,-1)?' end':'');right.className='arrow'+(atEnd(row,1)?' end':'');
        left.addEventListener('click',e=>{e.stopPropagation();adjust(row,-1,false);});right.addEventListener('click',e=>{e.stopPropagation();adjust(row,1,false);});
        value.appendChild(left);value.appendChild(text);value.appendChild(right);
      }else{text.className=(text.className+' plain').trim();value.appendChild(text);}
      el.appendChild(label);el.appendChild(value);
      if(focusable(row)){
        el.addEventListener('click',()=>{el.focus();press(row);});
        el.addEventListener('mousemove',()=>{if(document.activeElement!==el)el.focus({preventScroll:true});});
        el.addEventListener('focus',()=>{showHelp(row);reveal(el);});
      }
      frag.appendChild(el);
    });
    pane.textContent='';pane.appendChild(frag);
    if(focusId&&pane.contains(active)===false&&menu.contains(active)===false){
      const rows=rowElements();const same=pane.querySelector('[data-row="'+focusId+'"]');
      const target=same&&same.tabIndex===-1?same:rows[Math.max(0,Math.min(keepIndex,rows.length-1))];
      if(target)target.focus({preventScroll:true});else focusMenu();
    }
    updateSide();
  }
  function rowElements(){return Array.prototype.slice.call(pane.querySelectorAll('.row[tabindex]'));}
  function rowFor(el){const id=el&&el.dataset&&el.dataset.row;return currentRows.filter(r=>r.id===id)[0];}
  function reveal(el){const top=el.offsetTop,bottom=top+el.offsetHeight,margin=90;
    if(top-margin<pane.scrollTop)pane.scrollTop=Math.max(0,top-margin);else if(bottom+margin>pane.scrollTop+pane.clientHeight)pane.scrollTop=bottom+margin-pane.clientHeight;}
  function setHelp(text,log){const h=$('help');h.textContent=text||'';if(log){const pre=document.createElement('pre');pre.textContent=log;h.appendChild(pre);}}
  function showHelp(row){const hint=typeof row.hint==='function'?row.hint():row.hint;setHelp(hint,row.id==='haCheck'?ui.haLog:'');}

  // ---- Changing values -----------------------------------------------------------------------
  function adjust(row,dir,fast){
    if(!adjustable(row))return;
    if(row.type==='toggle'){row.set(dir>0);return;}
    if(row.type==='choice'){const values=row.options.map(o=>o[0]);let i=values.indexOf(row.get());i=Math.max(0,Math.min(values.length-1,(i<0?0:i)+dir));row.set(values[i]);return;}
    if(row.type==='number'){const step=fast?row.fast:row.step;let v=row.get()+dir*step;if(step>1)v=Math.round(v/step)*step;row.set(Math.max(row.min,Math.min(row.max,v)));return;}
    if(row.type==='time'){const step=fast?15:5;let m=clockMinutes(row.get())+dir*step;m=Math.round(m/step)*step;row.set(clockText(m));}
  }
  function press(row){
    if(!row||row.disabled)return;
    if(row.type==='toggle')row.set(!row.get());
    else if(row.type==='choice'){const values=row.options.map(o=>o[0]);const i=values.indexOf(row.get());row.set(values[(i+1)%values.length]);}
    else if(row.type==='action'&&!ui.busy)row.run();
    else if(row.type==='text')editText(row);
  }
  function editText(row){
    const el=pane.querySelector('[data-row="'+row.id+'"]');if(!el)return;
    const value=el.querySelector('.value'),input=document.createElement('input');
    input.className='edit';input.value=row.secret?'':row.get();input.placeholder=row.placeholder||'';input.spellcheck=false;input.autocomplete='off';
    value.textContent='';value.appendChild(input);ui.editing=true;input.focus();input.select();
    let done=false;const finish=save=>{
      if(done)return;const v=input.value.trim();
      if(save&&!(row.secret&&v==='')){const why=row.check(v);if(why){toast(why,'error');return;}}
      done=true;ui.editing=false;if(save&&!(row.secret&&v===''))row.set(row.clean?row.clean(v):v);render();const again=pane.querySelector('[data-row="'+row.id+'"]');if(again)again.focus({preventScroll:true});
    };
    input.addEventListener('keydown',e=>{if(e.keyCode===13){finish(true);e.preventDefault();}else if(e.keyCode===461||e.keyCode===27){finish(false);e.preventDefault();}e.stopPropagation();});
    input.addEventListener('blur',()=>finish(false));input.addEventListener('click',e=>e.stopPropagation());
  }

  // ---- Remote navigation ---------------------------------------------------------------------
  function focusMenu(){const b=menu.querySelector('[data-section="'+ui.section+'"]');if(b)b.focus();}
  function enterPane(){const rows=rowElements();if(rows.length)rows[0].focus();}
  document.addEventListener('keydown',e=>{
    if(document.activeElement&&document.activeElement.tagName==='INPUT')return;
    const k=e.keyCode,inMenu=menu.contains(document.activeElement),inPane=pane.contains(document.activeElement);
    if(k===461||k===27||k===8){if(inPane){focusMenu();e.preventDefault();}return;}
    if(!inMenu&&!inPane){if(k>=37&&k<=40||k===13){focusMenu();e.preventDefault();}return;}
    if(inMenu){
      const buttons=Array.prototype.slice.call(menu.children),i=buttons.indexOf(document.activeElement);
      if(k===38&&i>0)buttons[i-1].focus();else if(k===40&&i<buttons.length-1)buttons[i+1].focus();else if(k===39||k===13)enterPane();else return;
      e.preventDefault();return;
    }
    const rows=rowElements(),i=rows.indexOf(document.activeElement),row=rowFor(document.activeElement);
    if(k===38){if(i>0)rows[i-1].focus();else pane.scrollTop=0;}
    else if(k===40){if(i<rows.length-1)rows[i+1].focus();}
    else if(k===37){if(adjustable(row))adjust(row,-1,e.repeat);else focusMenu();}
    else if(k===39){if(adjustable(row))adjust(row,1,e.repeat);}
    else if(k===13){if(!e.repeat)press(row);}
    else return;
    e.preventDefault();
  });
  pane.addEventListener('wheel',e=>{pane.scrollTop+=e.deltaY;e.preventDefault();},{passive:false});

  // ---- Saving: only the keys changed here, so edits made elsewhere at the same time stay -----
  const RESTART_KEYS=['ENABLED','PROFILE_PROTECTION_ENABLED','HA_API_ENABLED','HA_API_PORT','WEBHOOK_ENABLED','HYPERHDR_ENABLED'];
  let saveTimer=0,saving=false;
  function queueSave(){window.clearTimeout(saveTimer);saveTimer=window.setTimeout(flush,800);}
  function toBase64(text){return btoa(unescape(encodeURIComponent(text)));}
  function configWriteCommand(encoded){
    // New values first, then every other saved line, so keys this app doesn't touch are kept.
    return 'new='+ROOT+'/config.env.new; printf %s '+encoded+' | base64 -d > "$new" || exit 1; '+
      'if [ -r '+ROOT+'/config.env ]; then while IFS= read -r line || [ -n "$line" ]; do key=${line%%=*}; case "$key" in ""|*[!A-Z0-9_]*) continue;; esac; if ! grep -q "^${key}=" "$new"; then printf "%s\\n" "$line" >> "$new"; fi; done < '+ROOT+'/config.env; fi; '+
      'chmod 600 "$new" && mv "$new" '+ROOT+'/config.env';
  }
  async function flush(){
    if(saving){queueSave();return;}
    const keys=Object.keys(pending);if(!keys.length)return;
    const patch={};keys.forEach(k=>{patch[k]=pending[k];delete pending[k];});
    if(keys.some(k=>!/^[A-Z_]+$/.test(k)||!/^[a-zA-Z0-9:._,-]*$/.test(patch[k]))){toast('That value can\'t be saved.','error');return;}
    saving=true;
    try{
      const restart=keys.some(k=>RESTART_KEYS.indexOf(k)>=0);
      await lunaExec(configWriteCommand(toBase64(keys.map(k=>k+'='+patch[k]).join('\n')+'\n'))+' && '+(restart?ROOT+'/start.sh':ROOT+'/apply-queue.sh'),25000);
      flashSaved();if(restart)window.setTimeout(()=>refresh(),1500);
    }catch(e){keys.forEach(k=>{if(!(k in pending))pending[k]=patch[k];});toast('Not saved yet: the TV didn\'t answer. It retries on its own.','error');window.setTimeout(()=>refresh(),300);}
    finally{saving=false;}
  }
  async function flushNow(){window.clearTimeout(saveTimer);await flush();}
  let savedTimer=0;
  function flashSaved(){const s=$('saved');s.hidden=false;window.clearTimeout(savedTimer);savedTimer=window.setTimeout(()=>s.hidden=true,1800);}

  // ---- Status --------------------------------------------------------------------------------
  const FILES='daemon.sh apply-queue.sh start.sh ha-server.sh panelcomfort-httpd.js ssdp-broadcast.sh hyperhdr.sh hyperhdr-retry.sh picture-watch.sh panelcomfort.cgi panelcomfort-ha.cgi panelcomfort-discovery.cgi panelcomfort-health.cgi install-root.sh remove-root.sh update-root.sh';
  const STATUS_COMMAND='echo PC_STATUS_OK=1; echo APP_VERSION=$(sed -n \'s/^[[:space:]]*"version":[[:space:]]*"\\([0-9.]*\\)".*/\\1/p\' '+APP_DIR+'/appinfo.json | head -n 1); '+
    'echo ROOT_SCRIPT_VERSION=$(cat '+ROOT+'/service-version 2>/dev/null || echo missing); ok=1; for f in '+FILES+'; do [ -x '+ROOT+'/$f ] || ok=0; done; [ -r '+ROOT+'/default.env ] || ok=0; echo ROOT_SCRIPTS_OK=$ok; '+
    'if [ -f '+ROOT+'/config.env ]; then echo CONFIG_PRESENT=1; cat '+ROOT+'/config.env; fi; [ -f '+HOOK+' ] && echo BOOT_INSTALLED=1 || echo BOOT_INSTALLED=0; '+
    '[ -s '+ROOT+'/ha-token ] && echo HA_PAIRED=1 || echo HA_PAIRED=0; [ -f '+ROOT+'/override.flag ] && echo OVERRIDE_ACTIVE=1 || echo OVERRIDE_ACTIVE=0; '+
    'if [ -f '+ROOT+'/pid ] && kill -0 "$(cat '+ROOT+'/pid)" 2>/dev/null; then echo RUNNING=1; else echo RUNNING=0; fi; '+
    '[ -r '+ROOT+'/profile-status ] && printf "PROFILE_CONTEXT=%s\\n" "$(cat '+ROOT+'/profile-status)"; '+
    'if [ -x '+ROOT+'/ha-server.sh ]; then sh '+ROOT+'/ha-server.sh status; else echo HTTPD_RUNNING=0; fi; echo CURRENT_TIME=$(date +%H:%M); '+
    'if command -v timeout >/dev/null 2>&1; then set -- $(timeout 5 sh '+ROOT+'/daemon.sh --calculate 2>/dev/null || echo "0 off unavailable 0"); else set -- $(sh '+ROOT+'/daemon.sh --calculate 2>/dev/null || echo "0 off unavailable 0"); fi; '+
    'echo CURRENT_BACKLIGHT=$1; echo CURRENT_EYE=$2; echo CURRENT_PHASE=$3';
  const STATUS_KEYS=/^(PC_STATUS_OK|APP_VERSION|ROOT_SCRIPT_VERSION|ROOT_SCRIPTS_OK|CONFIG_PRESENT|BOOT_INSTALLED|HA_PAIRED|OVERRIDE_ACTIVE|RUNNING|PROFILE_CONTEXT|HTTPD_RUNNING|HA_API_RUNNING|SSDP_RUNNING|TV_LAN_IP|CURRENT_[A-Z]+|ERROR)$/;
  function applyStatus(out){
    const v=keyValues(out);
    Object.keys(v).forEach(k=>{if(!STATUS_KEYS.test(k)&&!(k in pending))cfg[k]=v[k];});
    svc.reachable=true;svc.configured=v.CONFIG_PRESENT==='1';svc.installed=v.BOOT_INSTALLED==='1';svc.running=v.RUNNING==='1';svc.override=v.OVERRIDE_ACTIVE==='1';
    svc.paired=v.HA_PAIRED==='1';svc.httpd=v.HTTPD_RUNNING==='1'||v.HA_API_RUNNING==='1';svc.ip=v.TV_LAN_IP||'';svc.appVersion=v.APP_VERSION||'';svc.serviceVersion=v.ROOT_SCRIPT_VERSION||'';
    svc.outdated=svc.installed&&(svc.serviceVersion!==svc.appVersion||v.ROOT_SCRIPTS_OK==='0');
    const profile=v.PROFILE_CONTEXT||'';svc.profile=profile.indexOf('Profile context unavailable')===0?'':profile;
    live.backlight=/^\d+$/.test(v.CURRENT_BACKLIGHT||'')?v.CURRENT_BACKLIGHT:'';live.phase=v.CURRENT_PHASE||'';live.eye=v.CURRENT_EYE||'';live.time=v.CURRENT_TIME||'';
    return v;
  }
  function needsRecovery(v){return svc.configured&&svc.installed&&!svc.outdated&&((v.ENABLED==='1'&&v.RUNNING!=='1')||v.HTTPD_RUNNING!=='1');}
  let refreshing=false;
  async function refresh(options){
    if(refreshing)return;refreshing=true;
    try{
      const read=async()=>{const out=stdout(await lunaExec(STATUS_COMMAND));if(!/PC_STATUS_OK=1/.test(out))throw new Error('no status');return applyStatus(out);};
      let v=await read();
      // Fix what can be fixed without asking: a stopped service is restarted (at most every 2 minutes).
      const now=Date.now();
      if(needsRecovery(v)&&(options&&options.recover||now-ui.lastRecovery>120000)){
        ui.lastRecovery=now;
        try{await lunaExec(ROOT+'/start.sh',25000);v=await read();if(!needsRecovery(v))toast('The service had stopped. It\'s running again.','good');}
        catch(e){toast('The service stopped and didn\'t restart. TV service → Service.','error');}
      }
      if(Object.keys(pending).length)queueSave();
    }catch(e){svc.reachable=false;svc.configured=false;}
    finally{refreshing=false;}
    updateHeader();render();
    // A service left by an older app version updates itself once per app start.
    if(svc.outdated&&!ui.autoUpdated){ui.autoUpdated=true;installService();}
    // First run: start on the Set up row, so the first OK sets everything up.
    else if(!ui.started){ui.started=true;if(svc.reachable&&!svc.installed&&ui.section==='quick'&&menu.contains(document.activeElement))enterPane();}
  }
  function updateHeader(){
    const text=!svc.reachable?'TV service not reachable':!svc.installed?'Not set up':svc.outdated?'Update ready':svc.override?'Movie Mode':svc.running?'Running':cfg.ENABLED==='0'?'Dimming off':'Stopped';
    $('statusText').textContent=text;
    $('statusDot').className='dot '+(!svc.reachable?'bad':!svc.installed||svc.outdated||(!svc.running&&cfg.ENABLED!=='0')?'warn':'ok');
  }
  window.setInterval(()=>{const d=new Date();$('clock').textContent=String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');},1000);

  // ---- Status column: now, next and a 24-hour curve ------------------------------------------
  const PHASES={'day':'Day','night':'Night','evening-fade':'Evening fade','morning-fade':'Morning fade','solar-fade':'Following the sun','ambient-response':'Following room light','movie-override':'Movie Mode','disabled':'Dimming off'};
  function eveningText(){return get('DIM_MODE','fixed')==='sunset'?relText(num('SUNSET_OFFSET',-20),'sunset').toLowerCase():get('DIM_START','21:00');}
  function morningText(){return get('UP_MODE','fixed')==='sunrise'?relText(num('SUNRISE_OFFSET',0),'sunrise').toLowerCase():get('UNDIM_START','06:30');}
  function nextText(){
    const phase=live.phase,method=get('FADE_METHOD','duration');
    if(svc.override)return 'Until you turn Movie Mode off';
    if(phase==='evening-fade')return 'Fading to <b>'+num('MIN_BRIGHTNESS',18)+'%</b>';
    if(phase==='morning-fade')return 'Brightening to <b>'+num('MAX_BRIGHTNESS',80)+'%</b>';
    if(method==='solar'||!phase||phase==='unavailable')return '';
    if(phase==='night')return 'Brightens at <b>'+esc(morningText())+'</b>';
    if(phase==='day')return 'Dims at <b>'+esc(eveningText())+'</b>';
    return '';
  }
  function updateSide(){
    $('nowLevel').textContent=(svc.reachable&&live.backlight!==''?live.backlight:'--')+'%';
    $('nowPhase').innerHTML=svc.reachable&&live.phase&&live.phase!=='unavailable'?'<b>'+esc(PHASES[live.phase]||live.phase.replace(/-/g,' '))+'</b>':'';
    $('nowEye').textContent=live.eye==='on'?'Eye Comfort on':live.eye==='off'?'Eye Comfort off':'';
    $('nowNext').innerHTML=nextText();
    drawChart();
  }
  function solarElevation(minute,lat,lon,day,tz){
    const b=2*Math.PI*(day-81)/364,eot=9.87*Math.sin(2*b)-7.53*Math.cos(b)-1.5*Math.sin(b);
    const decl=23.44*Math.sin(2*Math.PI*(284+day)/365)*Math.PI/180,hour=(((minute%1440)+eot+4*lon-tz)/4-180)*Math.PI/180,latRad=lat*Math.PI/180;
    return Math.asin(Math.max(-1,Math.min(1,Math.sin(latRad)*Math.sin(decl)+Math.cos(latRad)*Math.cos(decl)*Math.cos(hour))))*180/Math.PI;
  }
  function drawChart(){
    const method=get('FADE_METHOD','duration'),sensor=method==='ambient'||method==='tv-sensor',curve=get('FADE_CURVE','smooth');
    const low=num('MIN_BRIGHTNESS',18),high=num('MAX_BRIGHTNESS',80),now=new Date();
    const lat=Number(get('SUNSET_LAT','x')),lon=Number(get('SUNSET_LON','x')),sunOk=Number.isFinite(lat)&&Number.isFinite(lon);
    const day=Math.floor((now-new Date(now.getFullYear(),0,0))/86400000),tz=-now.getTimezoneOffset();
    const sunTime=(sign,offset)=>{if(!sunOk)return sign<0?1140:390;let best=0,prev=null;for(let m=0;m<1440;m+=5){const e=solarElevation(m,lat,lon,day,tz);if(prev!==null&&((sign<0&&prev>-0.83&&e<=-0.83)||(sign>0&&prev<-0.83&&e>=-0.83)))best=m;prev=e;}return best+offset;};
    const start=get('DIM_MODE','fixed')==='sunset'?sunTime(-1,num('SUNSET_OFFSET',-20)):clockMinutes(get('DIM_START','21:00'));
    const morning=get('UP_MODE','fixed')==='sunrise'?sunTime(1,num('SUNRISE_OFFSET',0)):clockMinutes(get('UNDIM_START','06:30'));
    const down=num('DIM_DURATION',60),up=num('UNDIM_DURATION',45);
    function at(m){
      if(method==='solar'){if(!sunOk)return low+(high-low)*(0.5-0.5*Math.cos(2*Math.PI*m/1440));const e=solarElevation(m,lat,lon,day,tz);const p=e>=4?0:e<=-8?1:(4-e)/12;return high-(high-low)*curveProgress(p,curve);}
      if(sensor){const lux=Math.pow(1001,m/1440)-1;const p=Math.max(0,Math.min(1,(Math.log(lux+1)-Math.log(6))/(Math.log(501)-Math.log(6))));return low+(high-low)*curveProgress(p,curve);}
      const sinceEvening=(m-start+1440)%1440,night=(morning-start+1440)%1440;
      if(sinceEvening<night)return down>0&&sinceEvening<down?high-(high-low)*curveProgress(sinceEvening/down,curve):low;
      const sinceMorning=(m-morning+1440)%1440;
      return up>0&&sinceMorning<up?low+(high-low)*curveProgress(sinceMorning/up,curve):high;
    }
    const pts=[];for(let i=0;i<=144;i++){const y=300-Math.max(0,Math.min(100,at(i*10)))*2.8;pts.push((i?'L':'M')+(i*1000/144).toFixed(1)+' '+y.toFixed(1));}
    const d=pts.join(' ');$('chartLine').setAttribute('d',d);$('chartArea').setAttribute('d',d+' L1000 300 L0 300 Z');
    const x=((now.getHours()*60+now.getMinutes())/1440*1000).toFixed(1);$('chartNow').setAttribute('x1',x);$('chartNow').setAttribute('x2',x);$('chartNow').style.display=sensor?'none':'';
    const ticks=sensor?['Dark','','Room light','','Bright']:['00','06','12','18','24'];
    $('chartTicks').innerHTML=ticks.map(t=>'<span>'+t+'</span>').join('');
  }

  // ---- Actions -------------------------------------------------------------------------------
  let toastTimer=0;
  function toast(text,kind){const t=$('toast');t.textContent=text;t.className='toast'+(kind?' '+kind:'');t.hidden=false;window.clearTimeout(toastTimer);toastTimer=window.setTimeout(()=>t.hidden=true,kind==='error'?7000:4000);}
  async function busy(label,work){
    if(ui.busy)return;ui.busy=true;
    try{await work();}catch(e){toast((label?label+': ':'')+e.message,'error');}
    finally{ui.busy=false;render();}
  }
  function confirmed(id){if(ui.confirm===id){ui.confirm='';return true;}ui.confirm=id;render();window.setTimeout(()=>{if(ui.confirm===id){ui.confirm='';render();}},4000);return false;}
  function installService(){const update=svc.installed;return busy(update?'Update failed':'Set-up failed',async()=>{
    toast(update?'Updating the TV service…':'Setting up the TV service…');await flushNow();
    const out=stdout(await lunaExec('sh '+APP_DIR+'/scripts/install-root.sh',45000));
    const error=(out.match(/ERROR=(.*)/)||[])[1];if(error)throw new Error(error);
    await refresh();
    if(!update&&!hasLocation()){try{await findLocation();}catch(_){}}
    toast(update?'Updated. Your settings are kept.':'Set up and running. Change anything here; it saves on its own.','good');
  });}
  function removeAutostart(){if(!confirmed('remove'))return;return busy('Couldn\'t change it',async()=>{
    await lunaExec('sh '+APP_DIR+'/scripts/remove-root.sh');await refresh();toast('PanelComfort no longer starts with the TV. Set it up again to undo.','good');
  });}
  function setMovie(on){if(on===svc.override)return;if(!svc.configured){toast('Set up the TV service first: Quick settings.','error');return;}return busy('Movie Mode',async()=>{
    const out=stdout(await lunaExec((on?': > '+ROOT+'/override.flag':'rm -f '+ROOT+'/override.flag')+'; '+ROOT+'/daemon.sh --once; echo SCREEN_EXIT=$?; sed -n "s/^HYPERHDR_APPLY_STATUS=//p" '+ROOT+'/hyperhdr-apply-status 2>/dev/null | tail -n 1 | sed "s/^/HDR=/"; exit 0',20000));
    svc.override=on;await refresh();
    if(!/SCREEN_EXIT=0/.test(out))toast('Movie Mode is '+(on?'on':'off')+', but the TV didn\'t confirm the brightness.','error');
    else if(get('HYPERHDR_ENABLED','0')==='1'&&/HDR=error/.test(out))toast('Movie Mode is '+(on?'on':'off')+'. The LEDs didn\'t answer: Ambient LEDs → Test connection.','error');
  });}
  function rotateWebhook(){if(!confirmed('rotate'))return;return busy('Couldn\'t replace the link',async()=>{
    await lunaExec('token=$(od -An -N4 -tx1 /dev/urandom | tr -d " \\n"); [ "${#token}" -eq 8 ] || exit 1; c='+ROOT+'/config.env; if grep -q "^WEBHOOK_TOKEN=" "$c"; then sed "s/^WEBHOOK_TOKEN=.*/WEBHOOK_TOKEN=$token/" "$c" > "$c.tmp" && mv "$c.tmp" "$c"; else echo "WEBHOOK_TOKEN=$token" >> "$c"; fi; chmod 600 "$c" && '+ROOT+'/start.sh');
    await refresh();toast('New webhook link made. The old one no longer works.','good');
  });}
  function forgetHomeAssistant(){if(!confirmed('forget'))return;return busy('Couldn\'t forget it',async()=>{
    await lunaExec('rm -f '+ROOT+'/ha-token');await refresh();toast('Forgotten. The next Home Assistant to connect is paired.','good');
  });}
  function detectLocation(){return busy('Location not found',async()=>{toast('Looking up the location…');const city=await findLocation();toast('Location set'+(city?': near '+city:'')+'.','good');});}
  async function findLocation(){
    const out=stdout(await lunaExec('fetch(){ if command -v curl >/dev/null 2>&1; then curl -4fsSL --max-time 10 "$1" 2>/dev/null; elif command -v wget >/dev/null 2>&1; then wget -q -T 10 -O - "$1" 2>/dev/null; fi; }; data=$(fetch https://ipapi.co/json/ || true); case "$data" in *latitude*longitude*) printf "%s" "$data"; exit 0;; esac; fetch "http://ip-api.com/json/?fields=status,lat,lon,city"',25000));
    let data=null;try{data=JSON.parse(out);}catch(_){}
    const lat=data&&Number(data.latitude!==undefined?data.latitude:data.lat),lon=data&&Number(data.longitude!==undefined?data.longitude:data.lon);
    if(!data||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>89||Math.abs(lon)>180)throw new Error('type it under Schedule → Location');
    set('SUNSET_LAT',lat.toFixed(4));set('SUNSET_LON',lon.toFixed(4));return data.city||'';
  }
  function testHyperHDR(){return busy('LED test failed',async()=>{
    ui.hdrTest='Testing…';render();await flushNow();
    const out=stdout(await lunaExec('sh '+ROOT+'/hyperhdr.sh test; exit 0',20000));
    if(!/HYPERHDR_OK=1/.test(out)){ui.hdrTest='No answer';throw new Error((out.match(/ERROR=([^\r\n]+)/)||[])[1]||'HyperHDR didn\'t answer');}
    ui.hdrIds=((out.match(/HYPERHDR_INSTANCE_IDS=([^\r\n]+)/)||[])[1]||'').split(',').filter(x=>/^\d+$/.test(x));
    ui.hdrTest='Connected'+(ui.hdrIds.length?' · '+ui.hdrIds.length+' instance'+(ui.hdrIds.length===1?'':'s'):'');
  });}
  function checkTvSensor(){return busy('Sensor check failed',async()=>{
    ui.sensor='Checking…';render();
    const out=stdout(await lunaExec('t=""; command -v timeout >/dev/null 2>&1 && t="timeout 3"; $t luna-send -i -f "luna://com.webos.service.pqcontroller/getEyeqSensorData" \'{"subscribe":true}\' 2>/dev/null | tail -n 40; true',15000));
    ui.sensor=/"(visible)?[lL]uminance"\s*:\s*\d+/.test(out)?'Available':'Not on this TV';
  });}
  function testHaEndpoint(){return busy('Check failed',async()=>{
    ui.haCheck='Checking…';ui.haLog='';render();
    const port=get('HA_API_PORT','8765');
    const out=stdout(await lunaExec('sh '+ROOT+'/ha-server.sh status; if command -v curl >/dev/null 2>&1; then curl -s --max-time 3 -o /dev/null -w "HEALTH=%{http_code}\\n" http://127.0.0.1:'+port+'/cgi-bin/panelcomfort-health.cgi; else wget -q -T 3 -O /dev/null http://127.0.0.1:'+port+'/cgi-bin/panelcomfort-health.cgi && echo HEALTH=200 || echo HEALTH=000; fi; echo ---LOG---; tail -n 6 '+ROOT+'/httpd.log 2>/dev/null; true'));
    const ok=/HTTPD_RUNNING=1/.test(out)&&/HEALTH=200/.test(out);
    ui.haCheck=ok?'Working':'Not answering';ui.haLog=ok?'':(out.split('---LOG---')[1]||'').trim();
  });}

  // ---- Start ---------------------------------------------------------------------------------
  window.addEventListener('error',e=>toast('Something went wrong: '+e.message,'error'));
  renderMenu();render();focusMenu();
  refresh({recover:true});
  window.setInterval(()=>{if(!document.hidden&&!ui.busy&&!saving)refresh();},60000);
  // Closing or leaving the app writes unsaved edits at once.
  document.addEventListener('visibilitychange',()=>{if(document.hidden)flushNow();else refresh({recover:true});});
  window.addEventListener('pagehide',()=>flushNow());
  document.addEventListener('webOSRelaunch',()=>refresh({recover:true}));
})();

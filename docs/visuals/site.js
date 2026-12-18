const canvas = document.querySelector('.sculpture');
const context = canvas.getContext('2d');

// Sweep a sphere along the knot. The nearest surface at each pixel determines
// both the overlap and the normal used to reflect the studio lights.
function drawKnot() {
  const size = canvas.width;
  const depth = new Float32Array(size * size);
  const radius = 77;
  for (let i = 0; i < 1100; i++) {
    const a = i * Math.PI * 2 / 1100;
    const distance = 238 + 104 * Math.cos(3 * a);
    const cx = 475 + distance * Math.cos(2 * a - .32);
    const cy = 520 + distance * Math.sin(2 * a - .32);
    const cz = 245 + 128 * Math.sin(3 * a);
    for (let y = Math.ceil(cy - radius); y <= cy + radius; y++) {
      const span = radius ** 2 - (y - cy) ** 2;
      const half = Math.sqrt(span);
      for (let x = Math.ceil(cx - half); x <= cx + half; x++) {
        const index = y * size + x;
        const z = cz + Math.sqrt(span - (x - cx) ** 2);
        if (z > depth[index]) depth[index] = z;
      }
    }
  }
  const pixels = context.createImageData(size, size);
  for (let i = 0; i < depth.length; i++) {
    if (!depth[i]) continue;
    const dx = (depth[i - 2] - depth[i + 2]) / 4;
    const dy = (depth[i - 2 * size] - depth[i + 2 * size]) / 4;
    const nz = 1 / Math.sqrt(1 + dx * dx + dy * dy);
    const reflection = 2 * nz * nz * (.42 * dx + .83 * dy + .34) - .34;
    const highlight = Math.exp(-(((reflection + .48) / .32) ** 2));
    const strip = Math.exp(-(((reflection - .55) / .14) ** 2));
    const rim = Math.pow(1 - nz, 2);
    const light = (35 + 210 * highlight + 162 * strip + 140 * rim) * (.49 + depth[i] / 720);
    pixels.data.set([light * .94, light, light * 1.07 + 5, 255], i * 4);
  }
  context.putImageData(pixels, 0, 0);
}
drawKnot();

const reveal = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    entry.target.classList.add('enter');
    reveal.unobserve(entry.target);
  }
}, {threshold: .12});
document.querySelectorAll('#install li, #club .card').forEach(card => {
  const index = Array.from(card.parentElement.children).indexOf(card);
  card.style.setProperty('--delay', (index % 3) * 165 + 'ms');
  reveal.observe(card);
});
const device = document.querySelector('.v7-device');
const viewport = device.querySelector('.v7-viewport');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const clock = device.querySelector('.v7-clock');
const formatTime = new Intl.DateTimeFormat('ru-RU', {hour:'2-digit', minute:'2-digit'});
function updateClock() {
  clock.textContent = formatTime.format(new Date());
  setTimeout(updateClock, 60000 - Date.now() % 60000);
}
updateClock();

const feed = device.querySelector('.v7-feed');
const dateLabel = feed.querySelector('.v7-date');
const originals = [...feed.querySelectorAll('.v7-arrival')];
const ru = document.documentElement.lang.startsWith('ru');
function bindCalendar(root) {
    root.querySelectorAll('[data-tab]').forEach(button => {
      button.onclick = () => {
        root.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
        root.querySelectorAll('[data-pane]').forEach(p=>p.toggleAttribute('data-off',p.dataset.pane!==button.dataset.tab));
      };
    });
}

let next = 0, timer, visible = false;
const panel = device.querySelector('.demo-preview');
const triggers = [...device.querySelectorAll('[data-preview]')];
const draft = device.querySelector('.v7-field textarea');
const hint = draft.placeholder;
const ghost = document.createElement('span');
ghost.className = 'draft-preview';
ghost.setAttribute('aria-hidden','true');
ghost.hidden=true;
draft.after(ghost);
let draftFrame=0, draftHeight=0, draftTarget=0;
function resizeComposer(target,follow){
  if(target===draftTarget && !reduced.matches) return;
  cancelAnimationFrame(draftFrame);
  draftTarget=target;
  const from=draftHeight, started=performance.now();
  function draw(now){
    const t=reduced.matches?1:Math.max(0,Math.min(1,(now-started)/250));
    draftHeight=from+(target-from)*t*t*(3-2*t);
    device.style.setProperty('--extra',draftHeight+'px');
    if(follow) viewport.scrollTop=viewport.scrollHeight;
    if(t<1) draftFrame=requestAnimationFrame(draw);
  }
  draw(started);
}
function fitDraft(){
  const atBottom=viewport.scrollHeight-viewport.clientHeight-viewport.scrollTop<3;
  const field=draft.parentElement;
  field.classList.toggle('is-preview',!ghost.hidden);
  const source=ghost.hidden?draft:ghost;
  const line=parseFloat(getComputedStyle(source).lineHeight);
  if(ghost.hidden) draft.style.height='0px';
  const lines=Math.max(1,Math.min(4,Math.round(source.scrollHeight/line)));
  draft.style.height=lines*line+'px';
  resizeComposer((lines-1)*line,atBottom);
}
draft.addEventListener('beforeinput',event=>{
  if(!draft.value.trim() && ['insertLineBreak','insertParagraph'].includes(event.inputType)) event.preventDefault();
});
draft.addEventListener('input',()=>{
  if(!draft.value.trim() && draft.value.includes('\n')) draft.value='';
  fitDraft();
});
new ResizeObserver(fitDraft).observe(device);
let draftTimer;
function stopDraft() {
  clearTimeout(draftTimer);
  ghost.hidden = true;
  ghost.textContent = '';
  draft.placeholder = hint;
  fitDraft();
}
function previewDraft(delay) {
  const card=originals[next]?.querySelector('.sent:not(.with-file)');
  if (!card || card.querySelector('b') || draft.value) return;
  const text=card.firstChild.textContent;
  const interval=Math.min(50,delay*.65/text.length);
  let n=0;
  function type() {
    draft.placeholder = '';
    ghost.hidden = false;
    ghost.textContent = text.slice(0,++n);
    fitDraft();
    if(n<text.length) draftTimer=setTimeout(type,interval);
  }
  draftTimer=setTimeout(type,delay*.23);
}
draft.parentElement.onclick=()=>{
  if(!ghost.hidden) stopDraft();
  draft.focus();
};
draft.addEventListener('focus',()=>{
  clearTimeout(timer);
  stopDraft();
  setTyping(false);
  if(!panel.hidden) showPreview(null);
});
draft.addEventListener('blur',()=>schedule(1800));
let savedScroll = 0;
const panelHome = panel.parentNode;
let previewFrame;
function showPreview(active) {
  cancelAnimationFrame(previewFrame);
  if (active && panel.hidden) savedScroll=viewport.scrollTop;
  stopDraft();
  clearTimeout(timer);
  setTyping(false);
  const from=panel.offsetHeight;
  const opacity=panel.hidden?0:Number(getComputedStyle(panel).opacity);
  const initialScroll=viewport.scrollTop;
  triggers.forEach(button=>button.setAttribute('aria-expanded',String(button===active)));
  if(active){
    panel.hidden=false;
    panel.querySelectorAll('section').forEach(section=>section.hidden=section.id!==active.dataset.preview);
    feed.append(panel);
  }
  const to=active?panel.querySelector('section:not([hidden])').offsetHeight:0;
  const start=performance.now();
  function draw(now){
    const t=reduced.matches?1:Math.max(0,Math.min(1,(now-start)/320));
    const k=t*t*(3-2*t);
    const height=from+(to-from)*k;
    panel.style.height=height+'px';
    panel.style.marginTop=10*Math.min(1,height/Math.max(from,to,1))+'px';
    panel.style.opacity=opacity+((active?1:0)-opacity)*k;
    viewport.scrollTop=active?viewport.scrollHeight:initialScroll+(savedScroll-initialScroll)*k;
    if(t<1){previewFrame=requestAnimationFrame(draw);return}
    panel.hidden=!active;
    panel.style.cssText='';
    if(!active){
      panelHome.append(panel);
      viewport.scrollTop=savedScroll;
      schedule(1800);
    }
  }
  draw(start);
}
viewport.addEventListener('click',event=>{
  if(!panel.hidden && !panel.contains(event.target)) showPreview(null);
});
triggers.forEach(button => button.onclick = () => showPreview(button.getAttribute('aria-expanded') === 'true' ? null : button));
panel.addEventListener('click',event=>{
  if(event.target===panel || event.target.closest('button')) showPreview(null);
});
device.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !panel.hidden) {
    triggers.find(b => b.getAttribute('aria-expanded') === 'true')?.focus();
    showPreview(null);
  }
});

// Measure the previous bubble once, then animate the whole feed on the compositor.
function appendBubble(node, animate) {
  const anchor = thinking.isConnected ? thinking.previousElementSibling : feed.lastElementChild;
  const before = anchor.getBoundingClientRect().bottom;
  feed.getAnimations().forEach(animation => animation.cancel());
  if (node !== thinking) setTyping(false);
  feed.append(node);
  if (!animate) return;
  viewport.scrollTop = viewport.scrollHeight;
  const offset = before - anchor.getBoundingClientRect().bottom;
  const duration = 480;
  const easing = 'cubic-bezier(.22,.61,.36,1)';
  feed.animate([{transform:'translateY('+offset+'px)'},{transform:'translateY(0)'}],
    {duration, easing});
  node.animate([{opacity:0},{opacity:1}], {duration,easing});
}
const thinking = document.createElement('div');
thinking.className = 'v7-thinking';
thinking.setAttribute('role','status');
const statusLabel = device.querySelector('.v7-sub');
const idleLabel = statusLabel.textContent;
function showStatus(label) {
  const dots = document.createElement('span');
  dots.textContent = '…';
  thinking.replaceChildren(label,dots);
  dots.animate([{opacity:.35},{opacity:1},{opacity:.35}], {duration:600, easing:'ease-in-out'});
}
function setTyping(active) {
  if (!active) thinking.remove();
  statusLabel.textContent = active ? (ru ? 'печатает…' : 'typing…') : idleLabel;
  statusLabel.classList.toggle('typing',active);
}
function schedule(delay) {
  stopDraft();
  clearTimeout(timer);
  if (document.activeElement!==draft && visible && panel.hidden && !reduced.matches && next < originals.length) {
    if (!thinking.isConnected && feed.lastElementChild?.querySelector('.sent')) {
      timer = setTimeout(() => {
        showStatus(ru ? 'Думаю' : 'Thinking');
        appendBubble(thinking, true);
        timer = setTimeout(() => {
          setTyping(true);
          showStatus(ru ? 'Печатает' : 'Typing');
          timer = setTimeout(() => addMessage(true), 630);
        }, 630);
      }, 650);
      return;
    }
    previewDraft(delay);
    timer = setTimeout(() => addMessage(true), delay);
  }
}
feed.addEventListener('click', event => {
  if (event.target.closest('.widget')) schedule(3500);
});
function addMessage(animate) {
  stopDraft();
  const row = originals[next++].cloneNode(true);
  if (row.querySelector('.v7w-day')) bindCalendar(row);
  const toggle = row.querySelector('.risk-toggle');
  if (toggle) toggle.onclick = () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    const list = row.querySelector('#risk-list');
    toggle.setAttribute('aria-expanded', String(open));
    list.setAttribute('aria-hidden', String(!open));
    const start = list.getBoundingClientRect().height;
    const end = open ? list.firstElementChild.scrollHeight : 0;
    list.getAnimations().forEach(a => a.cancel());
    list.style.height = end + 'px';
    const animation = list.animate([{height:start+'px'}, {height:end+'px'}],
      {duration:reduced.matches ? 0 : 420, easing:'ease-in-out'});
    function follow() {
      if (animation.playState === 'idle') return;
      const extra = row.getBoundingClientRect().bottom - viewport.getBoundingClientRect().bottom + 6;
      if (extra > 0) viewport.scrollTop += Math.ceil(extra);
      if (animation.playState !== 'finished') requestAnimationFrame(follow);
      else if (open) list.style.height = 'auto';
    }
    requestAnimationFrame(follow);
  };
  const time = row.querySelector('time');
  time.prepend(formatTime.format(new Date()));
  appendBubble(row, animate);
  if (!animate) return;
  schedule(2350);
}
function resetChat() {
  if (!panel.hidden) showPreview(null);
  stopDraft();
  clearTimeout(timer);
  feed.getAnimations().forEach(animation => animation.cancel());
  setTyping(false);
  feed.replaceChildren(dateLabel);
  next = 0;
  if (reduced.matches) {
    originals.forEach(() => addMessage(false));
    viewport.scrollTop = 0;
  } else if (visible) {
    device.classList.add('play');
    schedule(1400);
  }
}
const entrance = new IntersectionObserver(([entry]) => {
  if (visible === entry.isIntersecting) return;
  visible = entry.isIntersecting;
  if (!visible) { stopDraft(); clearTimeout(timer); setTyping(false); }
  else if (!next && panel.hidden) resetChat();
  else schedule(1650);
});
entrance.observe(device);
reduced.addEventListener('change', resetChat);

const navigation = document.querySelector('.nav-links');
const menuToggle = navigation.querySelector('.menu-toggle');
const menuOpen = () => menuToggle.getAttribute('aria-expanded') === 'true';
function closeMenu() {
  menuToggle.setAttribute('aria-expanded', 'false');
}
menuToggle.addEventListener('click', () => {
  menuToggle.setAttribute('aria-expanded', String(!menuOpen()));
});
document.addEventListener('click', event => {
  if (!menuToggle.contains(event.target)) closeMenu();
});
navigation.addEventListener('focusout', event => {
  if (!navigation.contains(event.relatedTarget)) closeMenu();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menuOpen()) {
    closeMenu();
    menuToggle.focus();
  }
});
matchMedia('(max-width: 1080px)').addEventListener('change', closeMenu);
const header = document.querySelector('header.nav');
const links = header.querySelector('.links');
function updateGlass() {
  const t=Math.max(0,Math.min(1,window.scrollY/120));
  header.style.setProperty('--glass-progress',t*t*(3-2*t));
}
window.addEventListener('scroll', updateGlass, {passive:true});
updateGlass();
// Smooth discrete mouse-wheel steps only. Keep touch, zoom, trackpad and nested scrolling native.
let wheelFrame=0, destination=0, lastTick=0;
function stopWheel() {
  cancelAnimationFrame(wheelFrame);
  wheelFrame=0;
}
function glide(now) {
  const dt=lastTick ? Math.min(64,Math.max(1,now-lastTick)) : 16;
  lastTick=now;
  const remaining=destination-window.scrollY;
  const step=remaining*(1-Math.exp(-dt/85));
  const done=Math.abs(remaining)<1;
  const previous=window.scrollY;
  window.scrollTo({top:done?destination:previous+Math.sign(step)*Math.max(1,Math.abs(step)),behavior:'instant'});
  wheelFrame=done || previous===window.scrollY ? 0 : requestAnimationFrame(glide);
}
window.addEventListener('wheel',event=>{
  const {deltaX,deltaY,deltaMode}=event;
  if(reduced.matches || event.defaultPrevented || !event.cancelable || event.ctrlKey ||
     event.shiftKey || event.metaKey || deltaX || !deltaY || deltaMode===2 ||
     (!deltaMode && Math.abs(deltaY)<80) ||
     event.target.closest('.v7-device,.links,.table-scroll,textarea,select,[contenteditable]')) {
    stopWheel();
    return;
  }
  const delta=deltaY*(deltaMode===1?16:1);
  const start=wheelFrame && (destination-window.scrollY)*delta>0 ? destination : window.scrollY;
  destination=Math.max(0,Math.min(document.documentElement.scrollHeight-innerHeight,start+delta));
  event.preventDefault();
  if(!wheelFrame) {
    lastTick=0;
    wheelFrame=requestAnimationFrame(glide);
  }
},{passive:false});
for(const type of ['pointerdown','touchstart','keydown','blur','hashchange']) {
  window.addEventListener(type,stopWheel,{passive:true});
}
reduced.addEventListener('change',stopWheel);
function highlightLink(event) {
  const link = event.target.closest('a');
  if (!link) return;
  links.style.setProperty('--lens-width', (link.offsetWidth + 20)+'px');
  links.style.setProperty('--lens-x', (link.offsetLeft - 10)+'px');
}
links.addEventListener('pointerover', highlightLink);
links.addEventListener('focusin', highlightLink);

const themeSwitch = document.querySelector('.theme-switch');
function updateThemeButton() {
  const dark = document.documentElement.dataset.theme === 'dark';
  const label = dark ? (ru ? 'Светлая тема' : 'Light mode') : (ru ? 'Тёмная тема' : 'Dark mode');
  themeSwitch.title = label;
  themeSwitch.setAttribute('aria-label', label);
}
themeSwitch.onclick = () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('gf-theme', root.dataset.theme); } catch {}
  updateThemeButton();
};
updateThemeButton();

const pipeline = document.querySelector('.pipeline');
const scenarios = ru ? [
  ['Задача','Напоминание','Голосовое сообщение из Telegram','В заметках есть проект Марка','«Отправить макеты Марку» · завтра в 10:00'],
  ['Сумма','Категория','Фото чека из Telegram','Кофе 250 ₽, сэндвич 320 ₽','Подтверди расход в кафе — 570 ₽'],
  ['Срок','Риски','Файл «Договор.pdf»','Нужно заплатить 10 000 ₽ до 15 января','Пеня за просрочку — 5% в день. Договор продлевается автоматически.']
] : [
  ['Task','Reminder','Voice note from Telegram','Found Mark’s project in notes','Send Mark the designs tomorrow at 10:00'],
  ['Total','Category','Receipt photo from Telegram','Coffee for ₽250 and a sandwich for ₽320','Café · ₽570 pending confirmation'],
  ['Deadline','Risks','Contract.pdf','Payment of ₽10,000 by January 15','5% daily penalty and automatic renewal']
];
const choices = [...pipeline.querySelectorAll('.pipe-options button')];
const steps = [...pipeline.querySelectorAll('.pipe-step')];
const logList = pipeline.querySelector('ol');
const pauseButton = pipeline.querySelector('.play-toggle');
const rails = [...pipeline.querySelectorAll('.pipe-map>i')];
const fork = pipeline.querySelector('.branches');
const compact = matchMedia('(max-width:600px)');
// Render in CSS pixels so the reveal and the path use the same distance.
function layoutFork() {
  const {width:w,height:h}=fork.getBoundingClientRect();
  if(!w || !h) return;
  fork.setAttribute('viewBox',`0 0 ${w} ${h}`);
  const box=fork.getBoundingClientRect();
  const paths=steps.slice(3).map(step=>{
    const end=step.getBoundingClientRect();
    const path=document.createElementNS(fork.namespaceURI,'path');
    const cy=end.top-box.top+end.height/2;
    const cx=end.left-box.left+end.width/2;
    if(compact.matches) {
      const start=steps[2].getBoundingClientRect();
      const sx=start.left-box.left+start.width/2;
      path.setAttribute('d',`M${sx} 0 C${sx} ${h*.85} ${cx} ${h*.15} ${cx} ${h}`);
    } else {
      path.setAttribute('d',`M0 ${h/2} H${w*.14} C${w*.55} ${h/2} ${w*.45} ${cy} ${w*.86} ${cy} H${w}`);
    }
    path.setAttribute('pathLength','1');
    return path;
  });
  fork.replaceChildren(...paths,...paths.map(path=>{
    const trace=path.cloneNode();
    trace.classList.add('trace');
    return trace;
  }));
}
new ResizeObserver(layoutFork).observe(fork);
const symbols = [
  ['M4 5h16v15H4zM8 12l3 3 5-6','M4 17h16l-2-3V9a6 6 0 0 0-12 0v5zM10 20h4'],
  ['M8 21V4h6a5 5 0 0 1 0 10H5M5 17h10','M3 3h9l10 10-9 9L3 12zM8 7v2'],
  ['M3 5h18v16H3zM3 10h18M8 3v4M16 3v4','M12 3 2 21h20zM12 9v5M12 17v1']
];
let scenario=0, elapsed=0, last=0, frame=0, stage=-1, inView=false, paused=false;
const duration=6100;
let pending=null, fade=1;
function setFade(value) {
  fade=value;
  pipeline.style.setProperty('--fade',value*value*(3-2*value));
}
const clamp=n=>Math.max(0,Math.min(1,n));
function selectScene(index) {
  scenario=index;
  stage=-1;
  choices.forEach((button,i)=>button.setAttribute('aria-pressed',String(i===index)));
  symbols[index].forEach((d,i)=>{
    steps[i+3].querySelector('path').setAttribute('d',d);
    steps[i+3].querySelector('span').textContent=scenarios[index][i];
  });
  logList.replaceChildren();
}
function paint(t) {
  const next=t<1100?0:t<2200?1:t<3500?2:3;
  if(next!==stage) {
    stage=next;
    steps.forEach((step,i)=>step.classList.toggle('active',stage===3?i>=3:i===stage));
    while(logList.children.length < [1,1,2,3][stage]) {
      const line=document.createElement('li');
      line.textContent=scenarios[scenario][2+logList.children.length].replace(/(\d) (?=₽|%)/g,'$1\u00a0');
      logList.append(line);
    }
  }
  rails.forEach((rail,i)=>{
    const progress=clamp((t-1100*i-150)/950);
    rail.style.setProperty('--position',progress*100+'%');
    rail.style.setProperty('--dot',Math.min(1,progress*12,(1-progress)*12));
  });
  const travel=clamp((t-2350)/1150);
  fork.style.setProperty('--remaining',1-travel);
  fork.classList.toggle('receiving',travel>0);
}
function tick(now) {
  const delta=last?Math.min(64,now-last):0;
  if(pending!==null) {
    setFade(Math.max(0,fade-delta/360));
    if(!fade) {
      selectScene(pending);
      pending=null;
      elapsed=0;
      if(paused) elapsed=3500;
      paint(elapsed);
    }
  } else if(fade<1) setFade(Math.min(1,fade+delta/420));
  else if(!paused) elapsed+=delta;
  last=now;
  if(elapsed>=duration) {
    pending=(scenario+1)%choices.length;
  }
  if(!paused) paint(elapsed);
  if(!paused || pending!==null || fade<1) frame=requestAnimationFrame(tick);
}
function syncPipeline() {
  cancelAnimationFrame(frame);
  last=0;
  pauseButton.hidden=reduced.matches;
  pauseButton.textContent=paused?(ru?'Продолжить':'Resume'):(ru?'Пауза':'Pause');
  const running=inView && !document.hidden && !paused && !reduced.matches;
  pipeline.classList.toggle('running',running);
  if(reduced.matches) {
    if(pending!==null) selectScene(pending);
    pending=null;
    setFade(1);
    elapsed=3500;
  }
  paint(elapsed);
  if(running || (inView && !document.hidden && (pending!==null || fade<1))) frame=requestAnimationFrame(tick);
}
function restart(index) {
  pending=null;
  selectScene(index);
  elapsed=paused?3500:0;
  setFade(.65);
  syncPipeline();
}
pauseButton.onclick=()=>{paused=!paused;syncPipeline()};
choices.forEach((button,i)=>button.onclick=()=>restart(i));
pipeline.querySelector('.rerun').onclick=()=>restart(scenario);
document.addEventListener('visibilitychange',syncPipeline);
reduced.addEventListener('change',syncPipeline);
selectScene(0);
new IntersectionObserver(([entry])=>{
  inView=entry.isIntersecting;
  syncPipeline();
}).observe(pipeline);

// Keep the native disclosure and its keyboard behavior. Close only after the last frame.
document.querySelectorAll('#features details').forEach(details=>{
  const content=details.querySelector('p');
  let motion;
  details.querySelector('summary').addEventListener('click',event=>{
    if(reduced.matches) return;
    event.preventDefault();
    if(motion) {
      motion.reverse();
      return;
    }
    const opening=!details.open;
    details.open=true;
    const height=content.offsetHeight;
    motion=content.animate([
      {height:'0px',marginTop:'0px',opacity:0,transform:'translateY(-5px)'},
      {height:height+'px',marginTop:getComputedStyle(content).marginTop,opacity:1,transform:'translateY(0)'}
    ],{duration:480,easing:'cubic-bezier(.4,0,.6,1)',direction:opening?'normal':'reverse'});
    const current=motion;
    motion.onfinish=()=>{
      details.open=current.playbackRate>0 ? opening : !opening;
      motion=null;
    };
  });
  reduced.addEventListener('change',()=>motion?.finish());
});

document.querySelectorAll('.spending').forEach(chart=>{
  const buttons=[...chart.querySelectorAll('button')];
  const total=chart.querySelector('strong');
  const label=chart.querySelector('.spending-head span');
  const original=[total.textContent,label.textContent];
  const days=ru ? ['Понедельник','Вторник','Среда','Четверг','Пятница','Суббота','Воскресенье']
                : ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
  const bars=chart.querySelector('.bars');
  const values=buttons.map(b=>Number(b.firstElementChild.textContent));
  const money=n=>ru ? n+' ₽' : '₽'+n;
  const marker=document.createElement('div');
  marker.className='playhead';
  marker.setAttribute('aria-hidden','true');
  bars.append(marker);
  const change=document.createElement('small');
  const pause=document.createElement('button');
  pause.className='chart-pause';
  pause.type='button';
  label.parentElement.append(change,pause);
  const average=values.reduce((sum,value)=>sum+value,0)/values.length;
  const baseline=document.createElement('div');
  baseline.className='average-label';
  baseline.textContent=(ru?'Среднее за день · ':'Daily average · ')+money(Math.round(average));
  bars.before(baseline);
  bars.style.setProperty('--average',average/100);
  let day=-1, playing=true, onScreen=false, task, drag=null;
  const phase=n=>((n+.5)*100/7)+'%';
  let revision=0;
  function show(n){
    day=n;
    const request=++revision;
    marker.style.left=phase(Math.max(0,n));
    marker.style.setProperty('--level',values[Math.max(0,n)]/100);
    marker.classList.toggle('overview',n<0);
    function arrive(){
      if(request!==revision) return;
      if(n>=0) buttons.slice(0,n+1).forEach(b=>b.classList.add('reached'));
      updateReadout(n);
    }
    const travel=marker.getAnimations().find(a=>a.transitionProperty==='left');
    if(travel && !reduced.matches) travel.finished.then(arrive,()=>{});
    else arrive();
  }
  function updateReadout(n){
    const delta=n>=0 ? values[n]-Math.round(average) : 0;
    total.textContent=n<0 ? original[0] : money(values[n]);
    label.textContent=n<0 ? original[1] : days[n];
    change.textContent=delta ? (delta>0?'+':'−')+money(Math.abs(delta)) : '';
    change.title=ru?'Отклонение от среднего за день':'Difference from daily average';
    change.dataset.down=delta<0;
    buttons.forEach((b,i)=>b.setAttribute('aria-pressed',String(i===n)));
  }
  function scheduleDay(){
    clearTimeout(task);
    pause.hidden=reduced.matches;
    pause.textContent=playing?'Ⅱ':'▶';
    pause.setAttribute('aria-label',playing?(ru?'Приостановить график':'Pause chart'):(ru?'Продолжить показ':'Play chart'));
    if(!onScreen || !playing || reduced.matches || document.hidden) return;
    task=setTimeout(()=>{
      show(day===6?-1:day+1);
      scheduleDay();
    },day<0?(buttons[0].classList.contains('reached')?1750:550):1750);
  }
  function choose(n){
    playing=false;
    show(n);
    scheduleDay();
  }
  buttons.forEach((button,i)=>{
    button.dataset.level=values[i]>average?'over':values[i]<average?'under':'equal';

    button.setAttribute('aria-label',days[i]+', '+money(values[i]));
    button.onclick=event=>{
      if(event.detail && drag?.moved) return;
      choose(!playing && day===i ? -1 : i);
    };
  });
  pause.onclick=()=>{playing=!playing;scheduleDay()};
  bars.onpointerdown=e=>{
    if(e.button!==0) return;
    drag={id:e.pointerId,x:e.clientX,moved:false};
  };
  bars.onpointermove=e=>{
    if(drag?.id!==e.pointerId || !(e.buttons&1)) return;
    if(!drag.moved && Math.abs(e.clientX-drag.x)<4) return;
    drag.moved=true;
    bars.setPointerCapture(e.pointerId);
    const r=bars.getBoundingClientRect();
    const n=Math.max(0,Math.min(6,Math.floor((e.clientX-r.left)*7/r.width)));
    chart.classList.add('scrubbing');
    if(day!==n || playing) choose(n);
  };
  bars.onlostpointercapture=bars.onpointercancel=()=>chart.classList.remove('scrubbing');
  chart.classList.add('staged');
  show(-1);
  new IntersectionObserver(([entry])=>{
    onScreen=entry.intersectionRatio>=.65;
    if(!entry.isIntersecting && playing){
      chart.classList.remove('revealed');
      buttons.forEach(b=>b.classList.remove('reached'));
      show(-1);
    }
    if(onScreen) chart.classList.add('revealed');
    scheduleDay();
  },{threshold:[0,.65]}).observe(chart);
  document.addEventListener('visibilitychange',scheduleDay);
  reduced.addEventListener('change',()=>{show(day);scheduleDay()});
});

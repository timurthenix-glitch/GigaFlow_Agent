const canvas = document.querySelector('.sculpture');
const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
canvas.width = Math.round(1000 * pixelRatio);
canvas.height = canvas.width;
const context = canvas.getContext('2d');

// Sweep a sphere along the knot. The nearest surface at each pixel determines
// both the overlap and the normal used to reflect the studio lights.
function drawKnot() {
  const size = canvas.width;
  const scale = size / 1000;
  const depth = new Float32Array(size * size);
  const radius = 77 * scale;
  for (let i = 0; i < 1100; i++) {
    const a = i * Math.PI * 2 / 1100;
    const distance = (238 + 104 * Math.cos(3 * a)) * scale;
    const cx = (475 + distance / scale * Math.cos(2 * a - .32)) * scale;
    const cy = (520 + distance / scale * Math.sin(2 * a - .32)) * scale;
    const cz = (245 + 128 * Math.sin(3 * a)) * scale;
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
  const sampleStep = Math.max(2, Math.round(2 * scale));
  for (let i = 0; i < depth.length; i++) {
    if (!depth[i]) continue;
    const dx = (depth[i - sampleStep] - depth[i + sampleStep]) / (2 * sampleStep);
    const dy = (depth[i - sampleStep * size] - depth[i + sampleStep * size]) / (2 * sampleStep);
    const nz = 1 / Math.sqrt(1 + dx * dx + dy * dy);
    const reflection = 2 * nz * nz * (.42 * dx + .83 * dy + .34) - .34;
    const highlight = Math.exp(-(((reflection + .48) / .32) ** 2));
    const strip = Math.exp(-(((reflection - .55) / .14) ** 2));
    const rim = Math.pow(1 - nz, 2);
    const light = (35 + 210 * highlight + 162 * strip + 140 * rim) * (.49 + depth[i] / (720 * scale));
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
  const opacity=active?Math.max(.85,panel.hidden?0:Number(getComputedStyle(panel).opacity)):Number(getComputedStyle(panel).opacity);
  const initialScroll=viewport.scrollTop;
  triggers.forEach(button=>button.setAttribute('aria-expanded',String(button===active)));
  if(active){
    panel.hidden=false;
    panel.querySelectorAll('[data-preview-content]').forEach(section=>section.hidden=section.id!==active.dataset.preview);
    feed.append(panel);
  }
  const to=active?panel.querySelector('[data-preview-content]:not([hidden])').offsetHeight:0;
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
  node.animate([{opacity:.85},{opacity:1}], {duration,easing});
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
const sectionLinks = [...links.querySelectorAll('a[href^="#"]')];
const sectionTargets = sectionLinks.map(link => document.querySelector(link.getAttribute('href'))).filter(Boolean);
function updateActiveSection() {
  const active = sectionTargets
    .map(section => ({section, top: section.getBoundingClientRect().top, bottom: section.getBoundingClientRect().bottom}))
    .filter(item => item.bottom > 92 && item.top < innerHeight * .42)
    .sort((a, b) => Math.abs(a.top - 92) - Math.abs(b.top - 92))[0];
  if (!active && window.scrollY < 120) {
    links.classList.remove('has-active');
    sectionLinks.forEach(link => link.removeAttribute('aria-current'));
    return;
  }
  if (!active) return;
  const current = sectionLinks.find(link => link.hash === '#'+active.section.id);
  sectionLinks.forEach(link => {
    if (link === current) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
  if (current && matchMedia('(min-width: 1081px)').matches) {
    links.classList.add('has-active');
    links.style.setProperty('--lens-width', (current.offsetWidth + 20)+'px');
    links.style.setProperty('--lens-x', (current.offsetLeft - 10)+'px');
  }
}
const activeSectionObserver = new IntersectionObserver(updateActiveSection, {
  rootMargin: '-92px 0px -58% 0px',
  threshold: 0
});
sectionTargets.forEach(section => activeSectionObserver.observe(section));
window.addEventListener('resize', updateActiveSection, {passive:true});
updateActiveSection();

if (matchMedia('(hover: hover)').matches) {
  document.querySelectorAll('#features .card').forEach(card => {
    card.addEventListener('pointermove', event => {
      const bounds = card.getBoundingClientRect();
      card.style.setProperty('--spot-x', (event.clientX - bounds.left)+'px');
      card.style.setProperty('--spot-y', (event.clientY - bounds.top)+'px');
    }, {passive:true});
  });
}
const yearLabel = document.querySelector('[data-current-year]');
if (yearLabel) yearLabel.textContent = String(new Date().getFullYear());
const hero = document.querySelector('.hero');
new IntersectionObserver(([entry]) => hero.classList.toggle('is-visible',entry.isIntersecting), {threshold:.01}).observe(hero);
document.querySelectorAll('.trust-panel').forEach(panel => {
  new IntersectionObserver(([entry]) => panel.classList.toggle('is-visible',entry.isIntersecting), {threshold:.01}).observe(panel);
});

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
  ['Расшифровка','Задача','Голосовое сообщение из Telegram','Для расшифровки нужен настроенный Deepgram','Добавь задачу через /task; список — /tasks'],
  ['Текст файла','Ответ','PDF или DOCX','GigaChat работает с извлечённым текстом; сканам нужен OCR','Попроси краткое содержание или нужную деталь'],
  ['Запись','Поиск','Вопрос в Telegram','Подходящие заметки в Vault','GigaChat отвечает по найденному контексту']
] : [
  ['Transcript','Task','Voice note from Telegram','Voice transcription needs Deepgram configured','Add it with /task; /tasks shows saved items'],
  ['Extracted text','Answer','PDF or DOCX','GigaChat works with extracted text; scans need OCR','Ask for a summary or a specific detail'],
  ['Saved note','Search','Question in Telegram','Relevant notes in your Vault','GigaChat answers using matching context']
];
const executionEvents = ru ? [
  [['00:00','Голосовое принято'],['00:01','Текст извлечён'],['00:02','Задача добавлена в пример']],
  [['00:00','Файл получен'],['00:01','Текст извлечён'],['00:02','Ответ найден в тексте']],
  [['00:00','Вопрос принят'],['00:01','Подходящие записи найдены'],['00:02','Ответ собран по контексту']]
] : [
  [['00:00','Voice note received'],['00:01','Transcript extracted'],['00:02','Task added to example']],
  [['00:00','File received'],['00:01','Text extracted'],['00:02','Answer found in document']],
  [['00:00','Question received'],['00:01','Matching notes found'],['00:02','Answer assembled from context']]
];
const choices = [...pipeline.querySelectorAll('.pipe-options button')];
const steps = [...pipeline.querySelectorAll('.pipe-step')];
const logList = pipeline.querySelector('ol');
const executionList = pipeline.closest('.ink-bento').querySelector('.execution-log ol');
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
  ['M2 10v4M6 6v12M10 3v18M14 7v10M18 5v14M22 10v4','M5 4h14v17H5zM9 4V2h6v2M8 12l2 2 5-5'],
  ['M6 3h12v18H6zM9 8h6M9 12h6M9 16h4','M3 5h18v12H9l-6 4zM8 9h8M8 13h5'],
  ['M6 3h12v18l-6-4-6 4z','M11 17a6 6 0 1 0 0-12 6 6 0 0 0 0 12M15.5 15.5 21 21']
];
let scenario=0, elapsed=0, last=0, frame=0, stage=-1, inView=false, paused=false;
const duration=6100;
let pending=null;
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
  executionList.replaceChildren(...executionEvents[index].map(([stamp,label]) => {
    const line=document.createElement('li');
    const time=document.createElement('time');
    time.textContent=stamp;
    line.append(time,document.createTextNode(label));
    return line;
  }));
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
    selectScene(pending);
    pending=null;
    elapsed=paused?3500:0;
    paint(elapsed);
  }
  if(!paused) elapsed+=delta;
  last=now;
  if(elapsed>=duration) {
    pending=(scenario+1)%choices.length;
  }
  if(!paused) paint(elapsed);
  if(!paused || pending!==null) frame=requestAnimationFrame(tick);
}
function syncPipeline() {
  cancelAnimationFrame(frame);
  last=0;
  pauseButton.hidden=reduced.matches;
  pauseButton.textContent=paused?(ru?'Продолжить':'Resume'):(ru?'Пауза':'Pause');
  pauseButton.setAttribute('aria-label',paused?(ru?'Продолжить анимацию':'Resume animation'):(ru?'Приостановить анимацию':'Pause animation'));
  const running=inView && !document.hidden && !paused && !reduced.matches;
  pipeline.classList.toggle('running',running);
  if(reduced.matches) {
    if(pending!==null) selectScene(pending);
    pending=null;
    elapsed=3500;
  }
  paint(elapsed);
  if(running || (inView && !document.hidden && pending!==null)) frame=requestAnimationFrame(tick);
}
function restart(index) {
  pending=null;
  selectScene(index);
  elapsed=paused?3500:0;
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
      {height:'0px',marginTop:'0px',opacity:.85,transform:'translateY(-5px)'},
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

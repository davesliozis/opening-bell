'use strict';
const $ = id => document.getElementById(id);
const START = 1000000;
const US_EXCHANGES = new Set(['NASDAQ','NYSE','AMEX']);
const SUGGESTED = [['NASDAQ','AAPL'],['NASDAQ','MSFT'],['NASDAQ','NVDA'],['NYSE','DIS'],['AMEX','SPY']];
const PROFILE_LIST = 'opening-bell-profiles-v1';
const ACTIVE = 'opening-bell-active-profile-v1';
const KEY = 'opening-bell-tracker-v1:';
const FEED = 'opening-bell-tracker-feed-v1:';
const DEFAULT = {id:'default',name:'Player 1'};
const rates = new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:2,signDisplay:'exceptZero'});
const usd = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const dateFmt = new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});
const timeFmt = new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
const money = cents => usd.format(cents/100);
function marketDay(now = new Date()) {
  const d = Object.fromEntries(dateFmt.formatToParts(now).map(part => [part.type,part.value]));
  return d.year + '-' + d.month + '-' + d.day;
}
const validDate = value => /^\d{4}-\d\d-\d\d$/.test(value) &&
  !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const weekday = day => ![0,6].includes(new Date(day+'T12:00:00Z').getUTCDay());
const getLatest = prices => Object.entries(prices || {}).sort(([a],[b])=>b.localeCompare(a));
const fresh = () => ({watch:{},prices:{},cash:START,settling:[],positions:{},orders:[],sequence:1});
function setNotice(text, error = false) {
  $('notice').textContent = text;
  $('notice').classList.toggle('error',error);
}
function discoverProfiles() {
  try {
    const saved = JSON.parse(localStorage.getItem(PROFILE_LIST));
    if (Array.isArray(saved)) return saved.some(p=>p.id==='default') ? saved : [DEFAULT,...saved];
    if (saved?.profiles?.length) return saved.profiles;
  } catch {}
  return [DEFAULT];
}
const profiles = discoverProfiles();
let remembered = '';
try { remembered = localStorage.getItem(ACTIVE); } catch {}
let player = profiles.find(p=>p.id===remembered) || profiles[0];
function loadAccount() {
  try { return JSON.parse(localStorage.getItem(KEY + player.id)) || fresh(); } catch { return fresh(); }
}
let state = loadAccount();
let active = Object.keys(state.watch)[0] || 'NASDAQ:AAPL';
let chartSymbol = '';
let busy = false;
function readFeed() {
  try { return localStorage.getItem(FEED+player.id)||''; } catch { return ''; }
}
let dataKey = readFeed();
let checkedAt=0;
let lastCheck = '';
function save(next) {
  try {
    localStorage.setItem(KEY + player.id,JSON.stringify(next));
    state = next;
    return true;
  } catch {
    setNotice('Browser storage is full or unavailable. Changes were not saved.',true);
    return false;
  }
}
function make(tag,value,className) {
  const el = document.createElement(tag);
  if (value != null) el.textContent = value;
  if (className) el.className = className;
  return el;
}
function tableRow(values) {
  const row = make('tr');
  values.forEach((value,index) => row.append(make('td',value,index ? 'num' : '')));
  return row;
}
function summary(account) {
  const invested = Object.values(account.positions).reduce((sum,pos)=>sum+pos.basis,0);
  const value = Object.entries(account.positions).reduce((sum,[symbol,pos])=>{
    const mostRecent = getLatest(account.prices[symbol])[0]?.[1];
    return sum + (mostRecent == null ? pos.basis : mostRecent * pos.shares);
  },0);
  const settling = account.settling.reduce((sum,item)=>sum+item.value,0);
  return {value,invested,settling,total:account.cash+settling+value};
}
function settleThrough(account, day) {
  account.settling = account.settling.filter(item=>{
    if (item.day >= day) return true;
    account.cash += item.value;
    return false;
  });
}
function processCloses(account) {
  const days = [...new Set(Object.values(account.prices).flatMap(Object.keys))].sort();
  account.cash = START;
  account.settling = [];
  account.positions = {};
  const execution = account.orders.filter(order=>order.status!=='Canceled').map(order=>{
    order.status = 'Queued';
    delete order.day; delete order.price; delete order.note;
    const day = days.find(date=>date > order.submitted);
    const price = account.prices[order.symbol]?.[day];
    return price && {order,day,price};
  }).filter(Boolean).sort((a,b)=>a.day.localeCompare(b.day)||a.order.id-b.order.id);
  for (const {order,day,price} of execution) {
    settleThrough(account,day);
    const cost = price*order.shares;
    const pos = account.positions[order.symbol];
    order.day = day;
    if (order.side==='buy' && cost <= account.cash) {
      account.cash-=cost;
      account.positions[order.symbol]={shares:(pos?.shares||0)+order.shares,basis:(pos?.basis||0)+cost};
    } else if (order.side==='sell' && pos?.shares >= order.shares) {
      pos.basis -= Math.round(pos.basis*order.shares/pos.shares);
      pos.shares -= order.shares;
      if (!pos.shares) delete account.positions[order.symbol];
      account.settling.push({day,value:cost});
    } else {
      order.status='Rejected';
      order.note=order.side==='buy' ? 'Insufficient settled cash at the closing price.' : 'Insufficient shares.';
      continue;
    }
    order.status='Filled';
    order.price=price;
  }
  const latest = days.at(-1);
  if (latest) settleThrough(account,latest);
}
function renderChart() {
  if (chartSymbol===active) return;
  chartSymbol=active;
  const frame=make('iframe',null,'widget-frame');
  frame.title=active.split(':')[1]+' Market Quote';
  frame.loading='lazy';
  frame.referrerPolicy='strict-origin-when-cross-origin';
  const config={symbols:[[active,active+'|1D']],width:'100%',height:276,colorTheme:'light',hideDateRanges:true,
    chartType:'area',utm_source:location.hostname,utm_medium:'widget',utm_campaign:'symbol-overview'};
  frame.src='https://www.tradingview-widget.com/embed-widget/symbol-overview/?locale=en#'+encodeURIComponent(JSON.stringify(config));
  $('marketLabel').textContent=active.split(':')[1];
  const link=make('a',active.split(':')[1]+' Quote by TradingView','small-link');
  link.href='https://www.tradingview.com/symbols/'+active.replace(':','-')+'/';
  link.target='_blank';link.rel='noopener noreferrer';
  $('marketChart').replaceChildren(frame,link);
}
const lineColors=['#6172c5','#bf257e','#c74125','#8b6800','#803c9b','#008178','#944456','#1b5380'];
function performanceSeries(account){
  return Object.keys(account.positions).map((symbol,index)=>{
    const first=account.orders.find(o=>o.symbol===symbol&&o.side==='buy'&&o.status==='Filled');
    if(!first)return null;
    const points=getLatest(account.prices[symbol]).reverse().filter(([day])=>day>=first.day)
      .map(([day,close])=>[day,close/first.price-1]);
    return {symbol,points,color:lineColors[index%lineColors.length]};
  }).filter(series=>series?.points.length);
}
function renderPerformance(){
  const series=performanceSeries(state);
  $('performanceEmpty').hidden=series.length>0;
  $('performancePlot').hidden=!series.length;
  if(!series.length)return;
  $('performanceLegend').replaceChildren(...series.map(({symbol,points,color})=>{
    const line=make('i');line.style.background=color;
    const label=make('li');label.append(line,make('span',symbol.split(':')[1]+' '+rates.format(points.at(-1)[1])));
    return label;
  }));
  const canvas=$('performanceChart');
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)return;
  const ratio=Math.min(devicePixelRatio||1,2);
  canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
  const ctx=canvas.getContext('2d');
  ctx.scale(ratio,ratio);
  const points=series.flatMap(item=>item.points);
  const days=[...new Set(points.map(([day])=>day))].sort();
  const nums=points.map(([,value])=>value),high=Math.max(.01,...nums),low=Math.min(-.01,...nums);
  const pad=(high-low)*.12;
  const left=54,right=w-12,top=12,bottom=h-29;
  const xpos=day=>left+(right-left)*days.indexOf(day)/Math.max(days.length-1,1);
  const ypos=value=>top+(bottom-top)*(high+pad-value)/(high-low+2*pad);
  ctx.font='11px system-ui';ctx.textBaseline='middle';ctx.fillStyle='#6b5369';
  for(const v of [...new Set([high,0,low])]){
    const y=ypos(v);ctx.textAlign='right';ctx.fillText(rates.format(v),left-7,y);
    ctx.strokeStyle='#e4d4e3';ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();
  }
  ctx.textAlign='left';ctx.fillText(days[0],left,h-11);
  if(days.length>1&&w>210){ctx.textAlign='right';ctx.fillText(days.at(-1),right,h-11);}
  for(const {points:values,color} of series){
    ctx.strokeStyle=color;ctx.fillStyle=color;ctx.lineWidth=2.5;ctx.lineJoin='round';ctx.beginPath();
    values.forEach(([day,value],index)=>index?ctx.lineTo(xpos(day),ypos(value)):ctx.moveTo(xpos(day),ypos(value)));ctx.stroke();
    const [day,value]=values.at(-1);ctx.beginPath();ctx.arc(xpos(day),ypos(value),3.3,0,2*Math.PI);ctx.fill();
  }
}
function render() {
  $('player').value=player.id;
  const values=summary(state);
  $('total').textContent=money(values.total);
  $('return').textContent=rates.format(values.total/START-1);
  $('cash').textContent=money(state.cash);
  $('reserved').textContent=money(values.settling);
  $('holdValue').textContent=money(values.value);
  $('allocation').setAttribute('aria-label','Portfolio allocation: '+money(state.cash)+' settled cash, '+money(values.value)+' in stocks, '+money(values.settling)+' unsettled.');
  for (const [id,value] of [['allocCash',state.cash],['allocStock',values.value],['allocPending',values.settling]]) {
    $(id).style.width=(values.total?value/values.total*100:0)+'%';
  }
  $('refresh').disabled=busy || !Object.keys(state.watch).length || !dataKey;
  $('disconnect').disabled=busy || !dataKey;
  $('autoStatus').textContent=busy?'Checking daily closes…':dataKey?(lastCheck || 'Connected for this tab'):'Automatic closing prices are off';
  $('follow').disabled=busy;
  $('player').disabled=busy;
  $('orderSubmit').disabled=busy || !Object.keys(state.watch).length;
  $('record').disabled=busy || !Object.keys(state.watch).length;
  const names=Object.keys(state.watch);
  const tickers=names.length ? names : [active];
  $('watchList').replaceChildren(...tickers.map(symbol=>{
    const latest=getLatest(state.prices[symbol]);
    const row=tableRow([null,latest[0]?money(latest[0][1]):'—',
      latest[1]?rates.format(latest[0][1]/latest[1][1]-1):'—',latest[0]?.[0]||'—']);
    const button=make('button',symbol.split(':')[1],'symbol');
    button.type='button'; button.setAttribute('aria-pressed',String(symbol===active));
    button.addEventListener('click',()=>{active=symbol;render();});
    row.firstChild.append(button);
    if (!names.length) row.firstChild.append(make('small','Sample quote'));
    return row;
  }));
  for (const id of ['orderSymbol','closeSymbol']) {
    const select=$(id);
    select.replaceChildren(...names.map(symbol=>new Option(symbol.split(':')[1],symbol)));
    if (names.includes(active)) select.value=active;
    const symbolLabel = names.length ? '' : 'Add a stock first';
    if (symbolLabel) select.append(new Option(symbolLabel,''));
  }
  $('holdings').replaceChildren(...Object.entries(state.positions).map(([symbol,pos])=>{
    const price=getLatest(state.prices[symbol])[0]?.[1];
    const value=price===undefined?pos.basis:price*pos.shares;
    return tableRow([symbol.split(':')[1],pos.shares,money(pos.basis/pos.shares),money(value),money(value-pos.basis)]);
  }));
  $('emptyHold').hidden=Object.keys(state.positions).length>0;
  $('activity').replaceChildren(...state.orders.slice().reverse().map(order=>{
    const title=(order.side==='buy'?'Buy ':'Sell ')+order.shares+' '+order.symbol.split(':')[1];
    const date=order.day || order.submitted;
    const row=tableRow([title, date,order.price?money(order.price):'—',order.status]);
    if (order.note) row.firstChild.append(make('small',order.note));
    if (order.status==='Queued') {
      const cancel=make('button','Cancel','small-button');
      cancel.type='button'; cancel.disabled=busy;
      cancel.setAttribute('aria-label','Cancel '+title);
      cancel.addEventListener('click',()=>{
        const next=loadAccount();
        const found=next.orders.find(item=>item.id===order.id && item.status==='Queued');
        if (found) { found.status='Canceled'; save(next); }
        render();
      });
      row.lastChild.append(cancel);
    }
    return row;
  }));
  $('emptyOrders').hidden=state.orders.length>0;
  renderChart();
  renderPerformance();
}
function addStock(symbol) {
  if (busy) return;
  const [exchange,ticker]=symbol.split(':');
  if (!US_EXCHANGES.has(exchange) || !/^[A-Z][A-Z0-9.\-]{0,9}$/.test(ticker)) {
    setNotice('Enter a U.S. ticker symbol, such as AAPL.',true); return;
  }
  const next=loadAccount();
  if (!next.watch[symbol]) {
    next.watch[symbol]={since:marketDay()};
    if (!save(next)) return;
  } else state=next;
  active=symbol;
  $('ticker').value='';
  setNotice('Now tracking '+ticker+'.');
  render();
  if (dataKey) refreshPrices();
}
function recordClose(symbol,day,value) {
  const today=marketDay();
  if (!validDate(day) || !weekday(day) || day>today || (day===today && timeFmt.format(new Date())<'16:00')) {
    setNotice('Use a completed U.S. trading date and its verified closing price.',true); return;
  }
  const next=loadAccount();
  if (!next.watch[symbol] || day<next.watch[symbol].since || !Number.isSafeInteger(value) || value<1) {
    setNotice('Enter a positive closing price from a session after you started tracking this ticker.',true); return;
  }
  if (next.prices[symbol]?.[day]!==undefined) {
    setNotice('This closing price is already recorded.',true); return;
  }
  (next.prices[symbol] ||= {})[day]=value;
  processCloses(next);
  if (save(next)) {
    setNotice('Closing price recorded for '+symbol.split(':')[1]+' on '+day+'.'); render();
  }
}
function dailyRows(payload, since) {
  if (!Array.isArray(payload.values)) throw new Error(payload.code===429?'Feed limit reached':'No daily prices');
  const today=marketDay();
  return payload.values.filter(row=>validDate(row.datetime)&&row.datetime>=since&&row.datetime<today)
    .map(row=>[row.datetime,Math.round(Number(row.close)*100)]).filter(([,value])=>Number.isSafeInteger(value)&&value>0);
}
async function refreshPrices() {
  if (busy || !dataKey) return;
  const requested=loadAccount();
  const symbols=Object.entries(requested.watch);
  if (!symbols.length) return;
  checkedAt=Date.now();
  busy=true; render();
  const received={};
  const failed=[];
  // Fetch with the player’s key directly from its provider. It is never put in storage.
  try {
    for (const [symbol,meta] of symbols) {
      const [exchange,ticker]=symbol.split(':');
      try {
        const params=new URLSearchParams({symbol:ticker,country:'United States',interval:'1day',outputsize:'500',adjust:'none'});
        if (exchange!=='AMEX') params.set('exchange',exchange);
        const response=await fetch('https://api.twelvedata.com/time_series?'+params,{headers:{Authorization:'apikey '+dataKey},signal:AbortSignal.timeout(8000)});
        const payload=await response.json();
        received[symbol]=dailyRows(payload,meta.since);
      } catch { failed.push(ticker); }
    }
    const next=loadAccount();
    let added=0;
    for (const [symbol,rows] of Object.entries(received)) {
      const prices=next.prices[symbol] ||= {};
      for (const [day,value] of rows) {
        if (prices[day]!==undefined) continue;
        prices[day]=value; added++;
      }
    }
    if (added) {
      processCloses(next);
      if (!save(next)) return;
    }
    lastCheck='Checked '+timeFmt.format(new Date())+' ET';
    setNotice(failed.length ? 'Could not refresh '+failed.join(', ')+'. Check the key, ticker or feed limits.' :
      added ? added+' closing '+(added===1?'price added.':'prices added.') : 'No new completed sessions have been published.',!!failed.length);
  } finally { busy=false; render(); }
}

for (const [button,panel] of [['openWatchlist','watchSettings'],['openPrices','priceSettings']]) {
  $(button).addEventListener('click',()=>{
    $(panel).open=true;
    $(panel).scrollIntoView({block:'start'});
    $(panel).querySelector('summary').focus({preventScroll:true});
  });
}
$('player').replaceChildren(...profiles.map(p=>new Option(p.name,p.id)));
$('player').addEventListener('change',()=>{
  if (busy) return;
  player=profiles.find(p=>p.id===$('player').value)||profiles[0];
  try { localStorage.setItem(ACTIVE,player.id); } catch {}
  state=loadAccount(); active=Object.keys(state.watch)[0]||'NASDAQ:AAPL'; dataKey=readFeed(); lastCheck=''; checkedAt=0;
  $('rememberFeed').checked=!!dataKey;
  window.loadOpeningBellLayout(player.id);
  setNotice('Now tracking as '+player.name+'.'); render();
  if(dataKey)refreshPrices();
});
$('suggestions').replaceChildren(...SUGGESTED.map(([exchange,ticker])=>{
  const button=make('button',ticker,'small-button');button.type='button';
  button.addEventListener('click',()=>addStock(exchange+':'+ticker));return button;
}));
$('watchForm').addEventListener('submit',event=>{
  event.preventDefault(); addStock($('exchange').value+':'+$('ticker').value.trim().toUpperCase());
});
$('orderForm').addEventListener('submit',event=>{
  event.preventDefault(); if (busy) return;
  const next=loadAccount();
  const symbol=$('orderSymbol').value, side=$('side').value, shares=$('shares').valueAsNumber;
  if (!next.watch[symbol] || !Number.isSafeInteger(shares) || shares<1 || shares>100000) return;
  const pendingSells=next.orders.filter(o=>o.status==='Queued'&&o.symbol===symbol&&o.side==='sell').reduce((sum,o)=>sum+o.shares,0);
  if (side==='sell' && shares>(next.positions[symbol]?.shares||0)-pendingSells) {
    setNotice('You can sell only the shares you own and have not already queued for sale.',true);return;
  }
  next.orders.push({id:next.sequence++,symbol,side,shares,submitted:marketDay(),status:'Queued'});
  if (save(next)) { setNotice('Practice order queued for the next trading day’s closing price.');render(); }
});
$('closeForm').addEventListener('submit',event=>{
  event.preventDefault(); if (busy) return;
  recordClose($('closeSymbol').value,$('closeDate').value,Math.round($('closePrice').valueAsNumber*100));
});
$('feedForm').addEventListener('submit',event=>{
  event.preventDefault(); if (busy) return;
  dataKey=$('feedKey').value.trim();
  $('feedKey').value='';lastCheck='';
  try {
    if ($('rememberFeed').checked) localStorage.setItem(FEED+player.id,dataKey);
    else localStorage.removeItem(FEED+player.id);
  } catch {
    $('rememberFeed').checked=false;
    setNotice('This browser could not remember the key. The feed is available until you close or reload this page.',true);
  }
  render();
  if (dataKey) refreshPrices();
});
$('refresh').addEventListener('click',refreshPrices);
$('disconnect').addEventListener('click',()=>{
  if (busy) return;
  dataKey='';lastCheck='';$('rememberFeed').checked=false;
  try { localStorage.removeItem(FEED+player.id); } catch {}
  setNotice('Personal data feed disconnected.');render();
});
$('closeDate').value=marketDay();
window.addEventListener('storage',event=>{
  if (event.key===KEY+player.id&&!busy) { state=loadAccount();render(); }
});
function checkFeed() {
  if(dataKey&&!busy&&(!checkedAt||Date.now()-checkedAt>=15*60*1000))refreshPrices();
}
window.addEventListener('focus',checkFeed);
window.addEventListener('resize',renderPerformance);
setInterval(()=>{if(!document.hidden)checkFeed();},15*60*1000);
$('rememberFeed').checked=!!dataKey;
window.loadOpeningBellLayout(player.id);
render();
checkFeed();

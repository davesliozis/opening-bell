'use strict';
const $ = id => document.getElementById(id);
const START = 1000000;
const US_EXCHANGES = new Set(['NASDAQ','NYSE','AMEX']);
const SUGGESTED = [['NASDAQ','AAPL'],['NASDAQ','MSFT'],['NASDAQ','NVDA'],['NYSE','DIS'],['AMEX','SPY']];
const PROFILE_LIST = 'opening-bell-profiles-v1';
const ACTIVE = 'opening-bell-active-profile-v1';
const KEY = 'opening-bell-tracker-v1:';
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
let dataKey = '';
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
  const root=$('marketChart');
  root.replaceChildren();
  $('marketLabel').textContent=active.split(':')[1];
  const outer=make('div',null,'tradingview-widget-container');
  outer.append(make('div',null,'tradingview-widget-container__widget'));
  const attribution=make('div',null,'tradingview-widget-copyright');
  const link=make('a',active.split(':')[1]+' quote and market data by TradingView');
  link.href='https://www.tradingview.com/symbols/'+active.replace(':','-')+'/';
  link.target='_blank'; link.rel='noopener';
  attribution.append(link); outer.append(attribution);
  const script=make('script');
  script.type='text/javascript';
  script.async=true;
  script.src='https://s3.tradingview.com/external-embedding/embed-widget-symbol-overview.js';
  script.textContent=JSON.stringify({symbols:[[active,active+'|1D']],width:'100%',height:276,locale:'en',
    colorTheme:'light',showVolume:false,showMA:false,hideDateRanges:true,hideMarketStatus:false,
    chartType:'area',chartOnly:false});
  outer.append(script); root.append(outer);
}
function render() {
  $('player').value=player.id;
  const values=summary(state);
  $('total').textContent=money(values.total);
  $('return').textContent=rates.format(values.total/START-1);
  $('cash').textContent=money(state.cash);
  $('reserved').textContent=money(values.settling);
  $('holdValue').textContent=money(values.value);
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

$('player').replaceChildren(...profiles.map(p=>new Option(p.name,p.id)));
$('player').addEventListener('change',()=>{
  if (busy) return;
  player=profiles.find(p=>p.id===$('player').value)||profiles[0];
  try { localStorage.setItem(ACTIVE,player.id); } catch {}
  state=loadAccount(); active=Object.keys(state.watch)[0]||'NASDAQ:AAPL'; dataKey=''; lastCheck='';
  setNotice('Now tracking as '+player.name+'.'); render();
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
  render();
  if (dataKey) refreshPrices();
});
$('refresh').addEventListener('click',refreshPrices);
$('disconnect').addEventListener('click',()=>{
  if (busy) return;
  dataKey='';lastCheck='';setNotice('Personal data feed disconnected.');render();
});
$('closeDate').value=marketDay();
window.addEventListener('storage',event=>{
  if (event.key===KEY+player.id&&!busy) { state=loadAccount();render(); }
});
window.addEventListener('focus',()=>{
  if (dataKey && !busy) refreshPrices();
});
render();

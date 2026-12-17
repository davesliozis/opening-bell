(() => {
  const dashboard=document.querySelector('.dashboard');
  const columns=[...dashboard.querySelectorAll('[data-column]')];
  const all=[...dashboard.querySelectorAll('[data-panel]')];
  const base=columns.map(column=>[...column.children].map(card=>card.dataset.panel));
  const customize=document.getElementById('customize');
  const reset=document.getElementById('resetLayout');
  const help=document.getElementById('layoutHelp');
  let id='';
  let editing=false;
  let dragged=null;
  const save=()=>{
    if (!id) return;
    try { localStorage.setItem('opening-bell-portfolio-layout-v1:'+id,JSON.stringify(columns.map(c=>[...c.children].map(card=>card.dataset.panel)))); } catch {}
  };
  const place=layout=>{
    const proposed=Array.isArray(layout)&&layout.length===2&&layout.every(Array.isArray)?layout.flat():[];
    const valid=proposed.length===all.length&&new Set(proposed).size===all.length&&all.every(card=>proposed.includes(card.dataset.panel));
    (valid?layout:base).forEach((keys,index)=>keys.forEach(key=>columns[index].append(all.find(card=>card.dataset.panel===key))));
  };
  const move=(card,kind)=>{
    if (!editing) return;
    const column=card.parentElement;
    if (kind==='up'&&card.previousElementSibling) column.insertBefore(card,card.previousElementSibling);
    if (kind==='down'&&card.nextElementSibling) column.insertBefore(card.nextElementSibling,card);
    if (kind==='other') columns.find(other=>other!==column).append(card);
    save();
  };
  all.forEach(card=>{
    const toolbar=document.createElement('div');
    toolbar.className='panel-moves';toolbar.hidden=true;
    const grip=document.createElement('span');grip.className='panel-grip';grip.textContent='⠿';
    grip.draggable=true;grip.setAttribute('aria-hidden','true');toolbar.append(grip);
    const title=card.querySelector('h2').textContent;
    grip.addEventListener('dragstart',event=>{
      if(!editing){event.preventDefault();return;}
      dragged=card;card.classList.add('moving');
      event.dataTransfer.setData('text/plain',card.dataset.panel);
      event.dataTransfer.effectAllowed='move';
    });
    grip.addEventListener('dragend',()=>{card.classList.remove('moving');dragged=null;});
    for (const [kind,label] of [['up','Move Up'],['down','Move Down'],['other','Switch Column']]) {
      const button=document.createElement('button');
      button.type='button';button.textContent=label;button.setAttribute('aria-label',label+' '+title);
      button.addEventListener('click',()=>{move(card,kind);button.focus();});toolbar.append(button);
    }
    card.prepend(toolbar);
  });
  for (const column of columns){
    column.addEventListener('dragover',event=>{if(editing&&dragged)event.preventDefault();});
    column.addEventListener('drop',event=>{
      if(!editing||!dragged)return;
      event.preventDefault();
      const target=event.target.closest('[data-panel]');
      if(target===dragged)return;
      if(target&&target.parentElement===column){
        const box=target.getBoundingClientRect();
        column.insertBefore(dragged,event.clientY<box.top+box.height/2?target:target.nextElementSibling);
      }else column.append(dragged);
      save();
    });
  }
  function setEditing(value) {
    editing=value;
    dashboard.classList.toggle('editing',value);
    all.forEach(card=>card.querySelector('.panel-moves').hidden=!value);
    reset.hidden=!value;help.hidden=!value;
    customize.setAttribute('aria-pressed',String(value));
    customize.textContent=value?'Done':'Customize Layout';
  }
  customize.addEventListener('click',()=>setEditing(!editing));
  reset.addEventListener('click',()=>{place(base);save();});
  window.loadOpeningBellLayout=(playerId)=>{
    id=playerId;setEditing(false);
    let layout;
    try {layout=JSON.parse(localStorage.getItem('opening-bell-portfolio-layout-v1:'+id));} catch {}
    place(layout);
  };
})();

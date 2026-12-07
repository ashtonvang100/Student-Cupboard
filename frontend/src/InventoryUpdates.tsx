import {useEffect,useRef,useState} from 'react';
import {Bell,X} from 'lucide-react';
import type {Product} from './data';
import {formatActivityTime} from './activityTime';

type InventoryUpdate={
 id:string;
 productId:string;
 name:string;
 title:'was added'|'was restocked';
 at:number;
 unread:boolean;
};
type StockSnapshot={quantity:number;unit?:string};
type UpdateState={snapshot:Record<string,StockSnapshot>|null;updates:InventoryUpdate[]};
const emptyState:UpdateState={snapshot:null,updates:[]};
const storageKey=(scope:string)=>`cupboard-inventory-updates:${scope}`;

function readUpdates(scope:string):UpdateState{
 try{
  const saved=JSON.parse(localStorage.getItem(storageKey(scope))??'null');
  if(saved&&Array.isArray(saved.updates)&&saved.snapshot&&typeof saved.snapshot==='object'){
   const snapshot:Record<string,StockSnapshot>=Object.create(null);
   for(const [id,entry] of Object.entries(saved.snapshot)){
    if(typeof entry==='string'){
     const legacy=JSON.parse(entry);
     if(Array.isArray(legacy)&&typeof legacy[3]==='number'){
      snapshot[id]={quantity:legacy[3],unit:typeof legacy[4]==='string'?legacy[4]:undefined};
     }
    }else if(entry&&typeof entry==='object'&&'quantity' in entry&&typeof entry.quantity==='number'){
     snapshot[id]={quantity:entry.quantity,unit:'unit' in entry&&typeof entry.unit==='string'?entry.unit:undefined};
    }
   }
   const updates:InventoryUpdate[]=saved.updates.flatMap((update:Omit<InventoryUpdate,'title'>&{title:string})=>{
    const title=update.title==='Added to inventory'?'was added':update.title;
    if(title!=='was added'&&title!=='was restocked')return [];
    const {id,productId,name,at,unread}=update;
    return [{id,productId,name,title,at,unread}];
   });
   return {snapshot,updates};
  }
 }catch{}
 return emptyState;
}

export function useInventoryUpdates(scope:string){
 const [view,setView]=useState(()=>({scope,state:readUpdates(scope)}));
 const cache=useRef(view);

 useEffect(()=>{
  const sync=()=>{
   cache.current={scope,state:readUpdates(scope)};
   setView(cache.current);
  };
  if(cache.current.scope!==scope)sync();
  const onStorage=(event:StorageEvent)=>{
   if(event.key===storageKey(scope))sync();
  };
  window.addEventListener('storage',onStorage);
  return ()=>window.removeEventListener('storage',onStorage);
 },[scope]);

 const current=(nextScope:string)=>cache.current.scope===nextScope?cache.current.state:readUpdates(nextScope);
 const publish=(nextScope:string,state:UpdateState)=>{
  cache.current={scope:nextScope,state};
  setView(cache.current);
  try{localStorage.setItem(storageKey(nextScope),JSON.stringify(state))}catch{}
 };

 function observe(products:Product[],nextScope=scope){
  const previous=current(nextScope);
  const snapshot=Object.fromEntries(products.map(product=>[product.id,{quantity:product.quantity,unit:product.unit}]));
  const at=Date.now();
  const updates:InventoryUpdate[]=[];
  if(previous.snapshot){
   for(const product of products){
    const prior=Object.hasOwn(previous.snapshot,product.id)?previous.snapshot[product.id]:undefined;
    if(prior&&(prior.unit!==product.unit||product.quantity<=prior.quantity))continue;
    updates.push({
     id:`${at}:${product.id}:catalog`,
     productId:product.id,name:product.name,
     title:prior?'was restocked':'was added',
     at,unread:true,
    });
   }
  }
  if(cache.current.scope===nextScope&&previous.snapshot&&
   Object.keys(previous.snapshot).length===products.length&&products.every(product=>{
    const prior=previous.snapshot?.[product.id];
    return prior?.quantity===product.quantity&&prior.unit===product.unit;
   }))return;
  publish(nextScope,{snapshot,updates:[...updates,...previous.updates].slice(0,100)});
 }

 function markAllRead(){
  const previous=current(scope);
  if(!previous.updates.some(update=>update.unread))return;
  publish(scope,{...previous,updates:previous.updates.map(update=>({...update,unread:false}))});
 }

 return {
  observe,markAllRead,
  updates:view.scope===scope?view.state.updates:[],
 };
}

export function InventoryUpdates({updates,markAllRead,onSelect,onClose}:{
 updates:InventoryUpdate[];
 markAllRead:()=>void;
 onSelect:(productId:string)=>void;
 onClose:()=>void;
}){
 return <section className="detail-body updates-content">
  <div className="inventory-dialog-heading">
   <h2 id="updates-heading">Inventory updates</h2>
   <button type="button" className="close" aria-label="Close notifications" onClick={onClose}><X size={18}/></button>
  </div>
  {updates.some(update=>update.unread)&&<button type="button" className="secondary updates-mark-read" onClick={markAllRead}>Mark all as read</button>}
  {updates.length===0?<p>No inventory updates yet.</p>:<ul className="inventory-list inventory-scroll updates-list" tabIndex={0} aria-label="Notifications">
   {updates.map(update=><li key={update.id}>
    <button type="button" className="inventory-row updates-row" onClick={()=>onSelect(update.productId)}>
     <span className="updates-row-label">
      <span className="inventory-row-icon"><Bell size={18} aria-hidden="true"/></span>
      <span className="inventory-row-text">
       <strong>{update.name}</strong>
       <small>{update.title}</small>
      </span>
     </span>
     <span className="updates-row-meta">
      {update.unread&&<span className="updates-unread" aria-label="Unread"/>}
      <small><time dateTime={new Date(update.at).toISOString()}>{formatActivityTime(new Date(update.at))}</time></small>
     </span>
    </button>
   </li>)}
  </ul>}
 </section>;
}

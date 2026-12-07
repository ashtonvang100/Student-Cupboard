const shortDate=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric'});
const shortTime=new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit'});

function sameDay(first:Date,second:Date){
 return first.getFullYear()===second.getFullYear()&&
  first.getMonth()===second.getMonth()&&first.getDate()===second.getDate();
}

export function formatActivityTime(date:Date){
 if(!Number.isFinite(date.getTime()))return '';
 const today=new Date();
 const yesterday=new Date(today);
 yesterday.setDate(today.getDate()-1);
 const day=sameDay(date,today)?'Today':sameDay(date,yesterday)?'Yesterday':shortDate.format(date);
 return `${day} · ${shortTime.format(date)}`;
}

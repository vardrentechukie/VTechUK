export function siteAllowed(siteId:unknown,permittedSites:string[]):boolean{
  return siteId===undefined||siteId===null||(typeof siteId==="string"&&permittedSites.includes(siteId));
}
export function mayReadChannel(channel:Record<string,unknown>,userId:string,supervisor:boolean,control:boolean):boolean{
  const privateGroup=channel.kind==="group"&&Object.hasOwn(channel,"participantIds");
  if(channel.kind==="direct"||privateGroup){
    const participants=channel.participantIds;
    const lengthValid=Array.isArray(participants)&&(channel.kind==="direct"?participants.length===2:participants.length>=2&&participants.length<=30);
    if(!lengthValid||!Array.isArray(participants)||!participants.every((id)=>typeof id==="string")||new Set(participants).size!==participants.length||!participants.includes(userId))return false;
    return channel.kind==="direct"||!channel.restricted||supervisor||control;
  }
  return !channel.restricted||supervisor||control;
}

export function channelReadState(messages:{createdAt:string;authorId:string}[],userId:string,readThrough?:string){
  let latest:string|undefined,unread=0;
  for(const message of messages){
    if(!latest||message.createdAt>latest)latest=message.createdAt;
    if(message.authorId!==userId&&(!readThrough||message.createdAt>readThrough))unread++;
  }
  return {unread,readThrough:latest};
}

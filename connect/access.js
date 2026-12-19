// In-memory staging only. Each replacement invalidates the old connection.
export function pilotAccess(members) {
  const entries=new Map();
  function key(member,agent){
    if(!members.includes(member)||!['dot','claude'].includes(agent)) throw Error('Unknown pilot');
    return JSON.stringify([member,agent]);
  }
  function set(member,agent,mode){
    const id=key(member,agent);
    if(!['off','read','book'].includes(mode)) throw Error('Unknown permission');
    if(mode==='off') entries.delete(id);
    else entries.set(id,Object.freeze({member,agent,mode}));
  }
  return {set,get:(member,agent)=>entries.get(key(member,agent)),stop:()=>entries.clear()};
}

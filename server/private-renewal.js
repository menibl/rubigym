// Keep private ChatGPT grants separate from multi-agent grants. Bind each
// rotation to the exact operator revision, account and approved permissions.
export function privateRenewal(db,club,origin,cfg){
  const resource=origin+'/mcp', agent='private-dot', id=cfg.trainee;
  const key=book=>JSON.stringify(['baly-chatgpt-pilot',id,cfg.generation,book]);
  const scope=book=>book?'baly.read baly.book':'baly.read';
  function check(row){
    if(!row || row.user_id!==id || row.agent!==agent)return null;
    const booking=row.client_id===key(true);
    if(booking?!cfg.booking:row.client_id!==key(false))return null;
    return {booking,access_until:row.access_until,grant_id:row.grant_id,access_digest:row.access_digest};
  }
  const status=async()=>check(await db.status(club,resource,id,agent));
  async function issue(book,previous,session){
    if(book&&!cfg.booking)return null;
    const result=await db.issue(club,resource,key(book),previous,previous?undefined:{
      id,agent,session,redirect:'https://chatgpt.com/connector_platform_oauth_redirect'
    });
    return result&&{...result,scope:scope(book)};
  }
  return {
    status,
    revoke:()=>db.revoke(club,resource,id,agent),
    access:async token=>/^[\w-]{43}$/.test(token)?check(await db.access(club,resource,token)):null,
    approve:(session,book)=>issue(book===true,null,session),
    async renew(token,requested){
      if(typeof token!=='string'||!/^[-\w]{43}$/.test(token))return null;
      const current=await status();
      if(!current || (requested!==null && requested!==scope(current.booking) &&
        !(current.booking && requested==='baly.book baly.read')))return null;
      return issue(current.booking,token);
    }
  };
}

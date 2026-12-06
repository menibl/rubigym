// pg-pool may resolve end() after removing clients from its list, before their
// sockets finish closing. Track each client's actual 'end' event as well as
// the pool's own end promise, without calling client.end() a second time.
export function createPostgresPoolLifecycle(pool) {
  const disconnects=new Map();
  let closing=false,closePromise;
  pool.on('connect',client=>{
    if(disconnects.has(client))return;
    let resolve;
    const done=new Promise(finish=>{resolve=finish;});
    disconnects.set(client,{done,resolve});
    client.once('end',()=>{disconnects.delete(client);resolve();});
  });
  pool.on('error',error=>{
    if(closing && error?.code==='57P01')return;
    // Preserve failure behavior for every other idle-pool error, without
    // serializing the attached pg client/connection parameters into CI logs.
    const code=/^[A-Z0-9]{5}$/.test(error?.code || '') ? error.code:'UNKNOWN';
    throw Object.assign(new Error(`Unexpected PostgreSQL pool error (${code})`),{code});
  });
  return {
    close(){
      if(!closePromise){
        closing=true;
        closePromise=(async()=>{
          await pool.end();
          await Promise.all([...disconnects.values()].map(pending=>pending.done));
        })();
      }
      return closePromise;
    }
  };
}

const API='http://127.0.0.1:8791/api'
const jobs=await (await fetch(API+'/jobs')).json()
for (const j of jobs.filter(x=>x.id.startsWith('pf-'))) {
  const g=(await (await fetch(`${API}/jobs/${j.id}/gates`)).json()).gates.filter(x=>x.blocking)
  for (const x of g) await fetch(`${API}/jobs/${j.id}/approve`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({checkpoint:x.checkpoint,ref:x.ref})})
  const r=await fetch(`${API}/jobs/${j.id}/runs`,{method:'POST'}); if(!r.ok) console.log(j.id,r.status,(await r.text()).slice(0,100))
  for(let k=0;k<100;k++){const jb=await (await fetch(`${API}/jobs/${j.id}`)).json(); if(!jb.running)break; await new Promise(z=>setTimeout(z,200))}
}
const after=await (await fetch(API+'/jobs')).json(); console.log(after.length, after.filter(x=>x.last_run).length)

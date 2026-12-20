/* engine.js — Network Engine (VLAN, trunks, STP, port security, DHCP, ACL, static routes, Cisco-style CLI).
   Plain script (no ES modules) so it runs from file:// and GitHub Pages. Contains NO DOM code.
   Everything is private inside this function; the public surface is window.NetEngine (see the end of the file). */
(function(){
// ===== MODEL =====
let macSeq=0;const newMac=()=>{macSeq++;const h=('0000000000'+macSeq.toString(16)).slice(-8);return '00aa.'+h.slice(0,4)+'.'+h.slice(4);};
class Port{constructor(id){this.id=id;this.adminUp=true;this.mode='ACCESS';this.vlan=1;this.allowedVlans=[1];this.native=1;this.connectedTo=null;this.ip=null;this.mask=null;this.routed=false;}}
class Device{constructor(id,type,name,n=1){this.id=id;this.type=type;this.name=name;this.ports=new Map();for(let i=1;i<=n;i++)this.ports.set('p'+i,new Port('p'+i));this.ip=null;this.mask=null;this.gateway=null;this.svis=[];this.routes=[];this.ipRouting=false;this.vlans=new Map([[1,'default']]);this.mac=newMac();this.arp=new Map();this.macTable=new Map();this.startup=null;this.label0=name;this.stpPrio=new Map();this.stpOff=new Set();this.stpMode='pvst';this.dhcpPools=[];this.dhcpExcl=[];this.dhcpBind=new Map();this.aclList=[];for(const p of this.ports.values())p.mac=newMac();}}
class Network{
  constructor(){this.devices=new Map();}
  add(d){this.devices.set(d.id,d);return d;}
  get(id){return this.devices.get(id);}
  connect(a,pa,b,pb){const A=this.get(a),B=this.get(b);if(!A||!B)throw Error('Unknown device');const x=A.ports.get(pa),y=B.ports.get(pb);
    if(!x||!y)throw Error('Port not found');if(x.connectedTo||y.connectedTo)throw Error('Port already in use');
    x.connectedTo={deviceId:b,portId:pb};y.connectedTo={deviceId:a,portId:pa};}
  disconnect(a,pa){const x=this.get(a).ports.get(pa);if(!x.connectedTo)return;const q=this.get(x.connectedTo.deviceId).ports.get(x.connectedTo.portId);q.connectedTo=null;x.connectedTo=null;}
}
// ===== HELPERS =====
const isSw=d=>d.type==='SW_L2'||d.type==='SW_L3';
const label=(d,p)=>d.name+':'+p.id;
const F=(code,reason,hint,where)=>({success:false,code,reason,hint:hint||'',where:where||''});
const D=d=>({ok:true,dest:d});
const validIp=ip=>typeof ip==='string'&&/^(\d{1,3}\.){3}\d{1,3}$/.test(ip)&&ip.split('.').every(o=>+o<=255);
const ipInt=ip=>ip.split('.').reduce((a,o)=>a*256+(+o),0);
const validMask=m=>validIp(m)&&/^1*0*$/.test(('0'.repeat(32)+ipInt(m).toString(2)).slice(-32));
const inSubnet=(ip,n,m)=>((ipInt(ip)&ipInt(m))>>>0)===((ipInt(n)&ipInt(m))>>>0);
const prefixLen=m=>ipInt(m).toString(2).split('1').length-1;
function lpm(routes,dst){let b=null,l=-1;for(const r of routes)if(inSubnet(dst,r.network,r.mask)&&prefixLen(r.mask)>l){b=r;l=prefixLen(r.mask);}return b;}
const peer=(net,p)=>{if(!p.connectedTo)return null;const d=net.get(p.connectedTo.deviceId);return{d,p:d.ports.get(p.connectedTo.portId)};};
const carries=(p,v)=>p.routed?false:p.mode==='TRUNK'?p.allowedVlans.includes(v):p.vlan===v;
const linkUp=(net,p)=>{const q=peer(net,p);return !!q&&p.adminUp&&q.p.adminUp&&!p.errDisabled&&!q.p.errDisabled;};
const sviUp=(d,s)=>s.adminUp!==false&&d.vlans.has(s.vlanId)&&[...d.ports.values()].some(p=>!p.routed&&p.connectedTo&&p.adminUp&&carries(p,s.vlanId));
// VLAN seen by an endpoint (null = direct cable, no switch). Trunk => untagged => native VLAN.
function attachVlan(net,port){const q=peer(net,port);if(!q||!isSw(q.d)||q.p.routed)return null;return q.p.mode==='TRUNK'?q.p.native:q.p.vlan;}
function linkCheck(a,pa,b,pb,v){
  for(const[d,p]of[[a,pa],[b,pb]])if(p.errDisabled)return F('ERR_DISABLED',label(d,p)+' is err-disabled (port security violation)','Remove the cause, then recover the port with: shutdown, then no shutdown.',label(d,p));
  for(const[d,p]of[[a,pa],[b,pb]])if(!p.adminUp)return F('LINK_DOWN',label(d,p)+' is administratively down','Enable the port (no shutdown).',label(d,p));
  if(isSw(a)&&isSw(b)&&!pa.routed&&!pb.routed&&pa.mode!==pb.mode)return F('TRUNK_ACCESS_MISMATCH',`${label(a,pa)} is ${pa.mode} but ${label(b,pb)} is ${pb.mode}`,'Configure both ends of the link with the same mode.',label(a,pa));
  for(const[d,p]of[[a,pa],[b,pb]])if(isSw(d)&&!p.routed&&v!==null&&!d.vlans.has(v))return F('VLAN_NOT_IN_DB',`VLAN ${v} does not exist on ${d.name}`,`Create it with: vlan ${v}`,d.name);
  for(const[d,p]of[[a,pa],[b,pb]])if(isSw(d)&&!p.routed&&v!==null&&!carries(p,v))
    return p.mode==='TRUNK'?F('VLAN_NOT_ALLOWED_ON_TRUNK',`VLAN ${v} is not allowed on trunk ${label(d,p)}`,`Add VLAN ${v} to the allowed VLAN list.`,label(d,p))
      :F('VLAN_MISMATCH',`${label(d,p)} is in VLAN ${p.vlan}, not VLAN ${v}`,'Put both ends in the same VLAN.',label(d,p));
  return null;}
// ===== L2 =====
function flood(net,v,dev,port,smac){
  const seen=new Set(),q=[],eps=[],sws=new Map(),blocks=[],skips=[],psRes=new Map(),stp=v===null?null:stpCompute(net,v);
  if(port)q.push({d:dev,p:port,path:[dev.name]});
  else for(const p of dev.ports.values()){if(!p.connectedTo||!carries(p,v)||(stp&&stp.blk(dev,p)))continue;
    if(!p.adminUp){blocks.push(F('LINK_DOWN',label(dev,p)+' is administratively down','Enable the port (no shutdown).',label(dev,p)));continue;}
    q.push({d:dev,p,path:[dev.name]});}
  while(q.length){const{d,p,path,hops=[]}=q.shift();const k=d.id+':'+p.id;if(seen.has(k))continue;seen.add(k);
    const n=peer(net,p);if(!n)continue;
    const bad=linkCheck(d,p,n.d,n.p,v);if(bad){blocks.push(bad);continue;}
    const np=[...path,n.d.name];
    if(isSw(n.d)&&!n.p.routed){if(smac){const pk=n.d.id+':'+n.p.id;let pv=psRes.get(pk);if(pv===undefined){pv=psCheck(n.d,n.p,smac,v);psRes.set(pk,pv);}if(pv){blocks.push(pv);continue;}}
      if(stp&&stp.blk(n.d,n.p))continue;
      if(!sws.has(n.d.id))sws.set(n.d.id,{d:n.d,hops:hops.concat([[n.d,n.p,null]])});
      for(const x of n.d.ports.values()){if(x===n.p||!x.connectedTo)continue;
        if(!carries(x,v)){if(x.mode==='TRUNK')skips.push(F('VLAN_NOT_ALLOWED_ON_TRUNK',`VLAN ${v} is not allowed on trunk ${label(n.d,x)}`,`Add VLAN ${v} to the allowed VLAN list.`,label(n.d,x)));continue;}
        if(stp&&stp.blk(n.d,x))continue;q.push({d:n.d,p:x,path:np,hops:hops.concat([[n.d,n.p,x]])});}
    }else eps.push({d:n.d,p:n.p,path:np,hops});}
  return{eps,sws,blocks,skips};}
function locate(net,ip){for(const d of net.devices.values()){
  if(d.type==='PC'&&d.ip===ip)return{d,port:d.ports.get('p1')};
  for(const p of d.ports.values())if((d.type==='ROUTER'||(d.type==='SW_L3'&&p.routed))&&p.ip===ip)return{d,port:p};
  for(const s of d.svis)if(s.ip===ip)return{d,vlan:s.vlanId};}return null;}
// ARP: find ip inside the segment; otherwise explain WHY it is not reachable.
// ARP + MAC learning: after a successful resolve, switches on the path learn both MACs and both hosts cache each other
function resolve(net,from,port,v,ip,sip,smac){
  const r=resolve0(net,from,port,v,ip,smac);
  if(r.ok&&r.hops){for(const h of r.hops){h[0].macTable.set(v+'|'+smac,h[1].id);if(h[2])h[0].macTable.set(v+'|'+r.dmac,h[2].id);}
    from.arp.set(ip,r.dmac);if(sip)r.host.d.arp.set(sip,smac);}
  return r;}
function resolve0(net,from,port,v,ip,smac){
  if(v!==null){stpGuard(net);const sc=stpCompute(net,v);if(sc.storm)return F('BROADCAST_STORM',`Layer-2 loop in VLAN ${v} (${sc.storm}): broadcast frames circulate forever and the MAC tables keep flapping`,`Spanning tree normally blocks redundant links. Re-enable it (spanning-tree vlan ${v}) or remove the extra cable.`,sc.storm);}
  if(port&&!port.connectedTo)return F('NO_CABLE',label(from,port)+' has no cable connected','Connect a cable to this port.',label(from,port));
  const f=flood(net,v,from,port,smac);
  for(const e of f.eps){
    if(e.d.type==='PC'&&e.d.ip===ip)return{ok:true,host:{d:e.d},path:e.path,hops:e.hops,dmac:e.p.mac};
    if((e.d.type==='ROUTER'||(e.d.type==='SW_L3'&&e.p.routed))&&e.p.ip===ip)return{ok:true,host:{d:e.d},path:e.path,hops:e.hops,dmac:e.p.mac,ing:{port:e.p}};}
  for(const s of f.sws.values())if(s.d.type==='SW_L3'&&s.d.svis.some(x=>x.ip===ip&&x.vlanId===v))return{ok:true,host:{d:s.d},path:[from.name,s.d.name],hops:s.hops,dmac:s.d.mac,ing:{svi:s.d.svis.find(x=>x.ip===ip&&x.vlanId===v)}};
  const pb=f.blocks.find(b=>b.code==='PORT_SECURITY'||b.code==='ERR_DISABLED');if(pb)return pb;if(f.blocks.length)return f.blocks[0];
  const o=locate(net,ip);
  if(!o)return F('NO_HOST',`No device in the network has IP ${ip}`,'Check the IP address for typos.');
  if(o.port&&!o.port.connectedTo)return F('NO_CABLE',`${o.d.name} (${ip}) has no cable connected`,'Connect a cable to its port.',o.d.name);
  const ov=o.port?attachVlan(net,o.port):o.vlan;
  if(v!==null&&ov!==null&&ov!==v)return F('VLAN_MISMATCH',`${from.name} is in VLAN ${v} but ${o.d.name} (${ip}) is in VLAN ${ov}`,'Put both devices in the same VLAN, or route between the VLANs.',o.d.name);
  if(f.skips.length)return f.skips[0];
  return F('NO_L2_PATH',`No Layer-2 path to ${ip} inside VLAN ${v}`,'Check cables and the trunk allowed VLANs between switches.');}
// ===== L3 =====
function ifaces(net,d){
  if(d.type==='ROUTER')return[...d.ports.values()].filter(p=>p.ip).map(p=>({ip:p.ip,mask:p.mask,port:p,v:attachVlan(net,p),up:linkUp(net,p),name:label(d,p)}));
  return d.svis.filter(s=>s.ip).map(s=>({ip:s.ip,mask:s.mask,port:null,svi:s,v:s.vlanId,up:sviUp(d,s),name:d.name+':Vlan'+s.vlanId})).concat(d.type==='SW_L3'?[...d.ports.values()].filter(p=>p.routed&&p.ip).map(p=>({ip:p.ip,mask:p.mask,port:p,v:attachVlan(net,p),up:linkUp(net,p),name:label(d,p)})):[]);}
function routeAt(net,d,dst,c){const ing=c.ing;c.ing=null;
  if(c.seen.has(d.id))return F('ROUTING_LOOP',`Routing loop: the packet returned to ${d.name} (${[...c.hops,d.name].join(' > ')})`,'Two devices point at each other for this network. Fix the static routes.',d.name);
  c.seen.add(d.id);c.hops.push(d.name);
  if(d.type==='SW_L3'&&!d.ipRouting)return F('ROUTING_DISABLED',d.name+' has IP routing disabled','Enable it with: ip routing',d.name);
  const pk=aclPkt(c,dst),ia=ing&&(ing.port?ing.port.accIn:ing.svi&&ing.svi.accIn);if(ia){const ar=aclEval(d,ia,pk);if(ar&&ar.action==='deny')return aclDeny(d,ing,ia,ar,'inbound');}
  const I=ifaces(net,d),mark=i=>{if(d.id===c.src&&!c.srcIp)c.srcIp=i.ip;};
  if(I.some(i=>i.ip===dst&&i.up))return D(d);
  const con=I.find(i=>inSubnet(dst,i.ip,i.mask));
  if(con){mark(con);if(!con.up)return F('IFACE_DOWN',`${con.name} (${con.ip}) is down`,'Check the cable and that the port is not shut down.',con.name);
    const ao=aclOut(d,con,pk,ing);if(ao)return ao;const r=resolve(net,d,con.port,con.v,dst,con.ip,con.port?con.port.mac:d.mac);c.ing=r.ok?r.ing:null;if(!r.ok)return r;c.path.push(r.path.join(' > '));const x=aclIn(r.host.d,r.ing,pk);return x||D(r.host.d);}
  const rt=lpm(d.routes,dst);
  if(!rt)return F('NO_ROUTE',`${d.name} has no route to ${dst}`,'Add a static route: ip route <network> <mask> <next-hop>',d.name);
  const eg=I.find(i=>inSubnet(rt.nextHop,i.ip,i.mask));
  if(!eg)return F('NEXTHOP_NOT_CONNECTED',`Next hop ${rt.nextHop} is not on a network directly connected to ${d.name}`,'The next hop must be inside a connected subnet.',d.name);
  mark(eg);
  if(!eg.up)return F('IFACE_DOWN',`${eg.name} (${eg.ip}) is down`,'Check the cable and that the port is not shut down.',eg.name);
  const ao=aclOut(d,eg,pk,ing);if(ao)return ao;const r=resolve(net,d,eg.port,eg.v,rt.nextHop,eg.ip,eg.port?eg.port.mac:d.mac);c.ing=r.ok?r.ing:null;if(!r.ok)return r;c.path.push(r.path.join(' > '));
  if(rt.nextHop===dst){const x=aclIn(r.host.d,r.ing,pk);return x||D(r.host.d);}
  if(r.host.d.type==='PC')return F('NEXTHOP_NOT_ROUTER',`Next hop ${rt.nextHop} is a PC, not a router`,'Point the route at a router or L3 switch address.',d.name);
  return routeAt(net,r.host.d,dst,c);}
function send(net,s,dst,c){
  if(s.type!=='PC')return routeAt(net,s,dst,c);
  if(!validIp(s.ip)||!validMask(s.mask))return F('INVALID_IP',s.name+' has an invalid IP address or mask','Use a valid address like 192.168.1.10 with a mask like 255.255.255.0.',s.name);
  c.srcIp=s.ip;if(dst===s.ip)return D(s);
  const p=s.ports.get('p1'),local=inSubnet(dst,s.ip,s.mask);let nh=dst;
  if(!local){
    if(!s.gateway)return F('NO_GATEWAY',`${s.name} needs a default gateway to reach ${dst} (different subnet)`,'Set the default gateway to the router or SVI address in the PC subnet.',s.name);
    if(!validIp(s.gateway)||!inSubnet(s.gateway,s.ip,s.mask))return F('GATEWAY_OFF_SUBNET',`Gateway ${s.gateway} is not in the subnet of ${s.name}`,'The gateway must be in the same subnet as the PC.',s.name);
    nh=s.gateway;}
  const r=resolve(net,s,p,attachVlan(net,p),nh,s.ip,p.mac);c.ing=r.ok?r.ing:null;if(!r.ok)return r;
  c.hops.push(s.name);c.path.push(r.path.join(' > '));
  if(local){const x=aclIn(r.host.d,r.ing,aclPkt(c,dst));return x||D(r.host.d);}
  if(r.host.d.type==='PC')return F('GATEWAY_NOT_ROUTER',`Gateway ${nh} belongs to a PC (${r.host.d.name}), not a router`,'Use the router or SVI address as the gateway.',s.name);
  return routeAt(net,r.host.d,dst,c);}
// ===== PING = request + reply =====
function ping(net,srcId,dst,opt){
  const s=net.get(srcId);
  if(!validIp(dst))return Object.assign(F('INVALID_IP',`Destination ${dst} is not a valid IPv4 address`,'Use the form a.b.c.d with each part 0-255.'),{kind:'Error',path:[]});
  const o=opt||{proto:'icmp'},c={hops:[],path:[],seen:new Set(),src:s.id,srcIp:null,proto:o.proto,icmp:o.proto==='icmp'?'echo':null,sport:o.sport||0,dport:o.dport||0,est:false};
  const f=send(net,s,dst,c);
  if(!f.dest)return Object.assign({},f,{kind:'Destination unreachable',path:c.path});
  const rc={hops:[],path:[],seen:new Set(),src:f.dest.id,srcIp:null,proto:o.proto,icmp:o.proto==='icmp'?'echo-reply':null,sport:o.dport||0,dport:o.sport||0,est:o.proto==='tcp'};
  const b=f.dest===s?D(s):send(net,f.dest,c.srcIp,rc);
  if(!b.dest)return{success:false,code:b.code==='ACL_DENIED'?'ACL_DENIED':'NO_RETURN_ROUTE',kind:'Request timed out',cause:b.code,
    reason:`${f.dest.name} received the request but cannot reply: ${b.reason}`,hint:b.hint,where:b.where,path:c.path};
  return{success:true,code:'OK',kind:'Reply received',reason:o.proto==='tcp'?'TCP connection established':'Reply received',hint:'',where:'',path:c.path};}

// ===== CLI (basic Cisco-style commands on top of the engine) =====
const NL=String.fromCharCode(10);
const ALL=Array.from({length:4094},(_,i)=>i+1);
const pad=(s,n)=>{s=String(s);while(s.length<n)s+=' ';return s;};
const intIp=n=>[n>>>24,(n>>>16)&255,(n>>>8)&255,n&255].join('.');
const netOf=(ip,m)=>intIp((ipInt(ip)&ipInt(m))>>>0);
const vid=s=>{const n=+s;return /^[0-9]+$/.test(s)&&n>=1&&n<=4094?n:null;};
const vlist=s=>{const r=[];for(const x of s.split(',')){const m=/^([0-9]+)(?:-([0-9]+))?$/.exec(x);if(!m)return null;const a=+m[1],b=m[2]?+m[2]:a;if(a<1||b>4094||a>b)return null;for(let i=a;i<=b;i++)r.push(i);}return r;};
const fmt=l=>{const s=Array.from(new Set(l)).sort((a,b)=>a-b),r=[];for(let i=0;i<s.length;){let j=i;while(s[j+1]===s[j]+1)j++;r.push(j>i?s[i]+'-'+s[j]:''+s[i]);i=j+1;}return r.join(',')||'none';};
const gi=p=>'Gi0/'+p.id.slice(1);
const E=m=>{throw Error(m);};
const MN={user:'user EXEC mode',priv:'privileged EXEC mode (type enable)',config:'global configuration mode (type configure terminal)',if:'interface configuration mode (type interface <name>)',vlan:'VLAN configuration mode (type vlan <id>)',dhcp:'DHCP pool configuration mode (type ip dhcp pool <name>)',acl:'ACL configuration mode (type ip access-list standard|extended <name>)'};
const KN={P:'PC',S:'L2 switch',L:'L3 switch',R:'router'};
function match(t,pat){const p=pat.split(' '),vr=p[p.length-1]==='<*>';if(vr?t.length<p.length:p.length!==t.length)return null;const a=[];for(let i=0;i<p.length;i++){if(vr&&i===p.length-1){a.push(t.slice(i));break;}if(p[i][0]==='<')a.push(t[i]);else if(p[i].indexOf(t[i].toLowerCase())!==0)return null;}return a;}
function doPing(c,ip){const r=ping(c.net,c.d.id,ip),L=['Sending 5, 100-byte ICMP Echos to '+ip+', timeout is 2 seconds:'];
  if(r.success)L.push('!!!!!','Success rate is 100 percent (5/5)');
  else{L.push((r.kind==='Destination unreachable'?'UUUUU':'.....'),'Success rate is 0 percent (0/5)','Why: '+r.reason);if(r.hint)L.push('Hint: '+r.hint);}
  return L;}
const swp=c=>{const p=c.cur.p||E('% Switchport commands apply to physical ports, not to SVIs.');if(p.routed)E('% Command rejected: '+gi(p)+' is a routed port (no switchport). Make it a Layer-2 port first with: switchport');return p;};
// no switchport / switchport: routed (Layer-3) physical ports on L3 switches. Also exported so a UI can call it directly.
function setRouted(d,p,on){
  if(d.type==='ROUTER')E('% switchport / no switchport are not supported on a router: its ports are always Layer-3. Just configure ip address on them.');
  if(d.type==='PC')E('% switchport / no switchport are not supported on a PC.');
  if(d.type==='SW_L2'){if(on)E('% no switchport (routed port) is supported only on L3 switches. This is an L2 switch: its ports are always Layer-2 switchports.');return;}
  if(on){p.routed=true;p.mode='ACCESS';p.vlan=1;p.allowedVlans=[1];p.native=1;p.ps=null;p.portfast=false;p.bpduguard=false;return;}
  p.routed=false;p.mode='ACCESS';p.vlan=1;p.allowedVlans=[1];p.native=1;p.ip=null;p.mask=null;p.helper=null;p.accIn=null;p.accOut=null;}
const adm=(c,up)=>{const x=c.cur.p||c.cur.s,nm=c.cur.p?gi(c.cur.p):'Vlan'+c.cur.s.vlanId;x.adminUp=up;if(c.cur.p){const q=c.cur.p;if(!up){q.errDisabled=false;if(q.ps)q.ps.secure=q.ps.secure.filter(s=>s.type!=='dynamic');}else if(q.errDisabled)return 'Note: this port is err-disabled. Recover it with: shutdown, then no shutdown.';}
  return !up?'%LINK-5-CHANGED: Interface '+nm+', changed state to administratively down':(c.cur.p&&!c.cur.p.connectedTo?'':'%LINK-5-CHANGED: Interface '+nm+', changed state to up');};
const PG=(c,a)=>doPing(c,a[0]);
const PCIP=(c,a)=>{if(!validIp(a[0])||!validMask(a[1]))E('% Invalid IP address or mask. Example: ip 192.168.1.10 255.255.255.0');
  if(a[2]!==undefined){if(!validIp(a[2]))E('% Invalid gateway address.');c.d.gateway=a[2];}c.d.ip=a[0];c.d.mask=a[1];};
// [modes, device kinds (P=PC S=L2sw L=L3sw R=router), pattern, handler]
const CMDS=[
['user','SLR','enable',c=>{c.mode='priv';}],
['priv','SLR','configure terminal',c=>{c.mode='config';return 'Enter configuration commands, one per line. End with CNTL/Z.';}],
['user,priv,config,if,vlan,dhcp,acl','SLR','exit',c=>{c.mode={priv:'user',config:'priv',if:'config',vlan:'config',dhcp:'config',acl:'config'}[c.mode]||'user';}],
['config,if,vlan,dhcp,acl','SLR','end',c=>{c.mode='priv';}],
['config,if,vlan','SLR','interface <i>',(c,a)=>{const m=/^(?:gigabitethernet|gi|g|fastethernet|fa|f)0[/]([0-9]+)$/i.exec(a[0]),p=m&&c.d.ports.get('p'+m[1]);
  if(!p)E('% Invalid interface. Use the form Gi0/1 (this device has Gi0/1 to Gi0/'+c.d.ports.size+').');c.mode='if';c.cur={p};}],
['config,if,vlan','L','interface vlan <id>',(c,a)=>{const n=vid(a[0])||E('% Invalid VLAN ID (use 1-4094).');let s=c.d.svis.find(x=>x.vlanId===n);
  if(!s){s={vlanId:n,ip:null,mask:null,adminUp:false};c.d.svis.push(s);}c.mode='if';c.cur={s};}],
['config,if,vlan','SL','vlan <id>',(c,a)=>{const n=vid(a[0])||E('% Invalid VLAN ID (use 1-4094).');if(!c.d.vlans.has(n))c.d.vlans.set(n,'VLAN'+('000'+n).slice(-4));c.mode='vlan';c.vid=n;}],
['vlan','SL','name <n>',(c,a)=>{c.d.vlans.set(c.vid,a[0]);}],
['config','SL','no vlan <id>',(c,a)=>{const n=vid(a[0])||E('% Invalid VLAN ID (use 1-4094).');if(n===1)E('% Default VLAN 1 may not be deleted.');c.d.vlans.delete(n);
  return 'Note: ports still assigned to VLAN '+n+' stay in it but are inactive until the VLAN is created again.';}],
['if','SLR','shutdown',c=>adm(c,false)],
['if','SLR','no shutdown',c=>adm(c,true)],
['if','SL','switchport mode access',c=>{swp(c).mode='ACCESS';}],
['if','SL','switchport mode trunk',c=>{const p=swp(c);if(p.mode!=='TRUNK')p.allowedVlans=ALL.slice();p.mode='TRUNK';}],
['if','SL','switchport access vlan <v>',(c,a)=>{const p=swp(c),n=vid(a[0])||E('% Invalid VLAN ID (use 1-4094).');p.vlan=n;
  if(!c.d.vlans.has(n)){c.d.vlans.set(n,'VLAN'+('000'+n).slice(-4));return '% Access VLAN does not exist. Creating vlan '+n;}}],
['if','SL','switchport trunk allowed vlan <l>',(c,a)=>{const p=swp(c),l=vlist(a[0])||E('% Invalid VLAN list. Example: 10,20 or 10-15');p.allowedVlans=l;}],
['if','SL','switchport trunk allowed vlan add <l>',(c,a)=>{const p=swp(c),l=vlist(a[0])||E('% Invalid VLAN list. Example: 10,20 or 10-15');p.allowedVlans=Array.from(new Set(p.allowedVlans.concat(l)));}],
['if','SL','switchport trunk native vlan <v>',(c,a)=>{const p=swp(c);p.native=vid(a[0])||E('% Invalid VLAN ID (use 1-4094).');}],
['if','RL','ip address <i> <m>',(c,a)=>{if(!validIp(a[0])||!validMask(a[1]))E('% Invalid IP address or mask. Example: ip address 192.168.1.1 255.255.255.0');
  if(c.cur.s){c.cur.s.ip=a[0];c.cur.s.mask=a[1];return;}
  if(c.d.type!=='ROUTER'&&!c.cur.p.routed)E('% '+gi(c.cur.p)+' is a Layer-2 switchport and cannot hold an IP address. Either (1) put the address on an SVI: interface vlan <id>, then ip address ... or (2) turn this port into a routed port first: no switchport');
  c.cur.p.ip=a[0];c.cur.p.mask=a[1];}],
['config','L','ip routing',c=>{c.d.ipRouting=true;}],
['config','L','no ip routing',c=>{c.d.ipRouting=false;}],
['config','LR','ip route <n> <m> <h>',(c,a)=>{if(!validIp(a[0])||!validMask(a[1])||!validIp(a[2]))E('% Invalid address or mask. Example: ip route 192.168.3.0 255.255.255.0 172.16.0.2');
  if(netOf(a[0],a[1])!==a[0])E('% Inconsistent address and mask (the network should be '+netOf(a[0],a[1])+').');
  if(!c.d.routes.some(r=>r.network===a[0]&&r.mask===a[1]&&r.nextHop===a[2]))c.d.routes.push({network:a[0],mask:a[1],nextHop:a[2]});}],
['user,priv','LR','ping <i>',PG],
['user','P','ping <i>',PG],
['user','P','ip <i> <m>',PCIP],
['user','P','ip <i> <m> <g>',PCIP],
['user','P','show ip',c=>['IP address : '+(c.d.ip||'not set'),'Subnet mask: '+(c.d.mask||'not set'),'Gateway    : '+(c.d.gateway||'not set')]],
['user,priv','SL','show vlan brief',c=>{const L=['VLAN Name                        Status    Ports','---- ------------------------------- --------- ---------------'];
  for(const[id,nm]of Array.from(c.d.vlans).sort((x,y)=>x[0]-y[0]))L.push(pad(id,5)+pad(nm,32)+pad('active',10)+Array.from(c.d.ports.values()).filter(p=>!p.routed&&p.mode==='ACCESS'&&p.vlan===id).map(gi).join(', '));return L;}],
['user,priv','SLR','show ip interface brief',c=>{const L=[pad('Interface',12)+pad('IP-Address',16)+pad('Status',22)+'Protocol'],st=(adm,up)=>adm===false?['administratively down','down']:up?['up','up']:['down','down'];
  for(const p of c.d.ports.values()){const s=st(p.adminUp,linkUp(c.net,p));L.push(pad(gi(p),12)+pad(p.ip||'unassigned',16)+pad(s[0],22)+s[1]);}
  for(const v of c.d.svis){const s=st(v.adminUp,sviUp(c.d,v));L.push(pad('Vlan'+v.vlanId,12)+pad(v.ip||'unassigned',16)+pad(s[0],22)+s[1]);}return L;}],
['user,priv','LR','show ip route',c=>{if(c.d.type==='SW_L3'&&!c.d.ipRouting)return ['IP routing is not enabled (use: ip routing)'];
  const I=ifaces(c.net,c.d),L=['Codes: C - connected, S - static'];
  for(const i of I)if(i.up)L.push('C    '+netOf(i.ip,i.mask)+'/'+prefixLen(i.mask)+' is directly connected, '+(i.port?gi(i.port):'Vlan'+i.v));
  for(const r of c.d.routes)if(I.some(i=>i.up&&inSubnet(r.nextHop,i.ip,i.mask)))L.push('S    '+r.network+'/'+prefixLen(r.mask)+' [1/0] via '+r.nextHop);return L;}],
['user,priv','SL','show interfaces trunk',c=>{const L=[pad('Port',10)+pad('Mode',8)+pad('Native',8)+'Allowed vlans'];
  for(const p of c.d.ports.values())if(p.mode==='TRUNK')L.push(pad(gi(p),10)+pad('on',8)+pad(p.native,8)+fmt(p.allowedVlans));return L.length>1?L:['(no trunk ports)'];}],
];
const WR=c=>{c.d.startup=JSON.stringify(cfgOf(c.d));return ['Building configuration...','[OK]'];};
CMDS.push(
['priv','SLR','write',WR],['priv','SLR','write memory',WR],['priv','SLR','copy running-config startup-config',WR],
['user,priv','SL','show vlan',CMDS.find(r=>r[2]==='show vlan brief')[3]],
['priv','SLR','configure',c=>{c.mode='config';return 'Enter configuration commands, one per line. End with CNTL/Z.';}],
['config','SLR','hostname <n>',(c,a)=>{c.d.name=a[0];}]
);
class Cli{
  constructor(net,id){this.net=net;this.d=net.get(id);this.k={PC:'P',SW_L2:'S',SW_L3:'L',ROUTER:'R'}[this.d.type];this.mode='user';this.cur=null;this.vid=null;}
  get prompt(){const n=this.d.name;if(this.k==='P')return n+'>';return n+({user:'>',priv:'#',config:'(config)#',if:'(config-if)#',vlan:'(config-vlan)#',dhcp:'(dhcp-config)#',acl:'(config-'+((this.d.aclList.find(x=>x.name===this.acl)||{type:'extended'}).type==='standard'?'std':'ext')+'-nacl)#'})[this.mode];}
  exec(line){stpGuard(this.net);
    const t=line.trim().split(/ +/).filter(Boolean);if(!t.length)return '';
    if(t[0].toLowerCase()==='do'&&t.length>1&&['config','if','vlan','dhcp','acl'].indexOf(this.mode)>=0){const m=this.mode;this.mode='priv';const r=this.exec(t.slice(1).join(' '));this.mode=m;return r;}
    const mine=CMDS.filter(r=>r[1].indexOf(this.k)>=0),rows=mine.filter(r=>r[0].split(',').indexOf(this.mode)>=0),hits=rows.filter(r=>match(t,r[2]));
    if(hits.length>1){const ar=r=>r[2].split('<').length,m=Math.min.apply(null,hits.map(ar)),best=hits.filter(r=>ar(r)===m);if(best.length>1)return '% Ambiguous command: '+line;hits.length=0;hits.push(best[0]);}
    if(hits.length){try{const o=hits[0][3](this,match(t,hits[0][2]));return Array.isArray(o)?o.join(NL):(o||'');}catch(e){return e.message;}}
    const oth=mine.filter(r=>match(t,r[2]));
    if(oth.length)return '% Invalid input: this command is not available in the current mode.'+NL+'Hint: it works in '+MN[oth[0][0].split(',')[0]]+'.'+(this.mode!=='user'&&this.mode!=='priv'&&oth[0][0].indexOf('priv')>=0?' From here you can also type: do '+line.trim():'');
    if(CMDS.some(r=>match(t,r[2])))return '% Invalid input: this command is not supported on a '+KN[this.k]+'.';
    if(rows.some(r=>{const p=r[2].split(' ');return t.length<p.length&&match(t,p.slice(0,t.length).join(' '));}))return '% Incomplete command.';
    return '% Invalid input detected: '+line+NL+'Hint: check the spelling, or use a command valid in the current mode.';
  }
}

// ===== FOUNDATION: save/load JSON, running-config, startup-config, reload =====
const portKeys=['adminUp','mode','vlan','allowedVlans','native','ip','mask','portfast','bpduguard','helper','accIn','accOut','routed'];
function cfgOf(d){return{acl:JSON.parse(JSON.stringify(d.aclList)),dhcp:{pools:d.dhcpPools.map(p=>Object.assign({},p)),excl:d.dhcpExcl.map(e=>e.slice())},stp:{prio:Array.from(d.stpPrio),off:Array.from(d.stpOff),mode:d.stpMode},name:d.name,ipRouting:d.ipRouting,vlans:Array.from(d.vlans),svis:d.svis.map(s=>Object.assign({},s)),routes:d.routes.map(r=>Object.assign({},r)),ip:d.ip,mask:d.mask,gateway:d.gateway,
  ports:Array.from(d.ports.values()).map(p=>{const o={id:p.id};portKeys.forEach(k=>{o[k]=Array.isArray(p[k])?p[k].slice():p[k];});o.ps=p.ps?{max:p.ps.max,mode:p.ps.mode,sticky:p.ps.sticky,secure:p.ps.secure.filter(s=>s.type!=='dynamic').map(s=>Object.assign({},s))}:null;return o;})};}
function applyCfg(d,c){d.name=c.name;d.stpPrio=new Map(c.stp.prio);d.stpOff=new Set(c.stp.off);d.stpMode=c.stp.mode;d.dhcpPools=c.dhcp.pools.map(p=>Object.assign({},p));d.dhcpExcl=c.dhcp.excl.map(e=>e.slice());d.aclList=JSON.parse(JSON.stringify(c.acl||[]));d.ipRouting=c.ipRouting;d.vlans=new Map(c.vlans);d.svis=c.svis.map(s=>Object.assign({},s));d.routes=c.routes.map(r=>Object.assign({},r));d.ip=c.ip;d.mask=c.mask;d.gateway=c.gateway;
  c.ports.forEach(o=>{const p=d.ports.get(o.id);if(p){portKeys.forEach(k=>{p[k]=Array.isArray(o[k])?o[k].slice():o[k];});p.ps=o.ps?{max:o.ps.max,mode:o.ps.mode,sticky:o.ps.sticky,secure:o.ps.secure.map(s=>Object.assign({},s)),violations:0,last:''}:null;p.errDisabled=false;p.routed=!!p.routed;}});}
function saveNet(n){return JSON.stringify({version:1,devices:Array.from(n.devices.values()).map(d=>({id:d.id,type:d.type,label0:d.label0,mac:d.mac,cfg:cfgOf(d),startup:d.startup,dhcpBind:Array.from(d.dhcpBind),arp:Array.from(d.arp),macTable:Array.from(d.macTable),
  ports:Array.from(d.ports.values()).map(p=>({id:p.id,mac:p.mac,connectedTo:p.connectedTo,errDisabled:p.errDisabled||false,ps:p.ps||null}))}))});}
function loadNet(s){const o=JSON.parse(s),n=new Network();if(o.version!==1)throw Error('Unsupported file version');
  for(const x of o.devices){const d=new Device(x.id,x.type,x.label0,0);d.mac=x.mac;d.label0=x.label0;d.startup=x.startup;d.dhcpBind=new Map(x.dhcpBind||[]);d.arp=new Map(x.arp);d.macTable=new Map(x.macTable);
    x.ports.forEach(q=>{const p=new Port(q.id);p.mac=q.mac;p.connectedTo=q.connectedTo;d.ports.set(q.id,p);});applyCfg(d,x.cfg);x.ports.forEach(q=>{const p=d.ports.get(q.id);p.errDisabled=q.errDisabled;p.ps=q.ps;});n.add(d);}return n;}
function factoryCfg(d){const f=new Device(d.id,d.type,d.label0,d.ports.size);if(d.type==='ROUTER')f.ports.forEach(p=>{p.adminUp=false;});return cfgOf(f);}
function renderCfg(type,c){const L=['!','hostname '+c.name,'!'];
  if(type==='SW_L3'&&c.ipRouting)L.push('ip routing','!');
  for(const v of c.vlans.slice().sort((a,b)=>a[0]-b[0]))if(v[0]!==1)L.push('vlan '+v[0],' name '+v[1],'!');
  {const st=c.stp;if(st.mode!=='pvst')L.push('spanning-tree mode '+st.mode,'!');st.prio.slice().sort((a,b)=>a[0]-b[0]).forEach(e=>L.push('spanning-tree vlan '+e[0]+' priority '+e[1]));st.off.forEach(v=>L.push('no spanning-tree vlan '+v));}
  for(const p of c.ports){L.push('interface GigabitEthernet0/'+p.id.slice(1));
    if(p.routed||type==='ROUTER'){if(p.routed)L.push(' no switchport');L.push(p.ip?' ip address '+p.ip+' '+p.mask:' no ip address');if(p.helper)L.push(' ip helper-address '+p.helper);if(p.accIn)L.push(' ip access-group '+p.accIn+' in');if(p.accOut)L.push(' ip access-group '+p.accOut+' out');}
    else if(p.mode==='TRUNK'){L.push(' switchport mode trunk');if(p.allowedVlans.length!==4094)L.push(' switchport trunk allowed vlan '+fmt(p.allowedVlans));if(p.native!==1)L.push(' switchport trunk native vlan '+p.native);}
    else if(p.vlan!==1)L.push(' switchport access vlan '+p.vlan,' switchport mode access');
    if(p.ps&&p.vlan===1)L.push(' switchport mode access');
    if(p.ps){L.push(' switchport port-security');if(p.ps.max!==1)L.push(' switchport port-security maximum '+p.ps.max);if(p.ps.mode!=='shutdown')L.push(' switchport port-security violation '+p.ps.mode);
      p.ps.secure.forEach(s=>{if(s.type==='static')L.push(' switchport port-security mac-address '+s.mac);});
      if(p.ps.sticky){L.push(' switchport port-security mac-address sticky');p.ps.secure.forEach(s=>{if(s.type==='sticky')L.push(' switchport port-security mac-address sticky '+s.mac);});}}
    if(p.portfast)L.push(' spanning-tree portfast');if(p.bpduguard)L.push(' spanning-tree bpduguard enable');
    if(!p.adminUp)L.push(' shutdown');L.push('!');}
  for(const s of c.svis){L.push('interface Vlan'+s.vlanId,s.ip?' ip address '+s.ip+' '+s.mask:' no ip address');if(s.helper)L.push(' ip helper-address '+s.helper);if(s.accIn)L.push(' ip access-group '+s.accIn+' in');if(s.accOut)L.push(' ip access-group '+s.accOut+' out');if(s.adminUp===false)L.push(' shutdown');L.push('!');}
  c.dhcp.excl.forEach(e=>L.push('ip dhcp excluded-address '+e[0]+(e[1]!==e[0]?' '+e[1]:'')));
  c.dhcp.pools.forEach(p=>{L.push('ip dhcp pool '+p.name);if(p.network)L.push(' network '+p.network+' '+p.mask);if(p.router)L.push(' default-router '+p.router);if(p.dns)L.push(' dns-server '+p.dns);if(p.lease!==1)L.push(' lease '+p.lease);L.push('!');});
  for(const r of c.routes)L.push('ip route '+r.network+' '+r.mask+' '+r.nextHop);
  aclLines(c.acl||[]).forEach(x=>L.push(x));
  L.push('!','end');return L.join(NL);}
function reloadDev(d){const had=d.startup?JSON.parse(d.startup):null,lost=renderCfg(d.type,cfgOf(d))!==renderCfg(d.type,had||factoryCfg(d));
  applyCfg(d,had||factoryCfg(d));d.arp=new Map();d.macTable=new Map();d.dhcpBind=new Map();d.aclList.forEach(a=>a.lines.forEach(l=>{l.hits=0;}));return lost;}
const arpOut=c=>{const L=['Protocol  Address          Hardware Addr'];Array.from(c.d.arp).forEach(e=>L.push(pad('Internet',10)+pad(e[0],17)+e[1]));return L.length>1?L:['(ARP cache is empty)'];};
CMDS.push(
['priv','SLR','show running-config',c=>'Building configuration...'+NL+NL+renderCfg(c.d.type,cfgOf(c.d))],
['priv','SLR','show startup-config',c=>c.d.startup?renderCfg(c.d.type,JSON.parse(c.d.startup)):'startup-config is not present'],
['priv','SLR','reload',c=>{const lost=reloadDev(c.d);c.mode='user';c.cur=null;return (lost?'Unsaved changes (not in startup-config) are lost.'+NL:'')+'Reload complete: '+c.d.name+' now runs its '+(c.d.startup?'startup-config.':'factory defaults (no config was saved).');}],
['user,priv','SL','show mac address-table',c=>{const L=['Vlan    Mac Address       Type     Ports'],rows=Array.from(c.d.macTable).map(e=>{const k=e[0].split('|');return [+k[0],k[1],e[1]];}).sort((a,b)=>a[0]-b[0]);
  rows.forEach(r=>L.push(pad(r[0],8)+pad(r[1],18)+pad('DYNAMIC',9)+'Gi0/'+r[2].slice(1)));return rows.length?L:['(MAC table is empty: no traffic has passed through yet)'];}],
['user,priv','LR','show arp',arpOut],['user','P','show arp',arpOut]
);

// ===== PORT SECURITY (violation modes: shutdown, restrict, protect) =====
function psCheck(sw,port,mac,v){const ps=port.ps;if(!ps)return null;
  if(ps.secure.some(s=>s.mac===mac))return null;
  if(ps.secure.length<ps.max){ps.secure.push({mac,type:ps.sticky?'sticky':'dynamic'});return null;}
  ps.last=mac;const L=(sw.syslog=sw.syslog||[]),nm=label(sw,port),g=gi(port),why='exceeds the maximum of '+ps.max+' secure MAC address(es)';
  if(ps.mode==='protect')return F('PORT_SECURITY',`Port security (protect) on ${nm}: frame from ${mac} silently dropped, it ${why}`,'Raise the maximum, add the MAC as secure, or use another port. Protect mode gives no log and no counter.',nm);
  ps.violations++;L.push('%PORT_SECURITY-2-PSECURE_VIOLATION: Security violation occurred, caused by MAC address '+mac+' on port GigabitEthernet0/'+port.id.slice(1)+'.');
  if(ps.mode==='restrict')return F('PORT_SECURITY',`Port security (restrict) on ${nm}: frame from ${mac} dropped, it ${why}; violation counter is now ${ps.violations}`,'The port stays up. See: show port-security and show logging.',nm);
  port.errDisabled=true;L.push('%PM-4-ERR_DISABLE: psecure-violation error detected on '+g+', putting '+g+' in err-disable state');
  return F('PORT_SECURITY',`Port security (shutdown) on ${nm}: frame from ${mac} ${why}; the port is now err-disabled`,'Remove the intruder, then recover the port: shutdown, then no shutdown.',nm);}
const NEWPS=()=>({max:1,mode:'shutdown',sticky:false,secure:[],violations:0,last:''});
const psOn=c=>{const p=swp(c);if(p.mode!=='ACCESS')E('% Command rejected: port security needs a static access port (switchport mode access).');return p;};
const psP=c=>{const p=swp(c);if(!p.ps)E('% Port security is not enabled on this port. Enable it first: switchport port-security');return p;};
const portOf=(c,w)=>{const m=/^(?:gigabitethernet|gi|g|fastethernet|fa|f)0[/]([0-9]+)$/i.exec(w),p=m&&c.d.ports.get('p'+m[1]);return p||E('% Invalid interface. Use the form Gi0/1.');};
CMDS.push(
['if','SL','switchport port-security',c=>{const p=psOn(c);if(!p.ps)p.ps=NEWPS();}],
['if','SL','no switchport port-security',c=>{swp(c).ps=null;}],
['if','SL','switchport port-security maximum <n>',(c,a)=>{const p=psP(c),n=+a[0];if(!/^[0-9]+$/.test(a[0])||n<1||n>4132)E('% Invalid maximum (use 1-4132).');
  if(n<p.ps.secure.length)E('% Maximum is lower than the '+p.ps.secure.length+' secure address(es) already stored. Remove them first.');p.ps.max=n;}],
['if','SL','switchport port-security violation <m>',(c,a)=>{const p=psP(c),m=['shutdown','restrict','protect'].find(x=>x.indexOf(a[0].toLowerCase())===0);
  if(!m)E('% Invalid violation mode. Use: shutdown, restrict or protect.');p.ps.mode=m;}],
['if','SL','switchport port-security mac-address sticky',c=>{const p=psP(c);p.ps.sticky=true;p.ps.secure.forEach(s=>{if(s.type==='dynamic')s.type='sticky';});}],
['if','SL','switchport port-security mac-address <m>',(c,a)=>{const p=psP(c),m=a[0].toLowerCase();if(!/^[0-9a-f]{4}[.][0-9a-f]{4}[.][0-9a-f]{4}$/.test(m))E('% Invalid MAC address. Use the form 0011.2233.4455');
  if(p.ps.secure.some(s=>s.mac===m))return;if(p.ps.secure.length>=p.ps.max)E('% Maximum number of secure MAC addresses reached. Raise the maximum first.');p.ps.secure.push({mac:m,type:'static'});}],
['user,priv','SL','show port-security',c=>{const L=[pad('Secure Port',13)+pad('MaxSecureAddr',15)+pad('CurrentAddr',13)+pad('Violations',12)+'Action'];
  Array.from(c.d.ports.values()).filter(p=>p.ps).forEach(p=>L.push(pad(gi(p),13)+pad(p.ps.max,15)+pad(p.ps.secure.length,13)+pad(p.ps.violations,12)+p.ps.mode.charAt(0).toUpperCase()+p.ps.mode.slice(1)));
  return L.length>1?L:['(port security is not enabled on any port)'];}],
['user,priv','SL','show port-security interface <i>',(c,a)=>{const p=portOf(c,a[0]);if(!p.ps)return ['Port Security              : Disabled'];
  return ['Port Security              : Enabled','Port Status                : '+(p.errDisabled?'Secure-shutdown':linkUp(c.net,p)?'Secure-up':'Secure-down'),'Violation Mode             : '+p.ps.mode.charAt(0).toUpperCase()+p.ps.mode.slice(1),
    'Maximum MAC Addresses      : '+p.ps.max,'Total MAC Addresses        : '+p.ps.secure.length,'Sticky MAC Addresses       : '+p.ps.secure.filter(s=>s.type==='sticky').length,'Last Source Address        : '+(p.ps.last||'0000.0000.0000'),'Security Violation Count   : '+p.ps.violations];}],
['user,priv','SL','show interfaces status',c=>{const L=[pad('Port',10)+pad('Status',14)+pad('Vlan',8)+'Mode'];
  Array.from(c.d.ports.values()).forEach(p=>L.push(pad(gi(p),10)+pad(p.errDisabled?'err-disabled':!p.adminUp?'disabled':linkUp(c.net,p)?'connected':'notconnect',14)+pad(p.routed?'routed':p.mode==='TRUNK'?'trunk':p.vlan,8)+(p.routed?'routed':p.mode.toLowerCase())));return L;}],
['user,priv','SLR','show logging',c=>c.d.syslog&&c.d.syslog.length?c.d.syslog:['Log Buffer is empty']]
);

// ===== STP (per-VLAN, converged result: root election, root/designated/alternate ports) =====
const pn=p=>+p.id.slice(1);
const bid=(d,v)=>[(d.stpPrio.get(v)||32768)+v,d.mac];
const bless=(x,y)=>x[0]!==y[0]?x[0]<y[0]:x[1]<y[1];
function stpCompute(net,v){
  const all=Array.from(net.devices.values()).filter(d=>isSw(d)&&d.vlans.has(v)),links=[],seen=new Set();
  for(const a of all)for(const pa of a.ports.values()){const q=peer(net,pa);if(!q||!isSw(q.d)||!q.d.vlans.has(v)||pa.routed||q.p.routed)continue;
    const k=[a.id+':'+pa.id,q.d.id+':'+q.p.id].sort().join('|');if(seen.has(k))continue;seen.add(k);if(!linkCheck(a,pa,q.d,q.p,v))links.push({a,pa,b:q.d,pb:q.p});}
  const roles=new Map(),info=new Map(),on=d=>!d.stpOff.has(v),P=all.filter(on),ids=new Set(P.map(d=>d.id)),pl=links.filter(l=>ids.has(l.a.id)&&ids.has(l.b.id)),adj=new Map(),done=new Set();
  P.forEach(d=>adj.set(d.id,[]));
  pl.forEach(l=>{adj.get(l.a.id).push({mp:l.pa,o:l.b,op:l.pb});adj.get(l.b.id).push({mp:l.pb,o:l.a,op:l.pa});});
  for(const s0 of P){if(done.has(s0.id))continue;
    const comp=[],stk=[s0];done.add(s0.id);
    while(stk.length){const d=stk.pop();comp.push(d);adj.get(d.id).forEach(e=>{if(!done.has(e.o.id)){done.add(e.o.id);stk.push(e.o);}});}
    const root=comp.reduce((m,d)=>bless(bid(d,v),bid(m,v))?d:m),dist=new Map([[root.id,0]]),qq=[root];
    while(qq.length){const d=qq.shift();adj.get(d.id).forEach(e=>{if(!dist.has(e.o.id)){dist.set(e.o.id,dist.get(d.id)+1);qq.push(e.o);}});}
    for(const d of comp){let rp=null;
      if(d!==root){const c=adj.get(d.id).filter(e=>dist.get(e.o.id)===dist.get(d.id)-1).sort((x,y)=>bless(bid(x.o,v),bid(y.o,v))?-1:bless(bid(y.o,v),bid(x.o,v))?1:pn(x.op)!==pn(y.op)?pn(x.op)-pn(y.op):pn(x.mp)-pn(y.mp));rp=c[0].mp;}
      info.set(d.id,{root,cost:4*dist.get(d.id),rp,isRoot:d===root});}}
  for(const l of pl){const ia=info.get(l.a.id),ib=info.get(l.b.id),ba=bid(l.a,v),bb=bid(l.b,v);
    const aWins=ia.cost!==ib.cost?ia.cost<ib.cost:(ba[0]!==bb[0]||ba[1]!==bb[1])?bless(ba,bb):pn(l.pa)<pn(l.pb);
    const set=(d,p,desg)=>roles.set(d.id+':'+p.id,desg?'DESG':(info.get(d.id).rp===p?'ROOT':'ALTN'));set(l.a,l.pa,aWins);set(l.b,l.pb,!aWins);}
  const uf=new Map(),find=x=>{while(uf.get(x)!==x){uf.set(x,uf.get(uf.get(x)));x=uf.get(x);}return x;};all.forEach(d=>uf.set(d.id,d.id));
  let cyc=null;for(const l of links){if(roles.get(l.a.id+':'+l.pa.id)==='ALTN'||roles.get(l.b.id+':'+l.pb.id)==='ALTN')continue;
    const x=find(l.a.id),y=find(l.b.id);if(x===y){cyc=l.a.id;break;}uf.set(x,y);}
  const storm=cyc?all.filter(d=>find(d.id)===find(cyc)).map(d=>d.name).join(', '):null;
  return{roles,info,storm,blk:(d,p)=>roles.get(d.id+':'+p.id)==='ALTN'};}
function stpGuard(net){for(const d of net.devices.values())if(isSw(d))for(const p of d.ports.values()){if(!p.bpduguard||p.errDisabled||!p.connectedTo)continue;const q=peer(net,p);
  if(q&&isSw(q.d)&&!p.routed&&!q.p.routed&&p.adminUp&&q.p.adminUp){p.errDisabled=true;(d.syslog=d.syslog||[]).push('%SPANTREE-2-BLOCK_BPDUGUARD: Received BPDU on port '+gi(p)+' with BPDU Guard enabled. Disabling port.','%PM-4-ERR_DISABLE: bpduguard error detected on '+gi(p)+', putting '+gi(p)+' in err-disable state');}}}
function stpShow(c,v){const d=c.d,nm='VLAN'+('000'+v).slice(-4);if(!d.vlans.has(v))return [nm+' does not exist on this switch'];
  const r=stpCompute(c.net,v),i=r.info.get(d.id);if(!i)return [nm,'  Spanning tree is disabled for this VLAN (no spanning-tree vlan '+v+')'];
  const rb=bid(i.root,v),mb=bid(d,v),L=[nm,'  Spanning tree enabled protocol '+(d.stpMode==='rapid-pvst'?'rstp':'ieee'),'  Root ID    Priority    '+rb[0],'             Address     '+rb[1]];
  if(i.isRoot)L.push('             This bridge is the root');else L.push('             Cost        '+i.cost,'             Port        '+pn(i.rp)+' (GigabitEthernet0/'+pn(i.rp)+')');
  L.push('  Bridge ID  Priority    '+mb[0]+'  (priority '+(mb[0]-v)+' sys-id-ext '+v+')','             Address     '+mb[1],'',pad('Interface',20)+pad('Role',5)+pad('Sts',4)+pad('Cost',10)+pad('Prio.Nbr',9)+'Type');
  for(const p of d.ports.values()){if(!p.connectedTo||!p.adminUp||p.errDisabled||!carries(p,v))continue;const ro=r.roles.get(d.id+':'+p.id)||'DESG',q=peer(c.net,p);
    L.push(pad(gi(p),20)+pad({ROOT:'Root',DESG:'Desg',ALTN:'Altn'}[ro],5)+pad(ro==='ALTN'?'BLK':'FWD',4)+pad(4,10)+pad('128.'+pn(p),9)+(p.portfast&&!(q&&isSw(q.d))?'P2p Edge':'P2p'));}
  return L;}
const rootCmd=(c,a)=>{const v=vid(a[0])||E('% Invalid VLAN ID (use 1-4094).'),m=['primary','secondary'].find(x=>x.indexOf(a[1].toLowerCase())===0);
  if(!c.d.vlans.has(v))E('% VLAN '+v+' does not exist on this switch.');if(!m)E('% Use: root primary or root secondary');let base=28672;
  if(m==='primary'){c.d.stpPrio.delete(v);const r=stpCompute(c.net,v).info.get(c.d.id),rb=r?bid(r.root,v)[0]-v:32768;base=rb>24576?24576:Math.max(0,rb-4096);}
  c.d.stpPrio.set(v,base);return 'Priority for VLAN '+v+' set to '+base+'.';};
CMDS.push(
['user,priv','SL','show spanning-tree vlan <v>',(c,a)=>stpShow(c,vid(a[0])||E('% Invalid VLAN ID (use 1-4094).'))],
['user,priv','SL','show spanning-tree',c=>{const o=[];Array.from(c.d.vlans.keys()).sort((x,y)=>x-y).filter(v=>Array.from(c.d.ports.values()).some(p=>p.connectedTo&&carries(p,v))).forEach(v=>{stpShow(c,v).forEach(l=>o.push(l));o.push('');});return o.length?o:['(no active VLANs)'];}],
['config','SL','spanning-tree vlan <v> priority <n>',(c,a)=>{const v=vid(a[0])||E('% Invalid VLAN ID (use 1-4094).'),n=+a[1];
  if(!/^[0-9]+$/.test(a[1])||n%4096!==0||n>61440)E('% Bridge Priority must be in increments of 4096. Allowed values: 0 4096 8192 ... 61440');c.d.stpPrio.set(v,n);}],
['config','SL','spanning-tree vlan <v> root <r>',rootCmd],
['config','SL','spanning-tree vlan <v>',(c,a)=>{c.d.stpOff.delete(vid(a[0])||E('% Invalid VLAN ID (use 1-4094).'));}],
['config','SL','no spanning-tree vlan <v>',(c,a)=>{c.d.stpOff.add(vid(a[0])||E('% Invalid VLAN ID (use 1-4094).'));}],
['config','SL','spanning-tree mode <m>',(c,a)=>{c.d.stpMode=['pvst','rapid-pvst'].find(x=>x.indexOf(a[0].toLowerCase())===0)||E('% Use: pvst or rapid-pvst');}],
['if','SL','spanning-tree portfast',c=>{swp(c).portfast=true;}],
['if','SL','no spanning-tree portfast',c=>{swp(c).portfast=false;}],
['if','SL','spanning-tree bpduguard enable',c=>{swp(c).bpduguard=true;}],
['if','SL','spanning-tree bpduguard disable',c=>{swp(c).bpduguard=false;}]
);

// ===== DHCP (server on a router or L3 switch; relay with ip helper-address) =====
const inPool=(p,ip)=>!!(p.network&&p.mask&&inSubnet(ip,p.network,p.mask));
function dhcpAlloc(net,srv,pool,mac,pc){const old=srv.dhcpBind.get(mac);if(old&&inPool(pool,old))return old;
  const used=new Set(),taken=new Set(Array.from(srv.dhcpBind.values()));
  net.devices.forEach(d=>{if(d!==pc)used.add(d.ip);d.ports.forEach(p=>used.add(p.ip));d.svis.forEach(s=>used.add(s.ip));});
  const lo=ipInt(pool.network)+1,hi=((ipInt(pool.network)|(~ipInt(pool.mask)>>>0))>>>0);
  for(let n=lo;n<hi;n++){const ip=intIp(n);if(used.has(ip)||taken.has(ip)||srv.dhcpExcl.some(e=>n>=ipInt(e[0])&&n<=ipInt(e[1])))continue;srv.dhcpBind.set(mac,ip);return ip;}
  return null;}
function dhcpOffer(net,pc,srv,pool,from){const ip=dhcpAlloc(net,srv,pool,pc.ports.get('p1').mac,pc);
  if(!ip)return F('DHCP_POOL_EXHAUSTED',`Pool ${pool.name} on ${srv.name} has no free addresses left`,'Enlarge the pool network, remove excluded ranges, or free some bindings.',srv.name);
  pc.ip=ip;pc.mask=pool.mask;pc.gateway=pool.router||null;pc.dns=pool.dns||null;return{ok:true,ip,mask:pool.mask,gw:pool.router,dns:pool.dns,server:srv.name,from};}
function dhcpDiscover(net,pc){const p=pc.ports.get('p1');
  if(!p.connectedTo)return F('NO_CABLE',label(pc,p)+' has no cable connected','Connect a cable to this port.',label(pc,p));
  const v=attachVlan(net,p);
  if(v!==null){stpGuard(net);const sc=stpCompute(net,v);if(sc.storm)return F('BROADCAST_STORM',`Layer-2 loop in VLAN ${v} (${sc.storm}): the DHCPDISCOVER broadcast never settles`,`Re-enable spanning tree (spanning-tree vlan ${v}) or remove the extra cable.`,sc.storm);}
  const f=flood(net,v,pc,p,p.mac),C=[];
  for(const e of f.eps)if((e.d.type==='ROUTER'||(e.d.type==='SW_L3'&&e.p.routed))&&e.p.ip&&linkUp(net,e.p))C.push({d:e.d,ip:e.p.ip,mask:e.p.mask,helper:e.p.helper,nm:gi(e.p)});
  for(const s of f.sws.values())if(s.d.type==='SW_L3')s.d.svis.filter(x=>x.vlanId===v&&x.ip&&sviUp(s.d,x)).forEach(x=>C.push({d:s.d,ip:x.ip,mask:x.mask,helper:x.helper,nm:'Vlan'+v}));
  if(!C.length)return f.blocks.find(b=>b.code==='PORT_SECURITY'||b.code==='ERR_DISABLED')||f.blocks[0]||F('DHCP_NO_SERVER',`No DHCP server answered: no router or L3 switch interface in this segment (VLAN ${v}) heard the DHCPDISCOVER`,'Put a router or L3 switch interface with an IP address in the same VLAN and give it a DHCP pool, or use ip helper-address on it.');
  let why=null;
  for(const c of C){const sn=netOf(c.ip,c.mask)+'/'+prefixLen(c.mask),pool=c.d.dhcpPools.find(x=>inPool(x,c.ip));
    if(pool)return dhcpOffer(net,pc,c.d,pool,c.nm);
    if(c.helper){const fw=routeAt(net,c.d,c.helper,{hops:[],path:[],seen:new Set(),src:c.d.id,srcIp:null});
      if(!fw.dest){why=F('DHCP_RELAY_FAILED',`${c.d.name} ${c.nm} relays to ${c.helper} but cannot reach it: ${fw.reason}`,fw.hint,c.d.name);continue;}
      const sp=fw.dest.dhcpPools.find(x=>inPool(x,c.ip));
      if(!sp){why=F('DHCP_NO_POOL',`The DHCP server ${fw.dest.name} received the relayed request but has no pool for ${sn}`,'Create a pool for the client subnet: ip dhcp pool NAME, then: network '+netOf(c.ip,c.mask)+' '+c.mask,fw.dest.name);continue;}
      const bk=routeAt(net,fw.dest,c.ip,{hops:[],path:[],seen:new Set(),src:fw.dest.id,srcIp:null});
      if(!bk.dest){why=F('DHCP_NO_RETURN_ROUTE',`${fw.dest.name} cannot send the offer back to the relay address ${c.ip}: ${bk.reason}`,bk.hint,fw.dest.name);continue;}
      return dhcpOffer(net,pc,fw.dest,sp,fw.dest.name+' via relay '+c.d.name);}
    if(!why)why=F('DHCP_NO_POOL',`${c.d.name} ${c.nm} (${c.ip}) heard the DHCPDISCOVER but has no DHCP pool for ${sn} and no ip helper-address`,'On this device create a pool (ip dhcp pool NAME, network '+netOf(c.ip,c.mask)+' '+c.mask+') or point the interface at a server with ip helper-address.',c.d.name);}
  return why;}
const dpool=c=>c.d.dhcpPools.find(x=>x.name===c.pname);
const dxl=(c,lo,hi)=>{if(!validIp(lo)||!validIp(hi)||ipInt(lo)>ipInt(hi))E('% Invalid excluded range. Example: ip dhcp excluded-address 192.168.1.1 192.168.1.10');if(!c.d.dhcpExcl.some(e=>e[0]===lo&&e[1]===hi))c.d.dhcpExcl.push([lo,hi]);};
CMDS.push(
['user','P','ip dhcp',c=>{const r=dhcpDiscover(c.net,c.d);if(!r.ok)return ['DHCP failed: '+r.reason,'Hint: '+r.hint];
  return ['DHCP succeeded (server '+r.server+', answered via '+r.from+')','IP address : '+r.ip,'Subnet mask: '+r.mask,'Gateway    : '+(r.gw||'none given'),'DNS server : '+(r.dns||'none given')];}],
['config','LR','ip dhcp pool <n>',(c,a)=>{if(!dpool({d:c.d,pname:a[0]}))c.d.dhcpPools.push({name:a[0],network:null,mask:null,router:null,dns:null,lease:1});c.mode='dhcp';c.pname=a[0];}],
['dhcp','LR','network <n> <m>',(c,a)=>{if(!validIp(a[0])||!validMask(a[1]))E('% Invalid network or mask. Example: network 192.168.1.0 255.255.255.0');if(netOf(a[0],a[1])!==a[0])E('% Inconsistent address and mask (the network should be '+netOf(a[0],a[1])+').');const p=dpool(c);p.network=a[0];p.mask=a[1];}],
['dhcp','LR','default-router <i>',(c,a)=>{if(!validIp(a[0]))E('% Invalid IP address.');dpool(c).router=a[0];}],
['dhcp','LR','dns-server <i>',(c,a)=>{if(!validIp(a[0]))E('% Invalid IP address.');dpool(c).dns=a[0];}],
['dhcp','LR','lease <d>',(c,a)=>{if(!/^[0-9]+$/.test(a[0])||+a[0]<1)E('% Invalid lease (days, 1 or more).');dpool(c).lease=+a[0];}],
['config','LR','ip dhcp excluded-address <l>',(c,a)=>dxl(c,a[0],a[0])],
['config','LR','ip dhcp excluded-address <l> <h>',(c,a)=>dxl(c,a[0],a[1])],
['if','LR','ip helper-address <i>',(c,a)=>{if(!validIp(a[0]))E('% Invalid IP address.');(c.cur.p||c.cur.s).helper=a[0];}],
['user,priv','LR','show ip dhcp binding',c=>{const L=[pad('IP address',16)+pad('Client MAC',20)+'Type'];Array.from(c.d.dhcpBind).forEach(e=>L.push(pad(e[1],16)+pad(e[0],20)+'Automatic'));return L.length>1?L:['(no bindings yet)'];}],
['user,priv','LR','show ip dhcp pool',c=>{if(!c.d.dhcpPools.length)return ['(no DHCP pools configured)'];const o=[];
  c.d.dhcpPools.forEach(p=>o.push('Pool '+p.name+' :','  Network          : '+(p.network?p.network+' '+p.mask:'not set'),'  Default router   : '+(p.router||'not set'),'  DNS server       : '+(p.dns||'not set'),'  Leased addresses : '+Array.from(c.d.dhcpBind.values()).filter(ip=>inPool(p,ip)).length,''));return o;}]
);

// ===== ACL (standard + extended, numbered + named, in/out on interfaces and SVIs) =====
const PORTS={www:80,http:80,telnet:23,ssh:22,ftp:21,'ftp-data':20,domain:53,smtp:25,https:443,pop3:110,snmp:161,tftp:69};
const portNum=s=>{if(/^[0-9]+$/.test(s))return +s<=65535?+s:undefined;return PORTS[s.toLowerCase()];};
function addrParse(t,i,ext){const w=t[i];if(w===undefined)E('% Incomplete command.');const lw=w.toLowerCase();
  if(lw==='any')return[{t:'any'},i+1];
  if(lw==='host'){if(!validIp(t[i+1]))E('% Invalid host address.');return[{t:'host',ip:t[i+1]},i+2];}
  if(!validIp(w))E('% Invalid address: '+w);
  if(t[i+1]!==undefined&&validIp(t[i+1]))return[{t:'net',ip:w,wc:t[i+1]},i+2];
  if(ext)E('% Incomplete command: use host <ip> or <ip> <wildcard> (for example 192.168.1.0 0.0.0.255).');
  return[{t:'host',ip:w},i+1];}
function portParse(t,i){const op=(t[i]||'').toLowerCase();
  if(['eq','neq','lt','gt'].indexOf(op)>=0){const n=portNum(t[i+1]||'');if(n===undefined)E(t[i+1]===undefined?'% Incomplete command.':'% Invalid port: '+t[i+1]+' (use 0-65535 or a name such as www, https, telnet, ssh)');return[{op,a:n},i+2];}
  if(op==='range'){const a=portNum(t[i+1]||''),b=portNum(t[i+2]||'');if(a===undefined||b===undefined||a>b)E('% Invalid port range.');return[{op,a,b},i+3];}
  return[null,i];}
function aclParse(type,t){const act=t[0].toLowerCase();if(act!=='permit'&&act!=='deny')E('% Invalid input: start the line with permit or deny.');
  if(type==='standard'){const r=addrParse(t,1,false);if(r[1]<t.length)E('% Invalid input after the source address (a standard ACL matches the source only).');return{action:act,src:r[0],hits:0};}
  const pr=(t[1]||'').toLowerCase();if(['ip','icmp','tcp','udp'].indexOf(pr)<0)E('% Protocol must be one of: ip icmp tcp udp');
  const L={action:act,proto:pr,hits:0};let r=addrParse(t,2,true);L.src=r[0];let i=r[1];
  if(pr==='tcp'||pr==='udp'){r=portParse(t,i);L.sp=r[0];i=r[1];}
  r=addrParse(t,i,true);L.dst=r[0];i=r[1];
  if(pr==='tcp'||pr==='udp'){r=portParse(t,i);L.dp=r[0];i=r[1];}
  if(i<t.length){const w=t[i].toLowerCase();if(w==='established'&&pr==='tcp'){L.est=true;i++;}else if(pr==='icmp'&&(w==='echo'||w==='echo-reply')){L.icmp=w;i++;}}
  if(i<t.length)E('% Invalid input detected: '+t.slice(i).join(' '));return L;}
const addrMatch=(s,ip)=>s.t==='any'||(s.t==='host'?ip===s.ip:((((ipInt(ip)^ipInt(s.ip))&(~ipInt(s.wc)>>>0))>>>0)===0));
const portMatch=(o,n)=>o.op==='eq'?n===o.a:o.op==='neq'?n!==o.a:o.op==='lt'?n<o.a:o.op==='gt'?n>o.a:(n>=o.a&&n<=o.b);
function aclMatch(type,l,p){if(!addrMatch(l.src,p.src))return false;if(type==='standard')return true;
  if(l.proto!=='ip'&&l.proto!==p.proto)return false;if(!addrMatch(l.dst,p.dst))return false;
  if(l.sp&&!portMatch(l.sp,p.sport))return false;if(l.dp&&!portMatch(l.dp,p.dport))return false;
  if(l.est&&!p.est)return false;if(l.icmp&&l.icmp!==p.icmp)return false;return true;}
function aclEval(d,name,p){const a=d.aclList.find(x=>x.name===name);if(!a)return null;
  for(let k=0;k<a.lines.length;k++){const l=a.lines[k];if(l.remark!==undefined)continue;if(aclMatch(a.type,l,p)){l.hits=(l.hits||0)+1;return{action:l.action,line:l,seq:(k+1)*10,a};}}
  return{action:'deny',implicit:true,a};}
const aclPkt=(c,dst)=>({proto:c.proto||'udp',icmp:c.icmp||null,src:c.srcIp,dst,sport:c.sport||0,dport:c.dport||0,est:!!c.est});
const adTxt=s=>s.t==='any'?'any':s.t==='host'?'host '+s.ip:s.ip+' '+s.wc;
const poTxt=o=>o?' '+o.op+' '+o.a+(o.op==='range'?' '+o.b:''):'';
const aclTxt=(type,l)=>type==='standard'?l.action+' '+(l.src.t==='host'?l.src.ip:adTxt(l.src)):l.action+' '+l.proto+' '+adTxt(l.src)+poTxt(l.sp)+' '+adTxt(l.dst)+poTxt(l.dp)+(l.est?' established':'')+(l.icmp?' '+l.icmp:'');
const aclLn=(a,l)=>l.remark!==undefined?'remark '+l.remark:aclTxt(a.type,l);
const aclLines=A=>{const L=[];A.forEach(a=>{if(/^[0-9]+$/.test(a.name))a.lines.forEach(l=>L.push('access-list '+a.name+' '+aclLn(a,l)));else{L.push('ip access-list '+a.type+' '+a.name);a.lines.forEach(l=>L.push(' '+aclLn(a,l)));}L.push('!');});return L;};
function aclDeny(d,ing,name,r,dir){const nm=ing.port?gi(ing.port):'Vlan'+ing.svi.vlanId;
  return F('ACL_DENIED',`Packet denied by access list ${name} (${dir}) on ${d.name} ${nm}: `+(r.implicit?'no line matched, so the implicit deny at the end of every ACL applied':`line ${r.seq} (${aclTxt(r.a.type,r.line)})`),'ACLs are checked top to bottom and the first match wins; each ends with an implicit deny. Check the order, the direction (in/out) and the return traffic.',d.name);}
const aclOut=(d,i,pk,ing)=>{if(!ing)return null;const n=i.port?i.port.accOut:i.svi&&i.svi.accOut;if(!n)return null;const r=aclEval(d,n,pk);return r&&r.action==='deny'?aclDeny(d,{port:i.port,svi:i.svi},n,r,'outbound'):null;};
const aclIn=(h,ing,pk)=>{if(!ing||(h.type!=='ROUTER'&&h.type!=='SW_L3'))return null;const n=ing.port?ing.port.accIn:ing.svi&&ing.svi.accIn;if(!n)return null;const r=aclEval(h,n,pk);return r&&r.action==='deny'?aclDeny(h,ing,n,r,'inbound'):null;};
const aclNum=n=>{if(!/^[0-9]+$/.test(n))return null;const k=+n;return (k>=1&&k<=99)||(k>=1300&&k<=1999)?'standard':(k>=100&&k<=199)||(k>=2000&&k<=2699)?'extended':null;};
const aclGet=(c,name,type,create)=>{let a=c.d.aclList.find(x=>x.name===name);if(!a&&create){a={name,type,lines:[]};c.d.aclList.push(a);}if(a&&type&&a.type!==type)E('% ACL '+name+' already exists as a '+a.type+' access list.');return a;};
const aclAdd=(c,a,rest)=>{if(rest[0].toLowerCase()==='remark'){a.lines.push({remark:rest.slice(1).join(' ')});return;}a.lines.push(aclParse(a.type,rest));};
const aclDir=w=>['in','out'].find(x=>x.indexOf(w.toLowerCase())===0)||E('% Use: ip access-group <name|number> in|out');
const aclShow=c=>{const o=[];c.d.aclList.forEach(a=>{o.push((a.type==='standard'?'Standard':'Extended')+' IP access list '+a.name);
  a.lines.forEach((l,k)=>o.push('    '+((k+1)*10)+' '+aclLn(a,l)+(l.hits?' ('+l.hits+' match'+(l.hits>1?'es':'')+')':'')));});return o.length?o:['(no access lists configured)'];};
const tn=(c,ip,port)=>{const p=port===undefined?23:portNum(port);if(p===undefined||p<1||p>65535)E('% Invalid port.');const r=ping(c.net,c.d.id,ip,{proto:'tcp',sport:49152,dport:p});
  return r.success?['Trying '+ip+', port '+p+' ... Open (simulator assumes a service is listening)']:['Trying '+ip+', port '+p+' ... failed','Why: '+r.reason].concat(r.hint?['Hint: '+r.hint]:[]);};
CMDS.push(
['config','LR','access-list <n> <*>',(c,a)=>{const t=aclNum(a[0])||E('% Invalid ACL number. Use 1-99 (standard) or 100-199 (extended); named ACLs: ip access-list.');aclAdd(c,aclGet(c,a[0],t,true),a[1]);}],
['config','LR','ip access-list <t> <n>',(c,a)=>{const t=['standard','extended'].find(x=>x.indexOf(a[0].toLowerCase())===0)||E('% Use: ip access-list standard|extended <name>');aclGet(c,a[1],t,true);c.mode='acl';c.acl=a[1];}],
['acl','LR','permit <*>',(c,a)=>aclAdd(c,aclGet(c,c.acl),['permit'].concat(a[0]))],
['acl','LR','deny <*>',(c,a)=>aclAdd(c,aclGet(c,c.acl),['deny'].concat(a[0]))],
['acl','LR','remark <*>',(c,a)=>aclAdd(c,aclGet(c,c.acl),['remark'].concat(a[0]))],
['config','LR','no access-list <n>',(c,a)=>{c.d.aclList=c.d.aclList.filter(x=>x.name!==a[0]);}],
['if','LR','ip access-group <a> <d>',(c,a)=>{(c.cur.p||c.cur.s)[aclDir(a[1])==='in'?'accIn':'accOut']=a[0];}],
['if','LR','no ip access-group <a> <d>',(c,a)=>{(c.cur.p||c.cur.s)[aclDir(a[1])==='in'?'accIn':'accOut']=null;}],
['user,priv','LR','show access-lists',aclShow],['user,priv','LR','show ip access-lists',aclShow],
['user,priv','LR','show ip interface <i>',(c,a)=>{let p=null,s=null;const m=/^vlan([0-9]+)$/i.exec(a[0]);if(m)s=c.d.svis.find(x=>x.vlanId===+m[1]);else p=portOf(c,a[0]);if(!p&&!s)E('% Invalid interface.');const x=p||s;
  return [(p?'GigabitEthernet0/'+pn(p):'Vlan'+s.vlanId)+' is '+(p?(linkUp(c.net,p)?'up':'down'):(sviUp(c.d,s)?'up':'down')),'  Internet address is '+(x.ip?x.ip+'/'+prefixLen(x.mask):'not set'),'  Outgoing access list is '+(x.accOut||'not set'),'  Inbound  access list is '+(x.accIn||'not set'),'  Helper address is '+(x.helper||'not set')];}],
['user','P','telnet <i>',(c,a)=>tn(c,a[0])],['user','P','telnet <i> <p>',(c,a)=>tn(c,a[0],a[1])],
['user,priv','LR','telnet <i>',(c,a)=>tn(c,a[0])],['user,priv','LR','telnet <i> <p>',(c,a)=>tn(c,a[0],a[1])]
);


// ===== ROUTED PORTS (no switchport / switchport) =====
CMDS.push(
['if','SLR','no switchport',c=>{if(c.cur.s)E('% switchport commands apply to physical ports, not to SVIs.');setRouted(c.d,c.cur.p,true);}],
['if','SLR','switchport',c=>{if(c.cur.s)E('% switchport commands apply to physical ports, not to SVIs.');setRouted(c.d,c.cur.p,false);}]
);

// ===== PUBLIC API =====
window.NetEngine={
  // core classes and entry points
  Network, Device, Port, Cli, ping, dhcpDiscover, stpCompute, aclEval, saveNet, loadNet, renderCfg, CMDS,
  // helpers and the rest of the engine
  aclAdd, aclDeny, aclDir, aclGet, aclIn, aclLines, aclLn, aclMatch, aclNum, aclOut, aclParse,
  aclPkt, aclShow, aclTxt, addrMatch, addrParse, adm, adTxt, ALL, applyCfg, arpOut, attachVlan, bid,
  bless, carries, cfgOf, D, dhcpAlloc, dhcpOffer, doPing, dpool, dxl, E, F, factoryCfg, flood, fmt,
  gi, ifaces, inPool, inSubnet, intIp, ipInt, isSw, KN, label, linkCheck, linkUp, locate, lpm, match,
  MN, netOf, newMac, NEWPS, NL, pad, PCIP, peer, PG, pn, portKeys, portMatch, portNum, portOf,
  portParse, PORTS, poTxt, prefixLen, psCheck, psOn, psP, reloadDev, resolve, resolve0, rootCmd,
  routeAt, send, setRouted, stpGuard, stpShow, sviUp, swp, tn, validIp, validMask, vid, vlist, WR
};
})();

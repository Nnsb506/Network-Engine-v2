/* tests.js — the 68 tests, the results page renderer and the Practice Lab.
   Needs engine.js loaded first (window.NetEngine). */
const {
  Device, Network, lpm, ping, NL, CMDS, Cli, saveNet, loadNet, dhcpDiscover, attachVlan
}=window.NetEngine;

// ===== TEST HELPERS =====
const pc=(n,id,ip,gw,m='255.255.255.0')=>n.add(Object.assign(new Device(id,'PC',id.toUpperCase()),{ip,mask:m,gateway:gw||null}));
const sw=(n,id,t='SW_L2')=>{const d=n.add(new Device(id,t,id.toUpperCase(),6));[10,20,30].forEach(v=>d.vlans.set(v,'VLAN'+v));return d;};
const rt=(n,id)=>n.add(new Device(id,'ROUTER',id.toUpperCase(),4));
const P=(n,d,p)=>n.get(d).ports.get(p);
const acc=(n,d,p,v)=>{P(n,d,p).vlan=v;};
const trunk=(n,d,p,al,nat=1)=>Object.assign(P(n,d,p),{mode:'TRUNK',allowedVlans:al,native:nat});
const ipset=(n,d,p,ip,m='255.255.255.0')=>Object.assign(P(n,d,p),{ip,mask:m});
const lan=(va=10,vb=10,ipb='192.168.1.20')=>{const n=new Network();pc(n,'pc1','192.168.1.10');pc(n,'pc2',ipb);sw(n,'sw1');
  n.connect('pc1','p1','sw1','p1');n.connect('pc2','p1','sw1','p2');acc(n,'sw1','p1',va);acc(n,'sw1','p2',vb);return n;};
const r2=(gwb='192.168.2.1')=>{const n=new Network();pc(n,'pc1','192.168.1.10','192.168.1.1');pc(n,'pc2','192.168.2.20',gwb);sw(n,'sw1');sw(n,'sw2');rt(n,'r1');
  n.connect('pc1','p1','sw1','p1');n.connect('r1','p1','sw1','p2');n.connect('pc2','p1','sw2','p1');n.connect('r1','p2','sw2','p2');
  acc(n,'sw1','p1',10);acc(n,'sw1','p2',10);acc(n,'sw2','p1',20);acc(n,'sw2','p2',20);ipset(n,'r1','p1','192.168.1.1');ipset(n,'r1','p2','192.168.2.1');return n;};
const rr=(back=true)=>{const n=new Network();pc(n,'pc1','192.168.1.10','192.168.1.1');pc(n,'pc3','192.168.3.10','192.168.3.1');sw(n,'sw1');sw(n,'sw3');rt(n,'r1');rt(n,'r2');
  n.connect('pc1','p1','sw1','p1');n.connect('r1','p1','sw1','p2');n.connect('pc3','p1','sw3','p1');n.connect('r2','p1','sw3','p2');n.connect('r1','p2','r2','p2');
  acc(n,'sw1','p1',10);acc(n,'sw1','p2',10);acc(n,'sw3','p1',30);acc(n,'sw3','p2',30);
  ipset(n,'r1','p1','192.168.1.1');ipset(n,'r1','p2','172.16.0.1');ipset(n,'r2','p1','192.168.3.1');ipset(n,'r2','p2','172.16.0.2');
  n.get('r1').routes.push({network:'192.168.3.0',mask:'255.255.255.0',nextHop:'172.16.0.2'});
  if(back)n.get('r2').routes.push({network:'192.168.1.0',mask:'255.255.255.0',nextHop:'172.16.0.1'});return n;};
const l3=(on=true)=>{const n=new Network();const s=sw(n,'sw1','SW_L3');s.ipRouting=on;s.svis.push({vlanId:10,ip:'192.168.1.1',mask:'255.255.255.0'},{vlanId:20,ip:'192.168.2.1',mask:'255.255.255.0'});
  pc(n,'pc1','192.168.1.10','192.168.1.1');pc(n,'pc2','192.168.2.20','192.168.2.1');n.connect('pc1','p1','sw1','p1');n.connect('pc2','p1','sw1','p2');acc(n,'sw1','p1',10);acc(n,'sw1','p2',20);return n;};

// ===== TESTS: [name, run(), expected code ('OK' = success)] =====
const tests=[
['T1 Same VLAN, one switch',()=>ping(lan(),'pc1','192.168.1.20'),'OK'],
['T2 Same subnet, different VLANs',()=>ping(lan(10,20),'pc1','192.168.1.20'),'VLAN_MISMATCH'],
['T3 Two switches, trunk allows VLAN',()=>{const n=new Network();pc(n,'pc1','192.168.1.10');pc(n,'pc2','192.168.1.20');sw(n,'sw1');sw(n,'sw2');
  n.connect('pc1','p1','sw1','p1');n.connect('sw1','p2','sw2','p2');n.connect('pc2','p1','sw2','p1');acc(n,'sw1','p1',10);acc(n,'sw2','p1',10);
  trunk(n,'sw1','p2',[10,20]);trunk(n,'sw2','p2',[10,20]);return ping(n,'pc1','192.168.1.20');},'OK'],
['T4 Different subnets, no gateway',()=>ping(lan(10,20,'192.168.2.20'),'pc1','192.168.2.20'),'NO_GATEWAY'],
['T5 Router between two subnets',()=>ping(r2(),'pc1','192.168.2.20'),'OK'],
['T6 L2 reachability to a server (DHCP later)',()=>ping(lan(10,10,'192.168.1.2'),'pc1','192.168.1.2'),'OK'],
['T7 Reply path: destination has no gateway',()=>ping(r2(null),'pc1','192.168.2.20'),'NO_RETURN_ROUTE'],
['T8 Reply path: R2 has no return route',()=>ping(rr(false),'pc1','192.168.3.10'),'NO_RETURN_ROUTE'],
['T9 Static routes on both routers',()=>ping(rr(true),'pc1','192.168.3.10'),'OK'],
['T10 PC to PC with a direct cable',()=>{const n=new Network();pc(n,'pc1','10.0.0.1');pc(n,'pc2','10.0.0.2');n.connect('pc1','p1','pc2','p1');return ping(n,'pc1','10.0.0.2');},'OK'],
['T11 PC with no cable',()=>{const n=new Network();pc(n,'pc1','10.0.0.1');return ping(n,'pc1','10.0.0.2');},'NO_CABLE'],
['T12 PC on a trunk port uses native VLAN',()=>{const n=lan(1,1);trunk(n,'sw1','p1',[1,10]);return ping(n,'pc1','192.168.1.20');},'OK'],
['T13 Trunk on one side, access on the other',()=>{const n=new Network();pc(n,'pc1','192.168.1.10');pc(n,'pc2','192.168.1.20');sw(n,'sw1');sw(n,'sw2');
  n.connect('pc1','p1','sw1','p1');n.connect('sw1','p2','sw2','p2');n.connect('pc2','p1','sw2','p1');acc(n,'sw1','p1',10);acc(n,'sw2','p1',10);acc(n,'sw2','p2',10);
  trunk(n,'sw1','p2',[10]);return ping(n,'pc1','192.168.1.20');},'TRUNK_ACCESS_MISMATCH'],
['T14 Trunk does not allow the VLAN',()=>{const n=new Network();pc(n,'pc1','192.168.1.10');pc(n,'pc2','192.168.1.20');sw(n,'sw1');sw(n,'sw2');
  n.connect('pc1','p1','sw1','p1');n.connect('sw1','p2','sw2','p2');n.connect('pc2','p1','sw2','p1');acc(n,'sw1','p1',10);acc(n,'sw2','p1',10);
  trunk(n,'sw1','p2',[20]);trunk(n,'sw2','p2',[20]);return ping(n,'pc1','192.168.1.20');},'VLAN_NOT_ALLOWED_ON_TRUNK'],
['T15 Gateway is a PC, not a router',()=>{const n=lan();n.get('pc1').gateway='192.168.1.20';return ping(n,'pc1','8.8.8.8');},'GATEWAY_NOT_ROUTER'],
['T16 Routing loop between two routers',()=>{const n=new Network();rt(n,'r1');rt(n,'r2');ipset(n,'r1','p1','172.16.0.1');ipset(n,'r2','p1','172.16.0.2');n.connect('r1','p1','r2','p1');
  n.get('r1').routes.push({network:'10.0.0.0',mask:'255.0.0.0',nextHop:'172.16.0.2'});n.get('r2').routes.push({network:'10.0.0.0',mask:'255.0.0.0',nextHop:'172.16.0.1'});
  return ping(n,'r1','10.1.1.1');},'ROUTING_LOOP'],
['T17 Invalid IP address on a PC',()=>{const n=lan();n.get('pc1').ip='999.1.1.1';return ping(n,'pc1','192.168.1.20');},'INVALID_IP'],
['T18 Router interface shut down',()=>{const n=r2();P(n,'r1','p2').adminUp=false;return ping(n,'pc1','192.168.2.20');},'IFACE_DOWN'],
['T19 L3 switch inter-VLAN routing (SVIs)',()=>ping(l3(true),'pc1','192.168.2.20'),'OK'],
['T20 L3 switch with ip routing disabled',()=>ping(l3(false),'pc1','192.168.2.20'),'ROUTING_DISABLED'],
['T21 Longest prefix match picks /16 over /8',()=>{const r=lpm([{network:'10.0.0.0',mask:'255.0.0.0',nextHop:'A'},{network:'10.1.0.0',mask:'255.255.0.0',nextHop:'B'},{network:'0.0.0.0',mask:'0.0.0.0',nextHop:'D'}],'10.1.2.3');
  const d=lpm([{network:'10.0.0.0',mask:'255.0.0.0',nextHop:'A'},{network:'0.0.0.0',mask:'0.0.0.0',nextHop:'D'}],'8.8.8.8');
  const ok=r.nextHop==='B'&&d.nextHop==='D';return{success:ok,code:ok?'OK':'LPM_WRONG',reason:ok?'/16 beats /8; default route is the fallback':'wrong route chosen',hint:'',path:[]};},'OK'],
];
// ----- CLI tests: devices are cabled in code, everything else is configured with commands -----
const C=(n,id)=>{n.clis=n.clis||{};return n.clis[id]||(n.clis[id]=new Cli(n,id));};
const X=(n,id,s)=>{const c=C(n,id),o=[];s.split(';').forEach(l=>{const r=c.exec(l);o.push(c.prompt+' '+l.trim()+(r?NL+r:''));});return o.join(NL);};
const pcr=(n,id)=>n.add(new Device(id,'PC',id.toUpperCase()));
const swc=(n,id,t)=>n.add(new Device(id,t||'SW_L2',id.toUpperCase(),6));
const rtc=(n,id)=>{const d=rt(n,id);d.ports.forEach(p=>{p.adminUp=false;});return d;};
const cab=(n,l)=>l.forEach(x=>n.connect(x[0],x[1],x[2],x[3]));
const chk=(ok,msg)=>({success:ok,code:ok?'OK':'CHECK_FAILED',reason:ok?'Output looks right':'Check failed: '+msg,hint:'',path:[]});
const access=(a,b)=>'en;conf t;int g0/1;sw mo acc;sw acc vlan '+a+';int g0/2;sw mo acc;sw acc vlan '+b+';end';
const psn=mode=>{const n=c1net(10);X(n,'sw1','conf t;int g0/1;sw port-security;sw port-security violation '+mode+';end');return n;};
const swap=n=>{n.disconnect('pc1','p1');pcr(n,'pc3');n.connect('pc3','p1','sw1','p1');X(n,'pc3','ip 192.168.1.30 255.255.255.0');};
const acl2=()=>{const n=new Network();pcr(n,'pc1');pcr(n,'pc2');swc(n,'sw1');swc(n,'sw2');rtc(n,'r1');
  cab(n,[['pc1','p1','sw1','p1'],['r1','p1','sw1','p2'],['pc2','p1','sw2','p1'],['r1','p2','sw2','p2']]);
  X(n,'pc1','ip 192.168.1.10 255.255.255.0 192.168.1.1');X(n,'pc2','ip 192.168.2.20 255.255.255.0 192.168.2.1');X(n,'sw1',access(10,10));X(n,'sw2',access(20,20));
  X(n,'r1','en;conf t;int g0/1;ip add 192.168.1.1 255.255.255.0;no shut;int g0/2;ip add 192.168.2.1 255.255.255.0;no shut;end');return n;};
const dd=(n,id)=>{const r=dhcpDiscover(n,n.get(id));return r.ok?{success:true,code:'OK',reason:'DHCP gave '+r.ip,hint:'',path:[]}:r;};
const dnet=pool=>{const n=new Network();pcr(n,'pc1');pcr(n,'pc2');swc(n,'sw1');rtc(n,'r1');cab(n,[['pc1','p1','sw1','p1'],['r1','p1','sw1','p2'],['pc2','p1','sw1','p3']]);
  X(n,'sw1','en;conf t;int g0/1;sw mo acc;sw acc vlan 10;int g0/2;sw mo acc;sw acc vlan 10;int g0/3;sw mo acc;sw acc vlan 10;end');
  X(n,'r1','en;conf t;int g0/1;ip add 192.168.1.1 255.255.255.0;no shut;exit;'+(pool===false?'end':'ip dhcp excluded-address 192.168.1.1 192.168.1.9;ip dhcp pool LAN;network 192.168.1.0 255.255.255.0;default-router 192.168.1.1;dns-server 8.8.8.8;end'));return n;};
const relnet=(back,helper)=>{const n=new Network();pcr(n,'pc1');swc(n,'sw1');rtc(n,'r1');rtc(n,'r2');cab(n,[['pc1','p1','sw1','p1'],['r1','p1','sw1','p2'],['r1','p2','r2','p2']]);
  X(n,'sw1','en;conf t;int g0/1;sw mo acc;sw acc vlan 10;int g0/2;sw mo acc;sw acc vlan 10;end');
  X(n,'r1','en;conf t;int g0/1;ip add 192.168.1.1 255.255.255.0;'+(helper?'ip helper-address 172.16.0.2;':'')+'no shut;int g0/2;ip add 172.16.0.1 255.255.255.0;no shut;end');
  X(n,'r2','en;conf t;int g0/2;ip add 172.16.0.2 255.255.255.0;no shut;exit;ip dhcp pool LAN1;network 192.168.1.0 255.255.255.0;default-router 192.168.1.1;exit;'+(back?'ip route 192.168.1.0 255.255.255.0 172.16.0.1;':'')+'end');return n;};
const tri=()=>{const n=new Network();pcr(n,'pc1');pcr(n,'pc2');swc(n,'sw1');swc(n,'sw2');swc(n,'sw3');
  cab(n,[['pc1','p1','sw1','p1'],['sw1','p2','sw2','p2'],['sw1','p3','sw3','p3'],['sw2','p3','sw3','p2'],['pc2','p1','sw3','p1']]);
  X(n,'pc1','ip 192.168.1.10 255.255.255.0');X(n,'pc2','ip 192.168.1.20 255.255.255.0');
  const t='int g0/2;sw mo trunk;int g0/3;sw mo trunk;end',v='en;conf t;vlan 10;exit;';
  X(n,'sw1',v+'int g0/1;sw mo acc;sw acc vlan 10;'+t);X(n,'sw2',v+t);X(n,'sw3',v+'int g0/1;sw mo acc;sw acc vlan 10;'+t);return n;};
const c1net=vb=>{const n=new Network();pcr(n,'pc1');pcr(n,'pc2');swc(n,'sw1');cab(n,[['pc1','p1','sw1','p1'],['pc2','p1','sw1','p2']]);
  X(n,'pc1','ip 192.168.1.10 255.255.255.0');X(n,'pc2','ip 192.168.1.20 255.255.255.0');X(n,'sw1',access(10,vb));return n;};
tests.push(
['C1 CLI: VLAN 10 on two ports, PCs configured by command',()=>{const n=c1net(10),o=X(n,'pc1','ping 192.168.1.20');return o.indexOf('100 percent')<0?chk(false,o):ping(n,'pc1','192.168.1.20');},'OK'],
['C2 CLI: second port left in VLAN 1',()=>ping(c1net(1),'pc1','192.168.1.20'),'VLAN_MISMATCH'],
['C3 CLI: router ports are shut down by default',()=>{const n=new Network();pcr(n,'pc1');pcr(n,'pc2');swc(n,'sw1');swc(n,'sw2');rtc(n,'r1');
  cab(n,[['pc1','p1','sw1','p1'],['r1','p1','sw1','p2'],['pc2','p1','sw2','p1'],['r1','p2','sw2','p2']]);
  X(n,'pc1','ip 192.168.1.10 255.255.255.0 192.168.1.1');X(n,'pc2','ip 192.168.2.20 255.255.255.0 192.168.2.1');X(n,'sw1',access(10,10));X(n,'sw2',access(20,20));
  X(n,'r1','en;conf t;int g0/1;ip add 192.168.1.1 255.255.255.0;int g0/2;ip add 192.168.2.1 255.255.255.0;end');
  const a=ping(n,'pc1','192.168.2.20');if(a.code!=='LINK_DOWN')return chk(false,'expected LINK_DOWN before no shutdown, got '+a.code);
  X(n,'r1','conf t;int g0/1;no shut;int g0/2;no shut;end');return ping(n,'pc1','192.168.2.20');},'OK'],
['C4 CLI: static routes, return route added last',()=>{const n=new Network();pcr(n,'pc1');pcr(n,'pc3');swc(n,'sw1');swc(n,'sw3');rtc(n,'r1');rtc(n,'r2');
  cab(n,[['pc1','p1','sw1','p1'],['r1','p1','sw1','p2'],['pc3','p1','sw3','p1'],['r2','p1','sw3','p2'],['r1','p2','r2','p2']]);
  X(n,'pc1','ip 192.168.1.10 255.255.255.0 192.168.1.1');X(n,'pc3','ip 192.168.3.10 255.255.255.0 192.168.3.1');X(n,'sw1',access(10,10));X(n,'sw3',access(30,30));
  X(n,'r1','en;conf t;int g0/1;ip add 192.168.1.1 255.255.255.0;no shut;int g0/2;ip add 172.16.0.1 255.255.255.0;no shut;exit;ip route 192.168.3.0 255.255.255.0 172.16.0.2;end');
  X(n,'r2','en;conf t;int g0/1;ip add 192.168.3.1 255.255.255.0;no shut;int g0/2;ip add 172.16.0.2 255.255.255.0;no shut;end');
  const a=ping(n,'pc1','192.168.3.10');if(a.code!=='NO_RETURN_ROUTE')return chk(false,'expected NO_RETURN_ROUTE before the return route, got '+a.code);
  X(n,'r2','conf t;ip route 192.168.1.0 255.255.255.0 172.16.0.1;end');return ping(n,'pc1','192.168.3.10');},'OK'],
['C5 CLI: L3 switch SVIs need ip routing',()=>{const n=new Network();pcr(n,'pc1');pcr(n,'pc2');swc(n,'sw1','SW_L3');cab(n,[['pc1','p1','sw1','p1'],['pc2','p1','sw1','p2']]);
  X(n,'pc1','ip 192.168.1.10 255.255.255.0 192.168.1.1');X(n,'pc2','ip 192.168.2.20 255.255.255.0 192.168.2.1');X(n,'sw1',access(10,20));
  X(n,'sw1','conf t;int vlan 10;ip add 192.168.1.1 255.255.255.0;no shut;int vlan 20;ip add 192.168.2.1 255.255.255.0;no shut;end');
  const a=ping(n,'pc1','192.168.2.20');if(a.code!=='ROUTING_DISABLED')return chk(false,'expected ROUTING_DISABLED, got '+a.code);
  X(n,'sw1','conf t;ip routing;end');return ping(n,'pc1','192.168.2.20');},'OK'],
['C6 CLI: command in the wrong mode gives a hint',()=>{const n=new Network();swc(n,'sw1');const o=X(n,'sw1','en;conf t;sw mo acc');return chk(o.indexOf('interface configuration')>=0,o);},'OK'],
['C7 CLI: no vlan 10 makes the ports inactive',()=>{const n=c1net(10);X(n,'sw1','conf t;no vlan 10;end');return ping(n,'pc1','192.168.1.20');},'VLAN_NOT_IN_DB'],
['C8 CLI: access VLAN auto-created, shown in show vlan brief',()=>{const n=new Network();swc(n,'sw1');const o=X(n,'sw1','en;conf t;int g0/3;sw mo acc;sw acc vlan 30;end;show vlan brief');
  return chk(o.indexOf('Creating vlan 30')>=0&&o.indexOf('VLAN0030')>=0&&o.indexOf('Gi0/3')>=0,o);},'OK'],
['C9 CLI: abbreviations (conf t, int g0/1, sh ip int br)',()=>{const n=new Network();swc(n,'sw1');
  const o=X(n,'sw1','en;conf t;vlan 10;exit;int g0/1;sw mo acc;sw acc vlan 10;end;sh vlan br;sh ip int br');return chk(o.indexOf('%')<0&&o.indexOf('VLAN0010')>=0,o);},'OK'],
['C10 CLI: trunk allows all VLANs by default, then restricted',()=>{const n=new Network();pcr(n,'pc1');pcr(n,'pc2');swc(n,'sw1');swc(n,'sw2');
  cab(n,[['pc1','p1','sw1','p1'],['sw1','p2','sw2','p2'],['pc2','p1','sw2','p1']]);X(n,'pc1','ip 192.168.1.10 255.255.255.0');X(n,'pc2','ip 192.168.1.20 255.255.255.0');
  const cfg='en;conf t;vlan 10;exit;int g0/1;sw mo acc;sw acc vlan 10;int g0/2;sw mo trunk;end';X(n,'sw1',cfg);X(n,'sw2',cfg);
  const t=X(n,'sw1','show interfaces trunk');if(t.indexOf('1-4094')<0)return chk(false,t);
  const lim='conf t;int g0/2;sw tr all vlan 20;end';X(n,'sw1',lim);X(n,'sw2',lim);
  const a=ping(n,'pc1','192.168.1.20');if(a.code!=='VLAN_NOT_ALLOWED_ON_TRUNK')return chk(false,'expected VLAN_NOT_ALLOWED_ON_TRUNK, got '+a.code);
  const fix='conf t;int g0/2;sw tr all vlan add 10;end';X(n,'sw1',fix);X(n,'sw2',fix);return ping(n,'pc1','192.168.1.20');},'OK'],
['C11 CLI: wr, write memory, copy run start, conf, do show, hostname',()=>{const n=new Network();swc(n,'sw1');
  const o=X(n,'sw1','en;conf t;hostname LAB;vlan 10;do sh vlan br;end;wr;write memory;copy run start;conf;end;sh vlan');return chk(o.indexOf('%')<0&&o.indexOf('[OK]')>=0&&o.indexOf('LAB#')>=0&&o.indexOf('VLAN0010')>=0,o);},'OK'],
['F1 MAC learning: switch learns both PCs after a ping',()=>{const n=c1net(10);X(n,'pc1','ping 192.168.1.20');const o=X(n,'sw1','show mac address-table'),a=n.get('pc1').ports.get('p1').mac,b=n.get('pc2').ports.get('p1').mac;
  return chk(o.indexOf(a)>=0&&o.indexOf(b)>=0&&o.indexOf('Gi0/1')>=0&&o.indexOf('Gi0/2')>=0,o);},'OK'],
['F2 ARP cache is filled after a ping',()=>{const n=c1net(10);X(n,'pc1','ping 192.168.1.20');const o=X(n,'pc1','show arp');return chk(o.indexOf('192.168.1.20')>=0&&o.indexOf(n.get('pc2').ports.get('p1').mac)>=0,o);},'OK'],
['F3 Save/load JSON: identical network, still works',()=>{const n=c1net(10);X(n,'pc1','ping 192.168.1.20');const s=saveNet(n),m=loadNet(s);if(saveNet(m)!==s)return chk(false,'second save differs from first');return ping(m,'pc1','192.168.1.20');},'OK'],
['F4 Unsaved config is lost on reload, saved config survives',()=>{const n=c1net(10),a=X(n,'sw1','show running-config');
  if(a.indexOf('switchport access vlan 10')<0||a.indexOf('vlan 10')<0)return chk(false,a);
  X(n,'sw1','wr;conf t;int g0/3;sw mo acc;sw acc vlan 20;end');const r=X(n,'sw1','reload'),b=X(n,'sw1','en;show running-config');
  return chk(r.indexOf('Unsaved changes')>=0&&b.indexOf('switchport access vlan 10')>=0&&b.indexOf('access vlan 20')<0,r+NL+b);},'OK'],
['G1 Port security (shutdown): intruder err-disables the port, recovery works',()=>{const n=psn('shutdown'),a=ping(n,'pc1','192.168.1.20');if(a.code!=='OK')return chk(false,'baseline ping failed: '+a.code+' '+a.reason);
  swap(n);const b=ping(n,'pc3','192.168.1.20');if(b.code!=='PORT_SECURITY')return chk(false,'expected PORT_SECURITY, got '+b.code);
  const c=ping(n,'pc3','192.168.1.20');if(c.code!=='ERR_DISABLED')return chk(false,'expected ERR_DISABLED on the second ping, got '+c.code);
  const st=X(n,'sw1','show interfaces status');if(st.indexOf('err-disabled')<0)return chk(false,st);
  X(n,'sw1','conf t;int g0/1;shutdown;no shutdown;end');return ping(n,'pc3','192.168.1.20');},'OK'],
['G2 Port security (restrict): frame dropped, counter and log, port stays up',()=>{const n=psn('restrict');if(ping(n,'pc1','192.168.1.20').code!=='OK')return chk(false,'baseline ping failed');
  swap(n);const b=ping(n,'pc3','192.168.1.20'),c=ping(n,'pc3','192.168.1.20'),p=n.get('sw1').ports.get('p1');
  return chk(b.code==='PORT_SECURITY'&&c.code==='PORT_SECURITY'&&p.errDisabled!==true&&p.ps.violations===2&&X(n,'sw1','show logging').indexOf('PSECURE_VIOLATION')>=0&&X(n,'sw1','show port-security').indexOf('Restrict')>=0,b.code+' '+c.code+' violations='+p.ps.violations);},'OK'],
['G3 Port security (protect): silent drop, no counter, no log',()=>{const n=psn('protect');if(ping(n,'pc1','192.168.1.20').code!=='OK')return chk(false,'baseline ping failed');
  swap(n);const b=ping(n,'pc3','192.168.1.20'),p=n.get('sw1').ports.get('p1');
  return chk(b.code==='PORT_SECURITY'&&p.errDisabled!==true&&p.ps.violations===0&&X(n,'sw1','show logging').indexOf('Log Buffer is empty')>=0,b.code+' violations='+p.ps.violations);},'OK'],
['G4 Port security: maximum 2 + sticky, learned MACs appear in running-config',()=>{const n=new Network();pcr(n,'pc1');pcr(n,'pc2');pcr(n,'pc3');swc(n,'sw1');swc(n,'sw2');
  cab(n,[['pc1','p1','sw2','p1'],['pc3','p1','sw2','p2'],['sw2','p3','sw1','p1'],['pc2','p1','sw1','p2']]);
  X(n,'pc1','ip 192.168.1.10 255.255.255.0');X(n,'pc3','ip 192.168.1.30 255.255.255.0');X(n,'pc2','ip 192.168.1.20 255.255.255.0');
  X(n,'sw2',access(10,10));X(n,'sw2','conf t;int g0/3;sw mo acc;sw acc vlan 10;end');
  X(n,'sw1',access(10,10));X(n,'sw1','conf t;int g0/1;sw port-security;sw port-security max 2;sw port-security mac-address sticky;end');
  const a=ping(n,'pc1','192.168.1.20'),b=ping(n,'pc3','192.168.1.20'),r=X(n,'sw1','show running-config'),m=n.get('pc1').ports.get('p1').mac;
  return chk(a.success&&b.success&&r.indexOf('port-security maximum 2')>=0&&r.indexOf('mac-address sticky '+m)>=0,a.code+' '+b.code+NL+r);},'OK'],
['H1 STP: root election and a blocked port in a triangle, traffic still flows',()=>{const n=tri(),a=X(n,'sw1','show spanning-tree vlan 10'),b=X(n,'sw3','show spanning-tree vlan 10');
  return a.indexOf('This bridge is the root')<0||b.indexOf('Altn')<0||b.indexOf('BLK')<0?chk(false,a+NL+b):ping(n,'pc1','192.168.1.20');},'OK'],
['H2 STP: lowering the priority of SW3 moves the root and the blocked port',()=>{const n=tri();X(n,'sw3','conf t;spanning-tree vlan 10 priority 4096;end');
  const a=X(n,'sw3','show spanning-tree vlan 10'),b=X(n,'sw2','show spanning-tree vlan 10');return chk(a.indexOf('This bridge is the root')>=0&&b.indexOf('Altn')>=0,a+NL+b);},'OK'],
['H3 STP off + a loop = broadcast storm; STP on fixes it',()=>{const n=tri(),sws=['sw1','sw2','sw3'];sws.forEach(s=>X(n,s,'conf t;no spanning-tree vlan 10;end'));
  const a=ping(n,'pc1','192.168.1.20');if(a.code!=='BROADCAST_STORM')return chk(false,'expected BROADCAST_STORM, got '+a.code);
  sws.forEach(s=>X(n,s,'conf t;spanning-tree vlan 10;end'));return ping(n,'pc1','192.168.1.20');},'OK'],
['H4 BPDU Guard: a switch plugged into a PortFast port err-disables it',()=>{const n=c1net(10);X(n,'sw1','conf t;int g0/1;spanning-tree portfast;spanning-tree bpduguard enable;end');
  if(X(n,'sw1','show interfaces status').indexOf('err-disabled')>=0)return chk(false,'port was err-disabled before the switch was plugged in');
  n.disconnect('pc1','p1');swc(n,'sw3');n.connect('sw3','p1','sw1','p1');const o=X(n,'sw1','show interfaces status'),l=X(n,'sw1','show logging');
  return chk(o.indexOf('err-disabled')>=0&&l.indexOf('BPDUGUARD')>=0,o+NL+l);},'OK'],
['H5 STP settings appear in running-config and survive save/load',()=>{const n=tri();X(n,'sw1','conf t;spanning-tree mode rapid-pvst;spanning-tree vlan 10 root primary;int g0/1;spanning-tree portfast;spanning-tree bpduguard enable;end');
  const r=X(n,'sw1','show running-config'),s=saveNet(n);if(saveNet(loadNet(s))!==s)return chk(false,'second save differs from first');
  return chk(r.indexOf('spanning-tree mode rapid-pvst')>=0&&r.indexOf('spanning-tree vlan 10 priority')>=0&&r.indexOf('spanning-tree portfast')>=0&&r.indexOf('bpduguard enable')>=0,r);},'OK'],
['I1 DHCP: PC gets the first free pool address and can ping the router',()=>{const n=dnet(),o=X(n,'pc1','ip dhcp');return o.indexOf('succeeded')<0||o.indexOf('192.168.1.10')<0?chk(false,o):ping(n,'pc1','192.168.1.1');},'OK'],
['I2 DHCP: two PCs get different addresses and reach each other',()=>{const n=dnet();X(n,'pc1','ip dhcp');const o=X(n,'pc2','ip dhcp');return o.indexOf('192.168.1.11')<0?chk(false,o):ping(n,'pc1','192.168.1.11');},'OK'],
['I3 DHCP: router interface without a pool',()=>dd(dnet(false),'pc1'),'DHCP_NO_POOL'],
['I4 DHCP: pool exhausted',()=>{const n=dnet(false);X(n,'r1','conf t;ip dhcp excluded-address 192.168.1.1;ip dhcp pool S;network 192.168.1.0 255.255.255.252;end');
  if(dd(n,'pc1').code!=='OK')return chk(false,'the first PC should have got an address');return dd(n,'pc2');},'DHCP_POOL_EXHAUSTED'],
['I5 DHCP relay: ip helper-address reaches a server on another subnet',()=>dd(relnet(true,true),'pc1'),'OK'],
['I6 DHCP relay: forgot ip helper-address',()=>dd(relnet(true,false),'pc1'),'DHCP_NO_POOL'],
['I7 DHCP relay: server has no route back to the relay',()=>dd(relnet(false,true),'pc1'),'DHCP_NO_RETURN_ROUTE'],
['I8 DHCP config in running-config, bindings listed, save/load keeps them',()=>{const n=dnet();X(n,'pc1','ip dhcp');const r=X(n,'r1','show running-config'),b=X(n,'r1','show ip dhcp binding'),s=saveNet(n);if(saveNet(loadNet(s))!==s)return chk(false,'second save differs from first');
  return chk(r.indexOf('ip dhcp excluded-address 192.168.1.1 192.168.1.9')>=0&&r.indexOf('ip dhcp pool LAN')>=0&&r.indexOf('default-router 192.168.1.1')>=0&&b.indexOf(n.get('pc1').ports.get('p1').mac)>=0,r+NL+b);},'OK'],
['I9 DHCP server on an L3 switch (SVI)',()=>{const n=new Network();pcr(n,'pc1');swc(n,'sw1','SW_L3');cab(n,[['pc1','p1','sw1','p1']]);
  X(n,'sw1','en;conf t;vlan 10;exit;int g0/1;sw mo acc;sw acc vlan 10;int vlan 10;ip add 192.168.1.1 255.255.255.0;no shut;exit;ip dhcp pool V10;network 192.168.1.0 255.255.255.0;default-router 192.168.1.1;end');return dd(n,'pc1');},'OK'],
['J1 Standard ACL (outbound): deny a source subnet, permit the rest',()=>{const n=acl2();if(ping(n,'pc1','192.168.2.20').code!=='OK')return chk(false,'baseline ping failed');
  X(n,'r1','conf t;access-list 10 deny 192.168.1.0 0.0.0.255;access-list 10 permit any;int g0/2;ip access-group 10 out;end');return ping(n,'pc1','192.168.2.20');},'ACL_DENIED'],
['J2 Implicit deny: an ACL with only one permit blocks everything else',()=>{const n=acl2();X(n,'r1','conf t;access-list 11 permit 192.168.9.0 0.0.0.255;int g0/1;ip access-group 11 in;end');const r=ping(n,'pc1','192.168.2.20');return chk(r.code==='ACL_DENIED'&&r.reason.indexOf('implicit')>=0,r.code+' '+r.reason);},'OK'],
['J3 Extended ACL: permit web only, everything else denied',()=>{const n=acl2();X(n,'r1','conf t;access-list 101 permit tcp 192.168.1.0 0.0.0.255 host 192.168.2.20 eq www;access-list 101 deny ip any any;int g0/1;ip access-group 101 in;end');
  const t=p=>ping(n,'pc1','192.168.2.20',{proto:'tcp',sport:49152,dport:p});
  if(t(23).code!=='ACL_DENIED')return chk(false,'telnet (port 23) should be denied');if(ping(n,'pc1','192.168.2.20').code!=='ACL_DENIED')return chk(false,'ping should be denied');return t(80);},'OK'],
['J4 Return traffic: established lets TCP replies in, ICMP replies are blocked',()=>{const n=acl2();X(n,'r1','conf t;access-list 102 permit tcp any any established;access-list 102 deny ip any any;int g0/2;ip access-group 102 in;end');
  const p=ping(n,'pc1','192.168.2.20');if(p.code!=='ACL_DENIED')return chk(false,'the ping reply should be blocked, got '+p.code);return ping(n,'pc1','192.168.2.20',{proto:'tcp',sport:49152,dport:80});},'OK'],
['J5 Named ACL: first match wins, hit counters are shown',()=>{const n=acl2();X(n,'r1','conf t;ip access-list extended BLOCK-PING;deny icmp host 192.168.1.10 any echo;permit ip any any;exit;int g0/1;ip access-group BLOCK-PING in;end');
  const a=ping(n,'pc1','192.168.2.20'),s=X(n,'r1','show access-lists');if(a.code!=='ACL_DENIED'||s.indexOf('(1 match)')<0)return chk(false,a.code+NL+s);
  X(n,'r1','conf t;no access-list BLOCK-PING;ip access-list extended BLOCK-PING;permit ip any any;deny icmp host 192.168.1.10 any echo;end');return ping(n,'pc1','192.168.2.20');},'OK'],
['J6 ACLs and access-group appear in running-config; save/load keeps them',()=>{const n=acl2();X(n,'r1','conf t;ip access-list standard ONLY-LAN1;permit 192.168.1.0 0.0.0.255;remark lab;exit;access-list 120 permit icmp any any echo;int g0/2;ip access-group ONLY-LAN1 out;ip access-group 120 in;end');
  const r=X(n,'r1','show running-config'),s=saveNet(n),i=X(n,'r1','show ip interface g0/2');if(saveNet(loadNet(s))!==s)return chk(false,'second save differs from first');
  return chk(r.indexOf('ip access-list standard ONLY-LAN1')>=0&&r.indexOf('permit 192.168.1.0 0.0.0.255')>=0&&r.indexOf('access-list 120 permit icmp any any echo')>=0&&r.indexOf('ip access-group ONLY-LAN1 out')>=0&&i.indexOf('Outgoing access list is ONLY-LAN1')>=0,r+NL+i);},'OK'],
['J7 Bad ACL lines are rejected with a clear message',()=>{const n=acl2(),o=X(n,'r1','conf t;access-list 5 permit tcp any any;access-list 150 permit foo any any;access-list 150 permit tcp any any eq banana;access-list 777 permit ip any any');
  return chk(o.split('%').length-1>=4,o);},'OK'],
['J8 ACL on an SVI of an L3 switch',()=>{const n=new Network();pcr(n,'pc1');pcr(n,'pc2');swc(n,'sw1','SW_L3');cab(n,[['pc1','p1','sw1','p1'],['pc2','p1','sw1','p2']]);
  X(n,'pc1','ip 192.168.1.10 255.255.255.0 192.168.1.1');X(n,'pc2','ip 192.168.2.20 255.255.255.0 192.168.2.1');X(n,'sw1',access(10,20));
  X(n,'sw1','conf t;ip routing;int vlan 10;ip add 192.168.1.1 255.255.255.0;no shut;int vlan 20;ip add 192.168.2.1 255.255.255.0;no shut;exit;access-list 10 deny 192.168.1.0 0.0.0.255;access-list 10 permit any;int vlan 20;ip access-group 10 out;end');
  return ping(n,'pc1','192.168.2.20');},'ACL_DENIED'],
['K1 Inbound ACL also filters pings sent to the router own address (same subnet)',()=>{const n=acl2();X(n,'r1','conf t;access-list 101 deny icmp any any;access-list 101 permit ip any any;int g0/1;ip access-group 101 in;end');return ping(n,'pc1','192.168.1.1');},'ACL_DENIED'],
['K2 Inbound ACL on an SVI filters pings to the SVI own address',()=>{const n=new Network();pcr(n,'pc1');swc(n,'sw1','SW_L3');cab(n,[['pc1','p1','sw1','p1']]);X(n,'pc1','ip 192.168.1.10 255.255.255.0 192.168.1.1');
  X(n,'sw1','en;conf t;vlan 10;exit;int g0/1;sw mo acc;sw acc vlan 10;int vlan 10;ip add 192.168.1.1 255.255.255.0;no shut;exit;ip routing;access-list 101 deny icmp any any;access-list 101 permit ip any any;int vlan 10;ip access-group 101 in;end');return ping(n,'pc1','192.168.1.1');},'ACL_DENIED'],
['K3 Inbound ACL on a directly connected router is applied to pings from its neighbour',()=>{const n=relnet(true,false);X(n,'r2','conf t;access-list 101 deny icmp any any;access-list 101 permit ip any any;int g0/2;ip access-group 101 in;end');return ping(n,'r1','172.16.0.2');},'ACL_DENIED'],
['K4 Port numbers are validated (99999 rejected, missing port is Incomplete)',()=>{const n=acl2(),a=X(n,'r1','conf t;access-list 101 permit tcp any any eq 99999').split(NL).pop(),b=X(n,'r1','access-list 101 permit tcp any any eq').split(NL).pop(),s=X(n,'r1','do show access-lists');
  return chk(a.indexOf('% Invalid port')===0&&b==='% Incomplete command.'&&s.indexOf('permit')<0,a+' | '+b+' | '+s);},'OK'],
['K5 do show works inside ACL mode and DHCP pool mode',()=>{const n=acl2();const a=X(n,'r1','conf t;ip access-list extended E1;permit ip any any;do show access-lists;exit;ip dhcp pool P1;do show ip dhcp pool;end');
  return chk(a.indexOf('Extended IP access list E1')>=0&&a.indexOf('Pool P1')>=0&&a.indexOf('% Invalid')<0,a);},'OK'],
['H6 STP really blocks forwarding: in a ring, traffic between two neighbours detours through the root',()=>{const n=new Network();pcr(n,'pca');pcr(n,'pcb');['sw1','sw2','sw3','sw4'].forEach(s=>swc(n,s));
  cab(n,[['sw1','p2','sw2','p2'],['sw2','p3','sw3','p2'],['sw3','p3','sw4','p2'],['sw4','p3','sw1','p3'],['pca','p1','sw3','p1'],['pcb','p1','sw4','p1']]);
  X(n,'pca','ip 192.168.1.10 255.255.255.0');X(n,'pcb','ip 192.168.1.20 255.255.255.0');
  const t='int g0/2;sw mo trunk;int g0/3;sw mo trunk;end',v='en;conf t;vlan 10;exit;';X(n,'sw1',v+t);X(n,'sw2',v+t);X(n,'sw3',v+'int g0/1;sw mo acc;sw acc vlan 10;'+t);X(n,'sw4',v+'int g0/1;sw mo acc;sw acc vlan 10;'+t);
  const s=X(n,'sw3','show spanning-tree vlan 10');if(s.indexOf('Altn')<0)return chk(false,'expected a blocked port on SW3: '+s);
  const r=ping(n,'pca','192.168.1.20');if(r.code!=='OK')return r;return r.path.join(' ').indexOf('SW1')>=0?r:chk(false,'the frame took the blocked shortcut: '+r.path.join(' | '));},'OK'],
['L1 Routed ports: no switchport is rejected on an L2 switch with a clear message',()=>{const n=new Network();swc(n,'sw1');const o=X(n,'sw1','en;conf t;int g0/1;no switchport');
  return chk(o.indexOf('only on L3 switches')>=0&&!n.get('sw1').ports.get('p1').routed,o);},'OK'],
['L2 Routed ports: not supported on a router, and refused on an SVI',()=>{const n=new Network();rtc(n,'r1');swc(n,'sw1','SW_L3');
  const a=X(n,'r1','en;conf t;int g0/1;no switchport'),b=X(n,'sw1','en;conf t;int vlan 10;no switchport'),c=X(n,'sw1','end;conf t;int vlan 10;switchport');
  return chk(a.indexOf('not supported on a router')>=0&&b.indexOf('not to SVIs')>=0&&c.indexOf('not to SVIs')>=0,a+NL+b+NL+c);},'OK'],
['L3 Routed ports: ip address on a physical L3 port is refused before no switchport (with a hint)',()=>{const n=new Network();swc(n,'sw1','SW_L3');
  const o=X(n,'sw1','en;conf t;int g0/1;ip add 10.0.0.1 255.255.255.0');return chk(o.indexOf('no switchport')>=0&&o.indexOf('interface vlan')>=0&&!n.get('sw1').ports.get('p1').ip,o);},'OK'],
['L4 Routed port shows in running-config, show ip interface brief and show ip route',()=>{const n=new Network();swc(n,'mls','SW_L3');rtc(n,'r1');cab(n,[['mls','p1','r1','p1']]);
  X(n,'mls','en;conf t;ip routing;int g0/1;no switchport;ip add 10.0.0.2 255.255.255.0;no shut;end');X(n,'r1','en;conf t;int g0/1;ip add 10.0.0.1 255.255.255.0;no shut;end');
  const rc=X(n,'mls','show running-config'),br=X(n,'mls','show ip interface brief'),rt=X(n,'mls','show ip route');
  return chk(rc.indexOf(' no switchport')>=0&&rc.indexOf(' ip address 10.0.0.2 255.255.255.0')>=0&&rc.indexOf('switchport mode')<0&&br.split(NL).some(l=>l.indexOf('Gi0/1')===0&&l.indexOf('10.0.0.2')>=0&&l.indexOf('up')>=0)&&rt.indexOf('C    10.0.0.0/24 is directly connected, Gi0/1')>=0,rc+NL+br+NL+rt);},'OK'],
['L5 Routed ports: routing between an L3 switch (routed ports) and a router, PC straight on a routed port',()=>{const n=new Network();pcr(n,'pc1');pcr(n,'pc2');swc(n,'mls','SW_L3');rtc(n,'r1');
  cab(n,[['mls','p1','r1','p1'],['r1','p2','pc1','p1'],['mls','p2','pc2','p1']]);
  X(n,'pc1','ip 192.168.1.10 255.255.255.0 192.168.1.1');X(n,'pc2','ip 192.168.2.20 255.255.255.0 192.168.2.1');
  X(n,'mls','en;conf t;ip routing;int g0/1;no switchport;ip add 10.0.0.2 255.255.255.0;no shut;int g0/2;no switchport;ip add 192.168.2.1 255.255.255.0;no shut;exit;ip route 192.168.1.0 255.255.255.0 10.0.0.1;end');
  X(n,'r1','en;conf t;int g0/1;ip add 10.0.0.1 255.255.255.0;no shut;int g0/2;ip add 192.168.1.1 255.255.255.0;no shut;exit;ip route 192.168.2.0 255.255.255.0 10.0.0.2;end');
  const own=ping(n,'pc2','192.168.2.1');if(own.code!=='OK')return chk(false,'PC2 -> routed port address: '+own.code+' '+own.reason);
  X(n,'mls','conf t;no ip routing;end');const a=ping(n,'pc2','192.168.1.10');if(a.code!=='ROUTING_DISABLED')return chk(false,'expected ROUTING_DISABLED without ip routing, got '+a.code+' '+a.reason);
  X(n,'mls','conf t;ip routing;end');return ping(n,'pc2','192.168.1.10');},'OK'],
['L6 switchport turns the port back into L2: IP cleared, VLANs work again',()=>{const n=new Network();pcr(n,'pc1');pcr(n,'pc2');swc(n,'mls','SW_L3');cab(n,[['pc1','p1','mls','p1'],['pc2','p1','mls','p2']]);
  X(n,'pc1','ip 192.168.1.10 255.255.255.0');X(n,'pc2','ip 192.168.1.20 255.255.255.0');const p=n.get('mls').ports.get('p1');
  X(n,'mls','en;conf t;int g0/1;no switchport;ip add 192.168.1.1 255.255.255.0;no shut;end');if(!p.routed||p.ip!=='192.168.1.1')return chk(false,'port did not become routed');
  X(n,'mls','conf t;int g0/1;switchport;end');if(p.routed||p.ip!==null||p.mode!=='ACCESS'||p.vlan!==1)return chk(false,'port was not restored: routed='+p.routed+' ip='+p.ip+' mode='+p.mode+' vlan='+p.vlan);
  X(n,'mls',access(10,10));const rc=X(n,'mls','show running-config');if(rc.indexOf('no switchport')>=0)return chk(false,'running-config still shows no switchport');
  return ping(n,'pc1','192.168.1.20');},'OK'],
['L7 Routed config survives save/load, and wr + reload (unsaved routed port is lost)',()=>{const n=new Network();swc(n,'mls','SW_L3');
  X(n,'mls','en;conf t;int g0/1;no switchport;ip add 10.1.1.1 255.255.255.0;no shut;end;wr');const s=saveNet(n),m=loadNet(s);
  if(saveNet(m)!==s)return chk(false,'second save differs from first');if(!m.get('mls').ports.get('p1').routed)return chk(false,'routed flag lost in save/load');
  X(n,'mls','conf t;int g0/2;no switchport;ip add 10.2.2.1 255.255.255.0;end');X(n,'mls','reload');const r=X(n,'mls','en;show running-config');
  return chk(r.indexOf(' no switchport')>=0&&r.indexOf('10.1.1.1')>=0&&r.indexOf('10.2.2.1')<0,r);},'OK'],
['L8 DHCP: a PC wired straight to a routed port gets its address from a pool on the L3 switch',()=>{const n=new Network();pcr(n,'pc1');swc(n,'mls','SW_L3');cab(n,[['pc1','p1','mls','p1']]);
  X(n,'mls','en;conf t;ip routing;int g0/1;no switchport;ip add 192.168.5.1 255.255.255.0;no shut;exit;ip dhcp pool P5;network 192.168.5.0 255.255.255.0;default-router 192.168.5.1;end');
  const r=dd(n,'pc1');if(r.code!=='OK')return r;const p=n.get('pc1');return p.ip==='192.168.5.2'&&p.gateway==='192.168.5.1'?ping(n,'pc1','192.168.5.1'):chk(false,'got ip '+p.ip+' gateway '+p.gateway);},'OK'],
['L9 A routed link does not disturb STP or VLANs (no false storm, no VLAN mismatch)',()=>{const n=new Network();pcr(n,'pc1');pcr(n,'pc2');swc(n,'sw1','SW_L3');swc(n,'sw2','SW_L3');
  cab(n,[['sw1','p1','sw2','p1'],['sw1','p2','sw2','p2'],['pc1','p1','sw1','p3'],['pc2','p1','sw2','p3']]);
  X(n,'pc1','ip 192.168.1.10 255.255.255.0');X(n,'pc2','ip 192.168.1.20 255.255.255.0');
  const l2='en;conf t;vlan 10;exit;int g0/2;sw mo trunk;int g0/3;sw mo acc;sw acc vlan 10;end';X(n,'sw1',l2);X(n,'sw2',l2);
  X(n,'sw1','conf t;ip routing;int g0/1;no switchport;ip add 10.9.9.1 255.255.255.0;no shut;end');X(n,'sw2','conf t;ip routing;int g0/1;no switchport;ip add 10.9.9.2 255.255.255.0;no shut;end');
  const a=ping(n,'pc1','192.168.1.20');if(a.code!=='OK')return chk(false,'L2 ping over the trunk: '+a.code+' '+a.reason);
  const s=X(n,'sw1','show spanning-tree vlan 10');if(s.indexOf('Gi0/1')>=0)return chk(false,'routed port appears in STP: '+s);
  return ping(n,'sw1','10.9.9.2');},'OK'],
['L10 A routed port facing an L2 switch access port: the PC reaches it inside the access VLAN',()=>{const n=new Network();pcr(n,'pc1');swc(n,'sw1');swc(n,'mls','SW_L3');cab(n,[['pc1','p1','sw1','p1'],['sw1','p2','mls','p1']]);
  X(n,'pc1','ip 192.168.10.10 255.255.255.0 192.168.10.1');X(n,'sw1',access(10,10));X(n,'mls','en;conf t;ip routing;int g0/1;no switchport;ip add 192.168.10.1 255.255.255.0;no shut;end');
  return ping(n,'pc1','192.168.10.1');},'OK'],
['L11 attachVlan: null toward a routed port (PC or router side), the access VLAN toward an L2 port',()=>{const n=new Network();pcr(n,'pc1');pcr(n,'pc2');swc(n,'mls','SW_L3');swc(n,'sw1');rtc(n,'r1');cab(n,[['pc1','p1','mls','p1'],['r1','p1','mls','p2'],['pc2','p1','sw1','p1']]);
  X(n,'mls','en;conf t;int g0/1;no switchport;int g0/2;no switchport;end');X(n,'sw1','en;conf t;vlan 10;exit;int g0/1;sw mo acc;sw acc vlan 10;end');
  const a=attachVlan(n,n.get('pc1').ports.get('p1')),b=attachVlan(n,n.get('r1').ports.get('p1')),c=attachVlan(n,n.get('pc2').ports.get('p1'));
  return chk(a===null&&b===null&&c===10,'pc->routed='+a+' router->routed='+b+' pc->access10='+c);},'OK'],
['L12 A routed port is not a member of VLAN 1: an SVI does not reach a PC wired to it',()=>{const n=new Network();pcr(n,'pc1');pcr(n,'pc2');swc(n,'mls','SW_L3');cab(n,[['pc1','p1','mls','p1'],['pc2','p1','mls','p2']]);
  X(n,'pc1','ip 192.168.1.50 255.255.255.0');X(n,'pc2','ip 192.168.1.60 255.255.255.0');
  X(n,'mls','en;conf t;ip routing;int g0/1;no switchport;exit;int vlan 1;ip add 192.168.1.1 255.255.255.0;no shut;end');
  const ok=ping(n,'mls','192.168.1.60');if(ok.code!=='OK')return chk(false,'the normal VLAN 1 port should answer: '+ok.code+' '+ok.reason);
  const bad=ping(n,'mls','192.168.1.50');return chk(bad.success!==true&&bad.code==='NO_L2_PATH',bad.code+' '+bad.reason);},'OK'],
['L13 A routed port facing an L2 trunk port: no TRUNK/ACCESS mismatch, the native VLAN carries the traffic',()=>{const n=new Network();pcr(n,'pc1');swc(n,'sw1');swc(n,'mls','SW_L3');cab(n,[['pc1','p1','sw1','p1'],['sw1','p2','mls','p1']]);
  X(n,'pc1','ip 192.168.1.10 255.255.255.0 192.168.1.1');X(n,'sw1','en;conf t;int g0/2;sw mo trunk;end');
  X(n,'mls','en;conf t;ip routing;int g0/1;no switchport;ip add 192.168.1.1 255.255.255.0;no shut;end');return ping(n,'pc1','192.168.1.1');},'OK'],
['L14 Pinging an unplugged routed port gives NO_CABLE (IPs on routed ports can be located)',()=>{const n=new Network();pcr(n,'pc1');swc(n,'sw1');swc(n,'mls','SW_L3');cab(n,[['pc1','p1','sw1','p1']]);
  X(n,'pc1','ip 192.168.10.10 255.255.255.0');X(n,'sw1',access(10,10));X(n,'mls','en;conf t;int g0/1;no switchport;ip add 192.168.10.1 255.255.255.0;end');return ping(n,'pc1','192.168.10.1');},'NO_CABLE'],
['L15 no switchport wipes port-security, PortFast and BPDU Guard from the port and from running-config',()=>{const n=new Network();swc(n,'mls','SW_L3');
  X(n,'mls','en;conf t;int g0/1;sw mo acc;sw port-security;spanning-tree portfast;spanning-tree bpduguard enable;sw acc vlan 10;no switchport;end');
  const q=n.get('mls').ports.get('p1'),rc=X(n,'mls','show running-config'),ps=X(n,'mls','show port-security');
  return chk(q.routed&&q.ps===null&&!q.portfast&&!q.bpduguard&&rc.indexOf('port-security')<0&&rc.indexOf('portfast')<0&&rc.indexOf('bpduguard')<0&&ps.indexOf('not enabled')>=0,JSON.stringify({ps:q.ps,pf:q.portfast,bg:q.bpduguard})+NL+rc);},'OK'],
['L16 show vlan brief hides routed ports; show interfaces status says routed',()=>{const n=new Network();swc(n,'mls','SW_L3');X(n,'mls','en;conf t;int g0/1;no switchport;end');
  const v=X(n,'mls','show vlan brief').split(NL).filter(l=>/^1 +default/.test(l))[0]||'',s=X(n,'mls','show interfaces status').split(NL).filter(l=>l.indexOf('Gi0/1')===0)[0]||'';
  return chk(v.indexOf('Gi0/1')<0&&v.indexOf('Gi0/2')>=0&&s.indexOf('routed')>=0,v+' || '+s);},'OK'],
);

// ===== RENDER =====
const out=document.getElementById('out');let pass=0;
const el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!==undefined)e.textContent=x;return e;};
for(const[name,fn,exp]of tests){
  let r;try{r=fn();}catch(e){r={success:false,code:'EXCEPTION',reason:e.message,hint:'',path:[]};}
  const got=r.success?'OK':r.code,ok=got===exp;if(ok)pass++;
  const card=el('div','t '+(ok?'pass':'fail'));
  const h=el('div','n');const s=el('span',ok?'p':'f',ok?'PASS ':'FAIL ');h.append(s,document.createTextNode(name));card.append(h);
  card.append(el('div','tag','expected: '+exp+'  |  got: '+got+(r.kind?'  |  '+r.kind:'')));
  const d=el('div','d');const b=el('b','','Reason: ');d.append(b,document.createTextNode(r.reason));card.append(d);
  if(r.hint)card.append(el('div','d','Hint: '+r.hint));
  if(r.path&&r.path.length)card.append(el('div','d','Path: '+r.path.join('  |  ')));
  out.append(card);}
const sm=document.getElementById('sum');sm.textContent='Total: '+pass+'/'+tests.length+(pass===tests.length?'  ✓ all passed':'  ✗ some failed');
sm.style.color=pass===tests.length?'var(--ok)':'var(--bad)';

// ===== PRACTICE LAB =====
const $=id=>document.getElementById(id),ids=['pc1','pc2','sw1','sw2','r1'];
let lab,cur,logs;
function mkLab(){const n=new Network();pcr(n,'pc1');pcr(n,'pc2');swc(n,'sw1');swc(n,'sw2');rtc(n,'r1');
  cab(n,[['pc1','p1','sw1','p1'],['r1','p1','sw1','p2'],['pc2','p1','sw2','p1'],['r1','p2','sw2','p2']]);return n;}
function labShow(){const t=$('tabs');t.textContent='';
  ids.forEach(i=>{const b=document.createElement('button');b.textContent=lab.get(i).name;b.className='tab'+(i===cur?' on':'');b.onclick=()=>{cur=i;labShow();};t.appendChild(b);});
  $('log').textContent=logs[cur]||'(empty) type a command and press Enter, or tap ? commands';$('pr').textContent=C(lab,cur).prompt;$('log').scrollTop=$('log').scrollHeight;}
function labReset(){lab=mkLab();cur='pc1';logs={};ids.forEach(i=>{logs[i]='';});labShow();}
function labHelp(c){return 'Commands available here:'+NL+CMDS.filter(r=>r[1].indexOf(c.k)>=0&&r[0].split(',').indexOf(c.mode)>=0).map(r=>'  '+r[2]).join(NL)+NL+'(abbreviations work: conf t, int g0/1, sw mo acc ...)';}
function labRun(line){if(!line.trim())return;const c=C(lab,cur),pr=c.prompt,o=line.trim()==='?'?labHelp(c):c.exec(line);
  logs[cur]+=pr+' '+line.trim()+NL+(o?o+NL:'');labShow();}
function labGo(){const v=$('in').value;$('in').value='';labRun(v);$('in').focus();}
$('go').onclick=labGo;$('in').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();labGo();}};
$('hp').onclick=()=>{labRun('?');};$('rs').onclick=labReset;
labReset();

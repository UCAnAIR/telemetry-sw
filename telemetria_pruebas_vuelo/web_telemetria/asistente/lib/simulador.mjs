// Simulador de un vuelo de ensayo (física sencilla + ruido de sensores).
// Es el MISMO código que el simulador de la web (web/src.html, función simulate),
// copiado aquí para que el portátil pueda «simular un vuelo para todos».
// Si se cambia uno, hay que cambiar el otro (la prueba simulador.test.mjs lo vigila).
import { simularCaja } from './capacidades.mjs';
export { simularCaja };
const G = 9.80665, D2R = Math.PI / 180, R2D = 180 / Math.PI;
const wrap360 = a => ((a % 360) + 360) % 360;

function rng(seed){let a=seed>>>0;return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
export function simulate(){
 const R=rng(2027);let spare=null;const N=()=>{if(spare!=null){const s=spare;spare=null;return s}let u,v,s;do{u=R()*2-1;v=R()*2-1;s=u*u+v*v}while(!s||s>=1);const m=Math.sqrt(-2*Math.log(s)/s);spare=v*m;return u*m};
 // ruido de los sensores nuevos (GPS u-blox M10 y brújula) con OTRA semilla: no cambia el resto de la simulación
 const R2=rng(5883);const N2=()=>{let u,v,q;do{u=R2()*2-1;v=R2()*2-1;q=u*u+v*v}while(!q||q>=1);return u*Math.sqrt(-2*Math.log(q)/q)};
 const dt=.01,m=3.2,S=.42,rho=1.2,Wt=m*G,CLa=4.6*D2R,a0=-3,CLmax=1.25,CD0=.035,kk=.045,iw=2;
 const aStall=a0+CLmax/CLa,Vs=Math.sqrt(2*Wt/(rho*S*CLmax)),Vlo=1.2*Vs;
 const alphaOf=(Va,n,gam)=>a0+n*Wt*Math.cos(gam*D2R)/(.5*rho*Va*Va*S)/CLa;
 const sinkOf=Va=>{const CL=Wt/(.5*rho*Va*Va*S);return Va*(CD0+kk*CL*CL)/CL};
 const rwy=75,Wv=2.0,wE=-Wv*Math.sin(rwy*D2R),wN=-Wv*Math.cos(rwy*D2R);
 const lat0=36.5296,lon0=-6.2156,p0=101325,th0=2;
 const bias={ax:.22,ay:-.10,az:.15,gx:.30,gy:-.45,gz:.20};
 const STEPS=[17,14.5,12.5,11.2,10.4],STEP_T=9;
 let thT=null,t=0,x=0,y=0,h=0,vg=0,Va=Wv,psi=rwy,th=th0,ph=0,vz=0,thr=0,ele=0,phase='rest',k=0,s=0,tPh=0,turn=0,onGround=true,tLO=null,vgLO=0,VaLO=0,sLO=0,tTD=null,nOv=null,tStall=null;
 const rows=[],live=[];let prevVa=Va,prevTh=th,prevPh=0,vbat=12.6,mah=0,crsLast=rwy;
 const lat=y=>lat0+y/6371000*R2D, lon=x=>lon0+x/(6371000*Math.cos(lat0*D2R))*R2D;
 const fly=(n)=>{const gam=Math.atan2(vz,Math.max(1,Va))*R2D;thT=alphaOf(Va,n,gam)-iw+gam};
 while(t<300&&phase!=='end'){
  let omega=0;nOv=null;
  switch(phase){
   case'rest':thr=0;ele=0;vg=0;Va=Wv;if(t>=4){phase='roll';tPh=t}break;
   case'roll':{thr=Math.min(100,(t-tPh)/.3*100);const a=3.6*thr/100*(1-(Va/(2.2*Vlo))**2)-.15;vg=Math.max(0,vg+a*dt);Va=vg+Wv;s+=vg*dt;
    if(Va>=.93*Vlo){ele=60;th=Math.min(th0+8,th+12*dt)}
    if(Va>=Vlo&&th>=th0+5){phase='climb';tPh=t;onGround=false;tLO=t;vgLO=vg;VaLO=Va;sLO=s}break}
   case'climb':{thr=100;ele=15;Va=VaLO+(14-VaLO)*Math.min(1,(t-tPh)/4);vz=1.6*Math.min(1,(t-tPh)/2.5);fly(1);if(t-tLO>=60){phase='circle';tPh=t;turn=0}break}
   case'circle':{thr=55;ele=8;Va+=(14-Va)*dt;vz+=(0-vz)*dt*2;ph+=(30-ph)*dt*2;omega=G*Math.tan(ph*D2R)/Va*R2D;turn+=omega*dt;fly(1/Math.cos(ph*D2R));if(turn>=450){phase='slow';tPh=t}break}
   case'slow':{thr=0;ele=30;ph+=(0-ph)*dt*3;Va=Math.max(8,Va-.9*dt);vz+=(-.3-vz)*dt*2;fly(1);if(alphaOf(Va,1,0)>=aStall){phase='break';tPh=t;tStall=t}break}
   case'break':{thr=0;ele=30;th-=40*dt;ph+=(28-ph)*dt*6;vz+=(-4.5-vz)*dt*3;nOv=.55;if(t-tPh>=.7){phase='recover';tPh=t}break}
   case'recover':{thr=0;ele=-10;Va+=(14-Va)*dt*.8;ph+=(0-ph)*dt*2;vz+=(-sinkOf(Va)-1.5-vz)*dt*1.5;fly(1);if(t-tPh>=4){phase='steps';tPh=t}break}
   case'steps':{thr=0;const i=Math.min(STEPS.length-1,Math.floor((t-tPh)/STEP_T));ele=-10+i*8;Va+=(STEPS[i]-Va)*dt*1.2;vz+=(-sinkOf(Va)-vz)*dt*2;fly(1);if(t-tPh>=STEPS.length*STEP_T||h<=20){phase='appr';tPh=t}break}
   case'appr':{thr=35;ele=-5;Va+=(12-Va)*dt;ph+=(0-ph)*dt*3;vz+=((h>1.2?-1.2:-.25)-vz)*dt*2;fly(1);if(h<=0){h=0;phase='land';tPh=t;tTD=t;onGround=true;vg=Math.max(2,Va-Wv*Math.cos((psi-rwy)*D2R));vz=0}break}
   case'land':{thr=0;ele=0;vg=Math.max(0,vg-2.6*dt);Va=vg;thT=th0;if(vg<=0&&t-tPh>2){phase='stop';tPh=t}break}
   case'stop':thr=0;vg=0;if(t-tPh>3)phase='end';break;
  }
  if(thT!=null)th+=(thT-th)*Math.min(1,dt*4);thT=null;
  psi=wrap360(psi+omega*dt);
  let vE,vN;
  if(onGround){const gh=(phase==='land'||phase==='stop')?psi:rwy;vE=vg*Math.sin(gh*D2R);vN=vg*Math.cos(gh*D2R)}else{const vh=Math.sqrt(Math.max(0,Va*Va-vz*vz));vE=vh*Math.sin(psi*D2R)+wE;vN=vh*Math.cos(psi*D2R)+wN;h=Math.max(0,h+vz*dt)}
  x+=vE*dt;y+=vN*dt;const gs=Math.hypot(vE,vN);if(gs>.5)crsLast=wrap360(Math.atan2(vE,vN)*R2D);
  const dVa=(Va-prevVa)/dt,q=(th-prevTh)/dt,p=(ph-prevPh)/dt;prevVa=Va;prevTh=th;prevPh=ph;
  const along=onGround?(phase==='land'?-2.6*(vg>0):(phase==='roll'?(3.6*thr/100*(1-(Va/(2.2*Vlo))**2)-.15):0)):dVa;
  const n=nOv!=null?nOv:1/Math.cos(ph*D2R);
  const vib=.9*thr/100*Math.sin(2*Math.PI*38*t),rwyN=onGround&&vg>.3?1.3*N()*Math.min(1,vg/4):0;
  const fx=along+G*Math.sin(th*D2R)+vib*.5+.08*N()+bias.ax;
  const fy=.06*N()+vib*.3+bias.ay+(onGround?.3*N()*Math.min(1,vg/4):0);
  let fz=G*Math.cos(th*D2R)*n+vib+rwyN+.08*N()+bias.az;
  if(tTD!=null&&t-tTD<.12)fz+=1.4*G*Math.sin((t-tTD)/.12*Math.PI);
  const gx=p+.15*N()+bias.gx,gy=q+omega*Math.sin(ph*D2R)+.15*N()+bias.gy,gz=-omega*Math.cos(ph*D2R)+.15*N()+bias.gz;
  const pres=p0*(1-h/44330)**5.255+2.5*N(),tc=21+.05*N();
  // batería de vuelo 3S 2200 mAh medida con el INA219 (sin ruido aleatorio: no cambia el resto de la simulación)
  const ibat=.35+17.5*(thr/100)**1.7;mah+=ibat*dt/3.6;vbat=3*(3.72+.48*Math.max(0,1-mah/2200))-.045*ibat;
  const row={t_ms:Math.round(t*1000),ax:fx,ay:fy,az:fz,gx,gy,gz,p_pa:pres,t_c:tc,lat:'',lon:'',gps_alt:'',gs:'',crs:'',fix:'',sats:'',thr:Math.round(thr),ele:Math.round(ele),vbat,ibat,mah};
  if(k%20===0){row.lat=lat(y+.8*N());row.lon=lon(x+.8*N());row.gps_alt=h+12+1.5*N();row.gs=Math.max(0,gs+.08*N());row.crs=gs>.5?wrap360(crsLast+(gs>2?1:8)*N()):'';row.fix=3;row.sats=11;row.vz_gps=(onGround?0:vz)+.12*N2();row.hacc=1.6+.3*Math.abs(N2());row.vacc=2.6+.5*Math.abs(N2());row.sacc=.18+.05*Math.abs(N2());row.hdg_mag=wrap360((onGround?rwy:psi)+1.5*N2())}
  rows.push(row);
  if(k%50===0)live.push({t:t,alt:h+.25*N(),vz:vz+.1*N(),gs:gs,crs:crsLast,lat:lat(y+.8*N()),lon:lon(x+.8*N()),pitch:th+.3*N(),roll:ph+.4*N(),ax:along+.1*N(),nz:fz/G,thr:Math.round(thr),ele:Math.round(ele),vbat:row.vbat,ibat:row.ibat,mah:row.mah,vz_gps:(onGround?0:vz)+.12*N2(),hacc:1.6+.3*Math.abs(N2()),hdg:wrap360((onGround?rwy:psi)+1.5*N2()),fix:3,sats:11,rssi:-55-Math.hypot(x,y)/25+2*N(),snr:9.5-Math.hypot(x,y)/120+.5*N()});
  t+=dt;k++;
 }
 const CLs=Math.sqrt(CD0/kk);
 return{rows,live,truth:{tLO,sLO,vgLO,VaLO,Vs,Vlo,wind:Wv,windFrom:rwy,rwy,m,S,rho,iw,aCrit:aStall,aOpt:a0+CLs/CLa,LDmax:1/(2*Math.sqrt(CD0*kk)),CLa_deg:CLa,a0,CD0,k:kk,tStall}};
}

/** Campos de la línea $TLM, en orden. Los últimos son nuevos y opcionales (las líneas antiguas no los traen): ibat (A) y mah (sensor INA219); vz_gps (m/s), hacc (m) y hdg (rumbo de proa magnético, °) del GPS HGLRC M100-5883. */
export const CAMPOS_TLM = ['seq', 't_ms', 'alt', 'vz', 'gs', 'crs', 'lat', 'lon', 'pitch', 'roll', 'ax', 'nz', 'thr', 'ele', 'vbat', 'fix', 'sats', 'rssi', 'snr', 'ibat', 'mah', 'vz_gps', 'hacc', 'hdg', 'vpil'];
// vpil: tensión de las pilas de la electrónica de la caja, V
const dec = { alt: 1, vz: 2, gs: 2, crs: 1, lat: 7, lon: 7, pitch: 2, roll: 2, ax: 2, nz: 3, vbat: 3, rssi: 0, snr: 1, ibat: 2, mah: 0, vz_gps: 2, hacc: 1, hdg: 1, vpil: 2 };

/** Convierte un paquete simulado en una línea $TLM como la de la estación. */
export function lineaTLM(o) {
  const f = CAMPOS_TLM.map(k => { const v = o[k]; if (v == null || !Number.isFinite(+v)) return ''; return k in dec ? (+v).toFixed(dec[k]) : String(Math.round(+v)); });
  while (f.length > 19 && f[f.length - 1] === '') f.pop(); // sin sensor de corriente: como la línea antigua
  return '$TLM,' + f.join(',');
}


/**
 * Reproduce el vuelo simulado como si llegara de la estación: una línea cada 0,5 s
 * de tiempo de vuelo (dividido por «velocidad»). Pierde un paquete de cada 37, como la radio real.
 */
export class SimulacionEnVivo {
  /**
   * @param {object} o
   * @param {(linea:string)=>void} o.onLinea   líneas $TLM y, cada 5 s, el estado de la caja ($SEN)
   * @param {()=>void} [o.onFin]
   * @param {number} [o.velocidad=1]  1 = tiempo real; 5 = cinco veces más rápido
   * @param {number} [o.t0ms]  reloj del avión al empezar (por defecto 0, como el CSV de ejemplo)
   * @param {Record<string,boolean>} [o.sensores]  sensores que lleva la caja simulada (por defecto, todos)
   * @param {{k:string, t_s:number}|null} [o.fallo]  un sensor que falla en vuelo a los t_s segundos
   * @param {number} [o.previo_s=0]  segundos quieto en el suelo antes de empezar (para fijar las referencias)
   */
  constructor(o) { this.o = o; this.activa = false; this.i = 0; this.tm = null; }
  empezar() {
    const { paquetes: L, estados } = simularCaja(simulate().live, { sensores: this.o.sensores, fallo: this.o.fallo, previo_s: this.o.previo_s || 0 });
    const paso = 0.5;
    // Tras pararse, la caja sigue encendida en el suelo 15 s (como en un ensayo real).
    const ult = L[L.length - 1], live = L.concat(Array.from({ length: 15 / paso }, (_, k) => ({ ...ult, t: ult.t + paso * (k + 1), gs: ult.gs == null ? null : 0, vz: ult.vz == null ? null : 0, vz_gps: ult.vz_gps == null ? null : 0, thr: ult.thr == null ? null : 0 })));
    const vel = Math.max(0.5, Math.min(50, +this.o.velocidad || 1)); // en la web, hasta ×20; las pruebas usan ×50
    this.activa = true; this.i = 0; this.velocidad = vel; this.total = live.length; this.sensores = this.o.sensores || null; this.fallo = this.o.fallo || null;
    const t0 = this.o.t0ms ?? 0; // mismo reloj que el CSV de ejemplo de la web: así se pueden emparejar
    let iE = 0, seqE = 0;
    this.tm = setInterval(() => {
      if (this.i >= live.length) { this.parar(); this.o.onFin?.(); return; }
      const p = live[this.i++], seq = this.i;
      while (iE < estados.length && estados[iE].t <= p.t) this.o.onLinea(estados[iE++].linea(++seqE, t0 + Math.round(p.t * 1000)));
      if (seq % 37 === 0) return; // paquete perdido
      this.o.onLinea(lineaTLM({ ...p, seq, t_ms: t0 + Math.round(p.t * 1000) }));
    }, paso * 1000 / vel);
  }
  parar() { clearInterval(this.tm); this.tm = null; this.activa = false; }
  estado() { return { activa: this.activa, velocidad: this.velocidad || 1, progreso: this.total ? this.i / this.total : 0, sensores: this.sensores, fallo: this.fallo }; }
}

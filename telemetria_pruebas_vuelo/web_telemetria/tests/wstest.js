const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();const pg=await b.newPage();const errs=[];pg.on('pageerror',e=>errs.push(e.message));
await pg.routeWebSocket('ws://192.168.4.1/ws',ws=>{let seq=0;const iv=globalThis.iv=setInterval(()=>{seq++;if(seq===5)return;ws.send(`$TLM,${seq},${seq*500},${(seq*0.8).toFixed(1)},1.40,13.90,75.3,${(36.5352411+seq*1e-5).toFixed(7)},-6.2088120,9.80,-0.60,0.12,1.020,100,15,4.020,3,11,-71,8.2`)},100);ws.onClose(()=>clearInterval(iv))});
await pg.goto('file://'+require('path').resolve(__dirname,'../web/dist/telemetria_ucaair.html'));await pg.click('#c-ws');await pg.waitForTimeout(2500);
for(const s of ['#st-txt','#k-alt .v','#k-loss .v','#rec-n','#log'])console.log(s,'=>',await pg.textContent(s));console.log('ERR',errs);clearInterval(globalThis.iv);await b.close();process.exit(errs.length?1:0);})();

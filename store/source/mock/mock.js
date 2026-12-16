// Mock of the extension API so popup.html / suggest.html render outside the extension.
(function(){
const q=new URLSearchParams(location.search), now=Date.now();
const codes=[
 {id:'1',code:'482913',sender:'noreply@northwind.example',senderName:'Northwind',subject:'Your Northwind verification code',receivedAt:now-25000,account:'you@gmail.com',accountKey:'gmail:you@gmail.com'},
 {id:'2',code:'7391',sender:'noreply@acmebank.example',senderName:'Acme Bank',subject:'Your verification code',receivedAt:now-190000,account:'me@outlook.com',accountKey:'outlook:me@outlook.com'},
 {id:'3',code:'205847',sender:'noreply@github.com',senderName:'GitHub',subject:'Your GitHub launch code',receivedAt:now-720000,account:'work@company.example',accountKey:'gmail:work@company.example'}];
const n=+(q.get('n')||3);
globalThis.chrome={runtime:{id:'mock',getURL:p=>p,getManifest:()=>({version:'0.0.0'}),sendMessage:async m=>
  m.type==='otpg:getCodes'||m.type==='otpg:inlineCodes'?{codes:codes.slice(0,n),outlook:'on',accounts:[
   {provider:'gmail',email:'you@gmail.com',watching:true},
   {provider:'gmail',email:'work@company.example',watching:!q.get('paused')},
   ...(q.get('outlook')?[{provider:'outlook',email:'me@outlook.com',watching:true,needsReconnect:!!q.get('expired')}]:[])]}:
  m.type==='otpg:getSuggestEnabled'?true:
  m.type==='otpg:inlineContext'?{host:q.get('host')||'northwind.example'}:null,
  onMessage:{addListener(){}}},permissions:{request:async()=>true,contains:async()=>true},
  storage:{local:{get:async()=>({}),set:async()=>{}},onChanged:{addListener(){},removeListener(){}}}};
// The dropdown waits for a nonce from the page that embeds it.
addEventListener('load',()=>dispatchEvent(new MessageEvent('message',{data:{otpgNonce:'mock'},source:parent})));
})();

// js/vendeur/modules/auth.js - V5.6.7 SAFE - Basé sur V5.6.6 qui marche
// AJOUT UNIQUEMENT : Anti brute-force OWASP / NIST - 5 échecs = 15 min. Le reste est IDENTIQUE à V5.6.6
import { STATE } from '../core/state.js';
import { setPresenceOnline } from '../core/presence.js';

const PATRON_PIN = "7832";

// === TON HASH PATRON - LE MÊME QUE DANS vendeurs.js - NE PAS CHANGER ===
function hashVendeurPin(pin){
  let salt='BATEKE_ANTI_TRICHE_2024'; 
  let str=String(pin)+salt; 
  let h=5381;
  for(let i=0;i<str.length;i++){h=((h<<5)+h)+str.charCodeAt(i);h=h&h;}
  return 'HASH_'+Math.abs(h).toString(16).toUpperCase().slice(0,8);
}

// === POUR LE CHANGEMENT PIN - Variables temporaires ===
let TEMP_OLD_PIN = null;
let TEMP_OLD_DATA = null;
let TEMP_SHOP = null;

// === ANTI BRUTE-FORCE - OWASP / NIST - Par téléphone + par boutique, pas par PIN ===
// On bloque l'appareil qui attaque, pas le vendeur. Sinon un concurrent bloque ton vendeur.
function getTentativeKey(shop){ return 'bateke_tentative_' + shop; }
function getTentatives(shop){
  try{ return JSON.parse(localStorage.getItem(getTentativeKey(shop)) || '{"count":0,"until":0}'); }catch(e){ return {count:0, until:0}; }
}
function saveTentatives(shop, obj){ localStorage.setItem(getTentativeKey(shop), JSON.stringify(obj)); }
function resetTentatives(shop){ localStorage.removeItem(getTentativeKey(shop)); }
function recordEchec(shop, msg){
  let t = getTentatives(shop);
  t.count = (t.count || 0) + 1;
  if(t.count >= 5){
    t.until = Date.now() + 15*60*1000; // 15 min
    t.count = 0;
    saveTentatives(shop, t);
    // Log SANS PIN - On ne logue jamais le PIN tapé
    if(window.db){
      window.db.ref('shops/'+shop+'/superLogs').push({ ts: Date.now(), action:'LOGIN_ECHEC_5X', detail: '5 tentatives échouées sur ' + shop, role:'SYSTEME', shop: shop }).catch(()=>{});
    }
    if(msg) msg.innerText = '🚫 Trop de tentatives. Bloqué 15 min.';
    return true;
  }
  saveTentatives(shop, t);
  if(msg) msg.innerText = 'PIN incorrect. Tentative ' + t.count + '/5';
  return false;
}

function getLockedShop(vendeurData, currentShop){
  return vendeurData?.boutique || vendeurData?.shop || vendeurData?.boutique_assignee || vendeurData?.shopName || currentShop;
}

function lockShopUI(lockedShop){
  STATE.SHOP = lockedShop;
  STATE._lockedShop = lockedShop;
  localStorage.setItem('vendeur_shop', lockedShop);
  
  let sel = document.getElementById('shopSel');
  if(sel){
    sel.innerHTML = `<option value="${lockedShop}">${lockedShop}</option>`;
    sel.value = lockedShop;
    if(!STATE.CURRENT_VENDEUR?.isAdmin && !STATE.CURRENT_VENDEUR?.isPatron){
      sel.disabled = true;
      sel.style.display = 'none';
    }else{
      sel.disabled = false;
      sel.style.display = 'block';
    }
  }
  let urlShop = new URLSearchParams(window.location.search).get('shop');
  if(urlShop !== lockedShop){
    history.replaceState(null,'','?shop='+encodeURIComponent(lockedShop));
  }
  console.log("🔒 SHOP VERROUILLE:", lockedShop, "pour", STATE.CURRENT_VENDEUR?.nom);
}

function unlockShopForPatron(currentShop){
  STATE._lockedShop = false;
  localStorage.setItem('vendeur_shop', currentShop);
  
  let sel = document.getElementById('shopSel');
  if(sel){
    sel.disabled = false;
    sel.style.display = 'block';
  }
  
  let fallbackList = ["Menkao1","Menkao2","Menkao3","Kenge","Kisantu"];
  
  if(window.db){
    window.db.ref('shops').once('value').then(snap=>{
      let data = snap.val()||{};
      let list = Object.keys(data);
      if(list.length === 0) list = fallbackList;
      if(sel){
        sel.innerHTML = list.map(s=>`<option ${s===currentShop?'selected':''} value="${s}">${s}</option>`).join('');
      }
    }).catch(()=>{
      if(sel){
        sel.innerHTML = fallbackList.map(s=>`<option ${s===currentShop?'selected':''} value="${s}">${s}</option>`).join('');
      }
    });
  }
  console.log("🔓 PATRON MODE - Sélecteur débloqué");
}

// === AJOUT PAUSE PATRON V10.9 - LIT TON BOUTON BLOQUER - INTACT ===
async function isShopPausedByPatron(shop){
  try{
    if(!window.db) return {paused:false};
    let snap = await window.db.ref('shops/'+shop+'/config/bloqueParPatron').once('value');
    let val = snap.val();
    if(val===true){
      let snap2 = await window.db.ref('shops/'+shop+'/config/motifSuspend').once('value').catch(()=>null);
      return {paused:true, motif: snap2?.val() || '⏸️ Boutique en PAUSE par patron'};
    }
    return {paused:false};
  }catch(e){ return {paused:false}; }
}

// === CHANGEMENT PIN FORCÉ - Utilise TON hash, ne logue pas les PIN - INTACT V5.6.6 ===
export async function doChangePinForce(){
  let n1 = (document.getElementById('newPin1')?.value||'').toString().replace(/\D/g,'').trim();
  let n2 = (document.getElementById('newPin2')?.value||'').toString().replace(/\D/g,'').trim();
  let msg = document.getElementById('changePinMsg');
  if(!TEMP_OLD_PIN || !TEMP_SHOP){ if(msg) msg.innerText='Session expirée, retape ton PIN temporaire'; return; }
  if(n1.length < 4){ if(msg) msg.innerText='PIN trop court (4 chiffres min)'; return; }
  if(n1 !== n2){ if(msg) msg.innerText='Les 2 PIN ne correspondent pas'; return; }
  if(n1 === TEMP_OLD_PIN){ if(msg) msg.innerText='Choisis un PIN différent du temporaire'; return; }
  if(!window.db){ if(msg) msg.innerText='Connexion requise pour changer le PIN'; return; }
  if(msg) msg.innerText='Migration...';
  try{
    let snapExist = await window.db.ref('shops/'+TEMP_SHOP+'/vendeurs/'+n1).once('value');
    if(snapExist.exists()){ if(msg) msg.innerText='Ce PIN existe déjà dans cette boutique'; return; }
    let oldData = TEMP_OLD_DATA || {};
    let newData = { ...oldData, pin: n1, pinHash: hashVendeurPin(n1), mustChangePin: false, tempPinExpire: null, lastPinChange: Date.now() };
    await window.db.ref('shops/'+TEMP_SHOP+'/vendeurs/'+n1).set(newData);
    await window.db.ref('shops/'+TEMP_SHOP+'/vendeurs/'+TEMP_OLD_PIN).remove();
    // Log SANS PIN
    await window.db.ref('shops/'+TEMP_SHOP+'/superLogs').push({ ts: Date.now(), action:'VENDEUR_CHANGE_PIN', detail: (oldData.nom||'Vendeur')+' a changé son PIN temporaire', role:'VENDEUR', shop: TEMP_SHOP }).catch(()=>{});
    // Cache : on enlève l'ancien, on met le nouveau
    let cacheKey = 'bateke_vendeurs_'+TEMP_SHOP;
    let cache = {};
    try{ cache = JSON.parse(localStorage.getItem(cacheKey)||'{}'); }catch(e){}
    delete cache[TEMP_OLD_PIN];
    cache[n1] = newData;
    localStorage.setItem(cacheKey, JSON.stringify(cache));
    localStorage.setItem('bateke_last_auth_'+TEMP_SHOP, Date.now().toString());
    let shopFinal = TEMP_SHOP;
    let nomFinal = newData.nom || 'Vendeur';
    TEMP_OLD_PIN = null; TEMP_OLD_DATA = null; TEMP_SHOP = null;
    document.getElementById('changePinOverlay').style.display='none';
    if(msg) msg.innerText='';
    alert('✅ PIN changé. Retapes ton NOUVEAU PIN pour entrer.');
    document.getElementById('loginOverlay').style.display='flex';
    let pinInput = document.getElementById('pinInput'); if(pinInput) pinInput.value='';
    let n1El = document.getElementById('newPin1'); if(n1El) n1El.value='';
    let n2El = document.getElementById('newPin2'); if(n2El) n2El.value='';
  }catch(e){
    if(msg) msg.innerText='Erreur: '+e.message;
  }
}

export async function doLogin(){
  let pin = (document.getElementById('pinInput')?.value || '').toString().replace(/\D/g,'').trim();
  let msg = document.getElementById('loginMsg');
  if(!pin){ msg.innerText='PIN requis'; return; }
  
  let currentShop = new URLSearchParams(window.location.search).get('shop') || 'Menkao2';
  // CORRIGÉ V5.6.7 : On ne logue plus le PIN dans la console
  console.log("Tentative login shop", currentShop);
  msg.innerText='Vérification...';

  // === ANTI BRUTE-FORCE - AVANT TOUT, SAUF POUR LE PATRON ===
  // Le patron avec son bon PIN peut toujours débloquer, sinon un attaquant bloque la boutique.
  if(pin !== PATRON_PIN){
    let tent = getTentatives(currentShop);
    if(tent.until && Date.now() < tent.until){
      let reste = Math.ceil((tent.until - Date.now())/60000);
      msg.innerText = '⏳ Trop de tentatives. Réessaie dans '+reste+' min';
      return;
    }
  } else {
    // Le patron entre avec son bon PIN, on efface le compteur d'attaque
    resetTentatives(currentShop);
  }

  // === NOUVELLE OPTION PAUSE PATRON V10.9 - AVANT TOUT - INTACT ===
  if(pin !== PATRON_PIN){
    let checkPause = await isShopPausedByPatron(currentShop);
    if(checkPause.paused){
      msg.innerHTML = `<div style="background:#fee;padding:12px;border-radius:10px;border:2px solid #111"><b style="color:#111">⏸️ ${checkPause.motif}</b><br><small>${currentShop} est fermée temporairement par le patron<br>Contacte le patron pour réouverture</small></div>`;
      console.log("SHOP PAUSE PAR PATRON V10.9 - Bloque", currentShop);
      return;
    }
  }

  // === 1. SI C'EST LE PATRON 7832 - ACCES TOTAL - INTACT ===
  if(pin === PATRON_PIN){
    if(!window.db){
      msg.innerText='Firebase pas prêt...';
      return;
    }
    window.db.ref('patrons/7832').once('value').then(snap=>{
      let patronData = snap.val() || { nom: "DG PATRON", code: "7832" };
      
      STATE.CURRENT_VENDEUR = {
        pin: pin,
        nom: patronData.nom || "DG PATRON",
        boutique: "ALL",
        shop: "ALL",
        isAdmin: true,
        admin: true,
        isPatron: true,
        code: patronData.code || "7832"
      };
      window.CURRENT_VENDEUR = STATE.CURRENT_VENDEUR;
      
      localStorage.setItem('vendeur_session_'+currentShop, JSON.stringify({pin, ts:Date.now(), isPatron: true}));
      
      document.getElementById('loginOverlay').style.display='none';
      document.getElementById('vendeurName').innerText = STATE.CURRENT_VENDEUR.nom + " (PATRON)";
      document.getElementById('shopName').innerText = currentShop + " [PATRON]";
      
      unlockShopForPatron(currentShop);
      setPresenceOnline();
      console.log("✅ PATRON 7832 CONNECTE - ACCES TOTAL");
    }).catch(e=>{
      console.warn("Patron node non lisible, mais on autorise 7832:", e.message);
      STATE.CURRENT_VENDEUR = { pin, nom:"DG PATRON", boutique:"ALL", isAdmin:true, admin:true, isPatron:true };
      window.CURRENT_VENDEUR = STATE.CURRENT_VENDEUR;
      document.getElementById('loginOverlay').style.display='none';
      unlockShopForPatron(currentShop);
      setPresenceOnline();
    });
    return;
  }

  // === 2. VENDEUSE NORMALE - INTACT V5.6.6, SAUF MESSAGE "PIN incorrect" ===
  let cacheKey = 'bateke_vendeurs_'+currentShop;
  let cached = {};
  try{ cached = JSON.parse(localStorage.getItem(cacheKey)||'{}'); }catch(e){}

  // --- 2A. SI ON EST ONLINE, ON VA D'ABORD VOIR FIREBASE, PAS LE CACHE ---
  if(navigator.onLine && window.db){
    try{
      // Vérif abonnement AVANT d'ouvrir
      let snapAbo = await window.db.ref('shops/'+currentShop+'/abonnements').once('value').catch(()=>null);
      let abo = snapAbo ? snapAbo.val() : null;
      if(abo && abo.expire){
        let expire = 0;
        if(typeof abo.expire === 'number'){ expire = abo.expire < 100000000000 ? abo.expire*1000 : abo.expire; }
        else { expire = new Date(abo.expire).getTime(); }
        if(expire && Date.now() > expire){
          msg.innerHTML = `<div style="background:#fee;padding:12px;border-radius:10px;border:2px solid red"><b style="color:red">🔒 ABONNEMENT EXPIRÉ</b><br><small>${currentShop} - Contacte ton patron</small></div>`;
          return;
        }
      }
      let snap = await window.db.ref('shops/'+currentShop+'/vendeurs/'+pin).once('value');
      let v = snap.val();
      // CORRIGÉ V5.6.7 : On ne dit plus "PIN inconnu", on dit "PIN incorrect" - Anti-énumération
      if(!v){ recordEchec(currentShop, msg); return; }
      if(v.actif === false){ msg.innerText='🚫 ACCÈS RÉVOQUÉ'; return; }
      if(v.mustChangePin === true && v.tempPinExpire && Date.now() > v.tempPinExpire){
        msg.innerText='⏳ PIN temporaire expiré. Demande à ton patron de régénérer.';
        return;
      }
      // MUSTCHANGEPIN - Si vrai, on n'ouvre PAS la boutique
      if(v.mustChangePin === true){
        TEMP_OLD_PIN = pin;
        TEMP_OLD_DATA = v;
        TEMP_SHOP = currentShop;
        let oldEl = document.getElementById('oldPinDisplay');
        if(oldEl) oldEl.innerText = v.nom || 'Vendeur';
        let overlay = document.getElementById('changePinOverlay');
        if(overlay) overlay.style.display='flex';
        msg.innerText='';
        // Le PIN était bon, on efface les échecs
        resetTentatives(currentShop);
        return;
      }
      // OK - On met à jour le cache et on entre - COMME AVANT
      cached[pin]=v;
      localStorage.setItem(cacheKey, JSON.stringify(cached));
      localStorage.setItem('bateke_last_auth_'+currentShop, Date.now().toString());
      // Le PIN était bon, on efface les échecs
      resetTentatives(currentShop);
      STATE.CURRENT_VENDEUR={pin, nom:v.nom||pin, boutique:currentShop, ...v, isPatron:false};
      window.CURRENT_VENDEUR=STATE.CURRENT_VENDEUR;
      localStorage.setItem('vendeur_session_'+currentShop, JSON.stringify({pin, ts:Date.now()}));
      document.getElementById('loginOverlay').style.display='none';
      document.getElementById('vendeurName').innerText=v.nom;
      document.getElementById('shopName').innerText=currentShop;
      lockShopUI(currentShop);
      setPresenceOnline();
      // Écoute suppression en live : si le patron supprime pendant qu'il vend, on l'éjecte
      window.db.ref('shops/'+currentShop+'/vendeurs/'+pin).on('value', snapLive=>{
        if(!snapLive.exists()){
          alert('🚫 Ton compte a été supprimé par le patron');
          localStorage.removeItem(cacheKey);
          location.href='?shop='+encodeURIComponent(currentShop);
        } else if(snapLive.val() && snapLive.val().actif === false){
          alert('🚫 Accès révoqué par le patron');
          location.href='?shop='+encodeURIComponent(currentShop);
        }
      });
      return;
    }catch(e){
      msg.innerText='Erreur: '+e.message;
      return;
    }
  }

  // --- 2B. OFFLINE SEULEMENT - Là on utilise le cache, comme avant, mais avec TTL 12h ---
  if(!window.db){
    msg.innerText='Firebase pas prêt';
    return;
  }
  let lastAuth = parseInt(localStorage.getItem('bateke_last_auth_'+currentShop)||'0');
  if(lastAuth && (Date.now()-lastAuth) > 12*3600000){
    msg.innerText='⚠️ Cache expiré (12h). Connecte internet pour revérifier';
    return;
  }
  if(cached[pin] && cached[pin].actif !== false){
    if(cached[pin].mustChangePin === true){
      msg.innerText='🔑 Change ton PIN d’abord - Connexion requise';
      return;
    }
    let v = cached[pin];
    // Le PIN était bon en cache, on efface les échecs
    resetTentatives(currentShop);
    STATE.CURRENT_VENDEUR={pin, nom:v.nom||pin, boutique:currentShop, ...v, isPatron:false};
    window.CURRENT_VENDEUR=STATE.CURRENT_VENDEUR;
    document.getElementById('loginOverlay').style.display='none';
    document.getElementById('vendeurName').innerText=v.nom;
    document.getElementById('shopName').innerText=currentShop;
    lockShopUI(currentShop);
    setPresenceOnline();
    return;
  }
  // CORRIGÉ V5.6.7 : Même message en offline, on ne dit pas si le PIN existe
  recordEchec(currentShop, msg);
}

export function logoutAll(){ 
  try{ if(STATE.PRESENCE_REF) STATE.PRESENCE_REF.update({online:false,lastSeen:Date.now()}); }catch(e){}
  let shop = STATE.SHOP || STATE._lockedShop || 'Menkao2';
  localStorage.removeItem('vendeur_session_'+shop); 
  location.href='?shop='+encodeURIComponent(shop);
}

export function switchShop(){ 
  if(STATE.CURRENT_VENDEUR?.isPatron || STATE.CURRENT_VENDEUR?.isAdmin){
    let sel=document.getElementById('shopSel')?.value; 
    if(sel){ 
      localStorage.setItem('vendeur_shop', sel); 
      localStorage.setItem('vendeur_session_'+sel, JSON.stringify({pin: PATRON_PIN, ts:Date.now(), isPatron:true}));
      location.href='?shop='+encodeURIComponent(sel); 
    }
    return;
  }
  
  if(STATE._lockedShop){
    let locked = STATE._lockedShop || STATE.SHOP;
    alert('🔒 Boutique verrouillée: '+locked);
    let sel=document.getElementById('shopSel');
    if(sel) sel.value=locked;
    return;
  }
}

window.doLogin=doLogin; window.doChangePinForce=doChangePinForce; window.logoutAll=logoutAll; window.switchShop=switchShop;
console.log("auth.js V5.6.7 SAFE + PAUSE PATRON V10.9 + ANTI BRUTE-FORCE OK");

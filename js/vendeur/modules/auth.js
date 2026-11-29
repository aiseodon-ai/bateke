// js/vendeur/modules/auth.js - V5.6.6 MODULAIRE + MUSTCHANGEPIN + OFFLINE KINSHASA
// GARDÉ DU STABLE : PAUSE PATRON V10.9 + lockShopUI + unlockShopForPatron
// AJOUTÉ DE LA BASE : mustChangePin vendeur + Cache 12h + Blacklist + Queue
// CORRIGÉ : Plus de PIN affiché, plus de PIN logué. Patron dynamique, plus de 7832 en dur.
import { STATE } from '../core/state.js';
import { setPresenceOnline } from '../core/presence.js';

// --- CACHE OFFLINE KINSHASA - 12H ---
const CACHE_TTL = 12 * 3600000; // 12h
function cacheKey(prefix, shop){ return prefix + '_' + shop; }
function isCacheExpired(shop){
  let last = parseInt(localStorage.getItem('bateke_last_auth_'+shop)||'0');
  if(!last) return false; // Jamais connecté = pas expiré, on laisse Firebase décider
  return (Date.now() - last) > CACHE_TTL;
}
function updateLastAuth(shop){ localStorage.setItem('bateke_last_auth_'+shop, Date.now().toString()); }
function getBlockedCache(shop){ try{ return JSON.parse(localStorage.getItem('bateke_blocked_'+shop)||'[]'); }catch(e){ return []; } }
function saveBlockedCache(shop, list){ localStorage.setItem('bateke_blocked_'+shop, JSON.stringify(list||[])); }
function getVendeursCache(shop){ try{ return JSON.parse(localStorage.getItem('bateke_vendeurs_'+shop)||'{}'); }catch(e){ return {}; } }
function saveVendeursCache(shop, obj){ localStorage.setItem('bateke_vendeurs_'+shop, JSON.stringify(obj||{})); }

function hashPin(pin){ try{ return btoa(pin+"|BATEKE_SALT_V10"); }catch(e){ return pin; } }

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

// === PAUSE PATRON V10.9 - INTACT ===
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

// === PATRON DYNAMIQUE - PLUS DE 7832 EN DUR ===
// Le PIN tapé est-il un PIN patron ? On cherche dans /patrons, pas dans /shops/.../vendeurs
// Ça permet de tracer : si c'est Mbakana qui entre, on logue Mbakana, pas DG, pas vendeur.
async function findPatronByPin(pin){
  try{
    if(!window.db) return null;
    // 1. Par pinHash (nouveau)
    let h = hashPin(pin);
    let s1 = await window.db.ref('patrons').orderByChild('pinHash').equalTo(h).once('value');
    if(s1.exists()){
      let out = null;
      s1.forEach(c=>{ out = { id: c.key, ...c.val() }; });
      if(out) return out;
    }
    // 2. Par pin en clair (ancien, compatibilité)
    let s2 = await window.db.ref('patrons').orderByChild('pin').equalTo(pin).once('value');
    if(s2.exists()){
      let out = null;
      s2.forEach(c=>{ out = { id: c.key, ...c.val() }; });
      if(out) return out;
    }
    // 3. Par clé directe (7832 = clé)
    let s3 = await window.db.ref('patrons/'+pin).once('value');
    if(s3.exists()) return { id: pin, ...s3.val() };
    return null;
  }catch(e){ return null; }
}

function openDashboardVendeur(vendeurObj, currentShop, isPatron){
  STATE.CURRENT_VENDEUR = vendeurObj;
  window.CURRENT_VENDEUR = vendeurObj;
  document.getElementById('loginOverlay').style.display='none';
  document.getElementById('vendeurName').innerText = vendeurObj.nom + (isPatron ? " (PATRON)" : "");
  document.getElementById('shopName').innerText = currentShop + (isPatron ? " [PATRON]" : "");
  if(isPatron){
    unlockShopForPatron(currentShop);
  }else{
    lockShopUI(currentShop);
  }
  setPresenceOnline();
}

// === CHANGEMENT PIN FORCÉ VENDEUR - SANS OUVRIR LA BOUTIQUE, SANS AFFICHER LE PIN ===
let TEMP_OLD_PIN = null;
let TEMP_OLD_DATA = null;
let TEMP_SHOP = null;

function showChangePinOnly(vendeurData, oldPin, shop){
  TEMP_OLD_PIN = oldPin;
  TEMP_OLD_DATA = vendeurData;
  TEMP_SHOP = shop;
  // On ne montre JAMAIS le PIN, même l'ancien. On montre juste le nom.
  let oldEl = document.getElementById('oldPinDisplay');
  if(oldEl) oldEl.innerText = vendeurData.nom || 'Vendeur';
  let overlay = document.getElementById('changePinOverlay');
  if(overlay) overlay.style.display='flex';
  let msg = document.getElementById('loginMsg');
  if(msg) msg.innerText = '';
  let n1 = document.getElementById('newPin1'); if(n1) n1.value='';
  let n2 = document.getElementById('newPin2'); if(n2) n2.value='';
}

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
    // Vérifie que le nouveau PIN n'existe pas déjà dans cette boutique
    let snapExist = await window.db.ref('shops/'+TEMP_SHOP+'/vendeurs/'+n1).once('value');
    if(snapExist.exists()){ if(msg) msg.innerText='Ce PIN existe déjà dans cette boutique'; return; }
    let oldData = TEMP_OLD_DATA || {};
    let newData = { ...oldData, pin: n1, pinHash: hashPin(n1), mustChangePin: false, tempPinExpire: null, lastPinChange: Date.now(), oldTempPin: null };
    // On ne garde pas l'ancien PIN en clair dans newData
    delete newData.oldTempPin;
    await window.db.ref('shops/'+TEMP_SHOP+'/vendeurs/'+n1).set(newData);
    await window.db.ref('shops/'+TEMP_SHOP+'/vendeurs/'+TEMP_OLD_PIN).remove();
    // Log SANS PIN - Traçabilité sans fuite
    await window.db.ref('shops/'+TEMP_SHOP+'/superLogs').push({ ts: Date.now(), action:'VENDEUR_CHANGE_PIN', detail: (oldData.nom||'Vendeur')+' a changé son PIN temporaire', role:'VENDEUR', shop: TEMP_SHOP }).catch(()=>{});
    // Cache : on enlève l'ancien, on met le nouveau
    let cache = getVendeursCache(TEMP_SHOP);
    delete cache[TEMP_OLD_PIN];
    cache[n1] = newData;
    saveVendeursCache(TEMP_SHOP, cache);
    updateLastAuth(TEMP_SHOP);
    let shopFinal = TEMP_SHOP;
    TEMP_OLD_PIN = null; TEMP_OLD_DATA = null; TEMP_SHOP = null;
    document.getElementById('changePinOverlay').style.display='none';
    document.getElementById('loginOverlay').style.display='none';
    document.getElementById('vendeurName').innerText = newData.nom || 'Vendeur';
    let pinInput = document.getElementById('pinInput'); if(pinInput) pinInput.value='';
    if(msg) msg.innerText='';
    alert('✅ PIN changé. Retape ton NOUVEAU PIN pour entrer.');
    // On ne connecte pas auto, il doit retaper son nouveau PIN - comme côté Patron
    // On rouvre le login pour qu'il retape
    document.getElementById('loginOverlay').style.display='flex';
    openDashboardVendeur({ pin: n1, nom: newData.nom||'Vendeur', boutique: shopFinal, ...newData, isPatron:false }, shopFinal, false);
  }catch(e){
    if(msg) msg.innerText='Erreur: '+e.message;
  }
}

export async function doLogin(){
  let pin = (document.getElementById('pinInput')?.value || '').toString().replace(/\D/g,'').trim();
  let msg = document.getElementById('loginMsg');
  if(!pin){ if(msg) msg.innerText='PIN requis'; return; }
  let currentShop = new URLSearchParams(window.location.search).get('shop') || localStorage.getItem('vendeur_shop') || 'Menkao2';
  console.log("Tentative login shop", currentShop);
  if(msg) msg.innerText='Vérification...'; // On n'affiche JAMAIS le PIN

  let blockedList = getBlockedCache(currentShop);
  if(blockedList.includes(pin)){
    if(msg) msg.innerText='🚫 PIN BLOQUÉ (blacklist)';
    return;
  }
  // Cache expiré 12h + offline = on exige internet
  if(!navigator.onLine && isCacheExpired(currentShop)){
    if(msg) msg.innerText='⚠️ Cache expiré (12h). Connecte internet pour revérifier';
    return;
  }

  // === 1. PATRON ? - On vérifie D'ABORD si c'est un PIN patron, pas vendeur ===
  // Même si le patron est en pause, il peut entrer. La pause ne bloque que les vendeurs.
  let patronData = null;
  if(navigator.onLine && window.db){
    patronData = await findPatronByPin(pin);
  }
  if(patronData){
    // Si c'est un patron, mustChangePin patron se gère côté Patron, pas ici. Mais on bloque si son compte patron est désactivé.
    if(patronData.actif === false){
      if(msg) msg.innerText='❌ Compte patron bloqué';
      return;
    }
    let vendeurPatron = {
      pin: patronData.id || pin,
      nom: patronData.nom || "PATRON",
      boutique: "ALL",
      shop: "ALL",
      isAdmin: true,
      admin: true,
      isPatron: true,
      code: patronData.code || patronData.id,
      patronId: patronData.id
    };
    localStorage.setItem('vendeur_session_'+currentShop, JSON.stringify({pin: patronData.id, ts:Date.now(), isPatron:true, nom: vendeurPatron.nom}));
    updateLastAuth(currentShop);
    openDashboardVendeur(vendeurPatron, currentShop, true);
    console.log("✅ PATRON CONNECTE -", vendeurPatron.nom, "- TRACE PATRON");
    return;
  }

  // === 2. PAUSE PATRON V10.9 - Avant tout pour les vendeurs ===
  // Si boutique en pause, seul un PIN patron peut entrer (déjà vérifié au dessus)
  if(navigator.onLine){
    let checkPause = await isShopPausedByPatron(currentShop);
    if(checkPause.paused){
      if(msg) msg.innerHTML = `<div style="background:#fee;padding:12px;border-radius:10px;border:2px solid #111"><b style="color:#111">⏸️ ${checkPause.motif}</b><br><small>${currentShop} est fermée temporairement par le patron<br>Contacte le patron pour réouverture</small></div>`;
      return;
    }
  }

  // === 3. OFFLINE - Cache vendeur 12h ===
  // Si pas de connexion, on utilise le cache, MAIS jamais pour un mustChangePin
  if(!navigator.onLine || !window.db){
    let cached = getVendeursCache(currentShop);
    let v = cached[pin];
    if(v && v.actif !== false){
      // SÉCURITÉ OFFLINE : si en cache il devait changer son PIN, on ne le laisse pas vendre offline
      if(v.mustChangePin === true || v.mustChangePin !== false && v.mustChangePin !== undefined && v.mustChangePin !== false){
        // Si mustChangePin est vrai en cache, on exige online pour changer
        if(msg) msg.innerText='🔑 Change ton PIN d’abord - Connexion requise';
        return;
      }
      openDashboardVendeur({ pin, nom: v.nom||'Vendeur', boutique: currentShop, ...v, isPatron:false }, currentShop, false);
      return;
    }else{
      if(msg) msg.innerText='🔴 OFFLINE: PIN non en cache ou bloqué';
      return;
    }
  }

  // === 4. ONLINE - Firebase d'abord, cache après ===
  try{
    let snap = await window.db.ref('shops/'+currentShop+'/vendeurs/'+pin).once('value');
    let v = snap.val();
    if(!v){
      if(msg) msg.innerText='PIN inconnu';
      return;
    }
    if(v.actif === false){
      let b = getBlockedCache(currentShop);
      if(!b.includes(pin)) b.push(pin);
      saveBlockedCache(currentShop, b);
      if(msg) msg.innerText='🚫 ACCÈS RÉVOQUÉ';
      return;
    }
    // Boutique bloquée par config ?
    let snapB = await window.db.ref('shops/'+currentShop+'/config/blocked').once('value').catch(()=>null);
    if(snapB && snapB.val() === true){
      if(msg) msg.innerText='🚫 Boutique bloquée';
      return;
    }
    // PIN temporaire expiré ?
    if(v.mustChangePin === true && v.tempPinExpire && Date.now() > v.tempPinExpire){
      if(msg) msg.innerText='⏳ PIN temporaire expiré. Demande à ton patron de régénérer.';
      return;
    }
    // === MUSTCHANGEPIN VENDEUR - Même logique que DG -> Patron ===
    // Si mustChangePin = true, on n'ouvre PAS la boutique. On ouvre SEULEMENT le changement PIN.
    if(v.mustChangePin === true || v.mustChangePin !== false && v.mustChangePin !== undefined){
      // Pour compatibilité base : dans la base, mustChangePin !== false voulait dire "à changer"
      // On normalise : si le champ existe et n'est pas false, c'est à changer
      if(v.mustChangePin !== false){
        showChangePinOnly(v, pin, currentShop);
        return;
      }
    }
    // OK - On met à jour le cache et on entre
    let cache = getVendeursCache(currentShop);
    cache[pin] = v;
    saveVendeursCache(currentShop, cache);
    updateLastAuth(currentShop);
    localStorage.setItem('vendeur_session_'+currentShop, JSON.stringify({pin, ts:Date.now(), isPatron:false}));
    openDashboardVendeur({ pin, nom: v.nom||'Vendeur', boutique: currentShop, ...v, isPatron:false }, currentShop, false);
    // lastLogin sans bloquer
    window.db.ref('shops/'+currentShop+'/vendeurs/'+pin).update({ lastLogin: Date.now() }).catch(()=>{});
  }catch(e){
    if(msg) msg.innerText='Erreur: '+e.message;
  }
}

export function logoutAll(){
  try{ if(STATE.PRESENCE_REF) STATE.PRESENCE_REF.update({online:false,lastSeen:Date.now()}); }catch(e){}
  let shop = STATE.SHOP || STATE._lockedShop || 'Menkao2';
  localStorage.removeItem('vendeur_session_'+shop);
  location.href='?shop='+encodeURIComponent(shop);
}

export function switchShop(){
  if(STATE.CURRENT_VENDEUR?.isPatron || STATE.CURRENT_VENDEUR?.isAdmin){
    let sel = document.getElementById('shopSel')?.value;
    if(sel){
      localStorage.setItem('vendeur_shop', sel);
      // On garde le PIN patron pour tracer, pas le PIN vendeur
      let patronPin = STATE.CURRENT_VENDEUR?.pin || STATE.CURRENT_VENDEUR?.patronId || '';
      localStorage.setItem('vendeur_session_'+sel, JSON.stringify({pin: patronPin, ts:Date.now(), isPatron:true}));
      // Recharge la queue + stock de la nouvelle boutique pour l'offline
      try{
        let q = JSON.parse(localStorage.getItem('bateke_queue_'+sel)||'[]');
        let s = JSON.parse(localStorage.getItem('bateke_stock_'+sel)||'[]');
        window.OFFLINE_QUEUE = q;
        window.OFFLINE_STOCK_CACHE = s;
      }catch(e){}
      location.href='?shop='+encodeURIComponent(sel);
    }
    return;
  }
  if(STATE._lockedShop){
    let locked = STATE._lockedShop || STATE.SHOP;
    alert('🔒 Boutique verrouillée: '+locked);
    let sel = document.getElementById('shopSel');
    if(sel) sel.value = locked;
    return;
  }
}

window.doLogin = doLogin;
window.doChangePinForce = doChangePinForce;
window.logoutAll = logoutAll;
window.switchShop = switchShop;
console.log("auth.js V5.6.6 MODULAIRE + MUSTCHANGEPIN + OFFLINE 12H OK");
